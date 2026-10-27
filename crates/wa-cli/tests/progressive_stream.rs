use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

fn setup(endpoint: &str) -> tempfile::TempDir {
    let directory = tempfile::tempdir().unwrap();
    let key = serde_json::to_string(&("http://127.0.0.1:4780", "agent", "local-ui")).unwrap();
    let config = json!({"adapters":{key:{"id":"local-ui","label":"Local test","model":"test","transport":"local-http","endpoint":endpoint,"maxTokens":512,"timeoutSeconds":5}}});
    let file = directory.path().join("config.json");
    std::fs::write(&file, config.to_string()).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
    }
    std::fs::write(
        directory.path().join("request.json"),
        json!({"prompt":"한글 UI를 작성하세요"}).to_string(),
    )
    .unwrap();
    directory
}
fn cli(directory: &tempfile::TempDir) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_wa"));
    command
        .args(["--server", "http://127.0.0.1:4780", "--config"])
        .arg(directory.path().join("config.json"))
        .args([
            "agent",
            "ui-stream",
            "--adapter",
            "local-ui",
            "--run-id",
            "test-ui",
            "--input",
        ])
        .arg(directory.path().join("request.json"))
        .env_remove("WA_TOKEN")
        .env_remove("WA_SERVER")
        .env_remove("WA_DEVICE_DESCRIPTOR")
        .env_remove("WA_WORKER_PARENT_PIPE");
    command
}
fn request(socket: &mut std::net::TcpStream) -> Value {
    socket
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut bytes = Vec::new();
    let mut block = [0u8; 4096];
    let (end, length) = loop {
        let count = socket.read(&mut block).unwrap();
        assert!(count > 0);
        bytes.extend_from_slice(&block[..count]);
        if let Some(start) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
            let headers = String::from_utf8_lossy(&bytes[..start]);
            let length = headers
                .lines()
                .find_map(|line| {
                    line.to_lowercase()
                        .strip_prefix("content-length:")
                        .map(|n| n.trim().parse::<usize>().unwrap())
                })
                .unwrap();
            break (start + 4, length);
        }
    };
    while bytes.len() < end + length {
        let n = socket.read(&mut block).unwrap();
        assert!(n > 0);
        bytes.extend_from_slice(&block[..n]);
    }
    serde_json::from_slice(&bytes[end..end + length]).unwrap()
}

#[test]
fn http_sse_emits_received_text_before_provider_finishes() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let directory = setup(&format!(
        "http://{}/v1/chat/completions",
        listener.local_addr().unwrap()
    ));
    let (release_tx, release_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        assert_eq!(request(&mut socket)["stream"], true);
        socket
            .write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n",
            )
            .unwrap();
        let data = format!(
            "data: {}\n\n",
            json!({"choices":[{"delta":{"content":"한글 첫 패치\n"}}]})
        );
        // Split a Korean multi-byte character as well as the SSE line.
        for byte in data.as_bytes() {
            socket.write_all(&[*byte]).unwrap();
        }
        socket.flush().unwrap();
        release_rx.recv_timeout(Duration::from_secs(4)).unwrap();
        socket.write_all(b"data: [DONE]\n\n").unwrap();
    });
    let mut child = cli(&directory).stdout(Stdio::piped()).spawn().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let first: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    assert_eq!(first["seq"], 1);
    assert_eq!(first["capability"], "patch-stream");
    let patch: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    assert_eq!(patch["text"], "한글 첫 패치\n");
    assert!(patch.get("done").is_none());
    assert!(child.try_wait().unwrap().is_none());
    release_tx.send(()).unwrap();
    let done: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    assert_eq!(done["done"], true);
    assert_eq!(done["seq"], 3);
    assert!(done.get("error").is_none());
    assert!(child.wait().unwrap().success());
    server.join().unwrap();
}

#[test]
fn complete_json_response_is_explicitly_final_only() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let directory = setup(&format!(
        "http://{}/v1/chat/completions",
        listener.local_addr().unwrap()
    ));
    let server = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        request(&mut socket);
        let body=json!({"choices":[{"message":{"content":"{\"root\":\"one\",\"elements\":{}}"},"finish_reason":"stop"}]}).to_string();
        write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
    });
    let output = cli(&directory).output().unwrap();
    assert!(output.status.success());
    let values: Vec<Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(values.len(), 3);
    assert!(values.iter().all(|v| v["capability"] == "final-only"));
    assert_eq!(values[1]["text"], "{\"root\":\"one\",\"elements\":{}}");
    assert_eq!(values[2]["done"], true);
    server.join().unwrap();
}

