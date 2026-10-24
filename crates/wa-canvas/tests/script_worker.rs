use serde_json::json;
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
fn root(source: &str) -> wa_core::Object {
    wa_core::Object {
        id: "script".into(),
        kind: "script".into(),
        title: "Script".into(),
        x: 0.,
        y: 0.,
        width: 300.,
        height: 200.,
        z: 0.,
        color: "#fff".into(),
        parent_id: None,
        text: source.into(),
        content_version: 1,
        data: json!({"script":{"namespace":"workanything.script.v1","inputs":{},"values":{}}}),
    }
}
#[test]
fn native_worker_executes_without_node_and_cancel_reaps_its_process() {
    let worker = Path::new(env!("CARGO_BIN_EXE_wa-script-worker"));
    let nodes = wa_canvas::run_script_isolated(
        worker,
        &root("()=>[{id:'a',kind:'text',text:'한글🙂',color:'#ffffff'}]"),
        Arc::new(AtomicBool::new(false)),
    )
    .unwrap();
    assert_eq!(nodes[0].text, "한글🙂");
    let cancel = Arc::new(AtomicBool::new(false));
    let signal = cancel.clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(30));
        signal.store(true, Ordering::Relaxed);
    });
    let started = Instant::now();
    let result =
        wa_canvas::run_script_isolated(worker, &root("()=>{while(true){}return []}"), cancel);
    thread.join().unwrap();
    assert!(result.is_err());
    assert!(started.elapsed() < Duration::from_secs(2));
}
#[test]
fn worker_hard_deadline_covers_native_intrinsics_too() {
    let started = Instant::now();
    let result = wa_canvas::run_script_isolated(
        Path::new(env!("CARGO_BIN_EXE_wa-script-worker")),
        &root("()=>{return /^(a+)+$/.test('a'.repeat(20000)+'b')?[]:[]}"),
        Arc::new(AtomicBool::new(false)),
    );
    assert!(result.is_err());
    assert!(started.elapsed() < Duration::from_secs(4));
}

#[test]
fn worker_stops_when_owning_desktop_pipe_closes_even_in_native_intrinsic() {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new(env!("CARGO_BIN_EXE_wa-script-worker"))
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    writeln!(
        stdin,
        "{}",
        serde_json::to_string(&root(
            "()=>{return /^(a+)+$/.test('a'.repeat(20000)+'b')?[]:[]}"
        ))
        .unwrap()
    )
    .unwrap();
    stdin.flush().unwrap();
    std::thread::sleep(Duration::from_millis(50));
    drop(stdin);
    let started = Instant::now();
    let stopped = loop {
        if child.try_wait().unwrap().is_some() {
            break true;
        }
        if started.elapsed() > Duration::from_secs(1) {
            break false;
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let _ = child.kill();
    let _ = child.wait();
    assert!(stopped);
}
