//! Device-local read-only database clients. No document writer, network relay,
//! credential persistence, or implicit sharing lives in this package.
mod config;
mod remote;
mod sql;
mod sqlite;

pub use config::{ConnectionConfig, Engine, TlsMode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
pub use sql::validate_read_only;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tokio::sync::{Notify, Semaphore};

pub type Result<T> = std::result::Result<T, DbError>;

/// Never include a driver error, SQL text, DSN, account, or password in this
/// error: server error messages can echo each of those values.
#[derive(Debug, thiserror::Error, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DbError {
    #[error("연결 옵션 또는 조회 입력을 확인하세요")]
    InvalidInput,
    #[error("읽기 전용 SELECT와 지원하는 기본 함수만 실행할 수 있습니다")]
    ReadOnly,
    #[error("연결·계정·인증서·TLS 설정을 확인하세요")]
    Connection,
    #[error("테이블·열·SQL 형식·조회 권한을 확인하세요")]
    Query,
    #[error("조회가 취소되었습니다")]
    Cancelled,
    #[error("조회 시간이 제한을 초과했습니다")]
    Timeout,
    #[error("동시 조회 한도를 초과했습니다")]
    Busy,
    #[error("개인 연결이 해제되었습니다. 직접 다시 연결하세요")]
    Disconnected,
}

