use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Command, Output};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::Duration;

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("wa-cli-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Debug)]
struct Request {
    method: String,
    path: String,
    body: Value,
    authorization: Option<String>,
    snapshot_ticket: Option<String>,
}
struct Server {
    url: String,
    requests: Arc<Mutex<Vec<Request>>>,
    stop: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}
impl Server {
    fn new(responses: Vec<(u16, Value)>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let incoming = requests.clone();
        let stopping = stop.clone();
        let handle = thread::spawn(move || {
            let mut responses = responses.into_iter();
            while !stopping.load(Ordering::SeqCst) {
                let (mut stream, _) = match listener.accept() {
                    Ok(value) => value,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(5));
                        continue;
                    }
                    Err(error) => panic!("{error}"),
                };
                // Accepted socket flags differ across platforms. The listener polls,
                // but request reads must wait for the client's headers and body.
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut bytes = Vec::new();
                let header_end = loop {
                    let mut chunk = [0; 4096];
                    let n = stream.read(&mut chunk).unwrap();
                    assert_ne!(n, 0);
                    bytes.extend_from_slice(&chunk[..n]);
                    if let Some(end) = bytes.windows(4).position(|p| p == b"\r\n\r\n") {
                        break end + 4;
                    }
                };
                let head = String::from_utf8_lossy(&bytes[..header_end]).into_owned();
                let mut first = head.lines().next().unwrap().split_whitespace();
                let method = first.next().unwrap().to_owned();
                let path = first.next().unwrap().to_owned();
                let headers: Vec<_> = head
                    .lines()
                    .skip(1)
                    .filter_map(|line| line.split_once(':'))
                    .map(|(k, v)| (k.to_lowercase(), v.trim().to_owned()))
                    .collect();
                let length: usize = headers
                    .iter()
                    .find(|(k, _)| k == "content-length")
                    .map(|(_, v)| v.parse().unwrap())
                    .unwrap_or(0);
                while bytes.len() < header_end + length {
                    let mut chunk = [0; 4096];
                    let n = stream.read(&mut chunk).unwrap();
                    assert_ne!(n, 0);
                    bytes.extend_from_slice(&chunk[..n]);
                }
                let body = if length == 0 {
                    Value::Null
                } else {
                    serde_json::from_slice(&bytes[header_end..header_end + length]).unwrap()
                };
                incoming.lock().unwrap().push(Request {
                    method,
                    path,
                    body,
                    authorization: headers
                        .iter()
                        .find(|(k, _)| k == "authorization")
                        .map(|(_, v)| v.clone()),
                    snapshot_ticket: headers
                        .iter()
                        .find(|(k, _)| k == "x-snapshot-ticket")
                        .map(|(_, v)| v.clone()),
                });
                let (status, body) = responses.next().unwrap_or((
                    500,
                    json!({"ok":false,"code":"UNEXPECTED_REQUEST","message":"unexpected request"}),
                ));
                let body = body.to_string();
                write!(stream,"HTTP/1.1 {status} Status\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            }
        });
        Self {
            url,
            requests,
            stop,
            handle: Some(handle),
        }
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            handle.join().unwrap();
        }
    }
}
fn cli(server: &Server, scratch: &Scratch, args: &[&str], token: bool) -> Output {
    let mut command = Command::new(env!("CARGO_BIN_EXE_wa"));
    command
        .arg("--server")
        .arg(&server.url)
        .arg("--config")
        .arg(scratch.path("config.json"))
        .env_remove("WA_TOKEN")
        .env_remove("WA_SERVER")
        .env_remove("WA_CONFIG_HOME")
        .env_remove("WA_PASSWORD")
        .args(args);
    if token {
        command.env("WA_TOKEN", "secret-test-token");
    }
    command.output().unwrap()
}
fn parsed(output: &Output, status: i32) -> Value {
    assert_eq!(
        output.status.code(),
        Some(status),
        "{}",
        String::from_utf8_lossy(&output.stdout)
    );
    assert!(
        output.stderr.is_empty(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn local_owner_requires_matching_instance_before_sending_credentials() {
    use fs2::FileExt;
    let scratch = Scratch::new();
    let root = scratch.path("owner");
    fs::create_dir(&root).unwrap();
    let lock = fs::OpenOptions::new()
        .write(true)
        .read(true)
        .create_new(true)
        .open(root.join("owner.lock"))
        .unwrap();
    lock.try_lock_exclusive().unwrap();
    let expected = uuid::Uuid::new_v4().to_string();
    let server = Server::new(vec![(
        200,
        json!({"instanceId":uuid::Uuid::new_v4(),"writerExclusive":true,"lockScope":"data-directory"}),
    )]);
    let record = root.join("owner.json");
    fs::write(
        &record,
        json!({"schemaVersion":1,"instanceId":expected,"endpoint":server.url,"mode":"standalone"})
            .to_string(),
    )
    .unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&record, fs::Permissions::from_mode(0o600)).unwrap();
    }
    let output = Command::new(env!("CARGO_BIN_EXE_wa"))
        .arg("--local-owner")
        .arg(&root)
        .arg("--config")
        .arg(scratch.path("config.json"))
        .args(["project", "list"])
        .env_remove("WA_SERVER")
        .env("WA_TOKEN", "do-not-forward-before-owner-check")
        .output()
        .unwrap();
    let value = parsed(&output, 4);
    assert_eq!(value["error"]["code"], "OWNER_INSTANCE_MISMATCH");
    assert!(!value.to_string().contains("do-not-forward"));
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].path, "/api/owner");
    assert!(requests[0].authorization.is_none());
}

