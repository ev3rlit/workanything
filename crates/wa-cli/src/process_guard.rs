//! A desktop worker's parent-pipe lease also owns its separately grouped tools.
use std::{
    collections::HashSet,
    io::Read,
    sync::{Mutex, MutexGuard, OnceLock},
};
#[derive(Default)]
pub struct State {
    pub closed: bool,
    pub groups: HashSet<i32>,
}
fn state() -> &'static Mutex<State> {
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    STATE.get_or_init(Mutex::default)
}
pub fn lock() -> MutexGuard<'static, State> {
    state().lock().unwrap_or_else(|p| p.into_inner())
}
pub fn remove(pid: i32) {
    lock().groups.remove(&pid);
}
pub fn verify_program(path: &std::path::Path) -> bool {
    let Ok(expected) = std::env::var("WA_WORKER_EXECUTABLE_SHA256") else {
        return true;
    };
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    if !file
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= 256 * 1024 * 1024)
    {
        return false;
    }
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    let mut bytes = [0u8; 16384];
    loop {
        let Ok(n) = file.read(&mut bytes) else {
            return false;
        };
        if n == 0 {
            break;
        }
        hash.update(&bytes[..n]);
    }
    format!("{:x}", hash.finalize()) == expected
}
pub fn start() {
    if std::env::var("WA_WORKER_PARENT_PIPE").as_deref() != Ok("1") {
        return;
    }
    std::thread::spawn(|| {
        let mut bytes = [0u8; 128];
        let mut stdin = std::io::stdin();
        while stdin.read(&mut bytes).is_ok_and(|n| n > 0) {}
        let mut state = lock();
        state.closed = true;
        #[cfg(unix)]
        for pid in &state.groups {
            let _ = nix::sys::signal::killpg(
                nix::unistd::Pid::from_raw(*pid),
                nix::sys::signal::Signal::SIGKILL,
            );
        }
        std::process::exit(0);
    });
}
