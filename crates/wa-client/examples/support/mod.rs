use serde_json::json;
use std::{
    fs::File,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
use wa_client::DocumentSession;
use wa_core::Object;
pub(super) struct Server {
    child: Child,
    pub(super) binary: PathBuf,
    data: PathBuf,
    bind: String,
    log: PathBuf,
}
impl Server {
    pub(super) fn start(binary: PathBuf, data: PathBuf, bind: String, log: PathBuf) -> Self {
        let child = Self::spawn(&binary, &data, &bind, &log);
        Self {
            child,
            binary,
            data,
            bind,
            log,
        }
    }
    fn spawn(binary: &Path, data: &Path, bind: &str, log: &Path) -> Child {
        Command::new(binary)
            .args(["--bind", bind, "--data-dir"])
            .arg(data)
            .args(["--web-dir", "/no-web-required"])
            .env("WA_PUBLIC_SIGNUP", "true")
            .env_remove("WA_WORKSPACE_ROOT")
            .env_remove("WA_DEVICE_AUTHORITY")
            .stdout(File::create(log).unwrap())
            .stderr(Stdio::null())
            .spawn()
            .expect("start isolated wa-server")
    }
    pub(super) fn restart(&mut self) {
        self.child.kill().unwrap();
        self.child.wait().unwrap();
        self.child = Self::spawn(&self.binary, &self.data, &self.bind, &self.log);
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
pub(super) fn wait(
    a: &mut DocumentSession,
    b: &mut DocumentSession,
    label: &str,
    condition: impl Fn(&DocumentSession, &DocumentSession) -> bool,
) {
    let started = Instant::now();
    loop {
        a.poll();
        b.poll();
        a.mark_presented();
        b.mark_presented();
        if condition(a, b) {
            return;
        }
        assert!(
            started.elapsed() < Duration::from_secs(20),
            "{label}: {:?} {:?}",
            a.status(),
            b.status()
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}
pub(super) fn text(session: &DocumentSession) -> String {
    session
        .status()
        .objects
        .iter()
        .find(|o| o.id == "body")
        .map(|o| o.text.clone())
        .unwrap_or_default()
}
pub(super) fn object() -> Object {
    Object {
        id: "body".into(),
        kind: "code".into(),
        title: "한국어🙂 협업".into(),
        x: 10.,
        y: 20.,
        width: 400.,
        height: 300.,
        z: 0.,
        color: "#fff4b8".into(),
        parent_id: None,
        text: "시작🙂끝".into(),
        data: json!({"language":"rust"}),
        content_version: 1,
    }
}
