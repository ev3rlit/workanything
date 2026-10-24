//! Opt-in local timing diagnostics. Never record user text, IDs or credentials.
use std::{
    io::Write,
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::Instant,
};

pub struct FrameMetrics(Option<Active>);
struct Active {
    path: PathBuf,
    began: Instant,
    last: Instant,
    interval: Option<f64>,
    phases: Vec<(&'static str, f64)>,
}
impl FrameMetrics {
    pub fn begin() -> Self {
        static PATH: OnceLock<Option<PathBuf>> = OnceLock::new();
        static PREVIOUS: Mutex<Option<Instant>> = Mutex::new(None);
        let Some(path) = PATH.get_or_init(|| std::env::var_os("WA_FRAME_TRACE").map(Into::into))
        else {
            return Self(None);
        };
        let now = Instant::now();
        let interval = PREVIOUS
            .lock()
            .ok()
            .and_then(|mut previous| previous.replace(now))
            .map(|previous| now.duration_since(previous).as_secs_f64() * 1000.);
        Self(Some(Active {
            path: path.clone(),
            began: now,
            last: now,
            interval,
            phases: Vec::with_capacity(8),
        }))
    }
    pub fn mark(&mut self, label: &'static str) {
        if let Some(active) = &mut self.0 {
            let now = Instant::now();
            active
                .phases
                .push((label, now.duration_since(active.last).as_secs_f64() * 1000.));
            active.last = now;
        }
    }
    pub fn finish(self, objects: usize, input_events: usize, previous_cpu: Option<f32>) {
        let Some(active) = self.0 else { return };
        if std::fs::metadata(&active.path).is_ok_and(|metadata| metadata.len() > 4 * 1024 * 1024) {
            return;
        }
        let record = serde_json::json!({"kind":"native-update-timing","updateIntervalMs":active.interval,"updateWorkMs":active.began.elapsed().as_secs_f64()*1000.,"phasesMs":active.phases,"objects":objects,"inputEventCount":input_events,"eframePreviousCpuMs":previous_cpu.map(|seconds|seconds*1000.),"scope":"App::update phases only; interval includes time outside update; not a presented-frame timestamp"});
        let mut options = std::fs::OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        if let Ok(mut file) = options.open(active.path) {
            let _ = writeln!(file, "{record}");
        }
    }
}
