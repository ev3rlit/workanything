//! The native child displays user-opened content. Authentication and device
//! capabilities never enter the WebView, and renderer changes use the same
//! document session as the rest of the Rust UI.
#[path = "media_review.rs"]
mod media_review;
#[path = "web_device.rs"]
mod web_device;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use egui::{Context, Rect};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use wa_client::{Connection, DocumentSession};
use wa_core::{Object, Operation};
use wa_webview::{
    Content, HostEvent, MemoryAsset, PluginDocument, PluginRequest, PluginState, ViewRect,
    Viewport, WebContentHost,
};

#[derive(Clone, PartialEq, Eq)]
struct Binding {
    endpoint: String,
    user: String,
    canvas: String,
    object: String,
}
struct PendingPatch {
    renderer_request: String,
    object: String,
}
impl Binding {
    fn current(session: &DocumentSession, object: &str) -> Result<Self, String> {
        let auth = session.api().auth().ok_or("로그인이 필요합니다")?;
        if !session
            .status()
            .objects
            .iter()
            .any(|item| item.id == object)
        {
            return Err("현재 문서에서 오브젝트를 찾을 수 없습니다".into());
        }
        Ok(Self {
            endpoint: session.api().endpoint().into(),
            user: auth.user.id.clone(),
            canvas: session.canvas_id().into(),
            object: object.into(),
        })
    }
}

