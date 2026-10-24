use super::*;
use std::{
    io::{Read, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::{self, Receiver},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
const MAX_FRAME: usize = 12 * 1024 * 1024;
static ACTIVE: AtomicUsize = AtomicUsize::new(0);
struct Process {
    child: Arc<Mutex<Child>>,
    stdin: ChildStdin,
    rx: Receiver<Result<RenderOutput>>,
}
fn kill(child: &Arc<Mutex<Child>>) {
    if let Ok(mut child) = child.lock() {
        #[cfg(unix)]
        {
            let _ = nix::sys::signal::killpg(
                nix::unistd::Pid::from_raw(child.id() as i32),
                nix::sys::signal::Signal::SIGKILL,
            );
        }
        let _ = child.kill();
    }
}
impl Drop for Process {
    fn drop(&mut self) {
        kill(&self.child);
        let _ = self.child.lock().unwrap().wait();
        ACTIVE.fetch_sub(1, Ordering::AcqRel);
    }
}
pub struct Host {
    binary: PathBuf,
    process: Mutex<Option<Process>>,
    live: Mutex<Option<Arc<Mutex<Child>>>>,
    stopped: AtomicBool,
    queued: AtomicUsize,
}
impl Host {
    pub fn new(binary: PathBuf) -> Self {
        Self {
            binary,
            process: Mutex::default(),
            live: Mutex::default(),
            stopped: AtomicBool::new(false),
            queued: AtomicUsize::new(0),
        }
    }
    pub fn shutdown(&self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(child) = self.live.lock().unwrap().as_ref() {
            kill(child);
        }
    }
    fn spawn(&self) -> Result<Process> {
        if ACTIVE.fetch_add(1, Ordering::AcqRel) >= 8 {
            ACTIVE.fetch_sub(1, Ordering::AcqRel);
            return Err(bad("동시 native GPU 효과는 최대 8개입니다"));
        }
        let mut command = Command::new(&self.binary);
        command.env_clear();
        for key in [
            "PATH",
            "LANG",
            "LC_ALL",
            "DISPLAY",
            "WAYLAND_DISPLAY",
            "XDG_RUNTIME_DIR",
            "HOME",
            "TMPDIR",
            "TMP",
            "TEMP",
            "SystemRoot",
            "WINDIR",
            "VK_ICD_FILENAMES",
            "VK_DRIVER_FILES",
            "WGPU_BACKEND",
            "LP_NUM_THREADS",
        ] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(
            if std::env::var_os("WA_MATERIAL_DIAGNOSTICS").is_some() {
                Stdio::inherit()
            } else {
                Stdio::null()
            },
        );
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let child = command.spawn();
        let mut child = match child {
            Ok(child) => child,
            Err(_) => {
                ACTIVE.fetch_sub(1, Ordering::AcqRel);
                return Err(bad("native GPU worker를 시작하지 못했습니다. 같은 배포의 wa-material-worker를 확인하세요"));
            }
        };
        let stdin = child.stdin.take().unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let child = Arc::new(Mutex::new(child));
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || loop {
            let result = read_frame(&mut stdout).and_then(|bytes| {
                let value: std::result::Result<RenderOutput, String> =
                    serde_json::from_slice(&bytes).map_err(|_| bad("GPU 응답 형식 오류"))?;
                value.map_err(bad)
            });
            let done = result.is_err();
            if tx.send(result).is_err() || done {
                break;
            }
        });
        *self.live.lock().unwrap() = Some(child.clone());
        Ok(Process { child, stdin, rx })
    }
    pub fn render(&self, request: &RenderRequest, cancel: &AtomicBool) -> Result<RenderOutput> {
        validate_request(request)?;
        if self.stopped.load(Ordering::Acquire) || cancel.load(Ordering::Acquire) {
            return Err(bad("GPU 효과가 취소되었습니다"));
        }
        if self.queued.fetch_add(1, Ordering::AcqRel) >= 32 {
            self.queued.fetch_sub(1, Ordering::AcqRel);
            return Err(bad("GPU 대기열은 최대 32개입니다"));
        }
        struct Queue<'a>(&'a AtomicUsize);
        impl Drop for Queue<'_> {
            fn drop(&mut self) {
                self.0.fetch_sub(1, Ordering::AcqRel);
            }
        }
        let _queue = Queue(&self.queued);
        let mut process = self.process.lock().unwrap();
        if self.stopped.load(Ordering::Acquire) {
            return Err(bad("GPU 효과가 종료되었습니다"));
        }
        if process.is_none() {
            *process = Some(self.spawn()?);
        }
        let worker = process.as_mut().unwrap();
        let finished = Arc::new(AtomicBool::new(false));
        let watchdog_finished = finished.clone();
        let child = worker.child.clone();
        thread::spawn(move || {
            let start = Instant::now();
            while !watchdog_finished.load(Ordering::Acquire) {
                if start.elapsed() > Duration::from_millis(DEADLINE_MS) {
                    kill(&child);
                    break;
                }
                thread::sleep(Duration::from_millis(10));
            }
        });
        let bytes = serde_json::to_vec(request).map_err(|_| bad("GPU 요청 직렬화 실패"))?;
        let written = write_frame(&mut worker.stdin, &bytes);
        let result = written.and_then(|_| {
            let start = Instant::now();
            loop {
                if cancel.load(Ordering::Acquire) || self.stopped.load(Ordering::Acquire) {
                    kill(&worker.child);
                    break Err(bad("GPU 효과가 취소되었습니다"));
                }
                match worker.rx.recv_timeout(Duration::from_millis(20)) {
                    Ok(value) => break value,
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        break Err(bad("GPU worker가 종료되었습니다"))
                    }
                    Err(_) => {
                        if start.elapsed() > Duration::from_millis(DEADLINE_MS + 200) {
                            kill(&worker.child);
                            break Err(bad("GPU 효과가 3초 제한을 초과했습니다"));
                        }
                    }
                }
            }
        });
        finished.store(true, Ordering::Release);
        if result.is_err() {
            process.take();
            *self.live.lock().unwrap() = None;
        }
        result
    }
}
impl Drop for Host {
    fn drop(&mut self) {
        self.shutdown();
    }
}
fn read_frame(input: &mut impl Read) -> Result<Vec<u8>> {
    let mut length = [0; 4];
    input
        .read_exact(&mut length)
        .map_err(|_| bad("GPU worker 응답이 끊겼습니다"))?;
    let length = u32::from_le_bytes(length) as usize;
    if length > MAX_FRAME {
        return Err(bad("GPU 메시지 크기 한도입니다"));
    }
    let mut bytes = vec![0; length];
    input
        .read_exact(&mut bytes)
        .map_err(|_| bad("GPU worker 응답이 끊겼습니다"))?;
    Ok(bytes)
}
fn write_frame(output: &mut impl Write, bytes: &[u8]) -> Result<()> {
    if bytes.len() > MAX_FRAME {
        return Err(bad("GPU 메시지 크기 한도입니다"));
    }
    output
        .write_all(&(bytes.len() as u32).to_le_bytes())
        .and_then(|_| output.write_all(bytes))
        .and_then(|_| output.flush())
        .map_err(|_| bad("GPU worker 연결이 끊겼습니다"))
}
pub fn worker_main() -> Result<()> {
    let mut input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    let mut gpu = None;
    while let Ok(bytes) = read_frame(&mut input) {
        let result = (|| {
            let request: RenderRequest =
                serde_json::from_slice(&bytes).map_err(|_| bad("GPU 요청 형식 오류"))?;
            validate_request(&request)?;
            if gpu.is_none() {
                gpu = Some(gpu::Renderer::new()?);
            }
            gpu.as_mut().unwrap().render(&request)
        })();
        let response: std::result::Result<RenderOutput, String> = result.map_err(|e| e.to_string());
        write_frame(
            &mut output,
            &serde_json::to_vec(&response).map_err(|_| bad("GPU 응답 직렬화 실패"))?,
        )?;
    }
    Ok(())
}
