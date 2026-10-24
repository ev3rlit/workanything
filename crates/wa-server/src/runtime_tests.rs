use super::*;
use axum::{
    body::{to_bytes, Body},
    http::Request,
};
use tower::ServiceExt;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn native_file_write_follows_current_document_role_without_widening_owner_reads() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let fixture = Fixture::new();
    let source = fixture.app.clone();
    let counter = Arc::new(AtomicUsize::new(usize::MAX));
    let gate = counter.clone();
    let project = fixture.project.clone();
    let owner = fixture.admin.clone();
    let editor_id = fixture.editor_id.clone();
    // Both role transitions use normal Store membership rules, with a second
    // administrator retained. The gate injects revocation between two HTTP checks.
    {
        let store = fixture.app.store.lock().unwrap();
        let admin_id = store.authenticate(&fixture.admin).unwrap();
        store
            .member(&admin_id, &fixture.project, "editor@example.test", "admin")
            .unwrap();
    }
    let authority_router = crate::routes::router(fixture.app.clone(), Path::new("/missing-web"))
        .layer(axum::middleware::from_fn(
            move |request: axum::extract::Request, next: axum::middleware::Next| {
                let source = source.clone();
                let gate = gate.clone();
                let project = project.clone();
                let owner = owner.clone();
                let editor_id = editor_id.clone();
                async move {
                    if request.uri().path() == "/api/projects"
                        && request
                            .headers()
                            .get("authorization")
                            .and_then(|value| value.to_str().ok())
                            == Some(format!("Bearer {owner}").as_str())
                        && gate.load(Ordering::SeqCst) != usize::MAX
                        && gate.fetch_add(1, Ordering::SeqCst) == 1
                    {
                        source
                            .store
                            .lock()
                            .unwrap()
                            .member(&editor_id, &project, "admin@example.test", "viewer")
                            .unwrap();
                    }
                    next.run(request).await
                }
            },
        ));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let authority_task = tokio::spawn(async move {
        axum::serve(listener, authority_router).await.unwrap();
    });
    let key = "native-file-fixture-key-01234567890123456789";
    let key_file = fixture.root.join("native-file.key");
    std::fs::write(&key_file, key).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&key_file, std::fs::Permissions::from_mode(0o600)).unwrap();
    }
    let authority =
        crate::device::Authority::new(&endpoint, &key_file, "native-file-device".into()).unwrap();
    authority.bind_owner(&fixture.admin).await.unwrap();
    let (events, _) = broadcast::channel(16);
    let app = App {
        device: Some(authority),
        assets: crate::assets::Storage::sqlite(),
        identity: Arc::new(crate::identity::Identity::disabled()),
        store: Arc::new(Mutex::new(
            Store::open(&fixture.root.join("native-file-adapter.db")).unwrap(),
        )),
        events,
        connections: Arc::new(AtomicUsize::new(0)),
        runtime: Runtime::new_device(Some(fixture.root.clone())).unwrap(),
    };
    let router = super::router().with_state(app);
    async fn native_call(
        router: &Router,
        canvas: &str,
        token: &str,
        key: &str,
        method: &str,
        suffix: &str,
        body: Option<Value>,
    ) -> (u16, Value) {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(format!("/canvases/{canvas}/runtime/{suffix}"))
                    .header("Authorization", format!("Bearer {token}"))
                    .header("X-WA-Device-Key", key)
                    .header("Content-Type", "application/json")
                    .body(Body::from(
                        body.map(|value| value.to_string()).unwrap_or_default(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status().as_u16();
        let bytes = to_bytes(response.into_body(), 2 * 1024 * 1024)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }
    let call = |method: &'static str, suffix: &'static str, body: Option<Value>| {
        native_call(
            &router,
            &fixture.canvas,
            &fixture.admin,
            key,
            method,
            suffix,
            body,
        )
    };
    let target = fixture.root.join("checked.txt");
    std::fs::write(&target, b"before").unwrap();
    assert_eq!(
        call(
            "POST",
            "workspaces",
            Some(json!({"workspaceId":"repo","path":fixture.root}))
        )
        .await
        .0,
        200
    );
    assert_eq!(
        native_call(
            &router,
            &fixture.canvas,
            &fixture.editor,
            key,
            "GET",
            "workspaces/repo/file?path=checked.txt",
            None
        )
        .await
        .0,
        403
    );
    assert_eq!(
        native_call(
            &router,
            &fixture.canvas,
            &fixture.admin,
            "wrong-key",
            "GET",
            "workspaces/repo/file?path=checked.txt",
            None
        )
        .await
        .0,
        403
    );
    fixture
        .app
        .store
        .lock()
        .unwrap()
        .member(
            &fixture.editor_id,
            &fixture.project,
            "admin@example.test",
            "viewer",
        )
        .unwrap();
    assert_eq!(
        call("GET", "workspaces/repo/file?path=checked.txt", None)
            .await
            .0,
        200
    );
    let body = json!({"path":"checked.txt","content":STANDARD.encode(b"after"),"expectedSha256":crate::store::digest(b"before"),"confirm":true});
    assert_eq!(
        call("PUT", "workspaces/repo/file", Some(body.clone()))
            .await
            .0,
        403
    );
    assert_eq!(std::fs::read(&target).unwrap(), b"before");
    fixture
        .app
        .store
        .lock()
        .unwrap()
        .member(
            &fixture.editor_id,
            &fixture.project,
            "admin@example.test",
            "editor",
        )
        .unwrap();
    counter.store(0, Ordering::SeqCst);
    assert_eq!(call("PUT", "workspaces/repo/file", Some(body)).await.0, 403);
    assert!(counter.load(Ordering::SeqCst) >= 2);
    assert_eq!(std::fs::read(&target).unwrap(), b"before");
    authority_task.abort();
    let _ = authority_task.await;
}

struct Fixture {
    root: PathBuf,
    app: App,
    router: Router,
    canvas: String,
    project: String,
    admin: String,
    editor: String,
    viewer: String,
    editor_id: String,
    viewer_id: String,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("wa-runtime-http-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut store = Store::open(&root.join("accounts.db")).unwrap();
        let admin = store
            .register("admin@example.test", "Admin", "fixture-pass-123")
            .unwrap();
        let editor = store
            .register("editor@example.test", "Editor", "fixture-pass-123")
            .unwrap();
        let viewer = store
            .register("viewer@example.test", "Viewer", "fixture-pass-123")
            .unwrap();
        let admin_id = admin["user"]["id"].as_str().unwrap();
        crate::identity::grant_admin(&store.db, "admin@example.test").unwrap();
        let project = store.create_project(admin_id, "Fixture").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_string();
        store
            .member(admin_id, &project, "editor@example.test", "editor")
            .unwrap();
        store
            .member(admin_id, &project, "viewer@example.test", "viewer")
            .unwrap();
        let canvas = store.create_canvas(admin_id, &project, "Runtime").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_string();
        let database = Connection::open(root.join("sample.db")).unwrap();
        database.execute_batch("CREATE TABLE items(id INTEGER,name TEXT);INSERT INTO items VALUES(1,'가나다'),(2,'banana');").unwrap();
        drop(database);
        let (events, _) = broadcast::channel(16);
        let app = App {
            device: None,
            assets: crate::assets::Storage::sqlite(),
            identity: Arc::new(crate::identity::Identity::disabled()),
            store: Arc::new(Mutex::new(store)),
            events,
            connections: Arc::new(AtomicUsize::new(0)),
            runtime: Runtime::new(Some(root.clone())).unwrap(),
        };
        let router = super::router().with_state(app.clone());
        Self {
            root,
            app,
            router,
            canvas,
            project,
            admin: admin["token"].as_str().unwrap().into(),
            editor: editor["token"].as_str().unwrap().into(),
            viewer: viewer["token"].as_str().unwrap().into(),
            editor_id: editor["user"]["id"].as_str().unwrap().into(),
            viewer_id: viewer["user"]["id"].as_str().unwrap().into(),
        }
    }
    async fn call(
        &self,
        method: &str,
        resource: &str,
        token: &str,
        body: Option<Value>,
    ) -> (u16, Value) {
        let uri = format!("/canvases/{}/runtime/{resource}", self.canvas);
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header("Authorization", format!("Bearer {token}"));
        let bytes = if let Some(body) = body {
            builder = builder.header("Content-Type", "application/json");
            body.to_string()
        } else {
            String::new()
        };
        let response = self
            .router
            .clone()
            .oneshot(builder.body(Body::from(bytes)).unwrap())
            .await
            .unwrap();
        let status = response.status().as_u16();
        let bytes = to_bytes(response.into_body(), 2 * 1024 * 1024)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }
    async fn attach(&self) {
        let (status, result) = self
            .call(
                "POST",
                "workspaces",
                &self.admin,
                Some(json!({"workspaceId":"fixture","path":"."})),
            )
            .await;
        assert_eq!(status, 200, "{result}");
        assert!(!result.to_string().contains(self.root.to_str().unwrap()));
    }
    fn revoke(&self, email: &str) {
        let store = self.app.store.lock().unwrap();
        let user = store.authenticate(&self.admin).unwrap();
        store.member(&user, &self.project, email, "none").unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        for terminal in self.app.runtime.terminals.lock().unwrap().values() {
            terminal.stop();
        }
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[tokio::test]
async fn file_binding_rejects_rebound_checkout_with_identical_git_head_and_bytes() {
    let fixture = Fixture::new();
    let a = fixture.root.join("checkout-a");
    let b = fixture.root.join("checkout-b");
    std::fs::create_dir_all(&a).unwrap();
    std::fs::write(a.join("same.txt"), b"unchanged source\r\n").unwrap();
    let git = |root: &Path, args: &[&str]| {
        let output = Command::new("git")
            .args(args)
            .current_dir(root)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    };
    git(&a, &["init", "-b", "main"]);
    git(&a, &["add", "same.txt"]);
    git(
        &a,
        &[
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit",
            "-m",
            "isolated fixture",
        ],
    );
    git(
        &fixture.root,
        &["clone", "--local", a.to_str().unwrap(), b.to_str().unwrap()],
    );
    assert_eq!(
        git(&a, &["rev-parse", "HEAD"]),
        git(&b, &["rev-parse", "HEAD"])
    );
    let attach = |path: PathBuf| {
        fixture.call(
            "POST",
            "workspaces",
            &fixture.admin,
            Some(json!({"workspaceId":"same-alias","path":path})),
        )
    };
    assert_eq!(attach(a.clone()).await.0, 200);
    let (status, read) = fixture
        .call(
            "GET",
            "workspaces/same-alias/file?path=same.txt",
            &fixture.admin,
            None,
        )
        .await;
    assert_eq!(status, 200);
    let old_binding = read["bindingId"].as_str().unwrap();
    assert_eq!(old_binding.len(), 64);
    assert!(!read.to_string().contains(fixture.root.to_str().unwrap()));
    assert_eq!(attach(b.clone()).await.0, 200);
    let (status, body) = fixture.call("PUT", "workspaces/same-alias/file", &fixture.admin, Some(json!({"path":"same.txt","content":STANDARD.encode(b"reviewed replacement"),"expectedSha256":read["sha256"],"expectedBindingId":old_binding,"confirm":true}))).await;
    assert_eq!(status, 409, "{body}");
    assert_eq!(body["code"], "WORKSPACE_CHANGED");
    let (status, _) = fixture
        .call(
            "GET",
            &format!("workspaces/same-alias/file?path=same.txt&expectedBindingId={old_binding}"),
            &fixture.admin,
            None,
        )
        .await;
    assert_eq!(status, 409);
    for root in [&a, &b] {
        assert_eq!(
            std::fs::read(root.join("same.txt")).unwrap(),
            b"unchanged source\r\n"
        );
    }
    // Legacy clients remain compatible and still use their old per-file SHA CAS.
    let (status, _) = fixture.call("PUT", "workspaces/same-alias/file", &fixture.admin, Some(json!({"path":"legacy-new.txt","content":STANDARD.encode(b"legacy compatible"),"confirm":true}))).await;
    assert_eq!(status, 200);
    assert!(!a.join("legacy-new.txt").exists());
    assert_eq!(
        std::fs::read(b.join("legacy-new.txt")).unwrap(),
        b"legacy compatible"
    );
}

#[tokio::test]
#[cfg(unix)]
async fn terminal_acl_transfer_revocation_and_runtime_state_are_separate_from_document() {
    let fixture = Fixture::new();
    let before = {
        let store = fixture.app.store.lock().unwrap();
        store
            .canvas(
                &store.authenticate(&fixture.admin).unwrap(),
                &fixture.canvas,
            )
            .unwrap()
    };
    let (status, _) = fixture
        .call(
            "POST",
            "workspaces",
            &fixture.viewer,
            Some(json!({"workspaceId":"forbidden","path":"."})),
        )
        .await;
    assert_eq!(status, 403);
    fixture.attach().await;
    let input = json!({"workspaceId":"fixture","shell":"bash","cols":80,"rows":24});
    let (status, _) = fixture
        .call("POST", "terminals", &fixture.editor, Some(input.clone()))
        .await;
    assert_eq!(status, 403);
    let (status, result) = fixture
        .call("POST", "terminals", &fixture.admin, Some(input))
        .await;
    assert_eq!(status, 200, "{result}");
    let id = result["session"]["id"].as_str().unwrap();
    let resource = format!("terminals/{id}");
    let (status, result) = fixture.call("GET", &resource, &fixture.viewer, None).await;
    assert_eq!(status, 200);
    assert_eq!(result["session"]["observerCount"], 1);
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/input"),
            &fixture.viewer,
            Some(json!({"text":"printf ignored\\n"})),
        )
        .await;
    assert_eq!(status, 403);
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/input"),
            &fixture.editor,
            Some(json!({"text":"printf ignored\\n"})),
        )
        .await;
    assert_eq!(status, 403);
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/control"),
            &fixture.admin,
            Some(json!({"userId":fixture.editor_id})),
        )
        .await;
    assert_eq!(status, 200);
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/input"),
            &fixture.editor,
            Some(json!({"text":"printf 'route-fixture\\n'\n"})),
        )
        .await;
    assert_eq!(status, 200);
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/resize"),
            &fixture.editor,
            Some(json!({"cols":90,"rows":30})),
        )
        .await;
    assert_eq!(status, 200);
    fixture.revoke("editor@example.test");
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/input"),
            &fixture.editor,
            Some(json!({"text":"printf denied\\n"})),
        )
        .await;
    assert_eq!(status, 403);
    fixture.revoke("viewer@example.test");
    let (status, _) = fixture.call("GET", &resource, &fixture.viewer, None).await;
    assert_eq!(status, 403);
    let (status, result) = fixture
        .call("DELETE", &resource, &fixture.admin, None)
        .await;
    assert_eq!(status, 200);
    assert_eq!(result["session"]["status"], "stopped");
    let after = {
        let store = fixture.app.store.lock().unwrap();
        store
            .canvas(
                &store.authenticate(&fixture.admin).unwrap(),
                &fixture.canvas,
            )
            .unwrap()
    };
    assert_eq!(before["revision"], after["revision"]);
    assert_eq!(after["objects"], json!([]));
    let restart = Runtime::new(Some(fixture.root.clone())).unwrap();
    assert!(restart.host_id != fixture.app.runtime.host_id);
    assert_eq!(
        restart.terminal(&fixture.canvas, id).err().unwrap().code,
        "RUNTIME_DISCONNECTED"
    );
}