#[derive(Default)]
pub struct WebPanel {
    binding: Option<Binding>,
    content: Option<Content>,
    host: Option<WebContentHost>,
    title: String,
    origin: String,
    open: bool,
    error: String,
    zoom: f64,
    plugin_write: bool,
    plugin_version: Option<(String, u32)>,
    last_state: Option<Value>,
    pending: BTreeMap<String, PendingPatch>,
    device: web_device::DeviceBridge,
    media: Option<media_review::MediaReview>,
}
impl WebPanel {
    pub fn content_source(object: &Object) -> String {
        media_review::source(object)
    }
    pub fn content_identity(object: &Object) -> String {
        media_review::identity(object)
    }
    pub fn set_device(&mut self, device: Option<wa_device::DeviceClient>) {
        self.device.set_client(device);
    }
    pub fn is_open(&self) -> bool {
        self.open
    }
    pub fn object_id(&self) -> Option<&str> {
        self.binding.as_ref().map(|binding| binding.object.as_str())
    }
    /// Call only from an explicit user action. A received URL/object does not
    /// open itself. The remote page receives no collaboration auth headers.
    pub fn open_remote(
        &mut self,
        session: &DocumentSession,
        object_id: &str,
        url: impl Into<String>,
    ) -> Result<(), String> {
        let url = url.into();
        let content = Content::remote(url.clone(), true).map_err(|e| e.to_string())?;
        let origin = url::Url::parse(&url)
            .map_err(|_| "웹 주소를 확인하세요")?
            .origin()
            .ascii_serialization();
        self.replace(session, object_id, content, origin, false, None)
    }
    /// The parent fetches authenticated attachments through ApiClient::asset in
    /// its background jobs and passes bytes, never an authenticated URL/token.
    pub fn open_asset(
        &mut self,
        session: &DocumentSession,
        object_id: &str,
        mime: &str,
        bytes: Vec<u8>,
    ) -> Result<(), String> {
        let kind = session
            .status()
            .objects
            .iter()
            .find(|object| object.id == object_id)
            .map(|object| object.kind.as_str());
        let mime = wa_core::media_mime::canonical(&bytes, mime, kind)
            .map_err(|error| error.to_string())?
            .unwrap_or(mime);
        let media_fingerprint = {
            use sha2::{Digest, Sha256};
            format!("{:x}", Sha256::digest(&bytes))
        };
        let asset = MemoryAsset {
            path: "attachment".into(),
            mime: mime.into(),
            bytes,
        };
        let media =
            mime == "application/pdf" || mime.starts_with("video/") || mime.starts_with("audio/");
        let content = if media {
            Content::media(asset)
        } else {
            Content::asset(asset)
        }
        .map_err(|e| e.to_string())?;
        self.replace(
            session,
            object_id,
            content,
            "인증된 첨부 · 개인 메모리".into(),
            false,
            None,
        )?;
        if media {
            if let Some(object) = session.status().objects.iter().find(|o| o.id == object_id) {
                self.media = Some(media_review::MediaReview::new(
                    object,
                    &session.status().revision,
                    media_fingerprint,
                    mime,
                ));
            }
        }
        Ok(())
    }
    pub fn open_html(
        &mut self,
        session: &DocumentSession,
        object_id: &str,
        html: impl Into<String>,
    ) -> Result<(), String> {
        let content = Content::html(html, true).map_err(|e| e.to_string())?;
        self.replace(
            session,
            object_id,
            content,
            "사용자가 연 HTML · 격리된 콘텐츠".into(),
            false,
            None,
        )
    }
    /// `resolved` is the authenticated resolve API response, fetched by the
    /// parent jobs: /api/canvases/{canvas}/plugins/{object}/resolve.
    pub fn open_plugin(
        &mut self,
        session: &DocumentSession,
        object_id: &str,
        resolved: Value,
    ) -> Result<(), String> {
        let object = session
            .status()
            .objects
            .iter()
            .find(|o| o.id == object_id)
            .ok_or("현재 확장 오브젝트를 찾을 수 없습니다")?;
        let (source, assets, write) = plugin_package(object, &resolved)?;
        let state = state(session, object, write)?;
        let version = (
            object.data["pluginVersion"]
                .as_str()
                .unwrap_or_default()
                .into(),
            object.content_version,
        );
        let content = Content::plugin(PluginDocument {
            source,
            state,
            assets,
        })
        .map_err(|e| e.to_string())?;
        self.replace(
            session,
            object_id,
            content,
            "확장 · opaque iframe · 문서 API만 허용".into(),
            write,
            Some(version),
        )
    }
    fn replace(
        &mut self,
        session: &DocumentSession,
        id: &str,
        content: Content,
        origin: String,
        write: bool,
        version: Option<(String, u32)>,
    ) -> Result<(), String> {
        let binding = Binding::current(session, id)?;
        let object = session
            .status()
            .objects
            .iter()
            .find(|o| o.id == id)
            .unwrap();
        self.close();
        self.binding = Some(binding);
        self.content = Some(content);
        self.title = object.title.clone();
        self.origin = origin;
        self.open = true;
        self.zoom = 1.0;
        self.plugin_write = write;
        self.plugin_version = version;
        Ok(())
    }
    /// Draw after the rest of the product UI; pass true while a modal obscures
    /// this panel. Window/popup occlusion is applied to the native child too.
    pub fn show(
        &mut self,
        ctx: &Context,
        frame: &mut eframe::Frame,
        session: &mut DocumentSession,
        occluded: bool,
    ) {
        if !self.open {
            return;
        }
        let Some(binding) = self.binding.clone() else {
            return;
        };
        if Binding::current(session, &binding.object).as_ref() != Ok(&binding)
            || session.status().connection == Connection::Denied
        {
            self.close();
            return;
        }
        let Some(object) = session
            .status()
            .objects
            .iter()
            .find(|o| o.id == binding.object)
            .cloned()
        else {
            self.close();
            return;
        };
        if let Some((version, schema)) = &self.plugin_version {
            if object.data["pluginVersion"] != *version || object.content_version != *schema {
                self.error = "확장 버전이 바뀌었습니다. 다시 열어 현재 패키지를 확인하세요".into();
                self.close_host();
            }
        }
        if self
            .media
            .as_ref()
            .is_some_and(|media| media.source_identity != media_review::identity(&object))
        {
            self.error = "미디어 원본이 변경되었습니다. 오브젝트에서 다시 열어 확인하세요".into();
            self.close_host();
            self.media = None;
        }
        let mut open = self.open;
        let mut viewport = None;
        let mut focus = false;
        let mut reset_focus = false;
        let mut zoom_changed = false;
        let mut media_commands = Vec::new();
        egui::Window::new(format!(
            "{} · 웹 콘텐츠",
            if self.title.is_empty() {
                "오브젝트"
            } else {
                &self.title
            }
        ))
        .id(egui::Id::new("native-web-content"))
        .open(&mut open)
        .default_size([900.0, 620.0])
        .min_size([320.0, 220.0])
        .show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.label(&self.origin);
                ui.separator();
                zoom_changed = ui
                    .add(egui::Slider::new(&mut self.zoom, 0.25..=4.0).text("확대"))
                    .changed();
                focus = ui.button("콘텐츠 입력").clicked();
                reset_focus = ui.button("캔버스 입력").clicked();
            });
            if !self.error.is_empty() {
                ui.colored_label(egui::Color32::from_rgb(170, 35, 35), &self.error);
            }
            if self.plugin_version.is_some() {
                ui.small(if session.editable() && self.plugin_write {
                    "확장 변경은 이 오브젝트의 데이터에만 적용됩니다"
                } else {
                    "현재 확장은 읽기 전용입니다"
                });
            }
            if let Some(media) = &mut self.media {
                media_commands = media.show(ui, session, &object);
            }
            let rect = ui.available_rect_before_wrap();
            ui.allocate_rect(rect, egui::Sense::hover());
            let clip = ui.clip_rect().intersect(ctx.content_rect());
            // Wry uses OS logical coordinates; egui points include the
            // application's independent zoom factor on top of native DPI.
            let scale = ctx.zoom_factor() as f64;
            viewport = Some(Viewport {
                rect: logical(rect, scale),
                clip: logical(clip, scale),
                visible: true,
                occluded: occluded || ctx.is_popup_open() || self.device.active(),
            });
        });
        self.open = open;
        if !self.open {
            self.close();
            return;
        }
        let Some(viewport) = viewport else {
            if let Some(host) = &mut self.host {
                let mut hidden = Viewport {
                    rect: ViewRect::default(),
                    clip: ViewRect::default(),
                    visible: false,
                    occluded: true,
                };
                hidden.visible = false;
                let _ = host.layout(hidden);
            }
            return;
        };
        if self.error.is_empty() && self.host.is_none() {
            if let Some(content) = self.content.take() {
                match WebContentHost::open(frame, content, viewport) {
                    Ok(host) => self.host = Some(host),
                    Err(error) => self.error = error.to_string(),
                }
            }
        }
        if let Some(host) = &mut self.host {
            if let Err(error) = host.layout(viewport) {
                self.error = error.to_string();
            }
            if focus {
                if let Err(error) = host.focus() {
                    self.error = error.to_string();
                }
            }
            if reset_focus {
                let _ = host.focus_parent();
            }
            if zoom_changed {
                if let Err(error) = host.zoom(self.zoom) {
                    self.error = error.to_string();
                }
            }
            for command in media_commands {
                if let Err(error) = host.media_command(&command) {
                    self.error = error.to_string();
                }
            }
        }
        if self.plugin_version.is_some() {
            self.plugin_events(session, &object);
        } else if let Some(host) = &self.host {
            for event in host.events() {
                match event {
                    HostEvent::Media(state) => {
                        if let Some(media) = &mut self.media {
                            media.state = state;
                            ctx.request_repaint();
                        }
                    }
                    HostEvent::NavigationBlocked => self.error =
                        "다른 출처나 새 창으로의 이동은 차단됩니다. 필요한 주소를 직접 다시 여세요"
                            .into(),
                    HostEvent::DownloadBlocked => {
                        self.error = "웹 콘텐츠의 자동 다운로드가 차단되었습니다".into()
                    }
                    _ => {}
                }
            }
        }
        let replies = self.device.show(ctx);
        if let Some(host) = &mut self.host {
            if self.device.active() {
                let _ = host.layout(Viewport {
                    occluded: true,
                    ..viewport
                });
            }
            for reply in replies {
                if let Err(error) = host.respond(&reply.request, reply.ok, reply.value) {
                    self.error = error.to_string();
                }
            }
        }
    }
    fn plugin_events(&mut self, session: &mut DocumentSession, object: &Object) {
        let Some(host) = &self.host else {
            return;
        };
        let completed = self
            .pending
            .keys()
            .filter_map(|id| {
                session
                    .command_result(id)
                    .cloned()
                    .map(|value| (id.clone(), value))
            })
            .collect::<Vec<_>>();
        for (id, result) in completed {
            if let Some(pending) = self.pending.remove(&id) {
                let ok = result["ok"] == true;
                let value = if ok {
                    json!({"revision":result["revision"],"storage":result["storage"],"replayed":result["replayed"],"object":session.status().objects.iter().find(|o|o.id==pending.object)})
                } else {
                    json!({"code":result["code"],"message":result["message"]})
                };
                if let Err(error) = host.respond(&pending.renderer_request, ok, value) {
                    self.error = error.to_string();
                }
            }
        }
        if let Ok(state) = state(session, object, self.plugin_write) {
            let value = serde_json::to_value(&state).unwrap_or(Value::Null);
            if self.last_state.as_ref() != Some(&value) {
                if let Err(error) = host.set_plugin_state(state) {
                    self.error = error.to_string();
                }
                self.last_state = Some(value);
            }
        }
        for event in host.events() {
            let HostEvent::Plugin(request) = event else {
                continue;
            };
            let (request_id, result) = match request {
                PluginRequest::Ready { request_id } | PluginRequest::Read { request_id } => (
                    request_id,
                    state(session, object, self.plugin_write).and_then(|state| {
                        serde_json::to_value(state)
                            .map_err(|_| "확장 상태를 만들 수 없습니다".into())
                    }),
                ),
                PluginRequest::Asset { request_id, path } => (
                    request_id,
                    host.plugin_asset(&path).map_err(|e| e.to_string()),
                ),
                PluginRequest::Device {
                    request_id,
                    operation,
                } => {
                    let result = session
                        .api()
                        .auth()
                        .ok_or_else(|| "로그인이 필요합니다".to_owned())
                        .and_then(|auth| {
                            self.device.offer(
                                request_id.clone(),
                                operation.into_value(),
                                &object.id,
                                session.canvas_id(),
                                &auth.user.id,
                                session.api().endpoint(),
                            )
                        });
                    if let Err(error) = result {
                        let code = if self.device.connected() {
                            "DEVICE_REQUEST_REJECTED"
                        } else {
                            "DEVICE_REQUIRED"
                        };
                        if let Err(error) =
                            host.respond(&request_id, false, json!({"code":code,"message":error}))
                        {
                            self.error = error.to_string();
                        }
                    }
                    continue;
                }
                PluginRequest::ProposePatch {
                    request_id,
                    expected_revision,
                    changes,
                } => {
                    let result = apply_plugin_patch(
                        session,
                        &object.id,
                        self.plugin_write,
                        &expected_revision,
                        changes,
                    );
                    match result {
                        Ok(command_id) => {
                            self.pending.insert(
                                command_id,
                                PendingPatch {
                                    renderer_request: request_id,
                                    object: object.id.clone(),
                                },
                            );
                            continue;
                        }
                        Err(error) => (request_id, Err(error)),
                    }
                }
            };
            let (ok, value) = match result {
                Ok(value) => (true, value),
                Err(error) => (false, json!({"code":"PLUGIN_REQUEST","message":error})),
            };
            if let Err(error) = host.respond(&request_id, ok, value) {
                self.error = error.to_string();
            }
        }
    }
    fn close_host(&mut self) {
        self.device.clear();
        if let Some(mut host) = self.host.take() {
            if let Err(error) = host.close_checked() {
                self.error = error.to_string();
                eprintln!("WorkAnything: native content close could not restore graphics state");
            }
        }
        self.content = None;
        self.last_state = None;
        self.pending.clear();
    }
    pub fn close(&mut self) {
        self.error.clear();
        self.close_host();
        self.binding = None;
        self.plugin_version = None;
        self.plugin_write = false;
        self.open = false;
        self.media = None;
    }
}