#[derive(Clone, Default)]
pub struct Cancellation(Arc<CancelState>);
#[derive(Default)]
struct CancelState {
    flag: AtomicBool,
    notify: Notify,
}
impl Cancellation {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn cancel(&self) {
        self.0.flag.store(true, Ordering::Release);
        self.0.notify.notify_waiters();
    }
    pub fn is_cancelled(&self) -> bool {
        self.0.flag.load(Ordering::Acquire)
    }
    pub(crate) async fn cancelled(&self) {
        loop {
            let notified = self.0.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.is_cancelled() {
                return;
            }
            notified.await;
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct QueryLimits {
    pub timeout_ms: u64,
    pub max_rows: usize,
    pub max_cell_bytes: usize,
    pub max_result_bytes: usize,
}
impl Default for QueryLimits {
    fn default() -> Self {
        Self {
            timeout_ms: 5000,
            max_rows: 500,
            max_cell_bytes: 65536,
            max_result_bytes: 2 * 1024 * 1024,
        }
    }
}
impl QueryLimits {
    fn checked(&self) -> Self {
        Self {
            timeout_ms: self.timeout_ms.clamp(1, 30000),
            max_rows: self.max_rows.clamp(1, 5000),
            max_cell_bytes: self.max_cell_bytes.clamp(1, 262144),
            max_result_bytes: self.max_result_bytes.clamp(1, 8 * 1024 * 1024),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QueryRequest {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Value>,
    #[serde(default)]
    pub limits: QueryLimits,
}
impl std::fmt::Debug for QueryRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("QueryRequest")
            .field("sql", &"[private]")
            .field("parameter_count", &self.params.len())
            .field("limits", &self.limits)
            .finish()
    }
}
impl QueryRequest {
    pub fn new(sql: impl Into<String>) -> Self {
        Self {
            sql: sql.into(),
            params: vec![],
            limits: QueryLimits::default(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    pub name: String,
    pub data_type: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<Column>,
    pub rows: Vec<Vec<Value>>,
    pub truncated: bool,
    pub bytes: usize,
}
impl QueryResult {
    pub(crate) fn new(columns: Vec<Column>) -> Self {
        let bytes = serde_json::to_vec(&columns).map_or(0, |value| value.len());
        Self {
            columns,
            rows: vec![],
            truncated: false,
            bytes,
        }
    }
    pub(crate) fn push(&mut self, row: Vec<Value>, limits: &QueryLimits) -> bool {
        let cell_too_large = row.iter().any(|value| {
            serde_json::to_vec(value).map_or(true, |v| v.len() > limits.max_cell_bytes)
        });
        let bytes = serde_json::to_vec(&row).map_or(usize::MAX, |v| v.len());
        if self.rows.len() >= limits.max_rows
            || cell_too_large
            || bytes > limits.max_result_bytes.saturating_sub(self.bytes)
        {
            self.truncated = true;
            return false;
        }
        self.bytes += bytes;
        self.rows.push(row);
        true
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub engine: Engine,
    pub current_database: String,
    pub databases: Vec<String>,
    pub schemas: Vec<String>,
    pub tables: Vec<Table>,
    pub truncated: bool,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Table {
    pub schema: String,
    pub name: String,
    pub kind: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnInfo {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ColumnFilter {
    pub column: String,
    pub value: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowsRequest {
    pub schema: String,
    pub table: String,
    pub sort: Option<String>,
    #[serde(default)]
    pub descending: bool,
    pub filter: Option<ColumnFilter>,
    #[serde(default = "page_limit")]
    pub limit: usize,
    #[serde(default)]
    pub offset: u32,
}
fn page_limit() -> usize {
    100
}

#[derive(Clone)]
pub struct DbClient(Arc<ClientState>);
struct ClientState {
    engine: Engine,
    config: Mutex<Option<ConnectionConfig>>,
    closed: Cancellation,
    permits: Arc<Semaphore>,
}
struct CancelOnDrop(Option<Cancellation>);
impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        if let Some(token) = self.0.take() {
            token.cancel();
        }
    }
}
impl Drop for ClientState {
    fn drop(&mut self) {
        self.closed.cancel();
    }
}

impl DbClient {
    /// Explicit connect action only. No auto-restoring credentials at startup.
    pub async fn connect(config: ConnectionConfig) -> Result<Self> {
        config.validate()?;
        let client = Self(Arc::new(ClientState {
            engine: config.engine,
            config: Mutex::new(Some(config)),
            closed: Cancellation::new(),
            permits: Arc::new(Semaphore::new(4)),
        }));
        client
            .query(QueryRequest::new("SELECT 1"), Cancellation::new())
            .await?;
        Ok(client)
    }
    pub fn engine(&self) -> Engine {
        self.0.engine
    }
    pub fn is_connected(&self) -> bool {
        !self.0.closed.is_cancelled()
    }
    /// Account/project/device rebinding must call this method, never copy it
    /// into the new identity. In-flight jobs terminate and secrets are dropped.
    pub fn disconnect(&self) {
        self.0.closed.cancel();
        self.0.config.lock().unwrap().take();
    }

    pub async fn query(
        &self,
        mut request: QueryRequest,
        cancel: Cancellation,
    ) -> Result<QueryResult> {
        validate_read_only(self.engine(), &request.sql)?;
        self.run(&mut request, cancel).await
    }

    async fn internal(
        &self,
        sql: &str,
        params: Vec<Value>,
        cancel: Cancellation,
    ) -> Result<QueryResult> {
        let mut request = QueryRequest::new(sql);
        request.params = params;
        request.limits.max_rows = 5000;
        self.run(&mut request, cancel).await
    }

    async fn run(&self, request: &mut QueryRequest, cancel: Cancellation) -> Result<QueryResult> {
        let _permit = self
            .0
            .permits
            .clone()
            .try_acquire_owned()
            .map_err(|_| DbError::Busy)?;
        let config = self
            .0
            .config
            .lock()
            .unwrap()
            .clone()
            .ok_or(DbError::Disconnected)?;
        if cancel.is_cancelled() {
            return Err(DbError::Cancelled);
        }
        if self.0.closed.is_cancelled() {
            return Err(DbError::Disconnected);
        }
        request.limits = request.limits.checked();
        if request.params.len() > 100
            || request.params.iter().any(|v| {
                v.is_array() || v.is_object() || v.as_str().is_some_and(|s| s.len() > 32768)
            })
        {
            return Err(DbError::InvalidInput);
        }
        let mut guard = CancelOnDrop(Some(cancel.clone()));
        let result = match config.engine {
            Engine::Sqlite => {
                let request = request.clone();
                let closed = self.0.closed.clone();
                tokio::task::spawn_blocking(move || {
                    sqlite::query(&config, &request, cancel, closed)
                })
                .await
                .map_err(|_| DbError::Query)?
            }
            _ => remote::query(&config, request, cancel, self.0.closed.clone()).await,
        };
        guard.0.take();
        result
    }

    /// MySQL databases are schemas. PostgreSQL lists databases but tables and
    /// schemas belong to the current database; select another DB via reconnect.
    pub async fn catalog(&self, cancel: Cancellation) -> Result<Catalog> {
        let engine = self.engine();
        if engine == Engine::Sqlite {
            let result = self.internal("SELECT name,type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name", vec![], cancel).await?;
            return Ok(Catalog {
                engine,
                current_database: "main".into(),
                databases: vec!["main".into()],
                schemas: vec!["main".into()],
                truncated: result.truncated,
                tables: result
                    .rows
                    .into_iter()
                    .map(|r| Table {
                        schema: "main".into(),
                        name: string(&r, 0),
                        kind: string(&r, 1),
                    })
                    .collect(),
            });
        }
        let current_sql = if engine == Engine::Mysql {
            "SELECT DATABASE()"
        } else {
            "SELECT current_database()"
        };
        let current = self.internal(current_sql, vec![], cancel.clone()).await?;
        let database_sql = if engine == Engine::Mysql {
            "SELECT CAST(schema_name AS CHAR) FROM information_schema.schemata ORDER BY schema_name"
        } else {
            "SELECT datname FROM pg_catalog.pg_database WHERE datallowconn ORDER BY datname"
        };
        let databases = self.internal(database_sql, vec![], cancel.clone()).await?;
        let schema_sql = if engine == Engine::Mysql {
            "SELECT CAST(schema_name AS CHAR) FROM information_schema.schemata ORDER BY schema_name"
        } else {
            "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN ('information_schema','pg_catalog') ORDER BY schema_name"
        };
        let schemas = self.internal(schema_sql, vec![], cancel.clone()).await?;
        let table_sql = if engine == Engine::Mysql {
            "SELECT CAST(table_schema AS CHAR),CAST(table_name AS CHAR),CAST(table_type AS CHAR) FROM information_schema.tables WHERE table_schema NOT IN ('information_schema','performance_schema','mysql','sys') ORDER BY table_schema,table_name"
        } else {
            "SELECT table_schema,table_name,table_type FROM information_schema.tables WHERE table_schema NOT IN ('information_schema','pg_catalog') ORDER BY table_schema,table_name"
        };
        let tables = self.internal(table_sql, vec![], cancel).await?;
        Ok(Catalog {
            engine,
            current_database: current
                .rows
                .first()
                .map(|r| string(r, 0))
                .unwrap_or_default(),
            databases: databases.rows.iter().map(|r| string(r, 0)).collect(),
            schemas: schemas.rows.iter().map(|r| string(r, 0)).collect(),
            tables: tables
                .rows
                .iter()
                .map(|r| Table {
                    schema: string(r, 0),
                    name: string(r, 1),
                    kind: string(r, 2),
                })
                .collect(),
            truncated: databases.truncated || schemas.truncated || tables.truncated,
        })
    }

    pub async fn columns(
        &self,
        schema: &str,
        table: &str,
        cancel: Cancellation,
    ) -> Result<Vec<ColumnInfo>> {
        sql::quote(self.engine(), schema)?;
        sql::quote(self.engine(), table)?;
        let (query, params) = match self.engine() {
            Engine::Sqlite => {
                if schema != "main" { return Err(DbError::InvalidInput); }
                ("SELECT name,type,\"notnull\" FROM pragma_table_info(?) ORDER BY cid", vec![Value::from(table)])
            }
            Engine::Mysql => ("SELECT CAST(column_name AS CHAR),CAST(data_type AS CHAR),CAST(is_nullable AS CHAR) FROM information_schema.columns WHERE table_schema=? AND table_name=? ORDER BY ordinal_position", vec![Value::from(schema), Value::from(table)]),
            Engine::Postgres => ("SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position", vec![Value::from(schema), Value::from(table)]),
        };
        let result = self.internal(query, params, cancel).await?;
        Ok(result
            .rows
            .iter()
            .map(|r| ColumnInfo {
                name: string(r, 0),
                data_type: string(r, 1),
                nullable: if self.engine() == Engine::Sqlite {
                    r.get(2).and_then(Value::as_i64) == Some(0)
                } else {
                    string(r, 2) == "YES"
                },
            })
            .collect())
    }

    pub async fn rows(&self, input: RowsRequest, cancel: Cancellation) -> Result<QueryResult> {
        if input.offset > 100000 || !(1..=500).contains(&input.limit) {
            return Err(DbError::InvalidInput);
        }
        let columns = self
            .columns(&input.schema, &input.table, cancel.clone())
            .await?;
        let valid = |name: &str| columns.iter().any(|c| c.name == name);
        let sort = input
            .sort
            .as_deref()
            .or_else(|| columns.first().map(|c| c.name.as_str()))
            .ok_or(DbError::InvalidInput)?;
        if !valid(sort) {
            return Err(DbError::InvalidInput);
        }
        let engine = self.engine();
        let table = format!(
            "{}.{}",
            sql::quote(engine, &input.schema)?,
            sql::quote(engine, &input.table)?
        );
        let mut query = format!("SELECT * FROM {table}");
        let mut params = vec![];
        if let Some(filter) = input.filter {
            if !valid(&filter.column) || filter.value.len() > 4096 {
                return Err(DbError::InvalidInput);
            }
            let column = sql::quote(engine, &filter.column)?;
            // Literal substring filtering; no wildcard or expression injection.
            query += &match engine {
                Engine::Mysql => format!(" WHERE LOCATE(?,CAST({column} AS CHAR))>0"),
                Engine::Postgres => format!(" WHERE STRPOS(CAST({column} AS TEXT),$1)>0"),
                Engine::Sqlite => format!(" WHERE INSTR(CAST({column} AS TEXT),?)>0"),
            };
            params.push(Value::from(filter.value));
        }
        query += &format!(
            " ORDER BY {} {} LIMIT {} OFFSET {}",
            sql::quote(engine, sort)?,
            if input.descending { "DESC" } else { "ASC" },
            input.limit + 1,
            input.offset
        );
        let mut request = QueryRequest::new(query);
        request.params = params;
        request.limits.max_rows = input.limit;
        // Generated SQL uses fixed, audited functions and quoted identifiers.
        self.run(&mut request, cancel).await
    }
}

fn string(row: &[Value], i: usize) -> String {
    row.get(i)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}
