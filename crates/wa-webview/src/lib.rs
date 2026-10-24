//! Optional native WebView surfaces for external content only.
//! Product UI, document rules, and device capabilities stay in Rust.
pub mod auth;
mod bridge;
mod document;
#[cfg(target_os = "linux")]
mod linux_gl_context;
mod media;

pub use bridge::{DeviceOperation, PluginRequest, PluginState};
pub use document::{Content, MemoryAsset, PluginDocument};
pub use media::{MediaCommand, MediaState};

use base64::Engine as _;
use std::sync::{mpsc, Arc, Mutex};
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    raw_window_handle::HasWindowHandle,
    Rect, WebView, WebViewBuilder,
};

#[derive(Debug, thiserror::Error)]
pub enum HostError {
    #[error("웹 콘텐츠를 열기 전에 직접 허용하세요")]
    ApprovalRequired,
    #[error("지원하는 http(s) 주소 또는 안전한 콘텐츠 형식을 확인하세요")]
    InvalidContent,
    #[error("이 실행 환경에서 웹 콘텐츠 창을 만들 수 없습니다")]
    Unavailable,
    #[error("웹 콘텐츠 창이 닫혔습니다")]
    Closed,
    #[error("native 그래픽 상태를 복원하지 못했습니다. 콘텐츠 창을 닫고 다시 실행하세요")]
    GraphicsContext,
}

