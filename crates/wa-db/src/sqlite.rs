use crate::{Cancellation, Column, ConnectionConfig, DbError, QueryRequest, QueryResult, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rusqlite::{
    hooks::{AuthAction, Authorization},
    limits::Limit,
    types::{Value as SqlValue, ValueRef},
    Connection, OpenFlags,
};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

pub(crate) fn query(
    config: &ConnectionConfig,
    request: &QueryRequest,
    cancel: Cancellation,
    closed: Cancellation,
) -> Result<QueryResult> {
    let connection = Connection::open_with_flags(
        config.sqlite_path.as_ref().ok_or(DbError::InvalidInput)?,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|_| DbError::Connection)?;
    connection
        .busy_timeout(Duration::from_millis(request.limits.timeout_ms.min(500)))
        .map_err(|_| DbError::Connection)?;
    connection
        .execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;")
        .map_err(|_| DbError::Connection)?;
    connection.set_limit(Limit::SQLITE_LIMIT_LENGTH, 8 * 1024 * 1024);
    connection.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, 32768);
    connection.set_limit(Limit::SQLITE_LIMIT_EXPR_DEPTH, 100);
    connection.set_limit(Limit::SQLITE_LIMIT_VARIABLE_NUMBER, 100);
    let start = Instant::now();
    let timeout = Duration::from_millis(request.limits.timeout_ms);
    let cancel_progress = cancel.clone();
    let closed_progress = closed.clone();
    connection.progress_handler(
        500,
        Some(move || {
            cancel_progress.is_cancelled()
                || closed_progress.is_cancelled()
                || start.elapsed() >= timeout
        }),
    );
    connection.authorizer(Some(
        |context: rusqlite::hooks::AuthContext<'_>| match context.action {
            AuthAction::Read { .. } | AuthAction::Select | AuthAction::Recursive => {
                Authorization::Allow
            }
            AuthAction::Function { function_name }
                if !["load_extension", "readfile", "writefile"]
                    .contains(&function_name.to_ascii_lowercase().as_str()) =>
            {
                Authorization::Allow
            }
            AuthAction::Pragma {
                pragma_name: "table_info",
                pragma_value: Some(_),
            } => Authorization::Allow,
            _ => Authorization::Deny,
        },
    ));
    let error = |_| {
        if closed.is_cancelled() {
            DbError::Disconnected
        } else if cancel.is_cancelled() {
            DbError::Cancelled
        } else if start.elapsed() >= timeout {
            DbError::Timeout
        } else {
            DbError::Query
        }
    };
    let mut statement = connection.prepare(&request.sql).map_err(error)?;
    if !statement.readonly() {
        return Err(DbError::ReadOnly);
    }
    let columns = statement
        .columns()
        .iter()
        .map(|c| Column {
            name: c.name().into(),
            data_type: c.decl_type().unwrap_or("dynamic").into(),
        })
        .collect::<Vec<_>>();
    let count = columns.len();
    let params = request
        .params
        .iter()
        .map(|v| match v {
            Value::Null => Ok(SqlValue::Null),
            Value::Bool(v) => Ok(SqlValue::Integer(i64::from(*v))),
            Value::Number(v) if v.is_i64() => Ok(SqlValue::Integer(v.as_i64().unwrap())),
            Value::Number(v) => v.as_f64().map(SqlValue::Real).ok_or(DbError::InvalidInput),
            Value::String(v) => Ok(SqlValue::Text(v.clone())),
            _ => Err(DbError::InvalidInput),
        })
        .collect::<Result<Vec<_>>>()?;
    let mut rows = statement
        .query(rusqlite::params_from_iter(params))
        .map_err(error)?;
    let mut result = QueryResult::new(columns);
    while let Some(row) = rows.next().map_err(error)? {
        if cancel.is_cancelled() {
            return Err(DbError::Cancelled);
        }
        if closed.is_cancelled() {
            return Err(DbError::Disconnected);
        }
        let values = (0..count)
            .map(|i| match row.get_ref(i).map_err(error)? {
                ValueRef::Null => Ok(Value::Null),
                ValueRef::Integer(v) => Ok(json!(v)),
                ValueRef::Real(v) => Ok(json!(v)),
                ValueRef::Text(v) => Ok(json!(String::from_utf8_lossy(v))),
                ValueRef::Blob(v) => Ok(json!({"encoding":"base64","value":STANDARD.encode(v)})),
            })
            .collect::<Result<Vec<_>>>()?;
        if !result.push(values, &request.limits) {
            break;
        }
    }
    Ok(result)
}