#[test]
fn capability_local_only_reports_absent_renderer_and_writes_private_report_without_network() {
    let scratch = Scratch::new();
    let server = Server::new(vec![]);
    let file = scratch.path("capability.json");
    let result = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "capabilities",
                "--local-only",
                "--environment",
                "gui",
                "--output",
                file.to_str().unwrap(),
            ],
            false,
        ),
        0,
    );
    assert_eq!(result["result"]["serverObserved"], false);
    assert_eq!(result["result"]["outputs"]["cliRender"]["supported"], false);
    assert_eq!(
        result["result"]["outputs"]["guiExports"]["guiPresenceVerifiedByCLI"],
        false
    );
    assert!(server.requests.lock().unwrap().is_empty());
    let offline = Command::new(env!("CARGO_BIN_EXE_wa"))
        .arg("--local-owner")
        .arg(scratch.path("missing-owner"))
        .arg("--config")
        .arg(scratch.path("offline-config.json"))
        .args(["capabilities", "--local-only"])
        .env_remove("WA_SERVER")
        .env_remove("WA_TOKEN")
        .output()
        .unwrap();
    let offline = parsed(&offline, 0);
    assert_eq!(offline["result"]["client"]["delivery"]["contacted"], false);
    let saved: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(saved["client"]["requestedEnvironment"], "gui");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(file).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}

#[test]
fn capability_reports_observed_disabled_package_host_version_without_sending_manifest_assets() {
    let server = Server::new(vec![
        (200, json!({"protocolVersion":1})),
        (
            200,
            json!({"hostApiVersion":1,"packages":[{"id":"fixture.package","packageVersion":"1.2.3","hostApiVersion":1,"installed":true,"enabled":false,"assets":["must-not-copy-assets"]}]}),
        ),
    ]);
    let scratch = Scratch::new();
    let value = parsed(&cli(&server, &scratch, &["capabilities"], true), 0);
    assert_eq!(value["result"]["extensions"]["hostApiVersion"], 1);
    assert_eq!(
        value["result"]["extensions"]["packages"][0]["hostApiVersion"],
        1
    );
    assert_eq!(
        value["result"]["extensions"]["packages"][0]["enabled"],
        false
    );
    assert!(!value.to_string().contains("must-not-copy-assets"));
    let native = &value["result"]["runtimeConditions"]["nativeWindowHost"];
    assert_eq!(native["observed"], false);
    assert_eq!(native["code"], "DEVICE_REQUIRED");
    assert_eq!(native["executionVerified"], false);
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests[0].authorization, None);
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[1].path, "/api/plugins");
    assert_eq!(
        requests[1].authorization.as_deref(),
        Some("Bearer secret-test-token")
    );
}

