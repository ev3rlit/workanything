//! Native approval for an untrusted renderer proposal. A grant does not execute;
//! private results are withheld until the owner explicitly releases them to the
//! same request. Device capabilities and personal IDs never enter document data.
use egui::Context;
use serde_json::{json, Value};
use std::sync::mpsc;
use wa_device::DeviceClient;
pub(super) struct Reply {
    pub request: String,
    pub ok: bool,
    pub value: Value,
}
struct Lease {
    client: DeviceClient,
    canvas: String,
    id: String,
}
impl Drop for Lease {
    fn drop(&mut self) {
        let client = self.client.clone();
        let path = format!(
            "/api/canvases/{}/runtime/extensions/grants/{}",
            self.canvas, self.id
        );
        std::thread::spawn(move || {
            let _ = client.request("DELETE", &path, None);
        });
    }
}
struct Review {
    request: String,
    object: String,
    canvas: String,
    raw: String,
    code: Value,
    code_id: String,
    grant: Option<Box<Lease>>,
    metadata: Value,
    result: Option<Value>,
    confirm: bool,
    error: String,
    started: std::time::Instant,
}
impl Drop for Review {
    fn drop(&mut self) {
        if !self.raw.is_empty() {
            self.raw.replace_range(.., &"\0".repeat(self.raw.len()));
            self.raw.clear();
        }
    }
}
enum Event {
    Code {
        epoch: u64,
        id: String,
        result: Result<Value, String>,
    },
    Granted {
        epoch: u64,
        result: Result<(Box<Lease>, Value), String>,
    },
    Ran {
        epoch: u64,
        result: Result<Value, String>,
    },
}
pub(super) struct DeviceBridge {
    client: Option<DeviceClient>,
    review: Option<Review>,
    epoch: u64,
    busy: bool,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    replies: Vec<Reply>,
}
impl Default for DeviceBridge {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            client: None,
            review: None,
            epoch: 0,
            busy: false,
            tx,
            rx,
            replies: Vec::new(),
        }
    }
}
fn compatible(client: &DeviceClient, other: &DeviceClient) -> bool {
    let a = client.descriptor();
    let b = other.descriptor();
    a.device_id == b.device_id
        && a.owner_id == b.owner_id
        && a.authority == b.authority
        && a.endpoint == b.endpoint
}
fn complete(raw: &str) -> Result<Value, String> {
    if raw.len() > 65536 {
        return Err("개인 요청 설정은 최대64KiB입니다".into());
    }
    let value: Value = serde_json::from_str(raw).map_err(|_| "요청 JSON을 확인하세요")?;
    let object = value.as_object().ok_or("요청은 JSON 객체여야 합니다")?;
    let kind = value["type"].as_str().ok_or("요청 type이 필요합니다")?;
    let fields: &[&str] = match kind {
        "http.get" => &["type", "url", "headers"],
        "workspace.read" => &["type", "workspaceId", "path"],
        "code.run" => &["type", "previewId"],
        "db.query" => &["type", "connectionId", "query"],
        _ => {
            return Err("승인된 http.get/workspace.read/code.run/db.query 요청만 지원합니다".into())
        }
    };
    if object.keys().any(|key| !fields.contains(&key.as_str())) {
        return Err("허용하지 않은 요청 설정이 있습니다".into());
    }
    for key in match kind {
        "http.get" => vec!["url"],
        "workspace.read" => vec!["workspaceId", "path"],
        "code.run" => vec!["previewId"],
        _ => vec!["connectionId"],
    } {
        if value[key].as_str().is_none_or(str::is_empty) {
            return Err(format!("개인 {key}를 네이티브 화면에서 선택·입력하세요"));
        }
    }
    if kind == "db.query" && value["query"]["sql"].as_str().is_none_or(str::is_empty) {
        return Err("조회할 읽기 전용 SQL을 확인하세요".into());
    }
    Ok(value)
}
fn result_for_renderer(operation: &Value, value: &Value) -> Value {
    let result = &value["result"];
    match operation["type"].as_str() {
        Some("workspace.read") => {
            json!({"content":result["content"],"encoding":result["encoding"],"sha256":result["sha256"]})
        }
        Some("db.query") => {
            json!({"columns":result["columns"],"rows":result["rows"],"truncated":result["truncated"],"bytes":result["bytes"]})
        }
        Some("code.run") => {
            let run = result.get("run").unwrap_or(result);
            json!({"status":run["status"],"exitCode":run["exitCode"],"stdout":run["stdout"],"stderr":run["stderr"],"truncated":run["truncated"],"durationMs":run["durationMs"]})
        }
        _ => {
            json!({"status":result["status"],"body":result["body"],"encoding":result["encoding"],"truncated":result["truncated"],"contentType":result["headers"]["content-type"],"bytes":result["bytes"],"elapsedMs":result["elapsedMs"],"binary":result["binary"]})
        }
    }
}
fn private_preview(ui: &mut egui::Ui, value: &Value) {
    let raw = serde_json::to_string_pretty(value).unwrap_or_default();
    let mut shown = raw.chars().take(32768).collect::<String>();
    if shown.len() < raw.len() {
        ui.small("개인 결과 앞부분만 표시합니다. 전체 복사는 명시 버튼으로 진행합니다.");
    }
    ui.add(
        egui::TextEdit::multiline(&mut shown)
            .code_editor()
            .desired_rows(10)
            .interactive(false),
    );
    if ui.button("전체 개인 결과 JSON 복사").clicked() {
        ui.ctx().copy_text(raw);
    }
}
impl DeviceBridge {
    pub fn set_client(&mut self, client: Option<DeviceClient>) {
        let changed = match (&self.client, &client) {
            (Some(a), Some(b)) => !compatible(a, b),
            (None, None) => false,
            _ => true,
        };
        if changed {
            self.cancel(
                "DEVICE_CHANGED",
                "개인 기기 연결이 바뀌어 요청을 취소했습니다",
            );
        }
        self.client = client;
    }
    pub fn connected(&self) -> bool {
        self.client.is_some()
    }
    pub fn active(&self) -> bool {
        self.review.is_some()
    }
    pub fn clear(&mut self) {
        self.review = None;
        self.epoch = self.epoch.wrapping_add(1);
        self.busy = false;
        let (tx, rx) = mpsc::channel();
        self.tx = tx;
        self.rx = rx;
        self.replies.clear();
    }
    fn cancel(&mut self, code: &str, message: &str) {
        if let Some(review) = self.review.take() {
            self.replies.push(Reply {
                request: review.request.clone(),
                ok: false,
                value: json!({"code":code,"message":message}),
            });
        }
        self.epoch = self.epoch.wrapping_add(1);
        self.busy = false;
        let (tx, rx) = mpsc::channel();
        self.tx = tx;
        self.rx = rx;
    }
    pub fn offer(
        &mut self,
        request: String,
        operation: Value,
        object: &str,
        canvas: &str,
        user: &str,
        authority: &str,
    ) -> Result<(), String> {
        if self.review.is_some() {
            return Err("다른 개인 요청을 먼저 검토·회수하세요".into());
        }
        let client = self
            .client
            .as_ref()
            .ok_or("내 기기의 실행 연결이 필요합니다")?;
        if client.descriptor().owner_id != user
            || client.descriptor().authority.trim_end_matches('/')
                != authority.trim_end_matches('/')
        {
            return Err("현재 계정·서버 소유의 기기 연결이 아닙니다".into());
        }
        let raw = serde_json::to_string_pretty(&operation).map_err(|_| "개인 요청 형식 오류")?;
        self.review = Some(Review {
            request,
            object: object.into(),
            canvas: canvas.into(),
            raw,
            code: Value::Null,
            code_id: String::new(),
            grant: None,
            metadata: Value::Null,
            result: None,
            confirm: false,
            error: String::new(),
            started: std::time::Instant::now(),
        });
        Ok(())
    }
    fn poll(&mut self) {
        for event in self.rx.try_iter() {
            let epoch = match &event {
                Event::Code { epoch, .. }
                | Event::Granted { epoch, .. }
                | Event::Ran { epoch, .. } => *epoch,
            };
            if epoch != self.epoch {
                continue;
            }
            self.busy = false;
            let Some(review) = &mut self.review else {
                continue;
            };
            match event {
                Event::Code { id, result, .. } => match result {
                    Ok(value) => {
                        review.code = value;
                        review.code_id = id;
                        review.confirm = false;
                    }
                    Err(e) => review.error = e,
                },
                Event::Granted { result, .. } => match result {
                    Ok((lease, value)) => {
                        review.grant = Some(lease);
                        review.metadata = value;
                        review.confirm = false;
                    }
                    Err(e) => review.error = e,
                },
                Event::Ran { result, .. } => match result {
                    Ok(value) => {
                        review.result = Some(value);
                        review.confirm = false;
                    }
                    Err(e) => review.error = e,
                },
            }
        }
    }