fn with_native_context<T>(
    operation: impl FnOnce() -> Result<T, HostError>,
) -> Result<T, HostError> {
    #[cfg(target_os = "linux")]
    {
        linux_gl_context::with_context(operation)
    }
    #[cfg(not(target_os = "linux"))]
    {
        operation()
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ViewRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[derive(Clone, Copy, Debug)]
pub struct Viewport {
    pub rect: ViewRect,
    pub clip: ViewRect,
    pub visible: bool,
    /// egui modal/popup overlaps native child surfaces: hide until cleared.
    pub occluded: bool,
}
impl ViewRect {
    fn valid(self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|v| v.is_finite())
            && self.width >= 0.0
            && self.height >= 0.0
    }
    fn intersection(self, other: Self) -> Self {
        let x = self.x.max(other.x);
        let y = self.y.max(other.y);
        Self {
            x,
            y,
            width: ((self.x + self.width).min(other.x + other.width) - x).max(0.0),
            height: ((self.y + self.height).min(other.y + other.height) - y).max(0.0),
        }
    }
}

#[derive(Debug)]
pub enum HostEvent {
    Plugin(PluginRequest),
    Loaded,
    NavigationBlocked,
    DownloadBlocked,
    Media(MediaState),
}

/// Own on the egui UI thread. Dropping/close destroys the native child and
/// incognito website data; no cookies/tokens are copied from collaboration.
pub struct WebContentHost {
    view: Option<WebView>,
    receiver: mpsc::Receiver<HostEvent>,
    bridge: Option<Arc<Mutex<bridge::Bridge>>>,
    nonce: String,
    is_remote: bool,
    is_media: bool,
    visible: bool,
}

impl WebContentHost {
    pub fn open<W: HasWindowHandle>(
        parent: &W,
        content: Content,
        viewport: Viewport,
    ) -> Result<Self, HostError> {
        content.validate()?;
        #[cfg(target_os = "linux")]
        {
            if !matches!(
                parent
                    .window_handle()
                    .map_err(|_| HostError::Unavailable)?
                    .as_raw(),
                raw_window_handle::RawWindowHandle::Xlib(_)
            ) {
                return Err(HostError::Unavailable);
            }
        }
        with_native_context(|| Self::open_inner(parent, content, viewport))
    }
    fn open_inner<W: HasWindowHandle>(
        parent: &W,
        content: Content,
        viewport: Viewport,
    ) -> Result<Self, HostError> {
        #[cfg(target_os = "linux")]
        gtk::init().map_err(|_| HostError::Unavailable)?;
        let nonce = uuid::Uuid::new_v4().to_string();
        let (sender, receiver) = mpsc::sync_channel(64);
        let plugin = content.plugin_document();
        let bridge = plugin.map(|plugin| {
            Arc::new(Mutex::new(bridge::Bridge::new(
                nonce.clone(),
                plugin.state.clone(),
                plugin.assets.clone(),
            )))
        });
        let is_remote = matches!(&content, Content::Remote { .. });
        let is_media = matches!(&content, Content::Media(_));
        let download_sender = sender.clone();
        let new_window_sender = sender.clone();
        let mut builder = WebViewBuilder::new()
            .with_incognito(true)
            .with_devtools(false)
            .with_clipboard(false)
            // Trusted adapter never sets autoplay or calls play before a
            // native MediaCommand. Native buttons do not carry DOM activation.
            .with_autoplay(is_media)
            .with_focused(false)
            .with_visible(false)
            .with_bounds(Rect {
                position: LogicalPosition::new(0.0, 0.0).into(),
                size: LogicalSize::new(1.0, 1.0).into(),
            })
            .with_download_started_handler(move |_, _| {
                let _ = download_sender.try_send(HostEvent::DownloadBlocked);
                false
            })
            .with_new_window_req_handler(move |_, _| {
                let _ = new_window_sender.try_send(HostEvent::NavigationBlocked);
                wry::NewWindowResponse::Deny
            });
        let event_sender = sender.clone();
        builder = builder.with_on_page_load_handler(move |event, _| {
            if matches!(event, wry::PageLoadEvent::Finished) {
                let _ = event_sender.try_send(HostEvent::Loaded);
            }
        });
        let allowed_origin = content.allowed_origin();
        let navigation_sender = sender.clone();
        builder = builder.with_navigation_handler(move |url| {
            let allow = if let Some(origin) = &allowed_origin {
                url::Url::parse(&url).is_ok_and(|u| {
                    u.username().is_empty()
                        && u.password().is_none()
                        && u.origin().ascii_serialization() == *origin
                        && ["http", "https"].contains(&u.scheme())
                })
            } else {
                url == "about:blank"
                    || url == "about:srcdoc"
                    || url.starts_with("wa-content://")
                    || url.starts_with("http://wa-content.")
            };
            if !allow {
                let _ = navigation_sender.try_send(HostEvent::NavigationBlocked);
            }
            allow
        });
        if let Some(bridge) = bridge.clone() {
            builder = builder.with_ipc_handler(move |request| {
                if let Ok(mut bridge) = bridge.lock() {
                    if let Some(request) = bridge.accept(request.body()) {
                        let _ = sender.try_send(HostEvent::Plugin(request));
                    }
                }
            });
        } else if is_media {
            let media_nonce = nonce.clone();
            builder = builder.with_ipc_handler(move |request| {
                if let Some(state) = media::accept(request.body(), &media_nonce) {
                    let _ = sender.try_send(HostEvent::Media(state));
                }
            });
        }
        builder = match content {
            Content::Remote { url, .. } => builder.with_url(url),
            Content::Html { html, .. } => builder.with_html(document::html_document(&html)),
            Content::Plugin(plugin) => {
                builder.with_html(document::plugin_document(&plugin, &nonce))
            }
            Content::Asset(asset) => {
                let mime = asset.mime.clone();
                let bytes = asset.bytes;
                builder.with_custom_protocol("wa-content".into(),move|_,request|{
                    if request.uri().path()!="/content" {return wry::http::Response::builder().status(404).body(std::borrow::Cow::Borrowed(&b""[..])).unwrap();}
                    wry::http::Response::builder().header("Content-Type",&mime).header("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'").header("X-Content-Type-Options","nosniff").body(std::borrow::Cow::Owned(bytes.clone())).unwrap()
                }).with_url(format!("wa-content://{nonce}/content"))
            }
            Content::Media(asset) => {
                let media_nonce = nonce.clone();
                builder
                    .with_custom_protocol("wa-content".into(), move |_, request| {
                        media::response(&asset, &media_nonce, request)
                    })
                    .with_url(format!("wa-content://{nonce}/viewer"))
            }
        };
        let view = builder
            .build_as_child(parent)
            .map_err(|_| HostError::Unavailable)?;
        let mut host = Self {
            view: Some(view),
            receiver,
            bridge,
            nonce,
            is_remote,
            is_media,
            visible: false,
        };
        host.layout_inner(viewport)?;
        Ok(host)
    }

    pub fn layout(&mut self, viewport: Viewport) -> Result<(), HostError> {
        with_native_context(|| self.layout_inner(viewport))
    }
    fn layout_inner(&mut self, viewport: Viewport) -> Result<(), HostError> {
        if !viewport.rect.valid() || !viewport.clip.valid() {
            return Err(HostError::InvalidContent);
        }
        let rect = viewport.rect.intersection(viewport.clip);
        let view = self.view.as_ref().ok_or(HostError::Closed)?;
        let visible =
            viewport.visible && !viewport.occluded && rect.width > 0.0 && rect.height > 0.0;
        if self.visible && !visible {
            let _ = view.focus_parent();
        }
        if visible {
            view.set_bounds(Rect {
                position: LogicalPosition::new(rect.x, rect.y).into(),
                size: LogicalSize::new(rect.width, rect.height).into(),
            })
            .map_err(|_| HostError::Unavailable)?;
            if !self.is_remote {
                let script=format!("document.documentElement.style.setProperty('--wa-width','{}px');document.documentElement.style.setProperty('--wa-height','{}px');document.documentElement.style.setProperty('--wa-x','{}px');document.documentElement.style.setProperty('--wa-y','{}px');",viewport.rect.width,viewport.rect.height,viewport.rect.x-rect.x,viewport.rect.y-rect.y);
                view.evaluate_script(&script)
                    .map_err(|_| HostError::Unavailable)?;
            }
        }
        view.set_visible(visible)
            .map_err(|_| HostError::Unavailable)?;
        self.visible = visible;
        #[cfg(target_os = "linux")]
        while gtk::events_pending() {
            gtk::main_iteration_do(false);
        }
        Ok(())
    }
    pub fn focus(&self) -> Result<(), HostError> {
        if !self.visible {
            return Err(HostError::Unavailable);
        }
        with_native_context(|| {
            self.view
                .as_ref()
                .ok_or(HostError::Closed)?
                .focus()
                .map_err(|_| HostError::Unavailable)
        })
    }
    pub fn focus_parent(&self) -> Result<(), HostError> {
        with_native_context(|| {
            self.view
                .as_ref()
                .ok_or(HostError::Closed)?
                .focus_parent()
                .map_err(|_| HostError::Unavailable)
        })
    }
    pub fn zoom(&self, scale: f64) -> Result<(), HostError> {
        if !scale.is_finite() || !(0.25..=4.0).contains(&scale) {
            return Err(HostError::InvalidContent);
        }
        with_native_context(|| {
            self.view
                .as_ref()
                .ok_or(HostError::Closed)?
                .zoom(scale)
                .map_err(|_| HostError::Unavailable)
        })
    }
    pub fn events(&self) -> Vec<HostEvent> {
        self.receiver.try_iter().collect()
    }
    pub fn media_command(&self, command: &MediaCommand) -> Result<(), HostError> {
        if !self.is_media {
            return Err(HostError::InvalidContent);
        }
        command.validate()?;
        let value = serde_json::to_string(command).map_err(|_| HostError::InvalidContent)?;
        with_native_context(|| {
            self.view
                .as_ref()
                .ok_or(HostError::Closed)?
                .evaluate_script(&format!(
                    "window.__waMediaCommand&&window.__waMediaCommand({value});"
                ))
                .map_err(|_| HostError::Unavailable)
        })
    }
    pub fn plugin_state(&self) -> Option<PluginState> {
        self.bridge
            .as_ref()
            .and_then(|b| b.lock().ok().map(|b| b.state.clone()))
    }
    pub fn plugin_asset(&self, path: &str) -> Result<serde_json::Value, HostError> {
        let bridge = self
            .bridge
            .as_ref()
            .ok_or(HostError::InvalidContent)?
            .lock()
            .map_err(|_| HostError::Closed)?;
        let asset = bridge
            .assets
            .iter()
            .find(|a| a.path == path)
            .ok_or(HostError::InvalidContent)?;
        if asset.bytes.len() > 2 * 1024 * 1024 {
            return Err(HostError::InvalidContent);
        }
        Ok(
            serde_json::json!({"path":path,"mime":asset.mime,"dataUrl":format!("data:{};base64,{}",asset.mime,base64::engine::general_purpose::STANDARD.encode(&asset.bytes))}),
        )
    }
    pub fn set_plugin_state(&self, state: PluginState) -> Result<(), HostError> {
        if let Some(bridge) = &self.bridge {
            bridge.lock().map_err(|_| HostError::Closed)?.state = state.clone();
            self.deliver(&serde_json::json!({"waExtension":1,"nonce":self.nonce,"method":"state","state":state}))?;
        }
        Ok(())
    }
    pub fn respond(
        &self,
        request_id: &str,
        ok: bool,
        result: serde_json::Value,
    ) -> Result<(), HostError> {
        if request_id.len() > 128 {
            return Err(HostError::InvalidContent);
        }
        let response = if ok {
            serde_json::json!({"waExtension":1,"nonce":self.nonce,"requestId":request_id,"ok":true,"result":result})
        } else {
            serde_json::json!({"waExtension":1,"nonce":self.nonce,"requestId":request_id,"ok":false,"error":result})
        };
        self.deliver(&response)
    }
    fn deliver(&self, value: &serde_json::Value) -> Result<(), HostError> {
        let encoded = serde_json::to_string(value)
            .map_err(|_| HostError::InvalidContent)?
            .replace('<', "\\u003c");
        if encoded.len() > 3 * 1024 * 1024 {
            return Err(HostError::InvalidContent);
        }
        with_native_context(|| {
            self.view
                .as_ref()
                .ok_or(HostError::Closed)?
                .evaluate_script(&format!(
                    "window.__waNativeReceive&&window.__waNativeReceive({encoded});"
                ))
                .map_err(|_| HostError::Unavailable)
        })
    }
    pub fn close_checked(&mut self) -> Result<(), HostError> {
        if self.view.is_none() {
            self.close_inner();
            return Ok(());
        }
        with_native_context(|| {
            self.close_inner();
            Ok(())
        })
    }
    fn close_inner(&mut self) {
        if let Some(view) = self.view.take() {
            let _ = view.focus_parent();
            let _ = view.set_visible(false);
            drop(view);
        }
        self.visible = false;
        if let Some(bridge) = self.bridge.take() {
            bridge.lock().unwrap().close();
        }
    }
    pub fn close(&mut self) {
        if self.close_checked().is_err() {
            eprintln!("WorkAnything: native content close could not restore graphics state");
        }
    }
}
impl Drop for WebContentHost {
    fn drop(&mut self) {
        self.close();
    }
}