#[test]
fn command_preserves_atomic_batch_revision_and_idempotency_key() {
    let storage = json!({"server":{"status":"committed","revision":"r2","policy":"sqlite-transaction+synchronous-FULL"},"device":{"status":"not-observed","scope":"caller-owned-local-storage"},"peerDisplay":{"status":"not-observed","waited":false,"scope":"participant-application-and-display"}});
    let server = Server::new(vec![
        (
            200,
            json!({"ok":true,"revision":"r2","objects":[],"replayed":false,"storage":storage}),
        ),
        (
            409,
            json!({"ok":false,"code":"REVISION_CONFLICT","message":"changed"}),
        ),
    ]);
    let scratch = Scratch::new();
    let input = scratch.path("command.json");
    let command = json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"feature-1","expectedRevision":"r1","operations":[{"type":"create","object":{"id":"n1","kind":"sticky","x":0,"y":0,"width":200,"height":120,"text":"요구🙂"}},{"type":"textInsert","id":"n1","index":2,"text":"추가"}]});
    fs::write(&input, command.to_string()).unwrap();
    let result = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "apply",
                "--canvas",
                "canvas-1",
                "--input",
                input.to_str().unwrap(),
            ],
            true,
        ),
        0,
    );
    assert_eq!(result["result"]["revision"], "r2");
    assert_eq!(result["result"]["storage"], storage);
    assert_eq!(result["result"]["idempotencyKey"], "feature-1");
    let error = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "apply",
                "--canvas",
                "canvas-1",
                "--input",
                input.to_str().unwrap(),
            ],
            true,
        ),
        4,
    );
    assert_eq!(error["error"]["code"], "REVISION_CONFLICT");
    assert_eq!(error["error"]["details"]["idempotencyKey"], "feature-1");
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    for request in requests.iter() {
        assert_eq!(request.method, "POST");
        assert_eq!(request.path, "/api/canvases/canvas-1/commands");
        assert_eq!(request.body["idempotencyKey"], "feature-1");
        assert_eq!(request.body["expectedRevision"], "r1");
        assert_eq!(request.body["operations"].as_array().unwrap().len(), 2);
        assert_eq!(
            request.authorization.as_deref(),
            Some("Bearer secret-test-token")
        );
    }
}

#[test]
fn authentication_saves_private_credentials_without_printing_token() {
    let server = Server::new(vec![
        (
            200,
            json!({"token":"saved-secret","user":{"id":"u1","name":"팀원"}}),
        ),
        (200, json!({"projects":[]})),
    ]);
    let scratch = Scratch::new();
    let output = Command::new(env!("CARGO_BIN_EXE_wa"))
        .arg("--server")
        .arg(&server.url)
        .arg("--config")
        .arg(scratch.path("config.json"))
        .args(["login", "--email", "team@example.test", "--save"])
        .env("WA_PASSWORD", "only-password")
        .env_remove("WA_TOKEN")
        .output()
        .unwrap();
    let value = parsed(&output, 0);
    assert_eq!(value["result"]["credentialsSaved"], true);
    assert!(!String::from_utf8_lossy(&output.stdout).contains("saved-secret"));
    assert!(!String::from_utf8_lossy(&output.stdout).contains("only-password"));
    let config = fs::read_to_string(scratch.path("config.json")).unwrap();
    assert!(config.contains("saved-secret"));
    assert!(!config.contains("only-password"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(scratch.path("config.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
    parsed(&cli(&server, &scratch, &["project", "list"], false), 0);
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests[0].body["password"], "only-password");
    assert_eq!(
        requests[1].authorization.as_deref(),
        Some("Bearer saved-secret")
    );
    drop(requests);
    let other_server = Server::new(vec![]);
    let error = parsed(
        &cli(&other_server, &scratch, &["project", "list"], false),
        3,
    );
    assert_eq!(error["error"]["code"], "NOT_AUTHENTICATED");
    assert!(other_server.requests.lock().unwrap().is_empty());
}

#[test]
fn workspace_binding_does_not_write_shared_state() {
    let server = Server::new(vec![(200, json!({"id":"c1","revision":"r1","objects":[]}))]);
    let scratch = Scratch::new();
    let result = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "workspace",
                "attach",
                "--canvas",
                "c1",
                "--workspace",
                "frontend",
                "--path",
                scratch.0.to_str().unwrap(),
            ],
            true,
        ),
        0,
    );
    assert_eq!(result["result"]["localOnly"], true);
    assert_eq!(result["result"]["exists"], true);
    let result = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "workspace",
                "status",
                "--canvas",
                "c1",
                "--workspace",
                "frontend",
            ],
            false,
        ),
        0,
    );
    assert!(PathBuf::from(result["result"]["path"].as_str().unwrap()).is_absolute());
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].method, "GET");
    assert_eq!(requests[0].path, "/api/canvases/c1");
    assert_eq!(requests[0].body, Value::Null);
}

