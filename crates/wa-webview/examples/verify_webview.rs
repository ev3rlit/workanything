//! Actual native eframe/Wry child verification with a unique executable name.
//! It opens only self-owned test
//! windows and HTTP fixtures, then closes and writes a secret-free result.
use eframe::egui;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use wa_webview::{
    Content, HostEvent, MemoryAsset, PluginDocument, PluginRequest, PluginState, ViewRect,
    Viewport, WebContentHost,
};

struct Fixture {
    url: String,
    observations: Arc<Mutex<HashMap<String, String>>>,
    stop: Arc<AtomicBool>,
}
impl Fixture {
    fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let observations = Arc::new(Mutex::new(HashMap::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let observed = observations.clone();
        let stopping = stop.clone();
        std::thread::spawn(move || {
            while !stopping.load(Ordering::Acquire) {
                let Ok((mut stream, _)) = listener.accept() else {
                    std::thread::sleep(Duration::from_millis(5));
                    continue;
                };
                stream
                    .set_read_timeout(Some(Duration::from_millis(100)))
                    .unwrap();
                let mut bytes = [0u8; 8192];
                let Ok(count) = stream.read(&mut bytes) else {
                    continue;
                };
                if count == 0 {
                    continue;
                }
                let request = String::from_utf8_lossy(&bytes[..count]);
                let path = request
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("/");
                let cookie = request
                    .lines()
                    .find_map(|line| {
                        line.strip_prefix("Cookie: ")
                            .or_else(|| line.strip_prefix("cookie: "))
                    })
                    .unwrap_or("")
                    .to_owned();
                let (header, body) = if path.starts_with("/set/") {
                    let id = path.trim_start_matches("/set/");
                    let value = if id == "a" { "alpha" } else { "beta" };
                    (format!("Set-Cookie: wa_private={value}; Path=/; SameSite=Lax\r\n"),format!("<!doctype html><meta charset=utf-8><h1>Private {id}</h1><input aria-label='native input'><script>setInterval(()=>fetch('/report/{id}').catch(()=>{{}}),100)</script>"))
                } else if let Some(id) = path.strip_prefix("/report/") {
                    observed.lock().unwrap().insert(id.into(), cookie);
                    (String::new(), "ok".into())
                } else if path == "/fresh/c" {
                    observed.lock().unwrap().insert("fresh".into(), cookie);
                    (
                        String::new(),
                        "<!doctype html><h1>Fresh private session</h1>".into(),
                    )
                } else {
                    observed
                        .lock()
                        .unwrap()
                        .insert("unexpected".into(), path.into());
                    (String::new(), "blocked test request".into())
                };
                let response=format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n{header}\r\n{body}",body.len());
                let _ = stream.write_all(response.as_bytes());
            }
        });
        Self {
            url,
            observations,
            stop,
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

struct Probe {
    fixture: Fixture,
    hosts: Vec<WebContentHost>,
    started: Instant,
    output: PathBuf,
    stage: u8,
    plugin: Option<Value>,
    error: Option<String>,
    finished: bool,
}
impl Probe {
    fn rect(index: usize) -> Viewport {
        let rect = ViewRect {
            x: 20.0 + index as f64 * 310.0,
            y: 70.0,
            width: 290.0,
            height: 250.0,
        };
        Viewport {
            rect,
            clip: ViewRect {
                x: 0.0,
                y: 55.0,
                width: 960.0,
                height: 300.0,
            },
            visible: true,
            occluded: false,
        }
    }
    fn run(&mut self, frame: &eframe::Frame) -> Result<(), String> {
        if self.stage == 0 {
            for id in ["a", "b"] {
                let content = Content::remote(format!("{}/set/{id}", self.fixture.url), true)
                    .map_err(|e| e.to_string())?;
                self.hosts.push(
                    WebContentHost::open(frame, content, Self::rect(self.hosts.len()))
                        .map_err(|e| e.to_string())?,
                );
            }
            let source = format!(
                r#"<h1>Opaque plugin</h1><script>workAnything.ready.then(async state=>{{let storageBlocked=false,parentBlocked=false;try{{localStorage.setItem('x','x')}}catch{{storageBlocked=true}}try{{parent.document.body}}catch{{parentBlocked=true}}let networkBlocked=false;try{{await fetch('{}/forbidden')}}catch{{networkBlocked=true}}const asset=await workAnything.asset('fixture.txt');workAnything.patch({{probe:{{storageBlocked,parentBlocked,networkBlocked,asset:asset.dataUrl}}}},state.revision).catch(()=>{{}})}})</script>"#,
                self.fixture.url
            );
            let content = Content::plugin(PluginDocument {
                source,
                state: PluginState {
                    object: json!({"id":"fixture","data":{"pluginId":"test"}}),
                    revision: "fixture-r1".into(),
                    read_only: false,
                    host_api_version: 1,
                },
                assets: vec![MemoryAsset {
                    path: "fixture.txt".into(),
                    mime: "text/plain".into(),
                    bytes: b"device-private-asset".to_vec(),
                }],
            })
            .map_err(|e| e.to_string())?;
            self.hosts.push(
                WebContentHost::open(frame, content, Self::rect(2)).map_err(|e| e.to_string())?,
            );
            self.stage = 1;
        }
        for (index, host) in self.hosts.iter_mut().enumerate() {
            host.layout(Self::rect(index)).map_err(|e| e.to_string())?;
            for event in host.events() {
                if let HostEvent::Plugin(request) = event {
                    match request {
                        PluginRequest::Ready { request_id }
                        | PluginRequest::Read { request_id } => host
                            .respond(
                                &request_id,
                                true,
                                serde_json::to_value(host.plugin_state().unwrap()).unwrap(),
                            )
                            .map_err(|e| e.to_string())?,
                        PluginRequest::Asset { request_id, path } => host
                            .respond(
                                &request_id,
                                true,
                                host.plugin_asset(&path).map_err(|e| e.to_string())?,
                            )
                            .map_err(|e| e.to_string())?,
                        PluginRequest::Device { request_id, .. } => host.respond(&request_id,false,json!({"code":"DEVICE_REVIEW_REQUIRED","message":"native owner review is separate"})).map_err(|e|e.to_string())?,
                        PluginRequest::ProposePatch {
                            request_id,
                            changes,
                            expected_revision,
                        } => {
                            if expected_revision != "fixture-r1" {
                                return Err("plugin revision was lost".into());
                            }
                            self.plugin = changes.get("probe").cloned();
                            host.respond(&request_id, true, json!({"reviewed":true}))
                                .map_err(|e| e.to_string())?;
                        }
                    }
                }
            }
        }
        if self.stage == 1 && self.started.elapsed() > Duration::from_secs(2) {
            let observed = self.fixture.observations.lock().unwrap().clone();
            if observed
                .get("a")
                .is_some_and(|v| v.contains("wa_private=alpha"))
                && observed
                    .get("b")
                    .is_some_and(|v| v.contains("wa_private=beta"))
                && self.plugin.is_some()
            {
                let probe = self.plugin.as_ref().unwrap();
                for key in ["storageBlocked", "parentBlocked", "networkBlocked"] {
                    if probe[key] != true {
                        return Err(format!("opaque plugin invariant failed: {key}"));
                    }
                }
                if probe["asset"] != "data:text/plain;base64,ZGV2aWNlLXByaXZhdGUtYXNzZXQ=" {
                    return Err("private packaged asset bridge failed".into());
                }
                if observed.contains_key("unexpected") {
                    return Err("plugin CSP allowed network request".into());
                }
                let host = &mut self.hosts[0];
                host.zoom(1.25).map_err(|e| e.to_string())?;
                host.focus().map_err(|e| e.to_string())?;
                let mut clipped = Self::rect(0);
                clipped.clip = ViewRect {
                    x: 40.0,
                    y: 90.0,
                    width: 140.0,
                    height: 130.0,
                };
                host.layout(clipped).map_err(|e| e.to_string())?;
                clipped.occluded = true;
                host.layout(clipped).map_err(|e| e.to_string())?;
                if host.focus().is_ok() {
                    return Err("hidden content stole focus".into());
                }
                self.hosts.clear();
                self.hosts.push(
                    WebContentHost::open(
                        frame,
                        Content::remote(format!("{}/fresh/c", self.fixture.url), true)
                            .map_err(|e| e.to_string())?,
                        Self::rect(0),
                    )
                    .map_err(|e| e.to_string())?,
                );
                self.stage = 2;
            }
        }
        if self.stage == 2 {
            let fresh = self
                .fixture
                .observations
                .lock()
                .unwrap()
                .get("fresh")
                .cloned();
            if let Some(cookie) = fresh {
                if !cookie.is_empty() {
                    return Err("reopened incognito session retained cookies".into());
                }
                self.stage = 3;
            }
        }
        Ok(())
    }
    fn save(&mut self) {
        self.hosts.clear();
        let hash = |source: &[u8]| format!("{:x}", Sha256::digest(source));
        let sources = json!({"crates/wa-webview/src/lib.rs":hash(include_bytes!("../src/lib.rs")),"crates/wa-webview/src/bridge.rs":hash(include_bytes!("../src/bridge.rs")),"crates/wa-webview/src/document.rs":hash(include_bytes!("../src/document.rs")),"crates/wa-webview/examples/verify_webview.rs":hash(include_bytes!("verify_webview.rs")),"crates/wa-webview/Cargo.toml":hash(include_bytes!("../Cargo.toml"))});
        let binary = std::env::current_exe()
            .ok()
            .and_then(|path| std::fs::read(path).ok())
            .map(|bytes| hash(&bytes));
        let compiler = std::process::Command::new("rustc")
            .arg("--version")
            .output()
            .ok()
            .map(|v| String::from_utf8_lossy(&v.stdout).trim().to_owned());
        let result = json!({"schema":1,"success":self.error.is_none()&&self.stage==3,"elapsedMs":self.started.elapsed().as_millis(),"os":std::env::consts::OS,"arch":std::env::consts::ARCH,"wryVersion":"0.53.5","sourceSha256":sources,"executableObservedSha256":binary,"compiler":compiler,"tests":["native eframe parent and wry child creation","two independent incognito cookie stores","opaque sandbox plugin SDK ready/read/asset/proposal","plugin DOM/storage/network boundary","native zoom/clip/occlusion/focus cleanup","new incognito session after child destruction"],"pluginProbe":self.plugin,"error":self.error,"scope":"actual native test harness; product multi-user UI and pixel/IME/Wayland verification remain separate"});
        if let Some(parent) = self.output.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(&self.output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{}", serde_json::to_string(&result).unwrap());
        self.finished = true;
    }
}
impl eframe::App for Probe {
    fn update(&mut self, ctx: &egui::Context, frame: &mut eframe::Frame) {
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.heading("Rust WebView native verification");
            ui.label("Self-owned fixtures only · independent private stores · opaque plugin");
        });
        if self.finished {
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            return;
        }
        if let Err(error) = self.run(frame) {
            self.error = Some(error);
        }
        if self.started.elapsed() > Duration::from_secs(20) && self.stage != 3 {
            self.error = Some(format!(
                "native verification timeout at stage {}",
                self.stage
            ));
        }
        if self.error.is_some() || self.stage == 3 {
            self.save();
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
        }
        ctx.request_repaint_after(Duration::from_millis(30));
    }
}
fn main() -> eframe::Result {
    let output = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .expect("result output path is required");
    let app = Probe {
        fixture: Fixture::start(),
        hosts: vec![],
        started: Instant::now(),
        output,
        stage: 0,
        plugin: None,
        error: None,
        finished: false,
    };
    eframe::run_native(
        "WorkAnything web content verification",
        eframe::NativeOptions {
            viewport: egui::ViewportBuilder::default().with_inner_size([980.0, 400.0]),
            ..Default::default()
        },
        Box::new(move |_| Ok(Box::new(app))),
    )
}
