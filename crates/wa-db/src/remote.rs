use crate::{
    Cancellation, Column, ConnectionConfig, DbError, Engine, QueryRequest, QueryResult, Result,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use futures_util::TryStreamExt;
use serde_json::{json, Value};
use sqlx::{
    mysql::{MySqlConnection, MySqlRow},
    postgres::{PgConnection, PgRow},
    Column as _, Connection, Executor, Row, TypeInfo, ValueRef,
};
use std::{
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    },
    time::Duration,
};

pub(crate) async fn query(
    config: &ConnectionConfig,
    request: &QueryRequest,
    cancel: Cancellation,
    closed: Cancellation,
) -> Result<QueryResult> {
    let backend = Arc::new(AtomicU32::new(0));
    let mut guard = QueryGuard {
        config: Some(config.clone()),
        backend: backend.clone(),
    };
    // Box the two concrete engine futures without creating a pool or retaining
    // sessions after disconnect. Every operation has its own read-only session.
    let operation: std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<QueryResult>> + Send + '_>,
    > = if config.engine == Engine::Mysql {
        Box::pin(mysql_query(config, request, backend.clone()))
    } else {
        Box::pin(pg_query(config, request, backend.clone()))
    };
    let result = tokio::select! {
        result = operation => result,
        _ = cancel.cancelled() => Err(DbError::Cancelled),
        _ = closed.cancelled() => Err(DbError::Disconnected),
        _ = tokio::time::sleep(Duration::from_millis(request.limits.timeout_ms)) => Err(DbError::Timeout),
    };
    if result.is_err() || result.as_ref().is_ok_and(|r| r.truncated) {
        // Dropping a SQLx future/closing a socket is not a cancellation
        // guarantee. Cancel the exact backend via a separately authenticated
        // connection; neither engine needs administrator privileges for its
        // own sessions. IDs are integers obtained from that session, never UI.
        cancel_backend(config, backend.load(Ordering::Acquire)).await;
    }
    guard.config.take();
    result
}

struct QueryGuard {
    config: Option<ConnectionConfig>,
    backend: Arc<AtomicU32>,
}
impl Drop for QueryGuard {
    fn drop(&mut self) {
        // A caller may abort/drop its Rust future without sending Cancellation.
        // Keep backend cleanup alive independently while this runtime exists.
        if let (Some(config), Ok(runtime)) =
            (self.config.take(), tokio::runtime::Handle::try_current())
        {
            let id = self.backend.load(Ordering::Acquire);
            runtime.spawn(async move {
                cancel_backend(&config, id).await;
            });
        }
    }
}

async fn cancel_backend(config: &ConnectionConfig, id: u32) {
    if id == 0 {
        return;
    }
    let operation = async {
        if config.engine == Engine::Mysql {
            if let Ok(options) = config.mysql_options() {
                if let Ok(mut control) = MySqlConnection::connect_with(&options).await {
                    let _ = control.execute(format!("KILL QUERY {id}").as_str()).await;
                    let _ = tokio::time::timeout(Duration::from_millis(100), control.close()).await;
                }
            }
        } else if let Ok(options) = config.pg_options() {
            if let Ok(mut control) = PgConnection::connect_with(&options).await {
                let _ = sqlx::query("SELECT pg_catalog.pg_cancel_backend($1)")
                    .bind(id as i32)
                    .execute(&mut control)
                    .await;
                let _ = tokio::time::timeout(Duration::from_millis(100), control.close()).await;
            }
        }
    };
    // Cleanup itself is bounded, including a network failure during cancel.
    let _ = tokio::time::timeout(Duration::from_secs(2), operation).await;
}

fn driver_error(error: sqlx::Error) -> DbError {
    match &error {
        sqlx::Error::Database(e)
            if e.code()
                .is_some_and(|code| code == "57014" || code == "3024" || code == "1317") =>
        {
            DbError::Timeout
        }
        _ => DbError::Query,
    }
}

async fn pg_query(
    config: &ConnectionConfig,
    request: &QueryRequest,
    id: Arc<AtomicU32>,
) -> Result<QueryResult> {
    let options = config.pg_options()?;
    let mut connection = tokio::time::timeout(
        Duration::from_millis(config.connect_timeout_ms),
        PgConnection::connect_with(&options),
    )
    .await
    .map_err(|_| DbError::Connection)?
    .map_err(|_| DbError::Connection)?;
    let backend: i32 = sqlx::query_scalar("SELECT pg_catalog.pg_backend_pid()")
        .fetch_one(&mut connection)
        .await
        .map_err(driver_error)?;
    id.store(backend as u32, Ordering::Release);
    connection
        .execute("BEGIN READ ONLY")
        .await
        .map_err(driver_error)?;
    connection
        .execute(format!("SET LOCAL statement_timeout={}", request.limits.timeout_ms).as_str())
        .await
        .map_err(driver_error)?;
    connection
        .execute("SET LOCAL lock_timeout=1000")
        .await
        .map_err(driver_error)?;
    let description = connection
        .describe(&request.sql)
        .await
        .map_err(driver_error)?;
    let columns = description
        .columns()
        .iter()
        .map(|c| Column {
            name: c.name().into(),
            data_type: c.type_info().name().into(),
        })
        .collect();
    let mut query = sqlx::query(&request.sql);
    for value in &request.params {
        query = match value {
            Value::Null => query.bind(Option::<String>::None),
            Value::String(v) => query.bind(v.clone()),
            Value::Bool(v) => query.bind(*v),
            Value::Number(v) if v.is_i64() => query.bind(v.as_i64().unwrap()),
            Value::Number(v) => query.bind(v.as_f64().ok_or(DbError::InvalidInput)?),
            _ => return Err(DbError::InvalidInput),
        };
    }
    let mut stream = query.fetch(&mut connection);
    let mut result = QueryResult::new(columns);
    while let Some(row) = stream.try_next().await.map_err(driver_error)? {
        let values = (0..row.len())
            .map(|i| pg_value(&row, i))
            .collect::<Result<Vec<_>>>()?;
        if !result.push(values, &request.limits) {
            break;
        }
    }
    drop(stream);
    // SQLx 0.8.6 rustls close_hard may wait for a peer TLS shutdown. Send the
    // database protocol termination first and bound the TLS cleanup itself.
    let _ = tokio::time::timeout(Duration::from_millis(100), connection.close()).await;
    Ok(result)
}