    fn review_code(&mut self, ctx: &Context) -> Result<(), String> {
        if self.busy {
            return Err("요청을 처리하고 있습니다".into());
        }
        let review = self.review.as_ref().ok_or("검토할 요청이 없습니다")?;
        let operation = complete(&review.raw)?;
        if operation["type"] != "code.run" {
            return Err("코드 실행 요청이 아닙니다".into());
        }
        let id = operation["previewId"].as_str().unwrap().to_owned();
        if id.len() > 128
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        {
            return Err("개인 previewId를 확인하세요".into());
        }
        let client = self.client.clone().ok_or("기기 연결이 없습니다")?;
        let path = format!(
            "/api/canvases/{}/runtime/extensions/code-previews/{id}",
            review.canvas
        );
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        self.busy = true;
        std::thread::spawn(move || {
            let _ = tx.send(Event::Code {
                epoch,
                id,
                result: client
                    .request("GET", &path, None)
                    .map_err(|e| e.to_string()),
            });
            ctx.request_repaint();
        });
        Ok(())
    }
    fn register(&mut self, ctx: &Context) -> Result<(), String> {
        if self.busy {
            return Err("요청을 처리하고 있습니다".into());
        }
        let review = self.review.as_ref().ok_or("검토할 요청이 없습니다")?;
        if !review.confirm || review.grant.is_some() {
            return Err("정확한 개인 요청의 명시 승인이 필요합니다".into());
        }
        let operation = complete(&review.raw)?;
        if operation["type"] == "code.run"
            && (review.code_id != operation["previewId"].as_str().unwrap_or("")
                || review.code["private"] != true)
        {
            return Err("실제 고정 코드 원본을 먼저 조회·검토하세요".into());
        }
        let client = self.client.clone().ok_or("기기 연결이 없습니다")?;
        let canvas = review.canvas.clone();
        let object = review.object.clone();
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        self.busy = true;
        std::thread::spawn(move || {
            let result = (|| {
                let value = client
                    .request(
                        "POST",
                        &format!("/api/canvases/{canvas}/runtime/extensions/grants"),
                        Some(&json!({"objectId":object,"operation":operation,"confirm":true})),
                    )
                    .map_err(|e| e.to_string())?;
                let id = value["grantId"]
                    .as_str()
                    .filter(|id| {
                        !id.is_empty()
                            && id.len() <= 128
                            && id
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
                    })
                    .ok_or("개인 grant 응답 오류")?
                    .to_owned();
                let lease = Lease { client, canvas, id };
                if value["private"] != true
                    || value["objectId"] != object
                    || value["requestDigest"]
                        .as_str()
                        .is_none_or(|v| v.len() != 64)
                    || value["package"]["sha256"]
                        .as_str()
                        .is_none_or(|v| v.len() != 64)
                {
                    return Err("개인 grant 범위·지문 응답이 일치하지 않습니다".into());
                }
                Ok((Box::new(lease), value))
            })();
            let _ = tx.send(Event::Granted { epoch, result });
            ctx.request_repaint();
        });
        Ok(())
    }
    fn run(&mut self, ctx: &Context) -> Result<(), String> {
        if self.busy {
            return Err("요청을 처리하고 있습니다".into());
        }
        let review = self.review.as_ref().ok_or("검토할 요청이 없습니다")?;
        if !review.confirm || review.result.is_some() {
            return Err("지문을 확인한 뒤 명시 실행해야 합니다".into());
        }
        let lease = review
            .grant
            .as_ref()
            .ok_or("개인 grant를 먼저 발급하세요")?;
        let path = format!(
            "/api/canvases/{}/runtime/extensions/grants/{}/run",
            lease.canvas, lease.id
        );
        let client = lease.client.clone();
        let digest = review.metadata["requestDigest"].clone();
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        self.busy = true;
        std::thread::spawn(move || {
            let result = client
                .request(
                    "POST",
                    &path,
                    Some(&json!({"requestDigest":digest,"confirm":true})),
                )
                .map_err(|e| e.to_string());
            let _ = tx.send(Event::Ran { epoch, result });
            ctx.request_repaint();
        });
        Ok(())
    }
    fn deliver(&mut self) -> Result<(), String> {
        let review = self.review.as_ref().ok_or("전달할 요청이 없습니다")?;
        if !review.confirm || self.busy || review.result.is_none() {
            return Err("개인 결과를 먼저 검토하고 전달을 확인하세요".into());
        }
        let review = self.review.take().unwrap();
        let operation = complete(&review.raw)?;
        let value = result_for_renderer(&operation, review.result.as_ref().unwrap());
        let (ok, value) = if serde_json::to_vec(&value)
            .is_ok_and(|bytes| bytes.len() <= 2 * 1024 * 1024)
        {
            (true, value)
        } else {
            (
                false,
                json!({"code":"PRIVATE_RESULT_LIMIT","message":"개인 결과가 확장 응답 한도를 넘었습니다. 원본은 자동 공유하지 않았습니다"}),
            )
        };
        self.replies.push(Reply {
            request: review.request.clone(),
            ok,
            value,
        });
        Ok(())
    }
    pub fn show(&mut self, ctx: &Context) -> Vec<Reply> {
        self.poll();
        if self
            .review
            .as_ref()
            .is_some_and(|review| review.started.elapsed() >= std::time::Duration::from_secs(600))
        {
            self.cancel(
                "DEVICE_REQUEST_EXPIRED",
                "원래 확장 요청이 만료되어 개인 grant를 회수했습니다",
            );
        }
        let Some(client) = self.client.as_ref() else {
            return std::mem::take(&mut self.replies);
        };
        let Some(review) = &mut self.review else {
            return std::mem::take(&mut self.replies);
        };
        let mut action = "";
        let mut open = true;
        egui::Window::new("확장 개인 기기 요청 검토").id(egui::Id::new("private-extension-device-review")).open(&mut open).default_size([820.,650.]).show(ctx,|ui|{
            ui.label(format!("요청한 오브젝트 {} · 내 기기 {}",review.object,client.descriptor().device_id));ui.small("이 화면은 Rust 제품 UI입니다. 확장은 요청만 제안하며 개인 기기의 키·로그인 token·workspace 연결을 받지 않습니다.");
            if self.busy{ui.spinner();ctx.request_repaint_after(std::time::Duration::from_millis(50));}
            if !review.error.is_empty(){ui.colored_label(egui::Color32::DARK_RED,&review.error);}
            egui::ScrollArea::vertical().max_height(530.).show(ui,|ui|{
                if review.grant.is_none(){ui.label("정확한 동작을 검토하세요. 개인 previewId/connectionId/workspaceId는 이 네이티브 입력에서 보충하며 공유 문서에 저장하지 않습니다.");if ui.add_enabled(!self.busy,egui::TextEdit::multiline(&mut review.raw).code_editor().desired_rows(10).char_limit(65536)).changed(){review.code=Value::Null;review.code_id.clear();review.confirm=false;}
                    match complete(&review.raw){Ok(operation)=>{let code=operation["type"]=="code.run";if code{if ui.add_enabled(!self.busy,egui::Button::new("고정된 실행 원본·언어·digest 조회")).clicked(){action="code";}ui.label(format!("언어 {} · private workspace {} · source revision {} · digest {}",review.code["run"]["language"],review.code["run"]["workspaceId"],review.code["run"]["sourceRevision"],review.code["run"]["digest"]));let mut source=review.code["run"]["source"].as_str().unwrap_or("");ui.add(egui::TextEdit::multiline(&mut source).code_editor().desired_rows(8).interactive(false));ui.small("코드 실행은 OS sandbox가 아닙니다. 고정 원본과 인터프리터 설정을 확인하세요.");crate::content::json_tree(ui,"개인 실행 설정·인터프리터 지문",&review.code);}
                        ui.checkbox(&mut review.confirm,"수정·검토한 정확한 개인 요청을 이 확장에 허용합니다");let code_checked=!code||review.code_id==operation["previewId"].as_str().unwrap_or("")&&review.code["private"]==true;
                        if ui.add_enabled(!self.busy&&review.confirm&&code_checked,egui::Button::new("이 동작의 개인 grant 발급 · 아직 실행하지 않음")).clicked(){action="grant";}
                    },Err(e)=>{ui.label(e);}}
                }else{ui.strong(format!("허용한 확장 {} @ {}",review.metadata["package"]["id"],review.metadata["package"]["version"]));ui.monospace(format!("패키지 SHA256 {}",review.metadata["package"]["sha256"]));ui.monospace(format!("요청 SHA256 {}",review.metadata["requestDigest"]));ui.label("정확히 허용한 동작");let mut operation=review.raw.as_str();ui.add(egui::TextEdit::multiline(&mut operation).code_editor().desired_rows(5).interactive(false));crate::content::json_tree(ui,"개인 grant·수명 상세",&review.metadata);
                    if review.result.is_none(){ui.checkbox(&mut review.confirm,"표시된 패키지·지문의 이 개인 동작을 지금 실행합니다");if ui.add_enabled(!self.busy&&review.confirm,egui::Button::new("허용한 동작을 내 기기에서 실행")).clicked(){action="run";}}
                    if let Some(result)=&review.result{ui.strong("개인 실행 결과 · 아직 확장에 전달하지 않음");private_preview(ui,&result["result"]);ui.small("결과를 전달하면 document.write가 있는 확장은 그 내용을 공유 문서에 쓸 수 있습니다. 기기 키·grant ID·개인 연결 설정은 반환하지 않습니다.");ui.checkbox(&mut review.confirm,"이 결과를 요청한 고정 확장에 전달합니다");if ui.add_enabled(review.confirm&&!self.busy,egui::Button::new("검토한 결과만 확장에 전달하고 grant 회수")).clicked(){action="deliver";}}
                }
            });if ui.button("요청 거부·실행 취소·개인 grant 회수").clicked(){action="cancel";}
        });
        let result = match action {
            "code" => self.review_code(ctx),
            "grant" => self.register(ctx),
            "run" => self.run(ctx),
            "deliver" => self.deliver(),
            _ => Ok(()),
        };
        if let Err(error) = result {
            if let Some(review) = &mut self.review {
                review.error = error;
            }
        }
        if action == "cancel" || !open {
            self.cancel(
                "DEVICE_REQUEST_CANCELLED",
                "사용자가 개인 요청을 거부·회수했습니다",
            );
        }
        std::mem::take(&mut self.replies)
    }
}
impl Drop for DeviceBridge {
    fn drop(&mut self) {
        self.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn device_proposals_are_narrow_and_private_ids_are_not_in_result() {
        for raw in [
            r#"{"type":"execute","command":"sh"}"#,
            r#"{"type":"workspace.read","workspaceId":"w","path":"x","token":"secret"}"#,
        ] {
            assert!(complete(raw).is_err());
        }
        let operation =
            json!({"type":"workspace.read","workspaceId":"private-workspace","path":"src/a.rs"});
        let value = result_for_renderer(
            &operation,
            &json!({"result":{"content":"aGk=","encoding":"base64","sha256":"hash","workspaceId":"private-workspace","deviceKey":"secret"},"grantId":"private-grant"}),
        );
        assert!(
            !value.to_string().contains("private-workspace")
                && !value.to_string().contains("private-grant")
                && !value.to_string().contains("secret")
        );
    }
    #[test]
    #[ignore = "fresh real authority/device four capabilities; task verify:rust-extension-device-bridge"]
    fn real_native_device_review_bridge() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        use sha2::{Digest, Sha256};
        use std::{
            io::{Read, Write},
            net::TcpListener,
            path::PathBuf,
            process::{Child, Command, Stdio},
            sync::{
                atomic::{AtomicUsize, Ordering},
                Arc,
            },
            thread,
            time::{Duration, Instant},
        };
        use wa_device::{DeviceConfig, DeviceService};
        struct Owned(Child);
        impl Drop for Owned {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        fn wait(mut ready: impl FnMut() -> bool) {
            let start = Instant::now();
            while !ready() {
                assert!(
                    start.elapsed() < Duration::from_secs(45),
                    "native approval fixture timeout"
                );
                thread::sleep(Duration::from_millis(20));
            }
        }
        fn pump(bridge: &mut DeviceBridge, ready: impl Fn(&DeviceBridge) -> bool) {
            wait(|| {
                bridge.poll();
                if let Some(review) = &bridge.review {
                    assert!(
                        review.error.is_empty(),
                        "native review API failed: {}",
                        review.error
                    );
                }
                ready(bridge)
            });
        }
        fn finished(
            bridge: &mut DeviceBridge,
            ctx: &Context,
            operation: Value,
            canvas: &str,
            user: &str,
            authority: &str,
            before_run: impl Fn(),
        ) -> Reply {
            let request = uuid::Uuid::new_v4().to_string();
            bridge
                .offer(
                    request.clone(),
                    operation.clone(),
                    "plugin",
                    canvas,
                    user,
                    authority,
                )
                .unwrap();
            assert!(bridge.register(ctx).is_err());
            if operation["type"] == "code.run" {
                bridge.review.as_mut().unwrap().confirm = true;
                assert!(bridge.register(ctx).is_err());
                bridge.review_code(ctx).unwrap();
                pump(bridge, |b| !b.busy);
                assert!(bridge.review.as_ref().unwrap().code["run"]["source"]
                    .as_str()
                    .unwrap()
                    .contains("print"));
            }
            bridge.review.as_mut().unwrap().confirm = true;
            bridge.register(ctx).unwrap();
            pump(bridge, |b| {
                !b.busy && b.review.as_ref().unwrap().grant.is_some()
            });
            assert!(bridge.review.as_ref().unwrap().result.is_none() && bridge.replies.is_empty());
            before_run();
            assert!(bridge.run(ctx).is_err());
            bridge.review.as_mut().unwrap().confirm = true;
            bridge.run(ctx).unwrap();
            pump(bridge, |b| {
                !b.busy && b.review.as_ref().unwrap().result.is_some()
            });
            assert!(
                bridge.replies.is_empty(),
                "private results must be withheld before explicit release"
            );
            assert!(bridge.deliver().is_err());
            bridge.review.as_mut().unwrap().confirm = true;
            bridge.deliver().unwrap();
            let reply = bridge.replies.pop().unwrap();
            assert_eq!(reply.request, request);
            assert!(reply.ok);
            assert!(!bridge.active());
            reply
        }
        let started = Instant::now();
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("wa-server");
        std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let mut command = Command::new(&binary);
        for (key, _) in std::env::vars().filter(|(k, _)| k.starts_with("WA_")) {
            command.env_remove(key);
        }
        let _server = Owned(
            command
                .args(["--bind", &address.to_string(), "--data-dir"])
                .arg(temp.path().join("authority"))
                .arg("--web-dir")
                .arg(temp.path().join("no-web"))
                .env("WA_PUBLIC_SIGNUP", "true")
                .env("RUST_LOG", "error")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let anon = wa_client::ApiClient::new(format!("http://{address}")).unwrap();
        wait(|| anon.request("GET", "/api/health", None).is_ok());
        let password = format!("fixture-{}", uuid::Uuid::new_v4());
        let owner = anon.authenticated(
            anon.register("Owner", "owner@device-bridge.invalid", &password, None)
                .unwrap(),
        );
        let viewer = anon.authenticated(
            anon.register("Viewer", "viewer@device-bridge.invalid", &password, None)
                .unwrap(),
        );
        let project = owner.create_project("Extension device review").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        owner
            .set_member(&project, "viewer@device-bridge.invalid", "viewer")
            .unwrap();
        let canvas = owner
            .create_canvas(&project, "Owner-private capability")
            .unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let manifest: Value = serde_json::from_str(include_str!(
            "../../../crates/wa-server/tests/fixtures/device-review-v1.json"
        ))
        .unwrap();
        owner
            .request("POST", "/api/plugins", Some(&manifest))
            .unwrap();
        owner.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"operations":[{"type":"create","object":{"id":"plugin","kind":format!("plugin:{}",manifest["id"].as_str().unwrap()),"x":0,"y":0,"width":200,"height":150,"contentVersion":1,"data":{"count":0,"pluginVersion":"1.0.0"}}},{"type":"create","object":{"id":"code","kind":"code","x":300,"y":0,"width":200,"height":100,"text":"print('bridge-private-output')"}},{"type":"create","object":{"id":"slow-code","kind":"code","x":300,"y":200,"width":200,"height":100,"text":"import time\nprint('started')\ntime.sleep(20)\n"}}]}))).unwrap();
        let before = owner
            .request("GET", &format!("/api/canvases/{canvas}"), None)
            .unwrap();
        let workspace = temp.path().join("private-workspace");
        std::fs::create_dir_all(&workspace).unwrap();
        std::fs::write(workspace.join("private.txt"), "native-private-file-result").unwrap();
        let database = workspace.join("private.sqlite");
        assert!(Command::new("python3").args(["-I","-c","import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('create table records(value text)'); c.execute(\"insert into records values('native-private-db-result')\"); c.commit(); c.close()"]).arg(&database).status().unwrap().success());
        let mut device = DeviceService::start(DeviceConfig {
            authority: viewer.endpoint().into(),
            token: viewer.auth().unwrap().token.clone(),
            profile_dir: temp.path().join("device"),
            workspace_root: Some(workspace.clone()),
            server_binary: binary.clone(),
            label: "Viewer personal device".into(),
        })
        .unwrap();
        let client = device.client();
        client
            .request(
                "POST",
                &format!("/api/canvases/{canvas}/runtime/workspaces"),
                Some(&json!({"workspaceId":"own","path":workspace})),
            )
            .unwrap();
        let connection = client
            .request(
                "POST",
                &format!("/api/canvases/{canvas}/runtime/connections"),
                Some(&json!({"engine":"sqlite","sqlitePath":database})),
            )
            .unwrap()["connectionId"]
            .as_str()
            .unwrap()
            .to_owned();
        let preview=client.request("POST",&format!("/api/canvases/{canvas}/runtime/code/preview"),Some(&json!({"objectId":"code","language":"python","workspaceId":"own","expectedRevision":before["revision"],"timeoutMs":5000}))).unwrap();
        let preview_id = preview["run"]["id"].as_str().unwrap().to_owned();
        let http = TcpListener::bind("127.0.0.1:0").unwrap();
        let http_address = http.local_addr().unwrap();
        let requests = Arc::new(AtomicUsize::new(0));
        let observed = requests.clone();
        let http_thread = thread::spawn(move || {
            let (mut stream, _) = http.accept().unwrap();
            let mut input = [0u8; 4096];
            let _ = stream.read(&mut input).unwrap();
            observed.fetch_add(1, Ordering::SeqCst);
            let body = "native-private-http-result";
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nSet-Cookie: private-cookie=not-returned\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
        });
        let ctx = Context::default();
        let mut bridge = DeviceBridge::default();
        assert!(bridge
            .offer(
                "no-device".into(),
                json!({"type":"workspace.read","workspaceId":"own","path":"private.txt"}),
                "plugin",
                &canvas,
                &viewer.auth().unwrap().user.id,
                viewer.endpoint()
            )
            .is_err());
        bridge.set_client(Some(client.clone()));
        assert!(bridge
            .offer(
                "wrong-owner".into(),
                json!({"type":"workspace.read","workspaceId":"own","path":"private.txt"}),
                "plugin",
                &canvas,
                &owner.auth().unwrap().user.id,
                owner.endpoint()
            )
            .is_err());
        let reply = finished(
            &mut bridge,
            &ctx,
            json!({"type":"http.get","url":format!("http://{http_address}/private"),"headers":{}}),
            &canvas,
            &viewer.auth().unwrap().user.id,
            viewer.endpoint(),
            || assert_eq!(requests.load(Ordering::SeqCst), 0),
        );
        assert_eq!(reply.value["body"], "native-private-http-result");
        assert!(!reply.value.to_string().contains("private-cookie"));
        assert_eq!(requests.load(Ordering::SeqCst), 1);
        http_thread.join().unwrap();
        let reply = finished(
            &mut bridge,
            &ctx,
            json!({"type":"workspace.read","workspaceId":"own","path":"private.txt"}),
            &canvas,
            &viewer.auth().unwrap().user.id,
            viewer.endpoint(),
            || {},
        );
        assert_eq!(
            STANDARD
                .decode(reply.value["content"].as_str().unwrap())
                .unwrap(),
            b"native-private-file-result"
        );
        assert!(reply.value.get("workspaceId").is_none());
        let reply = finished(
            &mut bridge,
            &ctx,
            json!({"type":"db.query","connectionId":connection,"query":{"sql":"SELECT value FROM records","params":[],"limits":{"maxRows":10}}}),
            &canvas,
            &viewer.auth().unwrap().user.id,
            viewer.endpoint(),
            || {},
        );
        assert_eq!(reply.value["rows"][0][0], "native-private-db-result");
        assert!(reply.value.get("connectionId").is_none());
        let reply = finished(
            &mut bridge,
            &ctx,
            json!({"type":"code.run","previewId":preview_id}),
            &canvas,
            &viewer.auth().unwrap().user.id,
            viewer.endpoint(),
            || {
                assert_eq!(
                    client
                        .request(
                            "GET",
                            &format!("/api/canvases/{canvas}/runtime/code/{preview_id}"),
                            None
                        )
                        .unwrap()["run"]["status"],
                    "preview"
                )
            },
        );
        assert!(reply.value["stdout"]
            .as_str()
            .unwrap()
            .contains("bridge-private-output"));
        assert!(
            reply.value.get("interpreter").is_none() && reply.value.get("workspaceId").is_none()
        );
        bridge
            .offer(
                "close-grant".into(),
                json!({"type":"workspace.read","workspaceId":"own","path":"private.txt"}),
                "plugin",
                &canvas,
                &viewer.auth().unwrap().user.id,
                viewer.endpoint(),
            )
            .unwrap();
        bridge.review.as_mut().unwrap().confirm = true;
        bridge.register(&ctx).unwrap();
        pump(&mut bridge, |b| !b.busy);
        let grant = bridge
            .review
            .as_ref()
            .unwrap()
            .grant
            .as_ref()
            .unwrap()
            .id
            .clone();
        bridge.clear();
        wait(|| {
            client
                .request(
                    "GET",
                    &format!("/api/canvases/{canvas}/runtime/extensions/grants"),
                    None,
                )
                .is_ok_and(|value| {
                    !value["grants"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|g| g["grantId"] == grant)
                })
        });
        bridge.set_client(Some(client.clone()));
        let slow=client.request("POST",&format!("/api/canvases/{canvas}/runtime/code/preview"),Some(&json!({"objectId":"slow-code","language":"python","workspaceId":"own","expectedRevision":before["revision"],"timeoutMs":30000}))).unwrap();
        let slow_id = slow["run"]["id"].as_str().unwrap().to_owned();
        bridge
            .offer(
                "cancel-running".into(),
                json!({"type":"code.run","previewId":slow_id}),
                "plugin",
                &canvas,
                &viewer.auth().unwrap().user.id,
                viewer.endpoint(),
            )
            .unwrap();
        bridge.review_code(&ctx).unwrap();
        pump(&mut bridge, |b| !b.busy);
        bridge.review.as_mut().unwrap().confirm = true;
        bridge.register(&ctx).unwrap();
        pump(&mut bridge, |b| !b.busy);
        bridge.review.as_mut().unwrap().confirm = true;
        bridge.run(&ctx).unwrap();
        wait(|| {
            client
                .request(
                    "GET",
                    &format!("/api/canvases/{canvas}/runtime/code/{slow_id}"),
                    None,
                )
                .is_ok_and(|v| v["run"]["status"] == "running")
        });
        let cancelled_at = Instant::now();
        bridge.clear();
        wait(|| {
            client
                .request(
                    "GET",
                    &format!("/api/canvases/{canvas}/runtime/code/{slow_id}"),
                    None,
                )
                .is_ok_and(|v| v["run"]["status"] == "cancelled")
        });
        assert!(
            cancelled_at.elapsed() < Duration::from_secs(5),
            "close must cancel before the code's natural 20 second completion"
        );
        assert!(bridge.replies.is_empty() && !bridge.active());
        let after = owner
            .request("GET", &format!("/api/canvases/{canvas}"), None)
            .unwrap();
        assert_eq!(before["revision"], after["revision"]);
        assert_eq!(before["objects"], after["objects"]);
        let raw = after.to_string();
        for private in [
            &connection,
            &preview_id,
            client.descriptor().device_id.as_str(),
            workspace.to_str().unwrap(),
            "native-private-db-result",
            "native-private-file-result",
        ] {
            assert!(!raw.contains(private));
        }
        assert!(viewer.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"operations":[{"type":"patch","id":"plugin","changes":{"title":"viewer forbidden"}}]}))).is_err());
        device.shutdown();
        let result = json!({"schema":1,"success":true,"elapsedMs":started.elapsed().as_millis(),"scope":"Native DeviceBridge review/register/run/release state and background API against fresh actual authority and viewer-owned device; IPC nonce/schema separately tested by wa-webview; locked-Mac pointer/iframe delivery excluded","cases":["missing device and wrong owner denied","grant requires explicit native confirmation","grant creation does not execute resource","run requires second explicit confirmation","actual HTTP GET and response cookie excluded","actual workspace file read","actual SQLite read-only query","actual approved pinned Python source run","code approval requires source review GET","private result withheld before explicit third release","reply pinned to original renderer request","private IDs/interpreter/config not returned","grant revoked after release","host close revokes existing private grant","host close cancels running code","viewer private execution keeps document write forbidden","document state/revision and private IDs remain unchanged"],"sourceSha256":{"webDevice":format!("{:x}",Sha256::digest(include_bytes!("web_device.rs"))),"webPanel":format!("{:x}",Sha256::digest(include_bytes!("web_panel.rs")))},"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"secrets":"No token, private connection/preview/grant ID or source output stored"});
        let output = std::env::var_os("WA_NATIVE_DEVICE_BRIDGE_EVIDENCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                root.join(".analysis/task-runs")
                    .join(format!("rust-device-bridge-{}.json", uuid::Uuid::new_v4()))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{result}");
        println!("근거: {}", output.display());
    }
}