#[test]
fn context_returns_only_requested_objects_and_omits_crdt_state() {
    let server = Server::new(vec![(
        200,
        json!({"id":"c1","title":"team","projectId":"p1","revision":"r4","state":"private-raw-state","objects":[
            {"id":"a","kind":"comment","x":0,"y":0,"width":200,"height":120,"title":"검토","text":"인수 조건","data":{"status":"open"}},
            {"id":"b","kind":"comment","x":220,"y":0,"width":200,"height":120,"text":"완료","data":{"status":"resolved"}},
            {"id":"c","kind":"code","x":440,"y":0,"width":200,"height":120,"text":"인수 조건","data":{}}
        ]}),
    )]);
    let scratch = Scratch::new();
    let result = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "context",
                "--canvas",
                "c1",
                "--query",
                "인수",
                "--unresolved",
            ],
            true,
        ),
        0,
    );
    assert_eq!(result["result"]["objects"].as_array().unwrap().len(), 1);
    assert_eq!(result["result"]["objects"][0]["id"], "a");
    assert_eq!(result["result"]["revision"], "r4");
    assert!(result["result"].get("state").is_none());
}

#[test]
fn errors_are_stable_without_token_echo_and_unauthorized_requests_are_not_retried() {
    let server = Server::new(vec![(
        403,
        json!({"ok":false,"code":"NOT_AUTHORIZED","message":"access revoked"}),
    )]);
    let scratch = Scratch::new();
    let error = parsed(&cli(&server, &scratch, &["project", "list"], false), 3);
    assert_eq!(error["error"]["code"], "NOT_AUTHENTICATED");
    let error = parsed(
        &cli(
            &server,
            &scratch,
            &["--token", "must-not-echo", "--bad-argument"],
            false,
        ),
        2,
    );
    assert_eq!(error["error"]["code"], "INVALID_INPUT");
    assert!(!error.to_string().contains("must-not-echo"));
    let error = parsed(&cli(&server, &scratch, &["project", "list"], true), 3);
    assert_eq!(error["error"]["code"], "NOT_AUTHORIZED");
    assert_eq!(server.requests.lock().unwrap().len(), 1);
}

#[test]
fn local_skill_registration_is_private_and_does_not_connect_to_server() {
    let server = Server::new(vec![]);
    let scratch = Scratch::new();
    let path = scratch.path("SKILL.md");
    fs::write(
        &path,
        "---\nname: review\ndescription: review frames\n---\nRead context.",
    )
    .unwrap();
    parsed(
        &cli(
            &server,
            &scratch,
            &[
                "skill",
                "register",
                "--name",
                "review",
                "--path",
                path.to_str().unwrap(),
            ],
            false,
        ),
        0,
    );
    let result = parsed(&cli(&server, &scratch, &["skill", "list"], false), 0);
    assert_eq!(result["result"]["localOnly"], true);
    assert!(result["result"]["skills"]["review"]
        .as_str()
        .unwrap()
        .ends_with("SKILL.md"));
    assert!(server.requests.lock().unwrap().is_empty());
}

