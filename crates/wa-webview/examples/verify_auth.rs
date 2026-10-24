//! Opt-in native Keycloak fixture. Credentials are read from a private file;
//! only provider DOM automation is used, never the legacy product web UI.
#[cfg(not(feature = "verification"))]
fn main() {
    panic!("explicit verification feature is required");
}

#[cfg(feature = "verification")]
mod probe {
    use eframe::egui;
    use serde::Deserialize;
    use serde_json::{json, Value};
    use sha2::{Digest, Sha256};
    use std::{
        path::PathBuf,
        sync::mpsc,
        time::{Duration, Instant},
    };
    use wa_webview::{
        auth::{AuthConfig, AuthCookies, AuthHost, AuthPrepared, VerifiedAuth},
        ViewRect, Viewport,
    };
    use zeroize::Zeroize;

    #[derive(Deserialize)]
    struct Config {
        endpoint: String,
        username: String,
        password: String,
        email: String,
    }
    impl Drop for Config {
        fn drop(&mut self) {
            self.password.zeroize();
        }
    }
    enum Event {
        Prepared(Result<AuthPrepared, String>),
        Dom(Value),
        Action(Value),
        Finished(Result<Value, String>),
        Cancelled,
    }
    pub struct Probe {
        config: Config,
        output: PathBuf,
        host: Option<AuthHost>,
        prepared: Option<AuthPrepared>,
        cookies: Option<AuthCookies>,
        tx: mpsc::Sender<Event>,
        rx: mpsc::Receiver<Event>,
        stage: u8,
        waiting: bool,
        last_dom: Instant,
        started: Instant,
        cases: Vec<&'static str>,
        diagnostics: Vec<Value>,
        error: Option<String>,
        finished: bool,
    }
    impl Probe {
        fn viewport() -> Viewport {
            let rect = ViewRect {
                x: 15.0,
                y: 90.0,
                width: 800.0,
                height: 620.0,
            };
            Viewport {
                rect,
                clip: rect,
                visible: true,
                occluded: false,
            }
        }
        fn prepare(&mut self) {
            self.waiting = true;
            let endpoint = self.config.endpoint.clone();
            let tx = self.tx.clone();
            std::thread::spawn(move || {
                let result = AuthPrepared::prepare(AuthConfig {
                    endpoint,
                    invitation: None,
                    link_token: None,
                    expected_user: None,
                })
                .map_err(|e| e.to_string());
                let _ = tx.send(Event::Prepared(result));
            });
        }
        fn script(&self, code: &str) -> Result<(), String> {
            let tx = self.tx.clone();
            self.host
                .as_ref()
                .ok_or("native host unavailable")?
                .verification_script(code, move |text| {
                    let mut value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                    if let Some(raw) = value.as_str() {
                        value = serde_json::from_str(raw).unwrap_or(Value::Null);
                    }
                    let _ = tx.send(Event::Dom(value));
                })
                .map_err(|e| e.to_string())
        }
        fn fill(&self, password: &str) -> Result<(), String> {
            let origin = self.prepared.as_ref().unwrap().info().authorization_origin;
            let user = serde_json::to_string(&self.config.username)
                .unwrap()
                .replace('<', "\\u003c");
            let password = serde_json::to_string(password)
                .unwrap()
                .replace('<', "\\u003c");
            let code = format!(
                r#"(()=>{{if(location.origin!=={})return false;const username=document.getElementById('username'),password=document.getElementById('password'),button=document.getElementById('kc-login');if(!username||!password||!button)return false;username.value={user};password.value={password};username.dispatchEvent(new Event('input',{{bubbles:true}}));password.dispatchEvent(new Event('input',{{bubbles:true}}));button.click();return true}})()"#,
                serde_json::to_string(&origin).unwrap()
            );
            let tx = self.tx.clone();
            self.host
                .as_ref()
                .unwrap()
                .verification_script(&code, move |result| {
                    let _ = tx.send(Event::Action(
                        serde_json::from_str(&result).unwrap_or(Value::Null),
                    ));
                })
                .map_err(|e| e.to_string())
        }
        fn close_host(&mut self) {
            if let Some(mut host) = self.host.take() {
                host.close();
            }
        }
        fn cancel(&mut self) {
            self.close_host();
            if let Some(prepared) = self.prepared.take() {
                let tx = self.tx.clone();
                std::thread::spawn(move || {
                    prepared.cancel();
                    let _ = tx.send(Event::Cancelled);
                });
            }
        }
        fn finish(&mut self) {
            let cookies = self.cookies.take().unwrap();
            let prepared = self.prepared.as_ref().unwrap().clone();
            let endpoint = self.config.endpoint.clone();
            let email = self.config.email.clone();
            let tx = self.tx.clone();
            self.close_host();
            self.waiting = true;
            std::thread::spawn(move || {
                let result = (|| -> Result<Value, String> {
                    let verified: VerifiedAuth = prepared
                        .finish(cookies.clone())
                        .map_err(|e| e.to_string())?;
                    if verified.user()["email"] != email {
                        return Err("native provider user mismatch".into());
                    }
                    if prepared.finish(cookies).is_ok() {
                        return Err("single-use completion was replayed".into());
                    }
                    let mut token = verified.take_token();
                    let http = reqwest::blocking::Client::builder()
                        .redirect(reqwest::redirect::Policy::none())
                        .timeout(Duration::from_secs(3))
                        .build()
                        .map_err(|_| "fixture client")?;
                    let before = http
                        .get(format!("{endpoint}/api/me"))
                        .bearer_auth(&token)
                        .send()
                        .map_err(|_| "me request failed")?;
                    if !before.status().is_success() {
                        return Err("verified session was not active".into());
                    }
                    let logout = http
                        .post(format!("{endpoint}/api/logout"))
                        .bearer_auth(&token)
                        .send()
                        .map_err(|_| "logout failed")?;
                    if !logout.status().is_success() {
                        return Err("logout was rejected".into());
                    }
                    let after = http
                        .get(format!("{endpoint}/api/me"))
                        .bearer_auth(&token)
                        .send()
                        .map_err(|_| "revoked me failed")?;
                    token.zeroize();
                    if after.status().as_u16() != 401 {
                        return Err("logout did not revoke native session".into());
                    }
                    Ok(json!({"meValidated":true,"replayDenied":true,"logoutRevoked":true}))
                })();
                let _ = tx.send(Event::Finished(result));
            });
        }
        fn update_probe(&mut self, frame: &eframe::Frame) -> Result<(), String> {
            for event in self.rx.try_iter().collect::<Vec<_>>() {
                match event {
                    Event::Prepared(result) => {
                        self.waiting = false;
                        let prepared = result?;
                        self.host = Some(
                            AuthHost::open(frame, prepared.clone(), Self::viewport())
                                .map_err(|e| e.to_string())?,
                        );
                        self.prepared = Some(prepared);
                    }
                    Event::Dom(value) => {
                        if self.diagnostics.last() != Some(&value) && self.diagnostics.len() < 32 {
                            self.diagnostics.push(value.clone());
                        }
                        if value["legacyRoot"] == true {
                            return Err("legacy product root was loaded".into());
                        }
                        if self.stage == 0 && value["ready"] == true {
                            self.fill("fixture-wrong-password")?;
                            self.stage = 1;
                        } else if self.stage == 1 && value["invalidPassword"] == true {
                            self.cases
                                .push("actual-provider-invalid-password-remains-unauthenticated");
                            self.fill(&self.config.password)?;
                            self.stage = 2;
                        } else if self.stage == 3 {
                            if value["legacyRoot"] == false {
                                self.cases
                                    .push("callback-redirect-intercepted-without-product-web-root");
                                self.finish();
                                self.stage = 4;
                            }
                        } else if self.stage == 5 && value["ready"] == true {
                            self.cancel();
                            self.stage = 6;
                        } else if self.stage == 7 && value["ready"] == true {
                            let tx = self.tx.clone();
                            self.host
                                .as_ref()
                                .unwrap()
                                .verification_script(
                                    "location.assign('https://untrusted.invalid/auth')",
                                    move |_| {
                                        let _ = tx.send(Event::Action(Value::Bool(true)));
                                    },
                                )
                                .map_err(|e| e.to_string())?;
                            self.stage = 8;
                        }
                    }
                    Event::Action(value) => {
                        self.diagnostics
                            .push(json!({"actionResult":value,"stage":self.stage}));
                    }
                    Event::Finished(result) => {
                        let result = result?;
                        if result["meValidated"] != true {
                            return Err("native session validation failed".into());
                        }
                        self.cases.extend([
                            "real-Keycloak-code-PKCE-cookie-native-login",
                            "single-use-finish-replay-denied",
                            "native-session-logout-revokes-me",
                        ]);
                        self.prepared = None;
                        self.stage = 5;
                        self.prepare();
                    }
                    Event::Cancelled => {
                        if self.stage == 6 {
                            self.cases
                                .push("native-cancel-clears-flow-and-private-context");
                            self.stage = 7;
                            self.prepare();
                        } else if self.stage == 9 {
                            self.cases
                                .push("untrusted-origin-navigation-denied-before-network");
                            self.stage = 10;
                        }
                    }
                }
            }
            if self.stage == 0 && self.prepared.is_none() && !self.waiting {
                self.prepare();
            }
            if let Some(host) = &mut self.host {
                host.layout(Self::viewport()).map_err(|e| e.to_string())?;
                match host.poll() {
                    Ok(Some(cookies)) => {
                        if self.stage != 2 {
                            return Err(
                                "authentication completed outside reviewed provider form".into()
                            );
                        }
                        self.cookies = Some(cookies);
                        self.stage = 3;
                        self.script("({legacyRoot:Boolean(document.getElementById('legacy-root-sentinel'))})")?;
                    }
                    Err(_error) if self.stage == 8 => {
                        self.cancel();
                        self.stage = 9;
                    }
                    Err(error) => return Err(error.to_string()),
                    _ => {}
                }
            }
            if self.host.is_some()
                && self.last_dom.elapsed() > Duration::from_millis(150)
                && matches!(self.stage, 0 | 1 | 5 | 7)
            {
                self.last_dom = Instant::now();
                self.script("({ready:Boolean(document.getElementById('username')&&document.getElementById('password')&&document.getElementById('kc-login')),invalidPassword:Boolean(document.querySelector('#input-error,.kc-feedback-text,[role=alert]')),legacyRoot:Boolean(document.getElementById('legacy-root-sentinel')),readyState:document.readyState,path:location.pathname,invalidText:document.body.innerText.includes('Invalid username or password'),errorIds:Array.from(document.querySelectorAll('[id*=error]')).map(x=>x.id),forms:document.forms.length})")?;
            }
            Ok(())
        }
        fn save(&mut self) {
            self.cancel();
            let hash = |source: &[u8]| format!("{:x}", Sha256::digest(source));
            let result = json!({"schema":1,"success":self.stage==10&&self.error.is_none(),"cases":self.cases,"diagnostics":self.diagnostics,"error":self.error,"elapsedMs":self.started.elapsed().as_millis(),"os":std::env::consts::OS,"arch":std::env::consts::ARCH,"wryVersion":"0.53.5","sourceSha256":{"crates/wa-webview/src/auth.rs":hash(include_bytes!("../src/auth.rs")),"crates/wa-webview/examples/verify_auth.rs":hash(include_bytes!("verify_auth.rs"))},"scope":"actual native eframe/Wry + isolated Keycloak authorization-code flow; provider DOM automation is verification-only; no legacy React product UI"});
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
                ui.heading("Native organization authentication verification");
                ui.label(
                    "Isolated Keycloak only · HttpOnly cookies · Rust policy and /me verification",
                );
            });
            if self.finished {
                ctx.send_viewport_cmd(egui::ViewportCommand::Close);
                return;
            }
            if let Err(error) = self.update_probe(frame) {
                self.error = Some(error);
            }
            if self.started.elapsed() > Duration::from_secs(45) {
                self.error = Some(format!("native auth timeout at phase {}", self.stage));
            }
            if self.error.is_some() || self.stage == 10 {
                self.save();
                ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            }
            ctx.request_repaint_after(Duration::from_millis(30));
        }
    }
    pub fn main() -> eframe::Result {
        let mut args = std::env::args_os().skip(1);
        let config: Config = serde_json::from_slice(
            &std::fs::read(args.next().expect("private fixture config")).unwrap(),
        )
        .unwrap();
        let output = PathBuf::from(args.next().expect("result output"));
        let (tx, rx) = mpsc::channel();
        let app = Probe {
            config,
            output,
            host: None,
            prepared: None,
            cookies: None,
            tx,
            rx,
            stage: 0,
            waiting: false,
            last_dom: Instant::now() - Duration::from_secs(1),
            started: Instant::now(),
            cases: vec![],
            diagnostics: vec![],
            error: None,
            finished: false,
        };
        eframe::run_native(
            "WorkAnything native authentication verification",
            eframe::NativeOptions {
                viewport: egui::ViewportBuilder::default().with_inner_size([840.0, 740.0]),
                ..Default::default()
            },
            Box::new(move |_| Ok(Box::new(app))),
        )
    }
}
#[cfg(feature = "verification")]
fn main() -> eframe::Result {
    probe::main()
}
