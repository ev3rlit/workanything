//! Read-only diagnosis and stored-state validation. Never repairs, resets or deletes source data.
use crate::*;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use std::path::{Path, PathBuf};

pub fn sqlite_error(error: &rusqlite::Error) -> Option<ApiError> {
    if matches!(error,rusqlite::Error::SqliteFailure(failure,_) if matches!(failure.code,rusqlite::ErrorCode::DatabaseCorrupt|rusqlite::ErrorCode::NotADatabase))
    {
        Some(ApiError{status:StatusCode::INTERNAL_SERVER_ERROR,code:"DATABASE_CORRUPT".into(),message:"SQLite 저장 원본을 읽을 수 없습니다. 원본 DB와 WAL을 보존하고 서버를 정지한 뒤 diagnose와 별도 백업 사본을 확인하세요. 자동 초기화하지 않습니다".into()})
    } else {
        None
    }
}
fn document_error() -> ApiError {
    ApiError{status:StatusCode::INTERNAL_SERVER_ERROR,code:"DOCUMENT_CORRUPT".into(),message:"저장된 CRDT 문서를 해석할 수 없습니다. 원본을 보존했으며 변경하지 않았습니다. 운영자가 diagnose로 손상 위치를 확인하고 검증된 백업을 새 디렉터리에 복원하세요".into()}
}
pub fn existing_file(path: &Path) -> ApiResult<()> {
    if std::fs::metadata(path)?.len() == 0 {
        return Err(ApiError{status:StatusCode::INTERNAL_SERVER_ERROR,code:"DATABASE_CORRUPT".into(),message:"기존 데이터베이스가0byte입니다. 잘린 원본일 수 있어 자동 초기화하지 않습니다. 원본을 보존하고 새 데이터 디렉터리 또는 검증된 백업을 사용하세요".into()});
    }
    Ok(())
}
pub fn persisted_objects(bytes: &[u8]) -> ApiResult<Vec<wa_core::Object>> {
    if bytes.is_empty() {
        return Err(document_error());
    }
    std::panic::catch_unwind(|| wa_core::load(bytes).and_then(|doc| wa_core::objects(&doc)))
        .ok()
        .and_then(Result::ok)
        .ok_or_else(document_error)
}
fn valid_state(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    std::panic::catch_unwind(|| wa_core::load(bytes).and_then(|doc| wa_core::validate(&doc)))
        .is_ok_and(|value| value.is_ok())
}
pub fn sqlite_check(db: &Connection, full: bool) -> ApiResult<()> {
    let answer: String = db.query_row(
        if full {
            "PRAGMA integrity_check(1)"
        } else {
            "PRAGMA quick_check(1)"
        },
        [],
        |row| row.get(0),
    )?;
    if answer != "ok" {
        return Err(ApiError{status:StatusCode::INTERNAL_SERVER_ERROR,code:"DATABASE_CORRUPT".into(),message:"SQLite 무결성 검사에 실패했습니다. 원본을 수정하지 말고 DB·WAL과 백업 사본을 보존하세요".into()});
    }
    Ok(())
}
fn has_table(db: &Connection, name: &str) -> ApiResult<bool> {
    Ok(db
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
            [name],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false))
}
pub fn documents(db: &Connection) -> ApiResult<Value> {
    let mut issues = Vec::new();
    let mut checked = 0usize;
    let mut damaged = 0usize;
    for (table, sql) in [
        ("canvases", "SELECT id,state FROM canvases"),
        (
            "personal_documents",
            "SELECT id,state FROM personal_documents",
        ),
        (
            "history",
            "SELECT canvas_id || ':' || revision,state FROM history",
        ),
        (
            "snapshot_versions",
            "SELECT snapshot_id || ':' || generation,state FROM snapshot_versions",
        ),
    ] {
        if !has_table(db, table)? {
            continue;
        }
        let mut statement = db.prepare(sql)?;
        for row in statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
        })? {
            let (id, bytes) = row?;
            checked += 1;
            if !valid_state(&bytes) {
                damaged += 1;
                if issues.len() < 100 {
                    issues.push(json!({"table":table,"record":id,"code":"DOCUMENT_CORRUPT","bytes":bytes.len(),"sha256":store::digest(&bytes)}));
                }
            }
        }
    }
    Ok(
        json!({"checkedStates":checked,"damagedStates":damaged,"issues":issues,"issuesTruncated":damaged>100}),
    )
}
pub fn require_valid_documents(db: &Connection) -> ApiResult<()> {
    sqlite_check(db, true)?;
    let report = documents(db)?;
    if report["damagedStates"] != 0 {
        return Err(document_error());
    }
    Ok(())
}
fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    name.into()
}
pub fn diagnose(path: &Path) -> ApiResult<Value> {
    if !path.is_file() {
        return Err(ApiError::bad(
            "DATABASE_MISSING",
            "진단할 기존 데이터베이스가 없습니다. 원본을 새로 만들지 않았습니다",
        ));
    }
    existing_file(path)?;
    // Read authoritative DB+WAL into a private copy. SQLite can create its own SHM there,
    // without changing source read-marks or treating a live WAL as an immutable main file.
    let directory = tempfile::Builder::new().prefix("wa-diagnose-").tempdir()?;
    let copy = directory.path().join("workanything.db");
    std::fs::copy(path, &copy)?;
    let wal = sidecar(path, "-wal");
    if wal.is_file() {
        std::fs::copy(wal, sidecar(&copy, "-wal"))?;
    }
    let db = Connection::open_with_flags(copy, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    sqlite_check(&db, true)?;
    let probe = operations::inspect_connection(&db)?;
    if !probe.compatible || probe.database_schema_version == 0 {
        return Err(ApiError::bad(
            "SCHEMA_VERSION",
            "새 schema는 현재 진단기로 해석하지 않습니다. 원본을 보존하고 지원 버전을 사용하세요",
        ));
    }
    let states = documents(&db)?;
    let ok = states["damagedStates"] == 0;
    Ok(
        json!({"ok":ok,"schemaVersion":1,"code":if ok{"INTEGRITY_OK"}else{"DOCUMENT_CORRUPT"},"readOnlySource":true,"sqlite":"ok","database":probe,"documents":states,"repairAttempted":false,"recovery":"원본 DB·WAL과 이 진단을 보존하세요. 검증된 백업을 새 디렉터리에 복원하고 확인하기 전 원본을 교체하지 마세요"}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn personal_corrupt_state_is_reported_and_rejected_without_repair() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(&directory.path().join("owner.db")).unwrap();
        let workspace =
            crate::personal_owner::execute(&store.db, "ensurePersonalWorkspace", &Value::Null)
                .unwrap();
        let canvas = workspace["lastCanvasId"].as_str().unwrap();
        crate::personal_owner::execute(&store.db,"command",&json!({"id":canvas,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"personal-integrity","operations":[{"type":"create","object":{"id":"note","kind":"sticky","x":0,"y":0,"width":100,"height":100,"text":"보존"}}]}})).unwrap();
        require_valid_documents(&store.db).unwrap();
        let broken = b"invalid-personal-crdt";
        store
            .db
            .execute(
                "UPDATE personal_documents SET state=? WHERE id=?",
                rusqlite::params![broken.as_slice(), canvas],
            )
            .unwrap();
        assert!(require_valid_documents(&store.db).is_err());
        let report = documents(&store.db).unwrap();
        assert_eq!(report["damagedStates"], 1);
        assert_eq!(report["issues"][0]["table"], "personal_documents");
        assert_eq!(
            store
                .db
                .query_row(
                    "SELECT state FROM personal_documents WHERE id=?",
                    [canvas],
                    |row| row.get::<_, Vec<u8>>(0)
                )
                .unwrap(),
            broken
        );
    }
    fn fixture() -> (tempfile::TempDir, Store, String, String) {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::open(&root.path().join("workanything.db")).unwrap();
        let auth = s
            .register("receipt@example.test", "Receipt", "fixture-password-12")
            .unwrap();
        let user = auth["user"]["id"].as_str().unwrap().to_owned();
        let project = s.create_project(&user, "Fixture").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let canvas = s.create_canvas(&user, &project, "Original").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        (root, s, user, canvas)
    }
    fn apply(s: &mut Store, user: &str, canvas: &str, payload: &Value) -> ApiResult<Value> {
        let command: wa_core::Command = serde_json::from_value(payload.clone()).unwrap();
        s.apply(
            user,
            canvas,
            store::ApplyRequest {
                key: &command.idempotency_key,
                payload,
                expected: command.expected_revision.as_deref(),
                command: Some(&command),
                update: None,
            },
        )
        .map(|result| result.0)
    }
    fn create() -> Value {
        json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"first","expectedRevision":null,"operations":[{"type":"create","object":{"id":"a","kind":"sticky","title":"원본","text":"공동🙂","x":0,"y":0,"width":200,"height":100}}]})
    }
    #[test]
    fn commit_receipt_keeps_all_three_boundaries_and_old_revision_after_later_edit() {
        let (_root, mut s, user, canvas) = fixture();
        let first = apply(&mut s, &user, &canvas, &create()).unwrap();
        assert_eq!(first["storage"]["server"]["status"], "committed");
        assert_eq!(first["storage"]["server"]["revision"], first["revision"]);
        assert_eq!(first["storage"]["device"]["status"], "not-observed");
        assert_eq!(first["storage"]["peerDisplay"]["status"], "not-observed");
        assert_eq!(first["storage"]["peerDisplay"]["waited"], false);
        apply(&mut s,&user,&canvas,&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"second","operations":[{"type":"patch","id":"a","changes":{"x":150}}]})).unwrap();
        let replay = apply(&mut s, &user, &canvas, &create()).unwrap();
        assert_eq!(first["storage"], replay["storage"]);
        assert_eq!(replay["replayed"], true);
        assert_eq!(s.canvas(&user, &canvas).unwrap()["objects"][0]["x"], 150.0);
        // Receipts written by a previous binary gain the same deterministic additive metadata.
        let mut old = first.clone();
        old.as_object_mut().unwrap().remove("storage");
        s.db.execute(
            "UPDATE requests SET result=? WHERE key='first'",
            [old.to_string()],
        )
        .unwrap();
        assert_eq!(
            apply(&mut s, &user, &canvas, &create()).unwrap()["storage"],
            first["storage"]
        );
    }
    #[test]
    fn fresh_database_and_committed_wal_diagnose_without_changing_source_files() {
        let (root, mut s, user, canvas) = fixture();
        apply(&mut s, &user, &canvas, &create()).unwrap();
        let path = root.path().join("workanything.db");
        let files = [path.clone(), sidecar(&path, "-wal"), sidecar(&path, "-shm")];
        let before: Vec<_> = files.iter().map(|path| std::fs::read(path).ok()).collect();
        let report = diagnose(&path).unwrap();
        assert_eq!(report["ok"], true);
        assert!(report["documents"]["checkedStates"].as_u64().unwrap() >= 2);
        assert_eq!(
            before,
            files
                .iter()
                .map(|path| std::fs::read(path).ok())
                .collect::<Vec<_>>()
        );
    }
    #[test]
    fn existing_truncated_and_non_sqlite_sources_are_not_reinitialized() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("workanything.db");
        for source in [Vec::new(), b"unrecoverable SQLite fixture".to_vec()] {
            std::fs::write(&path, &source).unwrap();
            assert_eq!(Store::open(&path).err().unwrap().code, "DATABASE_CORRUPT");
            assert_eq!(std::fs::read(&path).unwrap(), source);
            assert_eq!(diagnose(&path).unwrap_err().code, "DATABASE_CORRUPT");
            assert_eq!(std::fs::read(&path).unwrap(), source);
        }
    }
    #[test]
    fn stored_zero_byte_crdt_is_not_mistaken_for_a_fresh_encoded_empty_canvas() {
        let (root, s, user, canvas) = fixture();
        assert!(s.canvas(&user, &canvas).unwrap()["objects"]
            .as_array()
            .unwrap()
            .is_empty());
        s.db.execute(
            "UPDATE canvases SET state=? WHERE id=?",
            rusqlite::params![Vec::<u8>::new(), canvas],
        )
        .unwrap();
        assert_eq!(
            s.canvas(&user, &canvas).unwrap_err().code,
            "DOCUMENT_CORRUPT"
        );
        assert_eq!(
            diagnose(&root.path().join("workanything.db")).unwrap()["documents"]["damagedStates"],
            1
        );
        assert_eq!(
            s.db.query_row(
                "SELECT length(state) FROM canvases WHERE id=?",
                [&canvas],
                |row| row.get::<_, u32>(0)
            )
            .unwrap(),
            0
        );
    }
    #[test]
    fn corrupt_stored_crdt_rejects_reads_mutations_backup_restore_and_preserves_original() {
        let (root, mut s, user, canvas) = fixture();
        apply(&mut s, &user, &canvas, &create()).unwrap();
        let invalid = vec![255u8; 32];
        s.db.execute(
            "UPDATE canvases SET state=? WHERE id=?",
            rusqlite::params![invalid, canvas],
        )
        .unwrap();
        let revision: String =
            s.db.query_row(
                "SELECT revision FROM canvases WHERE id=?",
                [&canvas],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            s.canvas(&user, &canvas).unwrap_err().code,
            "DOCUMENT_CORRUPT"
        );
        let request = json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"reject","operations":[{"type":"patch","id":"a","changes":{"x":10}}]});
        assert_eq!(
            apply(&mut s, &user, &canvas, &request).unwrap_err().code,
            "DOCUMENT_CORRUPT"
        );
        let stored: (Vec<u8>, String) =
            s.db.query_row(
                "SELECT state,revision FROM canvases WHERE id=?",
                [&canvas],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(stored, (invalid, revision));
        s.db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);PRAGMA journal_mode=DELETE;")
            .unwrap();
        drop(s);
        let source = root.path().join("workanything.db");
        let bytes = std::fs::read(&source).unwrap();
        assert_eq!(diagnose(&source).unwrap()["documents"]["damagedStates"], 1);
        let output = root.path().join("rejected.db");
        assert_eq!(
            operations::backup(&source, &output, None).unwrap_err().code,
            "DOCUMENT_CORRUPT"
        );
        assert!(!output.exists());
        let target = root.path().join("fresh-target");
        std::fs::create_dir(&target).unwrap();
        assert_eq!(
            operations::restore(&source, &target).unwrap_err().code,
            "DOCUMENT_CORRUPT"
        );
        assert!(!target.join("workanything.db").exists());
        assert_eq!(std::fs::read(source).unwrap(), bytes);
    }
}