#[test]
fn identity_admin_and_invitation_contract_uses_auth_and_one_time_token_output() {
    let server = Server::new(vec![
        (
            200,
            json!({"oidcEnabled":false,"publicSignup":true,"operatorAllowsPublicSignup":true}),
        ),
        (
            200,
            json!({"ok":true,"invite":{"id":"inv1","email":"new@example.test"},"token":"one-time-invite"}),
        ),
        (
            200,
            json!({"invites":[{"id":"inv1","email":"new@example.test"}]}),
        ),
        (
            200,
            json!({"ok":true,"user":{"id":"target","disabled":true,"serverAdmin":false}}),
        ),
        (
            200,
            json!({"token":"new-auth-token","user":{"id":"new-user"}}),
        ),
    ]);
    let scratch = Scratch::new();
    let value = parsed(&cli(&server, &scratch, &["identity", "config"], false), 0);
    assert_eq!(value["result"]["oidcEnabled"], false);
    let value = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "admin",
                "invite",
                "create",
                "--email",
                "new@example.test",
                "--project",
                "p1",
                "--role",
                "viewer",
                "--expires-hours",
                "12",
            ],
            true,
        ),
        0,
    );
    assert_eq!(value["result"]["token"], "one-time-invite");
    let value = parsed(
        &cli(&server, &scratch, &["admin", "invite", "list"], true),
        0,
    );
    assert!(!value.to_string().contains("one-time-invite"));
    parsed(
        &cli(
            &server,
            &scratch,
            &[
                "admin",
                "user",
                "target",
                "--disabled",
                "true",
                "--server-admin",
                "false",
            ],
            true,
        ),
        0,
    );
    let output = Command::new(env!("CARGO_BIN_EXE_wa"))
        .arg("--server")
        .arg(&server.url)
        .arg("--config")
        .arg(scratch.path("config.json"))
        .args(["register", "--name", "New", "--email", "new@example.test"])
        .env("WA_PASSWORD", "fixture-pass-123")
        .env("WA_INVITE", "one-time-invite")
        .env_remove("WA_TOKEN")
        .output()
        .unwrap();
    let value = parsed(&output, 0);
    assert_eq!(value["result"]["token"], "new-auth-token");
    assert!(!String::from_utf8_lossy(&output.stdout).contains("one-time-invite"));
    let requests = server.requests.lock().unwrap();
    assert!(requests[0].authorization.is_none());
    assert!(requests[4].authorization.is_none());
    assert_eq!(requests[1].body["projectId"], "p1");
    assert_eq!(requests[1].body["expiresHours"], 12);
    assert_eq!(
        requests[3].body,
        json!({"disabled":true,"serverAdmin":false})
    );
    assert_eq!(requests[4].body["invite"], "one-time-invite");
}

#[test]
fn history_requires_reviewed_confirm_and_snapshot_ticket_is_only_a_read_header() {
    let command = json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"reviewed-plan","expectedRevision":"r-current","operations":[{"type":"restore","sourceRevision":"r-old","reason":"reviewed reason","confirm":false}]});
    let server = Server::new(vec![
        (
            200,
            json!({"sourceRevision":"r-old","currentRevision":"r-current","changes":[{"op":"replace","path":"/a/title","value":"old"}],"command":command}),
        ),
        (200, json!({"ok":true,"revision":"r-restored","objects":[]})),
        (
            200,
            json!({"snapshot":{"id":"share1","generation":2},"readOnly":true,"objects":[]}),
        ),
    ]);
    let scratch = Scratch::new();
    let plan = scratch.path("reviewed.json");
    parsed(
        &cli(
            &server,
            &scratch,
            &[
                "history",
                "preview",
                "--canvas",
                "c1",
                "r-old",
                "--reason",
                "reviewed reason",
                "--output",
                plan.to_str().unwrap(),
            ],
            true,
        ),
        0,
    );
    parsed(
        &cli(
            &server,
            &scratch,
            &[
                "history",
                "restore",
                "--canvas",
                "c1",
                "--input",
                plan.to_str().unwrap(),
            ],
            true,
        ),
        2,
    );
    parsed(
        &cli(
            &server,
            &scratch,
            &[
                "history",
                "restore",
                "--canvas",
                "c1",
                "--input",
                plan.to_str().unwrap(),
                "--confirm",
            ],
            true,
        ),
        0,
    );
    let output = cli(
        &server,
        &scratch,
        &[
            "snapshot",
            "view",
            "share1",
            "--generation",
            "2",
            "--ticket",
            "private-read-ticket",
        ],
        false,
    );
    parsed(&output, 0);
    assert!(!String::from_utf8_lossy(&output.stdout).contains("private-read-ticket"));
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests.len(), 3);
    assert_eq!(requests[1].path, "/api/canvases/c1/commands");
    assert_eq!(requests[1].body["idempotencyKey"], "reviewed-plan");
    assert_eq!(requests[1].body["expectedRevision"], "r-current");
    assert_eq!(requests[1].body["operations"][0]["confirm"], true);
    assert_eq!(requests[2].path, "/api/snapshots/share1/versions/2");
    assert_eq!(
        requests[2].snapshot_ticket.as_deref(),
        Some("private-read-ticket")
    );
    assert!(requests[2].authorization.is_none());
}