#[tokio::test]
async fn database_access_is_explicit_revocable_and_query_job_cancels() {
    let fixture = Fixture::new();
    fixture.attach().await;
    let (status, result) = fixture
        .call(
            "POST",
            "databases",
            &fixture.admin,
            Some(json!({"databaseId":"sample","workspaceId":"fixture","path":"sample.db"})),
        )
        .await;
    assert_eq!(status, 200, "{result}");
    assert!(!result.to_string().contains(fixture.root.to_str().unwrap()));
    let resource = "databases/sample";
    let (status, _) = fixture
        .call("GET", &format!("{resource}/schema"), &fixture.viewer, None)
        .await;
    assert_eq!(status, 403);
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/access"),
            &fixture.admin,
            Some(json!({"userId":fixture.viewer_id,"allow":true})),
        )
        .await;
    assert_eq!(status, 200);
    let (status, result) = fixture
        .call("GET", &format!("{resource}/schema"), &fixture.viewer, None)
        .await;
    assert_eq!(status, 200, "{result}");
    assert!(result.to_string().contains("items"));
    let (status,result)=fixture.call("POST",&format!("{resource}/rows"),&fixture.viewer,Some(json!({"table":"items","filterColumn":"name","filterValue":"ban","sort":"id","limit":10}))).await;
    assert_eq!(status, 200, "{result}");
    assert_eq!(result["rows"], json!([[2, "banana"]]));
    let (status,result)=fixture.call("POST",&format!("{resource}/query"),&fixture.viewer,Some(json!({"sql":"WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000000) SELECT sum(x) FROM n","timeoutMs":5000}))).await;
    assert_eq!(status, 200);
    let job = format!("jobs/{}", result["jobId"].as_str().unwrap());
    let (status, _) = fixture.call("DELETE", &job, &fixture.viewer, None).await;
    assert_eq!(status, 200);
    let start = Instant::now();
    loop {
        let (status, result) = fixture.call("GET", &job, &fixture.viewer, None).await;
        assert_eq!(status, 200);
        if result["status"] != "running" {
            assert_eq!(result["status"], "cancelled", "{result}");
            break;
        }
        assert!(start.elapsed() < Duration::from_secs(2));
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let (status, _) = fixture
        .call(
            "POST",
            &format!("{resource}/access"),
            &fixture.admin,
            Some(json!({"userId":fixture.viewer_id,"allow":false})),
        )
        .await;
    assert_eq!(status, 200);
    let (status, _) = fixture
        .call("GET", &format!("{resource}/schema"), &fixture.viewer, None)
        .await;
    assert_eq!(status, 403);
    let (status, _) = fixture.call("GET", &job, &fixture.viewer, None).await;
    assert_eq!(status, 403);
}

#[tokio::test]
async fn public_project_admin_cannot_claim_host_execution() {
    let fixture = Fixture::new();
    {
        let store = fixture.app.store.lock().unwrap();
        store
            .db
            .execute("UPDATE identity_users SET server_admin=0", [])
            .unwrap();
    }
    // A normal account may own a project, but that does not grant operator access.
    let (status, _) = fixture
        .call(
            "POST",
            "workspaces",
            &fixture.admin,
            Some(json!({"workspaceId":"untrusted","path":"."})),
        )
        .await;
    assert_eq!(status, 403);
}
