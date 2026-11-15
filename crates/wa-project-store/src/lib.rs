//! Portable .wa SQLite v1 primitives. No HTTP, process, UI or device credentials.
mod lease;
mod project;
pub use lease::{identity, lease};
pub use project::Project;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use sha2::{Digest, Sha256};
pub const APPLICATION: i32 = 0x57415046;
pub const VERSION: i32 = 1;
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Project(String),
    #[error("{0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("{0}")]
    Core(#[from] wa_core::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
}
pub type Result<T> = std::result::Result<T, Error>;
fn bad(message: &str) -> Error {
    Error::Project(message.into())
}
pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn records(db: &Connection, bucket: &str) -> Result<Vec<Value>> {
    let mut query =
        db.prepare("SELECT value FROM personal_records WHERE bucket=? ORDER BY rowid")?;
    let rows = query
        .query_map([bucket], |r| r.get::<_, String>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(|s| Ok(serde_json::from_str(&s)?))
        .collect()
}
pub fn persisted_objects(bytes: &[u8]) -> Result<Vec<wa_core::Object>> {
    if bytes.is_empty() {
        return Err(bad("저장된 CRDT 문서가 비어 있습니다"));
    }
    std::panic::catch_unwind(|| wa_core::load(bytes).and_then(|doc| wa_core::objects(&doc)))
        .ok()
        .and_then(std::result::Result::ok)
        .ok_or_else(|| bad("저장된 CRDT 문서가 손상되었습니다. 원본을 보존하세요"))
}
pub fn initialize_personal(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS personal_records(bucket TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(bucket,id)); CREATE TABLE IF NOT EXISTS personal_documents(id TEXT PRIMARY KEY,state BLOB NOT NULL,revision TEXT NOT NULL); CREATE TABLE IF NOT EXISTS personal_assets(id TEXT PRIMARY KEY,canvas_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,bytes BLOB NOT NULL); CREATE TABLE IF NOT EXISTS personal_commands(canvas_id TEXT NOT NULL,key TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(canvas_id,key));")?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS personal_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,canvas_id TEXT NOT NULL,delta BLOB NOT NULL,actor TEXT NOT NULL);CREATE INDEX IF NOT EXISTS personal_events_canvas ON personal_events(canvas_id,seq);")?;
    Ok(())
}

pub fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;",
    )?;
    initialize_personal(db)?;
    db.execute_batch(
        "CREATE TABLE project_asset_hashes(id TEXT PRIMARY KEY,sha256 TEXT NOT NULL);",
    )?;
    db.pragma_update(None, "application_id", APPLICATION)?;
    db.pragma_update(None, "user_version", VERSION)?;
    Ok(())
}
pub fn validate(db: &Connection) -> Result<()> {
    let app: i32 = db.pragma_query_value(None, "application_id", |r| r.get(0))?;
    let version: i32 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if app != APPLICATION || version != VERSION {
        return Err(bad(
            "지원하지 않는 프로젝트 형식/버전입니다. 원본을 보존하고 호환되는 앱에서 여세요",
        ));
    }
    let invalid:i64 = db.query_row("SELECT count(*) FROM sqlite_master WHERE type IN ('view','trigger') OR (type='table' AND name NOT IN ('personal_records','personal_documents','personal_assets','personal_commands','personal_events','project_asset_hashes','sqlite_sequence'))",[],|r|r.get(0))?;
    if invalid != 0 {
        return Err(bad(
            "프로젝트에 지원하지 않는 저장 구조가 있습니다. 원본을 보존했습니다",
        ));
    }
    let integrity: String = db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if integrity != "ok" {
        return Err(bad("프로젝트 파일이 손상되었습니다. 원본을 보존했습니다"));
    }
    let projects = records(db, "projects")?;
    if projects.len() != 1 {
        return Err(bad("프로젝트 파일에는 프로젝트 하나가 있어야 합니다"));
    }
    let allowed:i64 = db.query_row("SELECT count(*) FROM personal_records WHERE bucket NOT IN ('projects','canvases','meta','pluginHistory','projectBindings','projectDefinitions') OR (bucket='meta' AND id NOT IN ('lastCanvasId'))",[],|r|r.get(0))?;
    if allowed != 0 {
        return Err(bad(
            "프로젝트 파일에 기기 전용 정보가 포함되어 있습니다. 원본을 보존했습니다",
        ));
    }
    for canvas in records(db, "canvases")? {
        if canvas["projectId"] != projects[0]["id"] {
            return Err(bad("캔버스의 프로젝트 참조가 올바르지 않습니다"));
        }
    }
    let mut q = db.prepare("SELECT state FROM personal_documents")?;
    for bytes in q.query_map([], |r| r.get::<_, Vec<u8>>(0))? {
        persisted_objects(&bytes?)?;
    }
    let mut assets=db.prepare("SELECT a.bytes,h.sha256 FROM personal_assets a LEFT JOIN project_asset_hashes h ON h.id=a.id")?;
    for entry in assets.query_map([], |r| {
        Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, Option<String>>(1)?))
    })? {
        let (bytes, hash) = entry?;
        if hash.as_deref() != Some(digest(&bytes).as_str()) {
            return Err(bad(
                "프로젝트 첨부의 무결성 검사가 실패했습니다. 원본을 보존했습니다",
            ));
        }
    }
    Ok(())
}

/// Host retains authorization, transaction and domain-specific mutation policy.
pub fn read_document(db: &Connection, id: &str) -> Result<(Vec<u8>, String)> {
    let value = db
        .query_row(
            "SELECT state,revision FROM personal_documents WHERE id=?",
            [id],
            |r| Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    let value = value.unwrap_or_else(|| (wa_core::state(&wa_core::new_doc()), String::new()));
    persisted_objects(&value.0)?;
    Ok(value)
}
/// Call only inside the owner's transaction, after its mutation checks.
pub fn write_document(db: &Connection, id: &str, bytes: &[u8], revision: &str) -> Result<()> {
    db.execute("INSERT INTO personal_documents VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,revision=excluded.revision", params![id, bytes, revision])?;
    Ok(())
}
