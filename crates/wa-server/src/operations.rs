//! Operator-only lifecycle state. These tables never enter a shared canvas document.
use crate::*;
use axum::{extract::State, routing::get, Router};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, io::Write, path::Path};

pub const DATABASE_SCHEMA: u32 = 2;
pub const APPLICATION_ID: i64 = 0x57413031;
const MAX_CONFIG_FILE: u64 = 16 * 1024 * 1024;
const MAX_CONFIG_TOTAL: u64 = 128 * 1024 * 1024;
const MAX_CONFIG_FILES: usize = 1024;

fn invalid(code: &str, message: &str) -> ApiError {
    ApiError::bad(code, message)
}
fn has_table(db: &Connection, name: &str) -> ApiResult<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
        [name],
        |row| row.get(0),
    )?)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseProbe {
    pub database_schema_version: u32,
    pub compatible: bool,
    pub upgrade_required: bool,
}
pub fn inspect(path: &Path) -> ApiResult<DatabaseProbe> {
    if !path.exists() {
        return Ok(DatabaseProbe {
            database_schema_version: 0,
            compatible: true,
            upgrade_required: false,
        });
    }
    crate::integrity::existing_file(path)?;
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    inspect_connection(&db)
}
pub fn inspect_connection(db: &Connection) -> ApiResult<DatabaseProbe> {
    crate::integrity::sqlite_check(db, false)?;
    let version: u32 = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let application: i64 = db.query_row("PRAGMA application_id", [], |row| row.get(0))?;
    if application != 0 && application != APPLICATION_ID {
        return Err(invalid(
            "FOREIGN_DATABASE",
            "WorkAnything 데이터베이스가 아닙니다. 원본을 보존하세요",
        ));
    }
    if version <= DATABASE_SCHEMA {
        let table_count: i64 = db.query_row(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
            [],
            |row| row.get(0),
        )?;
        if version == 0 && table_count != 0 {
            return Err(invalid(
                "FOREIGN_DATABASE",
                "버전이 없는 다른 데이터베이스를 자동 변환하지 않습니다",
            ));
        }
        if version != 0 {
            for name in [
                "users", "sessions", "projects", "members", "canvases", "requests", "history",
                "assets", "plugins",
            ] {
                if !has_table(db, name)? {
                    return Err(invalid(
                        "SCHEMA_VERSION",
                        "필수 테이블이 없는 데이터베이스입니다. 원본과 백업을 보존하세요",
                    ));
                }
            }
        }
    }
    Ok(DatabaseProbe {
        database_schema_version: version,
        compatible: version <= DATABASE_SCHEMA,
        upgrade_required: version == 1,
    })
}
pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS operator_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated INTEGER NOT NULL,actor TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS server_private_config(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY,from_version INTEGER NOT NULL,applied INTEGER NOT NULL);")?;
    db.execute(
        "INSERT OR IGNORE INTO operator_settings VALUES('historyVersions','100',?,'migration')",
        [store::now()],
    )?;
    Ok(())
}
pub fn history_limit(db: &Connection) -> ApiResult<u32> {
    let value: String = db.query_row(
        "SELECT value FROM operator_settings WHERE key='historyVersions'",
        [],
        |row| row.get(0),
    )?;
    let limit = value
        .parse::<u32>()
        .map_err(|_| invalid("STORAGE_POLICY", "저장 정책 값이 올바르지 않습니다"))?;
    if !(1..=10000).contains(&limit) {
        return Err(invalid(
            "STORAGE_POLICY",
            "이력 보존 개수는 1~10000이어야 합니다",
        ));
    }
    Ok(limit)
}
pub fn prune_history(db: &Connection, canvas: &str) -> ApiResult<usize> {
    Ok(db.execute("DELETE FROM history WHERE canvas_id=? AND id NOT IN(SELECT id FROM history WHERE canvas_id=? ORDER BY id DESC LIMIT ?)", params![canvas,canvas,history_limit(db)?])?)
}
pub fn set_history_limit(db: &Connection, count: u32, actor: &str) -> ApiResult<usize> {
    if !(1..=10000).contains(&count) {
        return Err(invalid(
            "STORAGE_POLICY",
            "이력 보존 개수는 1~10000이어야 합니다",
        ));
    }
    db.execute_batch("SAVEPOINT operator_retention")?;
    let result = (|| -> ApiResult<usize> {
        db.execute(
            "UPDATE operator_settings SET value=?,updated=?,actor=? WHERE key='historyVersions'",
            params![count.to_string(), store::now(), actor],
        )?;
        let pruned = db.execute("DELETE FROM history WHERE id IN(SELECT id FROM(SELECT id,row_number() OVER(PARTITION BY canvas_id ORDER BY id DESC) AS position FROM history) WHERE position>?)", [count])?;
        Ok(pruned)
    })();
    match result {
        Ok(value) => {
            db.execute_batch("RELEASE operator_retention")?;
            Ok(value)
        }
        Err(error) => {
            db.execute_batch("ROLLBACK TO operator_retention; RELEASE operator_retention")?;
            Err(error)
        }
    }
}
pub fn before_upgrade(db: &Connection, path: &Path) -> ApiResult<()> {
    let directory = path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("upgrade-backups");
    if std::fs::symlink_metadata(&directory).is_ok_and(|entry| entry.file_type().is_symlink()) {
        return Err(invalid(
            "MIGRATION_BACKUP",
            "업그레이드 백업 경로의 symlink를 거부했습니다",
        ));
    }
    std::fs::create_dir_all(&directory)?;
    private_permissions(&directory, true)?;
    let output = directory.join(format!("schema-1-before-2-{}.db", store::id()));
    crate::backup_database(db, &output).map_err(|_| ApiError::internal())?;
    private_permissions(&output, false)?;
    Ok(())
}
pub fn private_permissions(path: &Path, directory: bool) -> ApiResult<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            path,
            std::fs::Permissions::from_mode(if directory { 0o700 } else { 0o600 }),
        )?;
    }
    #[cfg(not(unix))]
    {
        let _ = (path, directory);
    }
    Ok(())
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HostSettings {
    pub bind: String,
    pub web_dir: PathBuf,
    pub workspace_root: Option<PathBuf>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrivateConfiguration {
    pub format_version: u32,
    pub identity: Value,
    pub host: HostSettings,
    pub restored_from: Option<HostSettings>,
    pub updated: i64,
}
pub fn configuration(db: &Connection) -> ApiResult<Option<PrivateConfiguration>> {
    if !has_table(db, "server_private_config")? {
        return Ok(None);
    }
    let raw: Option<String> = db
        .query_row(
            "SELECT value FROM server_private_config WHERE key='effective'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    raw.map(|text| {
        let config: PrivateConfiguration = serde_json::from_str(&text).map_err(|_| {
            invalid(
                "CONFIGURATION_VERSION",
                "운영 설정 형식을 확인할 수 없습니다. 원본과 백업을 보존하세요",
            )
        })?;
        validate_configuration(&config)?;
        Ok(config)
    })
    .transpose()
}
fn validate_configuration(config: &PrivateConfiguration) -> ApiResult<()> {
    if config.format_version != 1 {
        return Err(invalid(
            "CONFIGURATION_VERSION",
            "지원하지 않는 운영 설정 버전입니다",
        ));
    }
    identity::Identity::from_private(&config.identity)?;
    Ok(())
}
pub fn save_configuration(
    db: &Connection,
    identity: &identity::Identity,
    host: HostSettings,
) -> ApiResult<()> {
    let previous = configuration(db)?;
    let config = PrivateConfiguration {
        format_version: 1,
        identity: identity.private_configuration(),
        host,
        restored_from: previous.and_then(|value| value.restored_from),
        updated: store::now(),
    };
    db.execute("INSERT INTO server_private_config VALUES('effective',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [serde_json::to_string(&config).map_err(|_|ApiError::internal())?])?;
    Ok(())
}
pub fn status(db: &Connection) -> ApiResult<Value> {
    let config = configuration(db)?;
    let asset_storage = if matches!(
        crate::assets::configuration(db)?,
        Some(crate::assets::Configuration::S3(_))
    ) {
        "s3-hybrid"
    } else {
        "sqlite"
    };
    let count = |table: &str| -> ApiResult<i64> {
        Ok(
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                row.get(0)
            })?,
        )
    };
    Ok(
        json!({"databaseSchemaVersion":DATABASE_SCHEMA,"documentSchemaVersion":1,"protocolVersions":[1],"historyVersions":history_limit(db)?,
      "requests":"until-canvas-deletion","assets":"until-project-deletion","publishedSnapshots":"until-canvas-deletion; revocation-disables-access",
      "privateConfigurationPresent":config.is_some(),"executionReattachRequired":config.as_ref().is_some_and(|value|value.restored_from.as_ref().is_some_and(|old|old.workspace_root.is_some())&&value.host.workspace_root.is_none()),
      "assetStorage":asset_storage,"canonicalAssetBackup":"sqlite",
      "historyRows":count("history")?,"idempotencyRows":count("requests")?,"assetRows":count("assets")?}),
    )
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RetentionInput {
    history_versions: u32,
}
pub fn router() -> Router<App> {
    Router::new().route("/admin/storage", get(storage).put(retention))
}
async fn storage(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    let user = auth(&store, &headers)?;
    identity::admin(&store.db, &user)?;
    Ok(Json(status(&store.db)?))
}
async fn retention(
    State(app): State<App>,
    headers: HeaderMap,
    Input(input): Input<RetentionInput>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    let user = auth(&store, &headers)?;
    identity::admin(&store.db, &user)?;
    let pruned = set_history_limit(&store.db, input.history_versions, &user)?;
    Ok(Json(
        json!({"ok":true,"prunedVersions":pruned,"storage":status(&store.db)?}),
    ))
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_relative(path: &str) -> ApiResult<()> {
    if path.is_empty()
        || path.contains(['\\', ':', '\0'])
        || Path::new(path).is_absolute()
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(invalid(
            "CONFIG_ARCHIVE_PATH",
            "설정 archive의 상대 경로가 유효하지 않습니다",
        ));
    }
    Ok(())
}
fn collect_configuration(root: &Path) -> ApiResult<BTreeMap<String, Vec<u8>>> {
    if std::fs::symlink_metadata(root)?.file_type().is_symlink() {
        return Err(invalid(
            "CONFIG_ARCHIVE_PATH",
            "설정 폴더의 symlink를 거부했습니다",
        ));
    }
    let root = root.canonicalize()?;
    let mut result = BTreeMap::new();
    let mut total = 0u64;
    fn walk(
        root: &Path,
        folder: &Path,
        result: &mut BTreeMap<String, Vec<u8>>,
        total: &mut u64,
    ) -> ApiResult<()> {
        for entry in std::fs::read_dir(folder)? {
            let entry = entry?;
            let path = entry.path();
            let metadata = std::fs::symlink_metadata(&path)?;
            if metadata.file_type().is_symlink() || !path.canonicalize()?.starts_with(root) {
                return Err(invalid(
                    "CONFIG_ARCHIVE_PATH",
                    "설정 폴더의 symlink 또는 경로 탈출을 거부했습니다",
                ));
            }
            if metadata.is_dir() {
                walk(root, &path, result, total)?;
            } else if metadata.is_file() {
                if metadata.len() > MAX_CONFIG_FILE
                    || result.len() >= MAX_CONFIG_FILES
                    || *total + metadata.len() > MAX_CONFIG_TOTAL
                {
                    return Err(invalid(
                        "CONFIG_ARCHIVE_LIMIT",
                        "설정 archive 한도(파일 16MiB/합계128MiB/1024개)를 초과했습니다",
                    ));
                }
                let relative = path
                    .strip_prefix(root)
                    .map_err(|_| ApiError::internal())?
                    .to_str()
                    .ok_or_else(|| {
                        invalid("CONFIG_ARCHIVE_PATH", "설정 파일 이름은 UTF-8이어야 합니다")
                    })?
                    .to_owned();
                valid_relative(&relative)?;
                let bytes = std::fs::read(&path)?;
                if bytes.len() as u64 > MAX_CONFIG_FILE
                    || *total + bytes.len() as u64 > MAX_CONFIG_TOTAL
                {
                    return Err(invalid(
                        "CONFIG_ARCHIVE_LIMIT",
                        "설정 archive 크기 한도를 초과했습니다",
                    ));
                }
                *total += bytes.len() as u64;
                result.insert(relative, bytes);
            } else {
                return Err(invalid(
                    "CONFIG_ARCHIVE_PATH",
                    "일반 설정 파일과 폴더만 보관할 수 있습니다",
                ));
            }
        }
        Ok(())
    }
    walk(&root, &root, &mut result, &mut total)?;
    Ok(result)
}
fn archive_files(db: &Connection) -> ApiResult<BTreeMap<String, Vec<u8>>> {
    if !has_table(db, "backup_config_files")? {
        return Ok(BTreeMap::new());
    }
    let mut statement =
        db.prepare("SELECT path,bytes,digest FROM backup_config_files ORDER BY path")?;
    let mut files = BTreeMap::new();
    let mut total = 0u64;
    for row in statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Vec<u8>>(1)?,
            row.get::<_, String>(2)?,
        ))
    })? {
        let (path, bytes, hash) = row?;
        valid_relative(&path)?;
        total += bytes.len() as u64;
        if bytes.len() as u64 > MAX_CONFIG_FILE
            || total > MAX_CONFIG_TOTAL
            || files.len() >= MAX_CONFIG_FILES
            || digest(&bytes) != hash
        {
            return Err(invalid(
                "CONFIG_ARCHIVE_INTEGRITY",
                "설정 archive의 무결성 또는 크기 한도를 확인하세요",
            ));
        }
        files.insert(path, bytes);
    }
    Ok(files)
}
pub fn backup(path: &Path, output: &Path, config_dir: Option<&Path>) -> ApiResult<Value> {
    if std::fs::symlink_metadata(output).is_ok() {
        return Err(invalid(
            "BACKUP_EXISTS",
            "기존 백업 파일은 덮어쓰지 않습니다",
        ));
    }
    crate::integrity::existing_file(path)?;
    let source = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let probe = inspect_connection(&source)?;
    if !probe.compatible || probe.database_schema_version == 0 {
        return Err(invalid(
            "SCHEMA_VERSION",
            "지원하지 않는 데이터베이스의 backup입니다. 원본을 보존하세요",
        ));
    }
    configuration(&source)?;
    crate::assets::configuration(&source)?;
    crate::integrity::require_valid_documents(&source)?;
    let files = if let Some(directory) = config_dir {
        let root = directory.canonicalize()?;
        let parent = output
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .canonicalize()?;
        if parent.starts_with(root) {
            return Err(invalid(
                "CONFIG_ARCHIVE_PATH",
                "backup 출력은 추가 설정 폴더 밖에 두세요",
            ));
        }
        collect_configuration(directory)?
    } else {
        BTreeMap::new()
    };
    // Reserve before entering cleanup: a failed create_new must never remove a
    // file concurrently created by another operator.
    let reserved = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(output)?;
    let result = (|| -> ApiResult<Value> {
        private_permissions(output, false)?;
        drop(reserved);
        crate::backup_database(&source, output).map_err(|_| ApiError::internal())?;
        private_permissions(output, false)?;
        let archive = Connection::open(output)?;
        archive.execute_batch("CREATE TABLE IF NOT EXISTS backup_config_files(path TEXT PRIMARY KEY,bytes BLOB NOT NULL,digest TEXT NOT NULL); DELETE FROM backup_config_files;")?;
        for (name, bytes) in &files {
            archive.execute(
                "INSERT INTO backup_config_files VALUES(?,?,?)",
                params![name, bytes, digest(bytes)],
            )?;
        }
        archive.execute_batch("PRAGMA journal_mode=DELETE;")?;
        drop(archive);
        std::fs::File::open(output)?.sync_all()?;
        sync_directory(output.parent().unwrap_or_else(|| Path::new(".")))?;
        Ok(
            json!({"ok":true,"backup":output,"backupFormatVersion":2,"schemaVersion":probe.database_schema_version,"configurationIncluded":configuration(&source)?.is_some(),"extraConfigurationFiles":files.len(),"includes":["documents","history","accounts","permissions","assets","plugins","sessions","identity-settings","personal-cli-token-metadata","operator-settings","private-server-configuration","snapshot-generations","snapshot-assets","review-authors","restore-receipts"]}),
        )
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(output);
    }
    result
}
pub fn restore(input: &Path, data_dir: &Path) -> ApiResult<Value> {
    let output = data_dir.join("workanything.db");
    if std::fs::symlink_metadata(&output).is_ok() {
        return Err(invalid(
            "RESTORE_EXISTS",
            "복원은 데이터베이스가 없는 새 데이터 디렉터리에서만 가능합니다",
        ));
    }
    crate::integrity::existing_file(input)?;
    let source = Connection::open_with_flags(input, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    crate::integrity::sqlite_check(&source, true)?;
    let probe = inspect_connection(&source)?;
    if !probe.compatible || probe.database_schema_version == 0 {
        return Err(invalid(
            "SCHEMA_VERSION",
            "지원하지 않는 backup schema입니다. 원본을 보존하세요",
        ));
    }
    configuration(&source)?;
    crate::assets::configuration(&source)?;
    crate::integrity::require_valid_documents(&source)?;
    let files = archive_files(&source)?;
    let temporary = data_dir.join(format!(".restore-{}.db", store::id()));
    let result = (|| -> ApiResult<Value> {
        source.backup(rusqlite::DatabaseName::Main, &temporary, None)?;
        private_permissions(&temporary, false)?;
        {
            let restored = Store::open(&temporary)?;
            if let Some(mut config) = configuration(&restored.db)? {
                config.restored_from = Some(config.host.clone());
                config.host.workspace_root = None;
                restored.db.execute(
                    "UPDATE server_private_config SET value=? WHERE key='effective'",
                    [serde_json::to_string(&config).map_err(|_| ApiError::internal())?],
                )?;
            }
            restored
                .db
                .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        }
        std::fs::File::open(&temporary)?.sync_all()?;
        // The temporary file is on the same filesystem. hard_link atomically refuses
        // an existing destination, including a dangling symlink, then remove our alias.
        std::fs::hard_link(&temporary, &output)?;
        let _ = std::fs::remove_file(&temporary);
        sync_directory(data_dir)?;
        Ok(
            json!({"ok":true,"restored":output,"schemaVersion":DATABASE_SCHEMA,"sourceSchemaVersion":probe.database_schema_version,"configurationRestored":configuration(&source)?.is_some(),"extraConfigurationFiles":files.len(),"workspaceRootAutomaticallyActivated":false}),
        )
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
        let _ = std::fs::remove_file(temporary.with_extension("db-wal"));
        let _ = std::fs::remove_file(temporary.with_extension("db-shm"));
    }
    result
}

fn sync_directory(path: &Path) -> ApiResult<()> {
    #[cfg(unix)]
    std::fs::File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}
pub fn export_configuration(db: &Connection, output: &Path) -> ApiResult<Value> {
    if std::fs::symlink_metadata(output).is_ok() {
        return Err(invalid(
            "CONFIG_EXPORT_EXISTS",
            "기존 설정 대상은 덮어쓰지 않습니다",
        ));
    }
    let files = archive_files(db)?;
    // Reserve a new directory atomically. On I/O failure retain that new partial
    // directory for operator diagnosis; never delete an existing user's directory.
    let result = (|| -> ApiResult<Value> {
        std::fs::create_dir(output)?;
        private_permissions(output, true)?;
        for (name, bytes) in &files {
            let file = output.join(name);
            let directory = file.parent().ok_or_else(ApiError::internal)?;
            std::fs::create_dir_all(directory)?;
            let mut current = directory;
            while current.starts_with(output) {
                private_permissions(current, true)?;
                if current == output {
                    break;
                }
                current = current.parent().ok_or_else(ApiError::internal)?;
            }
            let mut handle = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&file)?;
            private_permissions(&file, false)?;
            handle.write_all(bytes)?;
            handle.sync_all()?;
        }
        Ok(json!({"ok":true,"exportedConfigurationFiles":files.len(),"directory":output}))
    })();
    result
}

#[cfg(test)]
#[path = "operations_tests.rs"]
mod tests;
