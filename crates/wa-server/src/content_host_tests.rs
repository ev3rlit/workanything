use super::*;
use axum::{
    body::{to_bytes, Body},
    http::{Method, Request, Uri},
    routing::get,
    Router,
};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tower::ServiceExt;

#[test]
fn web_screen_actor_preserves_project_file_scope() {
    assert_eq!(
        browser_actor_id(&json!("personal-one:file-two")).unwrap(),
        "personal-one:file-two"
    );
    assert!(browser_actor_id(&json!("personal-one:")).is_err());
    assert!(browser_actor_id(&json!("personal-one:file:other")).is_err());
    assert!(valid_id(&json!("personal-one:file-two")).is_err());
}

struct Environment(Option<std::ffi::OsString>);
impl Environment {
    fn set(value: &str) -> Self {
        let old = std::env::var_os("WA_IDE_HOST_ORIGIN");
        std::env::set_var("WA_IDE_HOST_ORIGIN", value);
        Self(old)
    }
}
impl Drop for Environment {
    fn drop(&mut self) {
        if let Some(value) = &self.0 {
            std::env::set_var("WA_IDE_HOST_ORIGIN", value);
        } else {
            std::env::remove_var("WA_IDE_HOST_ORIGIN");
        }
    }
}
struct Browsers(App);
impl Drop for Browsers {
    fn drop(&mut self) {
        revoke_canvas(&self.0, None);
    }
}

fn document() -> Value {
    json!({"id":"canvas","projectId":"team-project","objects":[
        {"id":"project","kind":"ide-project","data":{"ide":{"namespace":wa_core::canvas_ide::PROJECT_NAMESPACE,"version":1,"source":"managed","entries":{"main":{"id":"main","fileId":"html","profileId":"static"}},"profiles":{"static":{"id":"static","kind":"web-static","version":1}}}}},
        {"id":"html","kind":"ide-file","data":{"ideFile":{"namespace":wa_core::canvas_ide::FILE_NAMESPACE,"projectId":"project","path":"index.html","encoding":"utf-8","mediaType":"text/html"}}},
        {"id":"view","kind":"ide-view","data":{"ideView":{"namespace":wa_core::canvas_ide::VIEW_NAMESPACE,"projectId":"project","targetId":"main","view":"runtime"}}},
        {"id":"code-view","kind":"ide-view","data":{"ideView":{"namespace":wa_core::canvas_ide::VIEW_NAMESPACE,"projectId":"project","targetId":"html","view":"code"}}},
        {"id":"regular-browser","kind":"browser","data":{}}
    ]})
}
fn isolation(snapshot_id: &str) -> Value {
    json!({"kind":"snapshot-only","snapshotId":snapshot_id,"projectId":"project","entryId":"main","profileId":"static","profileVersion":1})
}

#[test]
fn snapshot_policy_keeps_one_exact_readonly_resource_prefix() {
    let capability = "c".repeat(64);
    let prefix = format!("http://localhost:4792/r/{capability}/");
    let policy = SnapshotPolicy {
        isolation: serde_json::from_value(isolation(&"a".repeat(64))).unwrap(),
        prefix: prefix.clone(),
        entry_path: "index.html".into(),
    };
    for method in ["GET", "HEAD", "OPTIONS"] {
        assert!(policy.allows(&format!("{prefix}src/main.js"), method));
    }
    for method in ["POST", "PUT", "PATCH", "DELETE"] {
        assert!(!policy.allows(&format!("{prefix}index.html"), method));
    }
    for path in [
        "http://127.0.0.1:4792/r/snapshot/index.html",
        "http://localhost:4793/r/snapshot/index.html",
        "https://localhost:4792/r/snapshot/index.html",
        "http://localhost:4792/api/me",
        "http://localhost:4792/r/different/index.html",
        "http://localhost:4792/r/cccc/index.html",
        "file:///tmp/source",
        "data:text/html,source",
        "blob:http://localhost:4792/other",
        "http://credential@localhost:4792/r/snapshot/index.html",
    ] {
        assert!(!policy.allows(path, "GET"), "{path}");
    }
    assert!(!policy.allows(&format!("{prefix}../other/index.html"), "GET"));
    assert!(!policy.allows(&format!("{prefix}%2e%2e/other/index.html"), "GET"));
    assert!(!policy.allows(
        &format!("http://localhost:4792/r/{capability}more/index.html"),
        "GET"
    ));
    assert!(!policy.metadata(2).to_string().contains(&capability));
}