fn logical(rect: Rect, scale: f64) -> ViewRect {
    ViewRect {
        x: rect.min.x as f64 * scale,
        y: rect.min.y as f64 * scale,
        width: rect.width().max(0.0) as f64 * scale,
        height: rect.height().max(0.0) as f64 * scale,
    }
}
fn state(session: &DocumentSession, object: &Object, write: bool) -> Result<PluginState, String> {
    Ok(PluginState {
        object: serde_json::to_value(object).map_err(|_| "확장 상태를 만들 수 없습니다")?,
        revision: session.status().revision.clone(),
        read_only: !write
            || !session.editable()
            || session.status().connection != Connection::Online
            || session.status().pending > 0,
        host_api_version: 1,
    })
}

fn apply_plugin_patch(
    session: &mut DocumentSession,
    id: &str,
    write: bool,
    revision: &str,
    changes: serde_json::Map<String, Value>,
) -> Result<String, String> {
    if !write
        || !session.editable()
        || session.status().connection != Connection::Online
        || session.status().pending > 0
    {
        return Err("현재 문서 또는 확장의 편집 권한이 없습니다".into());
    }
    if session.status().revision != revision {
        return Err("다른 변경이 도착했습니다. 현재 상태에서 다시 편집하세요".into());
    }
    if changes.is_empty()
        || changes.len() > 128
        || changes.keys().any(|key| {
            [
                "pluginId",
                "pluginVersion",
                "__proto__",
                "prototype",
                "constructor",
            ]
            .contains(&key.as_str())
        })
    {
        return Err("확장 변경 필드를 확인하세요".into());
    }
    let object = session
        .status()
        .objects
        .iter()
        .find(|o| o.id == id)
        .ok_or("현재 확장 오브젝트를 찾을 수 없습니다")?;
    if !object.kind.starts_with("plugin:") {
        return Err("확장 오브젝트만 변경할 수 있습니다".into());
    }
    let mut data = object
        .data
        .as_object()
        .cloned()
        .ok_or("확장 데이터 형식을 확인하세요")?;
    data.extend(changes);
    let mut patch = serde_json::Map::new();
    patch.insert("data".into(), Value::Object(data));
    session
        .execute_at_revision(
            vec![Operation::Patch {
                id: id.into(),
                changes: patch,
            }],
            revision,
        )
        .map_err(|e| e.to_string())
}