#[test]
fn logout_revokes_remote_session_and_distinguishes_local_removal_from_remote_failure() {
    for (status, response, exit, remote) in [
        (200, json!({"ok":true}), 0, "revoked"),
        (
            401,
            json!({"ok":false,"code":"UNAUTHENTICATED","message":"expired"}),
            0,
            "alreadyInvalid",
        ),
        (
            503,
            json!({"ok":false,"code":"UNAVAILABLE","message":"fixture unavailable"}),
            1,
            "unconfirmed",
        ),
    ] {
        let server = Server::new(vec![(status, response)]);
        let scratch = Scratch::new();
        let path = scratch.path("config.json");
        let mut credentials = serde_json::Map::new();
        credentials.insert(server.url.clone(), json!("stored-logout-secret"));
        fs::write(&path, json!({"credentials":credentials}).to_string()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        }
        let output = cli(&server, &scratch, &["logout"], false);
        let value = parsed(&output, exit);
        assert!(!String::from_utf8_lossy(&output.stdout).contains("stored-logout-secret"));
        let result = if exit == 0 {
            &value["result"]
        } else {
            assert_eq!(value["error"]["code"], "LOGOUT_REMOTE_UNCONFIRMED");
            &value["error"]["details"]
        };
        assert_eq!(result["credentialsRemoved"], true);
        assert_eq!(result["remoteSession"], remote);
        let config: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert!(config["credentials"].as_object().unwrap().is_empty());
        let requests = server.requests.lock().unwrap();
        assert_eq!(requests[0].path, "/api/logout");
        assert_eq!(
            requests[0].authorization.as_deref(),
            Some("Bearer stored-logout-secret")
        );
    }
}

#[test]
fn stdin_token_is_verified_scoped_saved_without_echo_and_personal_token_metadata_has_no_secret() {
    let server = Server::new(vec![
        (200, json!({"user":{"id":"oidc-user","name":"OIDC"}})),
        (
            200,
            json!({"ok":true,"token":"new-personal-secret","entry":{"id":"pat-1","label":"agent","fingerprint":"wa_cli_ab…1234"}}),
        ),
        (
            200,
            json!({"tokens":[{"id":"pat-1","label":"agent","fingerprint":"wa_cli_ab…1234"}]}),
        ),
        (200, json!({"ok":true})),
    ]);
    let scratch = Scratch::new();
    let mut child = Command::new(env!("CARGO_BIN_EXE_wa"))
        .args([
            "--server",
            &server.url,
            "--config",
            scratch.path("config.json").to_str().unwrap(),
            "login-token",
            "--token-stdin",
        ])
        .env_remove("WA_TOKEN")
        .env_remove("WA_SERVER")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(b"copied-oidc-cli-token\r\n")
        .unwrap();
    let output = child.wait_with_output().unwrap();
    let value = parsed(&output, 0);
    assert_eq!(value["result"]["credentialsSaved"], true);
    assert!(!String::from_utf8_lossy(&output.stdout).contains("copied-oidc-cli-token"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(scratch.path("config.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
    let created = parsed(
        &cli(
            &server,
            &scratch,
            &[
                "identity",
                "token",
                "create",
                "--label",
                "agent",
                "--ttl-hours",
                "12",
            ],
            false,
        ),
        0,
    );
    assert_eq!(created["result"]["token"], "new-personal-secret");
    let list = parsed(
        &cli(&server, &scratch, &["identity", "token", "list"], false),
        0,
    );
    assert!(!list.to_string().contains("new-personal-secret"));
    parsed(
        &cli(
            &server,
            &scratch,
            &["identity", "token", "revoke", "pat-1"],
            false,
        ),
        0,
    );
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests[0].path, "/api/me");
    assert_eq!(
        requests[0].authorization.as_deref(),
        Some("Bearer copied-oidc-cli-token")
    );
    assert_eq!(requests[1].body, json!({"label":"agent","ttlHours":12}));
    assert_eq!(requests[1].path, "/api/identity/cli-tokens");
    assert_eq!(requests[3].method, "DELETE");
    assert_eq!(requests[3].path, "/api/identity/cli-tokens/pat-1");
}