async fn mysql_query(
    config: &ConnectionConfig,
    request: &QueryRequest,
    id: Arc<AtomicU32>,
) -> Result<QueryResult> {
    let options = config.mysql_options()?;
    let mut connection = tokio::time::timeout(
        Duration::from_millis(config.connect_timeout_ms),
        MySqlConnection::connect_with(&options),
    )
    .await
    .map_err(|_| DbError::Connection)?
    .map_err(|_| DbError::Connection)?;
    let backend: u64 = sqlx::query_scalar("SELECT CONNECTION_ID()")
        .fetch_one(&mut connection)
        .await
        .map_err(driver_error)?;
    id.store(backend as u32, Ordering::Release);
    connection
        .execute(
            format!(
                "SET SESSION MAX_EXECUTION_TIME={}",
                request.limits.timeout_ms
            )
            .as_str(),
        )
        .await
        .map_err(driver_error)?;
    connection
        .execute("SET SESSION TRANSACTION READ ONLY")
        .await
        .map_err(driver_error)?;
    connection
        .execute("START TRANSACTION READ ONLY")
        .await
        .map_err(driver_error)?;
    let description = connection
        .describe(&request.sql)
        .await
        .map_err(driver_error)?;
    let columns = description
        .columns()
        .iter()
        .map(|c| Column {
            name: c.name().into(),
            data_type: c.type_info().name().into(),
        })
        .collect();
    let mut query = sqlx::query(&request.sql);
    for value in &request.params {
        query = match value {
            Value::Null => query.bind(Option::<String>::None),
            Value::String(v) => query.bind(v.clone()),
            Value::Bool(v) => query.bind(*v),
            Value::Number(v) if v.is_i64() => query.bind(v.as_i64().unwrap()),
            Value::Number(v) => query.bind(v.as_f64().ok_or(DbError::InvalidInput)?),
            _ => return Err(DbError::InvalidInput),
        };
    }
    let mut stream = query.fetch(&mut connection);
    let mut result = QueryResult::new(columns);
    while let Some(row) = stream.try_next().await.map_err(driver_error)? {
        let values = (0..row.len())
            .map(|i| mysql_value(&row, i))
            .collect::<Result<Vec<_>>>()?;
        if !result.push(values, &request.limits) {
            break;
        }
    }
    drop(stream);
    let _ = tokio::time::timeout(Duration::from_millis(100), connection.close()).await;
    Ok(result)
}

fn pg_value(row: &PgRow, i: usize) -> Result<Value> {
    let raw = row.try_get_raw(i).map_err(driver_error)?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    macro_rules! get {
        ($ty:ty) => {
            if let Ok(value) = row.try_get::<$ty, _>(i) {
                return Ok(json!(value));
            }
        };
    }
    get!(bool);
    get!(i16);
    get!(i32);
    get!(i64);
    get!(f64);
    get!(f32);
    get!(String);
    if let Ok(value) = row.try_get::<sqlx::types::BigDecimal, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::Uuid, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::Json<Value>, _>(i) {
        return Ok(value.0);
    }
    if let Ok(value) = row.try_get::<sqlx::types::chrono::NaiveDate, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::chrono::NaiveTime, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::chrono::NaiveDateTime, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::chrono::DateTime<sqlx::types::chrono::Utc>, _>(i)
    {
        return Ok(Value::String(value.to_rfc3339()));
    }
    Ok(
        json!({"encoding":"base64","value":STANDARD.encode(raw.as_bytes().map_err(|_| DbError::Query)?)}),
    )
}

fn mysql_value(row: &MySqlRow, i: usize) -> Result<Value> {
    let raw = row.try_get_raw(i).map_err(driver_error)?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    macro_rules! get {
        ($ty:ty) => {
            if let Ok(value) = row.try_get::<$ty, _>(i) {
                return Ok(json!(value));
            }
        };
    }
    get!(i8);
    get!(u8);
    get!(i16);
    get!(u16);
    get!(i32);
    get!(u32);
    get!(i64);
    get!(u64);
    get!(f64);
    get!(f32);
    get!(String);
    if let Ok(value) = row.try_get::<sqlx::types::BigDecimal, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::Json<Value>, _>(i) {
        return Ok(value.0);
    }
    if let Ok(value) = row.try_get::<sqlx::types::chrono::NaiveDate, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::chrono::NaiveTime, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<sqlx::types::chrono::NaiveDateTime, _>(i) {
        return Ok(Value::String(value.to_string()));
    }
    if let Ok(value) = row.try_get::<Vec<u8>, _>(i) {
        return Ok(json!({"encoding":"base64","value":STANDARD.encode(value)}));
    }
    Err(DbError::Query)
}
