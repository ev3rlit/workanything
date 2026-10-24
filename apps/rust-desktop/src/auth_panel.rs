//! Rust-owned organization sign-in. Only the IdP page uses the WebView; the
//! selected server, login state, cookies, token, and final /me check stay Rust.
use egui::Context;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc,
};
use wa_client::{ApiClient, Auth, User};
use wa_webview::{
    auth::{AuthConfig, AuthHost, AuthPrepared, VerifiedAuth},
    ViewRect, Viewport,
};

enum Event {
    Prepared {
        epoch: u64,
        api: ApiClient,
        result: Result<AuthPrepared, String>,
    },
    Finished {
        epoch: u64,
        api: ApiClient,
        result: Result<VerifiedAuth, String>,
    },
}
struct Ready {
    api: ApiClient,
    user: User,
    verified: VerifiedAuth,
}

pub struct AuthPanel {
    open: bool,
    epoch: u64,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    cancelled: Arc<AtomicBool>,
    api: Option<ApiClient>,
    prepared: Option<AuthPrepared>,
    host: Option<AuthHost>,
    finishing: bool,
    error: String,
    ready: Option<Ready>,
}
impl Default for AuthPanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            open: false,
            epoch: 0,
            tx,
            rx,
            cancelled: Arc::new(AtomicBool::new(false)),
            api: None,
            prepared: None,
            host: None,
            finishing: false,
            error: String::new(),
            ready: None,
        }
    }
}

