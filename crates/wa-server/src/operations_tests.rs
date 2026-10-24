use super::*;
use wa_core::Command;

struct Fixture {
    root: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("wa-operations-{}", store::id()));
        std::fs::create_dir(&root).unwrap();
        private_permissions(&root, true).unwrap();
        Self { root }
    }
    fn database(&self) -> PathBuf {
        self.root.join("workanything.db")
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
fn account(store: &mut Store) -> (String, String, String) {
    let auth = store
        .register("operator@example.test", "Operator", "fixture-password-12")
        .unwrap();
    let user = auth["user"]["id"].as_str().unwrap().to_owned();
    let project = store.create_project(&user, "Durable project").unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let canvas = store
        .create_canvas(&user, &project, "Durable canvas")
        .unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    (user, project, canvas)
}
fn legacy(store: &Store) {
    store.db.execute_batch("DROP TABLE operator_settings; DROP TABLE server_private_config; DROP TABLE schema_migrations; PRAGMA user_version=1; PRAGMA application_id=0; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;").unwrap();
}

#[test]
fn legacy_upgrade_is_atomic_and_preserves_documents_and_a_preupgrade_archive() {
    let fixture = Fixture::new();
    let mut store = Store::open(&fixture.database()).unwrap();
    let (user, _, canvas) = account(&mut store);
    let before = store.canvas(&user, &canvas).unwrap();
    legacy(&store);
    drop(store);
    let upgraded = Store::open(&fixture.database()).unwrap();
    assert_eq!(
        inspect(&fixture.database())
            .unwrap()
            .database_schema_version,
        2
    );
    assert_eq!(upgraded.canvas(&user, &canvas).unwrap(), before);
    assert_eq!(upgraded.canvas(&user, &canvas).unwrap()["schemaVersion"], 1);
    assert_eq!(history_limit(&upgraded.db).unwrap(), 100);
    let archives = std::fs::read_dir(fixture.root.join("upgrade-backups"))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(archives.len(), 1);
    let old =
        Connection::open_with_flags(archives[0].path(), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    assert_eq!(
        old.query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .unwrap(),
        1
    );
    assert_eq!(
        old.query_row("SELECT count(*) FROM canvases", [], |row| row
            .get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[test]
fn failed_legacy_extension_migration_rolls_back_all_new_tables_and_version() {
    let fixture = Fixture::new();
    let mut store = Store::open(&fixture.database()).unwrap();
    let (user, _, canvas) = account(&mut store);
    let before = store.canvas(&user, &canvas).unwrap();
    // Fault injection in a legacy row exercises the real plugin initializer inside the migration.
    store
        .db
        .execute(
            "INSERT INTO plugins VALUES('broken',?,?)",
            params![
                json!({"id":"broken","version":"1.0.0","fields":[{}]}).to_string(),
                user
            ],
        )
        .unwrap();
    legacy(&store);
    drop(store);
    assert!(Store::open(&fixture.database()).is_err());
    let original = Connection::open(fixture.database()).unwrap();
    assert_eq!(
        original
            .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .unwrap(),
        1
    );
    assert!(!has_table(&original, "operator_settings").unwrap());
    assert_eq!(
        original
            .query_row(
                "SELECT revision FROM canvases WHERE id=?",
                [&canvas],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
        before["revision"].as_str().unwrap()
    );
    assert_eq!(
        original
            .query_row("SELECT count(*) FROM plugins", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
    original
        .execute("DELETE FROM plugins WHERE id='broken'", [])
        .unwrap();
    drop(original);
    assert_eq!(
        Store::open(&fixture.database())
            .unwrap()
            .canvas(&user, &canvas)
            .unwrap(),
        before
    );
}

#[test]
fn future_schema_and_foreign_database_are_rejected_before_writes() {
    let fixture = Fixture::new();
    let mut store = Store::open(&fixture.database()).unwrap();
    account(&mut store);
    store
        .db
        .execute_batch(
            "PRAGMA user_version=999; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;",
        )
        .unwrap();
    drop(store);
    let before = std::fs::read(fixture.database()).unwrap();
    assert!(!inspect(&fixture.database()).unwrap().compatible);
    assert!(Store::open(&fixture.database()).is_err());
    assert_eq!(std::fs::read(fixture.database()).unwrap(), before);
    let foreign = fixture.root.join("foreign.db");
    let db = Connection::open(&foreign).unwrap();
    db.execute_batch(
        "CREATE TABLE unrelated(value TEXT); INSERT INTO unrelated VALUES('original');",
    )
    .unwrap();
    drop(db);
    let before = std::fs::read(&foreign).unwrap();
    assert!(Store::open(&foreign).is_err());
    assert_eq!(std::fs::read(&foreign).unwrap(), before);
}

#[test]
fn retention_keeps_current_crdt_deduplication_and_rolls_back_rejected_pruning() {
    let fixture = Fixture::new();
    let mut store = Store::open(&fixture.database()).unwrap();
    let (user, _, canvas) = account(&mut store);
    let first:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"first","operations":[{"type":"create","object":{"id":"note","kind":"sticky","text":"기준","x":0,"y":0,"width":100,"height":100}}]})).unwrap();
    let first_value = serde_json::to_value(&first).unwrap();
    let applied = store
        .apply(
            &user,
            &canvas,
            store::ApplyRequest {
                key: "first",
                payload: &first_value,
                expected: None,
                command: Some(&first),
                update: None,
            },
        )
        .unwrap()
        .0;
    let offline = base64::Engine::decode(
        &base64::engine::general_purpose::STANDARD,
        store.canvas(&user, &canvas).unwrap()["state"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    for index in 1..10 {
        let command:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":format!("change-{index}"),"operations":[{"type":"patch","id":"note","changes":{"x":index}}]})).unwrap();
        let value = serde_json::to_value(&command).unwrap();
        store
            .apply(
                &user,
                &canvas,
                store::ApplyRequest {
                    key: &command.idempotency_key,
                    payload: &value,
                    expected: None,
                    command: Some(&command),
                    update: None,
                },
            )
            .unwrap();
    }
    let before = store.canvas(&user, &canvas).unwrap();
    assert_eq!(set_history_limit(&store.db, 3, &user).unwrap(), 7);
    assert_eq!(store.canvas(&user, &canvas).unwrap(), before);
    let replay = store
        .apply(
            &user,
            &canvas,
            store::ApplyRequest {
                key: "first",
                payload: &first_value,
                expected: None,
                command: Some(&first),
                update: None,
            },
        )
        .unwrap();
    assert!(replay.1.is_none());
    assert_eq!(replay.0["revision"], applied["revision"]);
    assert_eq!(
        store.history(&user, &canvas).unwrap()["history"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    store.db.execute_batch("CREATE TRIGGER reject_pruning BEFORE DELETE ON history BEGIN SELECT RAISE(ABORT,'injected prune failure'); END;").unwrap();
    assert!(set_history_limit(&store.db, 1, &user).is_err());
    assert_eq!(history_limit(&store.db).unwrap(), 3);
    store
        .db
        .execute_batch("DROP TRIGGER reject_pruning;")
        .unwrap();
    let command:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"offline","operations":[{"type":"textInsert","id":"note","index":0,"text":"이전 오프라인 "}]})).unwrap();
    let (_, update, _) = wa_core::command(&offline, &command).unwrap();
    let payload = json!({"offline":true});
    store
        .apply(
            &user,
            &canvas,
            store::ApplyRequest {
                key: "offline",
                payload: &payload,
                expected: None,
                command: None,
                update: Some(&update),
            },
        )
        .unwrap();
    let after = store.canvas(&user, &canvas).unwrap();
    assert_eq!(after["objects"][0]["x"].as_f64(), Some(9.0));
    assert!(after["objects"][0]["text"]
        .as_str()
        .unwrap()
        .starts_with("이전 오프라인"));
}

#[test]
fn configuration_archive_restores_private_settings_and_exports_without_overwrite() {
    let fixture = Fixture::new();
    let mut store = Store::open(&fixture.database()).unwrap();
    account(&mut store);
    let identity=identity::Identity::from_private(&json!({"issuer":"https://identity.example.test/realm","clientId":"workanything","clientSecret":"fixture-private-secret","publicUrl":"https://canvas.example.test","redirectUrl":"https://canvas.example.test/api/identity/oidc/callback","publicSignup":false})).unwrap();
    save_configuration(
        &store.db,
        &identity,
        HostSettings {
            bind: "127.0.0.1:4780".into(),
            web_dir: "/original/web".into(),
            workspace_root: Some("/original/workspace".into()),
        },
    )
    .unwrap();
    let config = fixture.root.join("operator-config");
    std::fs::create_dir(&config).unwrap();
    std::fs::write(
        config.join("Caddyfile"),
        "canvas.example.test { tls internal }",
    )
    .unwrap();
    std::fs::write(config.join("private.env"), "EXAMPLE_PRIVATE=fixture-value").unwrap();
    let archive = fixture.root.join("backup.db");
    assert_eq!(
        backup(&fixture.database(), &archive, Some(&config)).unwrap()["extraConfigurationFiles"],
        2
    );
    let original = std::fs::read(&archive).unwrap();
    assert!(backup(&fixture.database(), &archive, None).is_err());
    assert_eq!(std::fs::read(&archive).unwrap(), original);
    let destination = fixture.root.join("restored");
    std::fs::create_dir(&destination).unwrap();
    restore(&archive, &destination).unwrap();
    let restored = Store::open(&destination.join("workanything.db")).unwrap();
    let cfg = configuration(&restored.db).unwrap().unwrap();
    assert_eq!(cfg.identity["clientSecret"], "fixture-private-secret");
    assert!(cfg.host.workspace_root.is_none());
    assert!(cfg.restored_from.unwrap().workspace_root.is_some());
    assert!(!status(&restored.db)
        .unwrap()
        .to_string()
        .contains("fixture-private-secret"));
    let exported = fixture.root.join("exported");
    export_configuration(&restored.db, &exported).unwrap();
    assert_eq!(
        std::fs::read(exported.join("private.env")).unwrap(),
        b"EXAMPLE_PRIVATE=fixture-value"
    );
    assert!(export_configuration(&restored.db, &exported).is_err());
    assert_eq!(
        std::fs::read(exported.join("private.env")).unwrap(),
        b"EXAMPLE_PRIVATE=fixture-value"
    );
    assert!(restore(&archive, &destination).is_err());
}

#[test]
fn configuration_archive_rejects_symlinks_traversal_and_existing_targets() {
    let fixture = Fixture::new();
    let mut store = Store::open(&fixture.database()).unwrap();
    account(&mut store);
    let config = fixture.root.join("config");
    std::fs::create_dir(&config).unwrap();
    std::fs::write(config.join("Caddyfile"), "tls internal").unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(fixture.root.join("outside"), config.join("escape")).unwrap();
        assert!(backup(
            &fixture.database(),
            &fixture.root.join("rejected.db"),
            Some(&config)
        )
        .is_err());
        assert!(!fixture.root.join("rejected.db").exists());
        std::fs::remove_file(config.join("escape")).unwrap();
    }
    let archive = fixture.root.join("backup.db");
    backup(&fixture.database(), &archive, Some(&config)).unwrap();
    let original = std::fs::read(&archive).unwrap();
    assert!(backup(&fixture.database(), &archive, None).is_err());
    assert_eq!(std::fs::read(&archive).unwrap(), original);
    #[cfg(unix)]
    {
        let dangling = fixture.root.join("dangling.db");
        std::os::unix::fs::symlink(fixture.root.join("absent"), &dangling).unwrap();
        assert!(backup(&fixture.database(), &dangling, None).is_err());
        assert!(std::fs::symlink_metadata(&dangling)
            .unwrap()
            .file_type()
            .is_symlink());
    }
    let poisoned = Connection::open(&archive).unwrap();
    poisoned
        .execute(
            "INSERT INTO backup_config_files VALUES('../escape',?,?)",
            params![b"outside", digest(b"outside")],
        )
        .unwrap();
    drop(poisoned);
    let destination = fixture.root.join("destination");
    std::fs::create_dir(&destination).unwrap();
    assert!(restore(&archive, &destination).is_err());
    assert!(!destination.join("workanything.db").exists());
    assert!(!fixture.root.join("escape").exists());
}

#[tokio::test]
async fn storage_policy_http_requires_global_admin_and_never_exposes_private_configuration() {
    use axum::{
        body::{to_bytes, Body},
        http::{header, Request},
    };
    use tower::ServiceExt;
    let fixture = Fixture::new();
    let store = Store::open(&fixture.database()).unwrap();
    let operator = store
        .register("operator@example.test", "Operator", "fixture-password-12")
        .unwrap();
    let member = store
        .register("member@example.test", "Member", "fixture-password-12")
        .unwrap();
    identity::grant_admin(&store.db, "operator@example.test").unwrap();
    let configuration = identity::Identity::from_private(&json!({"issuer":"https://id.example.test/realm","clientId":"fixture","clientSecret":"not-public-private-config","publicUrl":"https://board.example.test","redirectUrl":"https://board.example.test/api/identity/oidc/callback","publicSignup":false})).unwrap();
    save_configuration(
        &store.db,
        &configuration,
        HostSettings {
            bind: "127.0.0.1:4780".into(),
            web_dir: "web".into(),
            workspace_root: None,
        },
    )
    .unwrap();
    let (events, _) = broadcast::channel(16);
    let app = App {
        device: None,
        assets: crate::assets::Storage::sqlite(),
        store: Arc::new(Mutex::new(store)),
        events,
        connections: Arc::new(AtomicUsize::new(0)),
        runtime: runtime::Runtime::new(None).unwrap(),
        identity: Arc::new(configuration),
    };
    for (token, expected) in [
        (None, StatusCode::UNAUTHORIZED),
        (member["token"].as_str(), StatusCode::FORBIDDEN),
        (operator["token"].as_str(), StatusCode::OK),
    ] {
        let mut builder = Request::builder()
            .method("PUT")
            .uri("/admin/storage")
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let response = router()
            .with_state(app.clone())
            .oneshot(
                builder
                    .body(Body::from(json!({"historyVersions":7}).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), expected);
        let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("not-public-private-config"));
    }
    assert_eq!(history_limit(&app.store.lock().unwrap().db).unwrap(), 7);
    let response = router()
        .with_state(app)
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/admin/storage")
                .header(header::CONTENT_TYPE, "application/json")
                .header(
                    header::AUTHORIZATION,
                    format!("Bearer {}", operator["token"].as_str().unwrap()),
                )
                .body(Body::from(json!({"historyVersions":0}).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
}
