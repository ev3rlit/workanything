use super::{eventually, request};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::{
    error::Error,
    io::{Read, Write},
    path::Path,
    thread,
    time::{Duration, Instant},
};
use wa_device::DeviceService;
fn grant(device: &DeviceService, path: &str, operation: Value) -> Value {
    device
        .request(
            "POST",
            &format!("{path}/extensions/grants"),
            Some(&json!({"objectId":"extension-runtime","operation":operation,"confirm":true})),
        )
        .unwrap()
}
fn run(device: &DeviceService, path: &str, grant: &Value) -> Value {
    device
        .request(
            "POST",
            &format!(
                "{path}/extensions/grants/{}/run",
                grant["grantId"].as_str().unwrap()
            ),
            Some(&json!({"confirm":true,"requestDigest":grant["requestDigest"]})),
        )
        .unwrap()
}
pub fn verify(
    devices: [&DeviceService; 2],
    root: &Path,
    http: &Client,
    authority: (&str, &str),
    canvas: &str,
) -> Result<Vec<&'static str>, Box<dyn Error>> {
    let [owner, other] = devices;
    let (base, manager) = authority;
    let path = format!("/api/canvases/{canvas}/runtime");
    let manifest: Value = serde_json::from_str(include_str!(
        "../../../wa-server/tests/fixtures/counter-v1.json"
    ))?;
    request(http, base, manager, "POST", "/plugins", Some(manifest));
    let doc = request(
        http,
        base,
        manager,
        "GET",
        &format!("/canvases/{canvas}"),
        None,
    );
    request(
        http,
        base,
        manager,
        "POST",
        &format!("/canvases/{canvas}/commands"),
        Some(
            json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"device-extension-object","expectedRevision":doc["revision"],"operations":[{"type":"create","object":{"id":"extension-runtime","kind":"plugin:org.workanything.counter","title":"Pinned custom runtime","x":0,"y":500,"width":300,"height":200,"data":{"count":0,"pluginVersion":"1.0.0"},"contentVersion":1}}]}),
        ),
    );
    let http_grant = grant(
        owner,
        &path,
        json!({"type":"http.get","url":format!("{base}/api/health"),"headers":{"X-Fixture-Private":"EXTENSION-PRIVATE-HEADER"}}),
    );
    let id = http_grant["grantId"].as_str().unwrap();
    assert!(owner
        .request(
            "POST",
            &format!("{path}/extensions/grants/{id}/run"),
            Some(&json!({"confirm":true,"requestDigest":"changed"}))
        )
        .is_err());
    assert_eq!(run(owner, &path, &http_grant)["result"]["status"], 200);
    assert!(other
        .request(
            "POST",
            &format!("{path}/extensions/grants/{id}/run"),
            Some(&json!({"confirm":true,"requestDigest":http_grant["requestDigest"]}))
        )
        .is_err());
    let file = grant(
        owner,
        &path,
        json!({"type":"workspace.read","workspaceId":"same-logical-id","path":"marker.txt"}),
    );
    assert_eq!(
        STANDARD.decode(
            run(owner, &path, &file)["result"]["content"]
                .as_str()
                .unwrap()
        )?,
        b"ALICE-PRIVATE"
    );
    assert!(owner.request("POST",&format!("{path}/extensions/grants"),Some(&json!({"objectId":"extension-runtime","operation":{"type":"workspace.read","workspaceId":"same-logical-id","path":"../outside"},"confirm":true}))).is_err());
    let connection=owner.request("POST",&format!("{path}/connections"),Some(&json!({"engine":"sqlite","sqlitePath":root.join("sample.db").to_string_lossy(),"tls":"disabled"})))?;
    let connection = connection["connectionId"].as_str().unwrap();
    let db = grant(
        owner,
        &path,
        json!({"type":"db.query","connectionId":connection,"query":{"sql":"SELECT 42 AS answer","params":[]}}),
    );
    assert_eq!(run(owner, &path, &db)["result"]["rows"][0][0], 42);
    let doc = request(
        http,
        base,
        manager,
        "GET",
        &format!("/canvases/{canvas}"),
        None,
    );
    let preview=owner.request("POST",&format!("{path}/code/preview"),Some(&json!({"objectId":"run-code","language":"bash","workspaceId":"same-logical-id","expectedRevision":doc["revision"],"timeoutMs":3000})))?;
    let preview = preview["run"]["id"].as_str().unwrap();
    let review = owner.request(
        "GET",
        &format!("{path}/extensions/code-previews/{preview}"),
        None,
    )?;
    assert_eq!(review["run"]["source"], "cat marker.txt");
    let code = grant(owner, &path, json!({"type":"code.run","previewId":preview}));
    let output = run(owner, &path, &code);
    assert!(output["result"]["stdout"]
        .as_str()
        .unwrap()
        .contains("ALICE-PRIVATE"));
    assert_eq!(output["documentChanged"], false);
    owner.request("DELETE", &format!("{path}/extensions/grants/{id}"), None)?;
    assert!(owner
        .request(
            "POST",
            &format!("{path}/extensions/grants/{id}/run"),
            Some(&json!({"confirm":true,"requestDigest":http_grant["requestDigest"]}))
        )
        .is_err());
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let address = listener.local_addr()?;
    let (accepted, waiting) = std::sync::mpsc::channel();
    thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut request = [0; 4096];
            let _ = stream.read(&mut request);
            let _ = accepted.send(());
            thread::sleep(Duration::from_secs(3));
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nlate");
        }
    });
    let slow = grant(
        owner,
        &path,
        json!({"type":"http.get","url":format!("http://{address}/slow")}),
    );
    let client = owner.client();
    let route = format!(
        "{path}/extensions/grants/{}/run",
        slow["grantId"].as_str().unwrap()
    );
    let digest = slow["requestDigest"].clone();
    let job = thread::spawn(move || {
        client.request(
            "POST",
            &route,
            Some(&json!({"confirm":true,"requestDigest":digest})),
        )
    });
    waiting.recv_timeout(Duration::from_secs(8))?;
    let start = Instant::now();
    owner.request(
        "DELETE",
        &format!(
            "{path}/extensions/grants/{}",
            slow["grantId"].as_str().unwrap()
        ),
        None,
    )?;
    assert!(job.join().unwrap().is_err());
    assert!(start.elapsed() < Duration::from_secs(2));
    request(
        http,
        base,
        manager,
        "POST",
        "/plugins/org.workanything.counter/versions/1.0.0",
        Some(json!({"enabled":false})),
    );
    let file_id = file["grantId"].as_str().unwrap();
    assert!(owner
        .request(
            "POST",
            &format!("{path}/extensions/grants/{file_id}/run"),
            Some(&json!({"confirm":true,"requestDigest":file["requestDigest"]}))
        )
        .is_err());
    let file_path = format!("{path}/workspaces/same-logical-id/file");
    owner.request(
        "PUT",
        &file_path,
        Some(&json!({"path":"cas.txt","content":STANDARD.encode("first"),"confirm":true})),
    )?;
    let snapshot = owner.request("GET", &format!("{file_path}?path=cas.txt"), None)?;
    let first = owner.client();
    let second = owner.client();
    let a = file_path.clone();
    let b = file_path.clone();
    let body = json!({"path":"cas.txt","content":STANDARD.encode("changed"),"expectedSha256":snapshot["sha256"],"confirm":true});
    let second_body = body.clone();
    let a = thread::spawn(move || first.request("PUT", &a, Some(&body)));
    let b = thread::spawn(move || second.request("PUT", &b, Some(&second_body)));
    let successes = usize::from(a.join().unwrap().is_ok()) + usize::from(b.join().unwrap().is_ok());
    assert_eq!(successes, 1);
    std::fs::write(root.join("large.txt"), vec![b'x'; 2 * 1024 * 1024])?;
    assert!(owner.request("PUT",&file_path,Some(&json!({"path":"large.txt","content":STANDARD.encode("no"),"expectedSha256":"invalid","confirm":true}))).is_err());
    assert_eq!(
        std::fs::metadata(root.join("large.txt"))?.len(),
        2 * 1024 * 1024
    );
    let doc = request(
        http,
        base,
        manager,
        "GET",
        &format!("/canvases/{canvas}"),
        None,
    );
    let text = serde_json::to_string(&doc)?;
    assert!(!text.contains("EXTENSION-PRIVATE-HEADER"));
    assert!(!text.contains("ALICE-PRIVATE"));
    eventually(|| {
        owner
            .request("GET", &format!("{path}/extensions/grants"), None)
            .is_ok()
    });
    Ok(vec![
        "custom-device-grant-fixed-package-owner-digest-http-read-and-foreign-denial",
        "custom-device-grant-canonical-workspace-read-without-document-publication",
        "custom-device-grant-actual-private-sqlite-readonly-query",
        "custom-device-grant-reviewed-current-code-preview-real-execution",
        "custom-device-grant-revoke-cancels-inflight-http-and-package-disable-rejects",
        "file-write-same-digest-concurrency-has-one-success-and-bounded-existing-read",
    ])
}