impl AuthPanel {
    /// Invoke from an explicit organization login/link button. A returned API
    /// client remains pinned to this endpoint even if the login form is edited.
    pub fn begin(
        &mut self,
        ctx: &Context,
        api: &ApiClient,
        invitation: &str,
        link: bool,
    ) -> Result<(), String> {
        if link && api.auth().is_none() {
            return Err("조직 계정을 연결하려면 현재 계정에 먼저 로그인하세요".into());
        }
        self.close();
        self.open = true;
        self.error.clear();
        self.finishing = false;
        self.api = Some(api.clone());
        let token = if link {
            api.auth().map(|auth| auth.token.clone())
        } else {
            None
        };
        let user = if link {
            api.auth().map(|auth| auth.user.id.clone())
        } else {
            None
        };
        let config = AuthConfig {
            endpoint: api.endpoint().into(),
            invitation: if invitation.is_empty() {
                None
            } else {
                Some(invitation.into())
            },
            link_token: token,
            expected_user: user,
        };
        let epoch = self.epoch;
        let tx = self.tx.clone();
        let api = api.clone();
        let ctx = ctx.clone();
        let cancelled = self.cancelled.clone();
        std::thread::spawn(move || {
            let result = AuthPrepared::prepare(config).map_err(|e| e.to_string());
            if cancelled.load(Ordering::Acquire) {
                if let Ok(prepared) = result {
                    prepared.cancel();
                }
                return;
            }
            if let Err(error) = tx.send(Event::Prepared { epoch, api, result }) {
                discard(error.0);
            }
            ctx.request_repaint();
        });
        Ok(())
    }
    pub fn is_open(&self) -> bool {
        self.open
    }
    fn poll(&mut self) {
        for event in self.rx.try_iter().collect::<Vec<_>>() {
            let epoch = match &event {
                Event::Prepared { epoch, .. } | Event::Finished { epoch, .. } => *epoch,
            };
            if epoch != self.epoch || self.cancelled.load(Ordering::Acquire) {
                discard(event);
                continue;
            }
            match event {
                Event::Prepared { api, result, .. } => match result {
                    Ok(prepared) => {
                        self.api = Some(api);
                        self.prepared = Some(prepared);
                    }
                    Err(error) => self.error = error,
                },
                Event::Finished { api, result, .. } => {
                    self.finishing = false;
                    match result {
                        Ok(verified) => {
                            match serde_json::from_value::<User>(verified.user().clone()) {
                                Ok(user) => {
                                    self.ready = Some(Ready {
                                        api,
                                        user,
                                        verified,
                                    });
                                    self.close_view();
                                    self.open = false;
                                    self.prepared = None;
                                }
                                Err(_) => {
                                    std::thread::spawn(move || drop(verified));
                                    self.error = "인증한 사용자 응답 형식을 확인하세요".into();
                                }
                            }
                        }
                        Err(error) => self.error = error,
                    }
                }
            }
        }
    }
    /// Returns an authenticated client together with the account. No caller
    /// should rebuild this client from a subsequently edited server field.
    pub fn take_auth(&mut self) -> Option<(ApiClient, Auth)> {
        self.poll();
        let ready = self.ready.take()?;
        let auth = Auth {
            token: ready.verified.take_token(),
            user: ready.user,
        };
        Some((ready.api.authenticated(auth.clone()), auth))
    }
    pub fn show(&mut self, ctx: &Context, frame: &mut eframe::Frame) {
        self.poll();
        if !self.open {
            return;
        }
        let mut open = self.open;
        let mut viewport = None;
        let mut cancel = false;
        egui::Window::new("조직 로그인").id(egui::Id::new("rust-organization-login")).open(&mut open).default_size([780.0,640.0]).min_size([420.0,360.0]).show(ctx,|ui|{
            if let Some(prepared)=&self.prepared{let info=prepared.info();ui.label(format!("인증할 서버: {}",info.server_origin));ui.label(format!("조직 제공자: {}",info.issuer));ui.small("이 창은 조직 제공자의 로그인만 표시합니다. 앱의 로그인 상태와 token은 Rust에서 확인합니다.");}else{ui.spinner();ui.label("선택한 서버의 조직 로그인 설정을 확인하고 있습니다…");}
            if !self.error.is_empty(){ui.colored_label(egui::Color32::from_rgb(180,40,40),&self.error);}
            if self.finishing{ui.spinner();ui.label("서버에서 단회 인증 완료와 현재 사용자 상태를 확인하고 있습니다…");}
            cancel=ui.button("조직 로그인 취소").clicked();
            let rect=ui.available_rect_before_wrap();ui.allocate_rect(rect,egui::Sense::hover());let clip=ui.clip_rect().intersect(ctx.content_rect());let scale=ctx.zoom_factor() as f64;
            let logical=|r:egui::Rect|ViewRect{x:r.min.x as f64*scale,y:r.min.y as f64*scale,width:r.width().max(0.0) as f64*scale,height:r.height().max(0.0) as f64*scale};
            viewport=Some(Viewport{rect:logical(rect),clip:logical(clip),visible:true,occluded:ctx.is_popup_open()});
        });
        if !open || cancel {
            self.close();
            return;
        }
        if let Some(viewport) = viewport {
            if self.host.is_none() && !self.finishing && self.error.is_empty() {
                if let Some(prepared) = self.prepared.clone() {
                    match AuthHost::open(frame, prepared, viewport) {
                        Ok(host) => self.host = Some(host),
                        Err(error) => self.error = error.to_string(),
                    }
                }
            }
            if let Some(host) = &mut self.host {
                if let Err(error) = host.layout(viewport) {
                    self.error = error.to_string();
                }
            }
        }
        if !self.finishing {
            let result = self.host.as_mut().map(AuthHost::poll);
            match result {
                Some(Ok(Some(cookies))) => {
                    let prepared = self.prepared.as_ref().unwrap().clone();
                    let api = self.api.as_ref().unwrap().clone();
                    let tx = self.tx.clone();
                    let epoch = self.epoch;
                    let ctx = ctx.clone();
                    let cancelled = self.cancelled.clone();
                    self.finishing = true;
                    self.close_view();
                    std::thread::spawn(move || {
                        let result = prepared.finish(cookies).map_err(|e| e.to_string());
                        if cancelled.load(Ordering::Acquire) {
                            drop(result);
                            return;
                        }
                        if let Err(error) = tx.send(Event::Finished { epoch, api, result }) {
                            discard(error.0);
                        }
                        ctx.request_repaint();
                    });
                }
                Some(Err(error)) => {
                    self.error = error.to_string();
                    self.close_view();
                }
                _ => {}
            }
        }
        ctx.request_repaint_after(std::time::Duration::from_millis(50));
    }
    fn close_view(&mut self) {
        if let Some(mut host) = self.host.take() {
            host.close();
        }
    }
    pub fn close(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(prepared) = self.prepared.take() {
            prepared.mark_cancelled();
            std::thread::spawn(move || prepared.cancel());
        }
        self.close_view();
        if let Some(ready) = self.ready.take() {
            std::thread::spawn(move || drop(ready));
        }
        for event in self.rx.try_iter() {
            discard(event);
        }
        self.epoch += 1;
        let (tx, rx) = mpsc::channel();
        self.tx = tx;
        self.rx = rx;
        self.cancelled = Arc::new(AtomicBool::new(false));
        self.api = None;
        self.open = false;
        self.finishing = false;
    }
}
impl Drop for AuthPanel {
    fn drop(&mut self) {
        self.close();
    }
}
fn discard(event: Event) {
    std::thread::spawn(move || match event {
        Event::Prepared {
            result: Ok(prepared),
            ..
        } => prepared.cancel(),
        other => drop(other),
    });
}