#[cfg(unix)]
#[test]
fn stdio_is_received_before_exit_and_parent_pipe_cancels_the_process() {
    let directory = setup("http://127.0.0.1:8089/v1/chat/completions");
    let file = directory.path().join("config.json");
    let mut config: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    let profile = config["adapters"]
        .as_object_mut()
        .unwrap()
        .values_mut()
        .next()
        .unwrap();
    profile["transport"] = json!("stdio");
    profile["command"] = json!("/bin/sh");
    profile["allowProcess"] = json!(true);
    profile["args"] = json!(["-c", "cat >/dev/null; test -z \"$WA_PRIVATE_TEST\" || exit 7; printf '%s\\n' '{\"op\":\"add\",\"path\":\"/root\",\"value\":\"layout\"}'; sleep 30"]);
    profile.as_object_mut().unwrap().remove("endpoint");
    std::fs::write(&file, config.to_string()).unwrap();
    let mut child = cli(&directory)
        .env("WA_WORKER_PARENT_PIPE", "1")
        .env("WA_PRIVATE_TEST", "must-not-reach-model")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let first: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    assert_eq!(first["seq"], 1);
    let patch: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    assert!(patch["text"].as_str().unwrap().contains("/root"));
    assert!(child.try_wait().unwrap().is_none());
    drop(child.stdin.take());
    let started = std::time::Instant::now();
    while child.try_wait().unwrap().is_none() {
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "parent pipe did not stop the UI CLI"
        );
        thread::sleep(Duration::from_millis(10));
    }
}

#[cfg(unix)]
#[test]
fn final_only_stdio_receives_complete_spec_instructions_and_preserves_prompt() {
    let directory = setup("http://127.0.0.1:8089/v1/chat/completions");
    let file = directory.path().join("config.json");
    let captured = directory.path().join("actual-provider-request.json");
    let mut config: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    let profile = config["adapters"]
        .as_object_mut()
        .unwrap()
        .values_mut()
        .next()
        .unwrap();
    profile["transport"] = json!("stdio");
    profile["command"] = json!("/bin/sh");
    profile["allowProcess"] = json!(true);
    profile["responsePath"] = json!("/answer");
    profile["args"] = json!(["-c", "cat > \"$1\"; printf '%s' '{\"answer\":\"{\\\"root\\\":\\\"one\\\",\\\"elements\\\":{}}\"}'", "fixture", captured]);
    profile.as_object_mut().unwrap().remove("endpoint");
    std::fs::write(&file, config.to_string()).unwrap();
    let output = cli(&directory).output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let received: Value = serde_json::from_slice(&std::fs::read(captured).unwrap()).unwrap();
    assert_eq!(received["request"]["format"], "ui-spec-json");
    assert_eq!(received["request"]["prompt"], "한글 UI를 작성하세요");
    let instructions = received["instructions"].as_str().unwrap();
    assert!(instructions.contains("one complete WorkAnything UI Spec JSON"));
    assert!(!instructions.contains("one JSON Patch object per line"));
    let events: Vec<Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(events.len(), 3);
    assert!(events
        .iter()
        .all(|event| event["capability"] == "final-only"));
    assert_eq!(events[1]["text"], "{\"root\":\"one\",\"elements\":{}}");
    assert_eq!(events[2]["done"], true);
}

#[test]
fn provider_output_limit_ends_with_safe_error_and_failure_exit() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let directory = setup(&format!(
        "http://{}/v1/chat/completions",
        listener.local_addr().unwrap()
    ));
    let server = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        request(&mut socket);
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: {\"choices\":[{\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n").unwrap();
    });
    let output = cli(&directory).output().unwrap();
    assert!(!output.status.success());
    let events: Vec<Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(events.len(), 2);
    assert_eq!(events[1]["done"], true);
    assert!(events[1]["error"].as_str().unwrap().contains("한도"));
    assert_eq!(events[1]["runId"], "test-ui");
    server.join().unwrap();
}