async fn request(
    router: &Router,
    method: &str,
    path: &str,
    key: &str,
    input: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header("authorization", "Bearer snapshot-test-session")
        .header("x-wa-device-key", key);
    if input.is_some() {
        request = request.header("content-type", "application/json");
    }
    let response = router
        .clone()
        .oneshot(
            request
                .body(Body::from(input.map(|v| v.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 8 * 1024 * 1024)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}
async fn inspect(app: &App, id: &str, expression: &str) -> ApiResult<Value> {
    let app = app.clone();
    let id = id.to_string();
    let expression = expression.to_string();
    tokio::task::spawn_blocking(move || {
        let mut all = browsers().lock().unwrap();
        let browser = all
            .get_mut(&id)
            .filter(|browser| {
                browser
                    .host
                    .upgrade()
                    .is_some_and(|runtime| Arc::ptr_eq(&runtime, &app.runtime))
            })
            .ok_or_else(ApiError::not_found)?;
        browser.tab()?.cdp.eval(&expression)
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "실제 Chromium·loopback 기기 통합은 --ignored로 명시 실행합니다"]
async fn snapshot_browser_device_authority_fetch_isolation_capture_stop_and_revoke() {
    assert!(
        browser_binary().is_some(),
        "실제 Chromium을 설치해야 이 실행 검사를 통과할 수 있습니다"
    );
    let root = crate::device::private_tempdir("wa-snapshot-backend-test-").unwrap();
    let secret = "private-snapshot-device-key-".repeat(2);
    let key = root.path().join("key");
    std::fs::write(&key, &secret).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o600)).unwrap();
    }
    let revoked = Arc::new(AtomicBool::new(false));
    let readonly = Arc::new(AtomicBool::new(false));
    let mock_authority = Router::new()
        .route(
            "/api/me",
            get(|| async { Json(json!({"user":{"id":"owner","name":"내 기기 소유자"}})) }),
        )
        .route(
            "/api/projects",
            get({
                let readonly = readonly.clone();
                move || { let readonly = readonly.clone(); async move { Json(json!({"projects":[{"id":"team-project","role":if readonly.load(Ordering::Relaxed){"viewer"}else{"admin"}}]})) } }
            }),
        )
        .route(
            "/api/canvases/canvas",
            get({
                let revoked = revoked.clone();
                move || {
                    let revoked = revoked.clone();
                    async move {
                        if revoked.load(Ordering::Relaxed) {
                            (
                                StatusCode::FORBIDDEN,
                                Json(json!({"code":"REVOKED","message":"fixture 권한 회수"})),
                            )
                                .into_response()
                        } else {
                            Json(document()).into_response()
                        }
                    }
                }
            }),
        );
    let authority_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let authority_url = format!("http://{}", authority_listener.local_addr().unwrap());
    let authority_task = tokio::spawn(async move {
        axum::serve(authority_listener, mock_authority)
            .await
            .unwrap()
    });

    let source = [
        ("index.html", "text/html", "<!doctype html><html><body><h1 id='result'>준비 중</h1><img id='asset' src='./assets/icon.svg'><script type='module' src='./src/main.js'></script></body></html>"),
        ("src/main.js", "text/javascript", "import {label} from './label.js';const csv=await (await fetch(new URL('../data/data.csv',import.meta.url))).text();document.querySelector('#result').textContent=label+':'+csv.trim();setInterval(()=>{window.debugTick=(window.debugTick||0)+1},20);"),
        ("src/label.js", "text/javascript", "export const label='상대 모듈'"),
        ("data/data.csv", "text/csv", "name,value\n상품,2500\n"),
        ("assets/icon.svg", "image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg' width='40' height='30'><rect width='40' height='30' fill='#28785d'/></svg>"),
    ];
    // Match the product's explicit JSON identity field order. Rust JSON maps
    // sort keys; the runtime protocol hashes the original JS ordered shape.
    let files=source.iter().enumerate().map(|(i,(path,mime,text))|format!("{{\"id\":{},\"path\":{},\"mediaType\":{},\"encoding\":\"utf-8\",\"text\":{},\"digest\":{}}}",json!(format!("file-{i}")),json!(path),json!(mime),json!(text),json!(store::digest(text.as_bytes())))).collect::<Vec<_>>().join(",");
    let identity_text=format!("{{\"projectId\":\"project\",\"entryId\":\"main\",\"entryPath\":\"index.html\",\"profileId\":\"static\",\"profileVersion\":1,\"files\":[{files}]}}");
    let identity: Value = serde_json::from_str(&identity_text).unwrap();
    let snapshot_id = store::digest(identity_text.as_bytes());
    let capability = "c".repeat(64);
    let prefix = format!("/r/{capability}/");
    let leaks = Arc::new(AtomicUsize::new(0));
    let resources = Arc::new(AtomicUsize::new(0));
    let static_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let static_port = static_listener.local_addr().unwrap().port();
    let static_origin = format!("http://localhost:{static_port}");
    let outside = format!("http://127.0.0.1:{static_port}/outside");
    let allowed = format!("{static_origin}{prefix}");
    let policy = format!("default-src 'none'; script-src {allowed} 'unsafe-inline'; style-src {allowed} 'unsafe-inline'; img-src {allowed} data: blob:; connect-src {allowed}; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts");
    let fixture = Router::new().fallback({
        let leaks = leaks.clone();
        let resources = resources.clone();
        let snapshot_id = snapshot_id.clone();
        let prefix = prefix.clone();
        let outside = outside.clone();
        move |uri: Uri, method: Method, headers: HeaderMap| {
            let leaks = leaks.clone();
            let resources = resources.clone();
            let snapshot_id = snapshot_id.clone();
            let prefix = prefix.clone();
            let policy = policy.clone();
            let outside = outside.clone();
            async move {
                assert!(!headers.contains_key("authorization"));
                assert!(!headers.contains_key("x-wa-device-key"));
                assert!(!headers.contains_key("cookie"));
                if let Some(path) = uri.path().strip_prefix(&prefix) {
                    if path == "redirect" {
                        return (
                            StatusCode::FOUND,
                            [
                                ("location", outside),
                                ("x-wa-ide-snapshot", snapshot_id),
                                ("content-security-policy", policy),
                            ],
                            "",
                        )
                            .into_response();
                    }
                    if let Some((_, mime, text)) = source.iter().find(|(file, _, _)| *file == path)
                    {
                        if method != Method::HEAD {
                            resources.fetch_add(1, Ordering::Relaxed);
                        }
                        return (
                            [
                                ("content-type", mime.to_string()),
                                ("x-wa-ide-snapshot", snapshot_id),
                                ("access-control-allow-origin", "null".to_string()),
                                ("content-security-policy", policy),
                            ],
                            if method == Method::HEAD { "" } else { text },
                        )
                            .into_response();
                    }
                    return StatusCode::NOT_FOUND.into_response();
                }
                leaks.fetch_add(1, Ordering::Relaxed);
                "outside request reached".into_response()
            }
        }
    });
    let static_task =
        tokio::spawn(async move { axum::serve(static_listener, fixture).await.unwrap() });
    let _env = Environment::set(&static_origin);
    let (events, _) = broadcast::channel(16);
    let app = App {
        device: Some(
            crate::device::Authority::new(&authority_url, &key, "snapshot-device".into()).unwrap(),
        ),
        assets: crate::assets::Storage::sqlite(),
        identity: Arc::new(crate::identity::Identity::disabled()),
        store: Arc::new(Mutex::new(
            Store::open(&root.path().join("scratch.db")).unwrap(),
        )),
        events,
        connections: Arc::new(AtomicUsize::new(0)),
        runtime: runtime::Runtime::new_device(Some(root.path().into())).unwrap(),
    };
    let _cleanup = Browsers(app.clone());
    let router = crate::live_browser::router().with_state(app.clone());
    let endpoint = "/canvases/canvas/runtime/browsers";
    let input = json!({"objectId":"view","url":format!("{allowed}index.html"),"isolation":isolation(&snapshot_id),"width":640,"height":400});
    assert_eq!(
        request(&router, "POST", endpoint, "wrong", Some(input.clone()))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let mut bad_input = input.clone();
    bad_input["objectId"] = json!("code-view");
    assert_eq!(
        request(&router, "POST", endpoint, &secret, Some(bad_input))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let mut bad_input = input.clone();
    bad_input["isolation"]["snapshotId"] = json!("b".repeat(64));
    assert_eq!(
        request(&router, "POST", endpoint, &secret, Some(bad_input))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    for wrong_url in [
        &outside,
        &format!("http://localhost:{static_port}/api/me"),
        &format!(
            "http://localhost:{static_port}/r/{}/index.html",
            "d".repeat(63)
        ),
    ] {
        let mut bad_input = input.clone();
        bad_input["url"] = json!(wrong_url);
        assert_eq!(
            request(&router, "POST", endpoint, &secret, Some(bad_input))
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }
    let (status, started) = request(&router, "POST", endpoint, &secret, Some(input.clone())).await;
    assert_eq!(status, StatusCode::OK, "{started}");
    let id = started["session"]["id"].as_str().unwrap().to_string();
    assert!(!started.to_string().contains(&capability));
    assert_eq!(started["session"]["url"], "");
    assert_eq!(started["session"]["publicUrl"], "");
    let deadline = Instant::now();
    let loaded = loop {
        let loaded = inspect(&app,&id,"({text:document.querySelector('#result')?.textContent,image:document.querySelector('#asset')?.complete&&document.querySelector('#asset')?.naturalWidth>0})").await.unwrap();
        if loaded["text"] == "상대 모듈:name,value\n상품,2500" && loaded["image"] == true {
            break loaded;
        }
        assert!(
            deadline.elapsed() < Duration::from_secs(12),
            "snapshot 자원이 로드되지 않았습니다: {loaded}"
        );
        tokio::time::sleep(Duration::from_millis(40)).await;
    };
    assert!(resources.load(Ordering::Relaxed) >= 5);
    let boundary = inspect(&app,&id,"({preload:typeof window.workanythingPersonal,node:typeof process,require:typeof require,cookie:(()=>{try{return document.cookie}catch(e){return e.name}})()})").await.unwrap();
    assert_eq!(
        boundary,
        json!({"preload":"undefined","node":"undefined","require":"undefined","cookie":"SecurityError"})
    );
    let browser_version = {
        let id = id.clone();
        tokio::task::spawn_blocking(move || {
            browsers()
                .lock()
                .unwrap()
                .get_mut(&id)
                .unwrap()
                .tab()
                .unwrap()
                .cdp
                .call("Browser.getVersion", json!({}))
                .unwrap()
        })
        .await
        .unwrap()
    };
    let (_, capture) = request(
        &router,
        "POST",
        &format!("{endpoint}/{id}/actions"),
        &secret,
        Some(json!({"type":"capture"})),
    )
    .await;
    let png = STANDARD
        .decode(capture["capture"]["image"].as_str().unwrap())
        .unwrap();
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    assert!(!capture.to_string().contains(&capability));
    assert_eq!(capture["capture"]["source"]["snapshotId"], snapshot_id);
    let call = format!("fetch({}).then(()=>false,()=>true)", json!(outside));
    assert_eq!(inspect(&app, &id, &call).await.unwrap(), true);
    assert_eq!(
        inspect(
            &app,
            &id,
            &format!("window.open({}) === null", json!(outside))
        )
        .await
        .unwrap(),
        true
    );
    assert_eq!(
        inspect(
            &app,
            &id,
            &format!(
                "(()=>{{try{{new Worker({});return false}}catch{{return true}}}})()",
                json!(outside)
            )
        )
        .await
        .unwrap(),
        true
    );
    inspect(&app,&id,&format!("(()=>{{const f=document.createElement('iframe');f.src={};document.body.append(f);return true}})()",json!(outside))).await.unwrap();
    assert_eq!(
        request(
            &router,
            "POST",
            &format!("{endpoint}/{id}/actions"),
            &secret,
            Some(json!({"type":"navigate","url":outside}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    inspect(
        &app,
        &id,
        &format!("location.href = {}; true", json!(outside)),
    )
    .await
    .unwrap();
    // No client polling while idle: Fetch holds the attempted navigation. A
    // state request then pumps it and denies it before any HTTP request leaves.
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(leaks.load(Ordering::Relaxed), 0);
    let (_, state) = request(
        &router,
        "GET",
        &format!("{endpoint}/{id}/state"),
        &secret,
        None,
    )
    .await;
    assert!(
        state["session"]["isolation"]["blockedRequests"]
            .as_u64()
            .unwrap()
            > 0
    );
    assert_eq!(leaks.load(Ordering::Relaxed), 0);
    assert!(!state.to_string().contains(&capability));
    assert_eq!(
        request(
            &router,
            "POST",
            &format!("{endpoint}/{id}/actions"),
            &secret,
            Some(json!({"type":"navigate","url":format!("{allowed}redirect")}))
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(leaks.load(Ordering::Relaxed), 0);
    assert_eq!(
        request(
            &router,
            "DELETE",
            &format!("{endpoint}/{id}"),
            &secret,
            None
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        request(
            &router,
            "GET",
            &format!("{endpoint}/{id}/state"),
            &secret,
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (status, restarted) = request(&router, "POST", endpoint, &secret, Some(input)).await;
    assert_eq!(status, StatusCode::OK, "{restarted}");
    let next = restarted["session"]["id"].as_str().unwrap().to_string();
    let (status, regular) = request(&router,"POST",endpoint,&secret,Some(json!({"objectId":"regular-browser","url":format!("{allowed}index.html"),"width":640,"height":400}))).await;
    assert_eq!(status, StatusCode::OK, "{regular}");
    let regular = regular["session"]["id"].as_str().unwrap().to_string();
    let mut snapshot = identity.clone();
    snapshot["id"] = json!(snapshot_id);
    snapshot["createdAt"] = json!("2026-10-25T00:00:00Z");
    let (status, attached) = request(
        &router,
        "POST",
        &format!("{endpoint}/{next}/actions"),
        &secret,
        Some(json!({"type":"debug","action":"attach","snapshot":snapshot})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{attached}");
    assert_eq!(attached["debugger"]["files"].as_array().unwrap().len(), 2);
    let (status, paused) = request(
        &router,
        "POST",
        &format!("{endpoint}/{next}/actions"),
        &secret,
        Some(json!({"type":"debug","action":"pause","snapshotId":snapshot_id})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{paused}");
    let deadline = Instant::now();
    loop {
        let (status, state) = request(
            &router,
            "POST",
            &format!("{endpoint}/{next}/actions"),
            &secret,
            Some(json!({"type":"debug","action":"state","snapshotId":snapshot_id})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{state}");
        if state["debugger"]["paused"] == true {
            break;
        }
        assert!(
            deadline.elapsed() < Duration::from_secs(3),
            "실제 timer JS를 일시 중지하지 못했습니다"
        );
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("{endpoint}/{next}/frame"))
                .header("authorization", "Bearer snapshot-test-session")
                .header("x-wa-device-key", &secret)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["content-type"], "image/jpeg");
    let (status, regular_debug) = request(
        &router,
        "POST",
        &format!("{endpoint}/{regular}/actions"),
        &secret,
        Some(json!({"type":"debug","action":"attach","snapshot":snapshot})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{regular_debug}");
    crate::device::watch(app.clone());
    readonly.store(true, Ordering::Relaxed);
    assert_eq!(
        request(
            &router,
            "POST",
            &format!("{endpoint}/{next}/actions"),
            &secret,
            Some(json!({"type":"debug","action":"state","snapshotId":snapshot_id}))
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let deadline = Instant::now();
    loop {
        if !browsers().lock().unwrap().contains_key(&next) {
            break;
        }
        assert!(
            deadline.elapsed() < Duration::from_secs(6),
            "읽기 전용 전환 뒤 snapshot Chromium 세션이 남았습니다"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(
        browsers().lock().unwrap().contains_key(&regular),
        "일반 브라우저의 기존 실행 권한을 변경했습니다"
    );
    assert_eq!(
        request(
            &router,
            "DELETE",
            &format!("{endpoint}/{regular}"),
            &secret,
            None
        )
        .await
        .0,
        StatusCode::OK
    );
    readonly.store(false, Ordering::Relaxed);
    let (status, restarted) = request(&router,"POST",endpoint,&secret,Some(json!({"objectId":"view","url":format!("{allowed}index.html"),"isolation":isolation(&snapshot_id),"width":640,"height":400}))).await;
    assert_eq!(status, StatusCode::OK, "{restarted}");
    let next = restarted["session"]["id"].as_str().unwrap().to_string();
    revoked.store(true, Ordering::Relaxed);
    let deadline = Instant::now();
    loop {
        if !browsers().lock().unwrap().contains_key(&next) {
            break;
        }
        assert!(
            deadline.elapsed() < Duration::from_secs(6),
            "접근 회수 뒤 Chromium 세션이 남았습니다"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(
        request(
            &router,
            "GET",
            &format!("{endpoint}/{next}/state"),
            &secret,
            None
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    if let Ok(directory) = std::env::var("WA_IDE_BACKEND_ARTIFACT_DIR") {
        let selected = PathBuf::from(directory);
        let directory = if selected.is_absolute() {
            selected
        } else {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../..")
                .join(selected)
        };
        std::fs::create_dir_all(&directory).unwrap();
        let save = |name: &str, bytes: &[u8]| {
            use std::io::Write;
            let mut output = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(directory.join(name))
                .unwrap();
            output.write_all(bytes).unwrap();
        };
        save("snapshot-backend.png", &png);
        let evidence = json!({"scope":"Rust device HTTP + real Chromium; source and identity authorities are isolated fixtures","completedAt":store::now(),"browser":browser_version,"backendSourceSha256":{"content_host.rs":store::digest(include_bytes!("content_host.rs")),"live_browser.rs":store::digest(include_bytes!("live_browser.rs")),"device.rs":store::digest(include_bytes!("device.rs")),"content_host_tests.rs":store::digest(include_bytes!("content_host_tests.rs")),"content_debugger.rs":store::digest(include_bytes!("content_debugger.rs"))},"snapshotId":snapshot_id,"source":identity,"loaded":loaded,"boundary":boundary,"screenshotBytes":png.len(),"outsideHttpRequests":leaks.load(Ordering::Relaxed),"checks":["device-key required","runtime ide-view only","host snapshot header checked without forwarding credentials","relative module/CSV/image","opaque cookie blocked; no app preload or Node API","capture excludes capability URL","external HTTP fetch/main-frame navigation/redirect/popup/frame/worker blocked","idle request paused then state pump denied","explicit stop","debugger pause and frame RPC without DOM evaluation","ordinary Browser rejects IDE debugger","readonly denies debug and closes paused snapshot only","authority access revoke closes Chromium"],"limits":{"frameIntervalMs":500,"heldKeys":false,"httpRequestInterception":true,"osNetworkNamespace":false,"webrtcNotFilteredByHttpInterception":true}});
        save(
            "snapshot-backend-result.json",
            &serde_json::to_vec_pretty(&evidence).unwrap(),
        );
        println!("snapshot backend evidence: {}", directory.display());
    }
    authority_task.abort();
    static_task.abort();
}