fn plugin_package(
    object: &Object,
    resolved: &Value,
) -> Result<(String, Vec<MemoryAsset>, bool), String> {
    if resolved["available"] != true {
        return Err(
            "확장 패키지가 비활성·미설치 상태이거나 현재 데이터와 맞지 않습니다. 원본은 보존됩니다"
                .into(),
        );
    }
    let plugin = &resolved["plugin"];
    let id = plugin["id"].as_str().ok_or("확장 식별자를 확인하세요")?;
    if object.kind != format!("plugin:{id}")
        || object.data["pluginVersion"] != plugin["packageVersion"]
        || object.content_version as u64 != plugin["schemaVersion"].as_u64().unwrap_or(0)
    {
        return Err("확장 패키지와 오브젝트 버전이 다릅니다. 다시 확인하세요".into());
    }
    if plugin["renderer"]["kind"] != "iframe" {
        return Err("이 패키지는 iframe 렌더러가 없습니다. 기본 필드 편집을 사용하세요".into());
    }
    let entry = plugin["renderer"]["entry"]
        .as_str()
        .ok_or("확장 renderer entry를 확인하세요")?;
    let assets = plugin["assets"]
        .as_array()
        .ok_or("확장 자산을 확인하세요")?
        .iter()
        .map(|asset| {
            Ok(MemoryAsset {
                path: asset["path"]
                    .as_str()
                    .ok_or("확장 자산 경로를 확인하세요")?
                    .into(),
                mime: asset["mime"]
                    .as_str()
                    .ok_or("확장 자산 MIME을 확인하세요")?
                    .into(),
                bytes: STANDARD
                    .decode(
                        asset["base64"]
                            .as_str()
                            .ok_or("확장 자산 인코딩을 확인하세요")?,
                    )
                    .map_err(|_| "확장 자산 base64를 확인하세요")?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let source = assets
        .iter()
        .find(|asset| asset.path == entry && asset.mime == "text/html")
        .ok_or("확장 HTML entry를 찾을 수 없습니다")?;
    let source =
        String::from_utf8(source.bytes.clone()).map_err(|_| "확장 entry가 UTF-8이 아닙니다")?;
    let write = plugin["permissions"]
        .as_array()
        .is_some_and(|values| values.iter().any(|v| v == "document.write"));
    Ok((source, assets, write))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn package_version_permissions_and_utf8_are_explicit() {
        let object:Object=serde_json::from_value(json!({"id":"o","kind":"plugin:demo","x":0,"y":0,"width":100,"height":100,"data":{"pluginVersion":"1.0.0"},"contentVersion":1})).unwrap();
        let mut resolved = json!({"available":true,"plugin":{"id":"demo","packageVersion":"1.0.0","schemaVersion":1,"renderer":{"kind":"iframe","entry":"index.html"},"permissions":["document.write"],"assets":[{"path":"index.html","mime":"text/html","base64":STANDARD.encode("<h1>가나다</h1>")}]}});
        let (source, _, write) = plugin_package(&object, &resolved).unwrap();
        assert!(source.contains("가나다"));
        assert!(write);
        resolved["plugin"]["permissions"] = json!([]);
        assert!(!plugin_package(&object, &resolved).unwrap().2);
        resolved["plugin"]["packageVersion"] = json!("2.0.0");
        assert!(plugin_package(&object, &resolved).is_err());
    }
}
