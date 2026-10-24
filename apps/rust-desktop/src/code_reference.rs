//! Shared logical code references and private device file review. File content
//! becomes shared only through an explicit snapshot/comment command; reads,
//! local drafts and device/workspace identities remain private.
use base64::{engine::general_purpose::STANDARD, Engine};
use egui::{Context, Ui};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::mpsc;
use wa_client::{Connection, DocumentSession};
use wa_core::{Object, Operation};
use wa_device::DeviceClient;
const NS: &str = "workanything.code-reference.v1";
const LIMIT: usize = 1024 * 1024;
const LANGUAGES: [&str; 12] = [
    "plain",
    "javascript",
    "typescript",
    "json",
    "python",
    "rust",
    "php",
    "sql",
    "html",
    "css",
    "bash",
    "csharp",
];
pub struct CodeContext<'a> {
    pub device: Option<&'a DeviceClient>,
    pub workspace_id: &'a str,
    pub binding_token: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reference {
    namespace: String,
    language: String,
    repository: String,
    file: String,
    start_line: u32,
    end_line: u32,
    #[serde(flatten)]
    extra: serde_json::Map<String, Value>,
}
impl Default for Reference {
    fn default() -> Self {
        Self {
            namespace: NS.into(),
            language: "javascript".into(),
            repository: String::new(),
            file: String::new(),
            start_line: 1,
            end_line: 1,
            extra: serde_json::Map::new(),
        }
    }
}
#[derive(Clone)]
struct PrivateFile {
    path: String,
    text: String,
    sha: String,
    git: Value,
}
struct Proposal {
    path: String,
    expected: String,
    content: String,
    diff: String,
}
enum Event {
    Read {
        epoch: u64,
        result: Result<PrivateFile, String>,
    },
    Preview {
        epoch: u64,
        generation: u64,
        result: Result<Proposal, String>,
    },
    Written {
        epoch: u64,
        result: Result<Value, String>,
    },
}
struct Pending {
    object: String,
    request: String,
    label: &'static str,
}
pub struct CodeReferencePanel {
    scope: String,
    epoch: u64,
    generation: u64,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    busy: bool,
    reference: Reference,
    baseline: Value,
    baseline_form: Value,
    revision: String,
    loaded: Option<PrivateFile>,
    draft: String,
    proposal: Option<Proposal>,
    confirm_write: bool,
    confirm_share: bool,
    comment: String,
    pending: Option<Pending>,
    error: String,
    notice: String,
    private_preview: Option<(String, String, Value)>,
    preview_fingerprint: String,
}
impl Default for CodeReferencePanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            scope: String::new(),
            epoch: 0,
            generation: 0,
            tx,
            rx,
            busy: false,
            reference: Reference::default(),
            baseline: Value::Null,
            baseline_form: Value::Null,
            revision: String::new(),
            loaded: None,
            draft: String::new(),
            proposal: None,
            confirm_write: false,
            confirm_share: false,
            comment: String::new(),
            pending: None,
            error: String::new(),
            notice: String::new(),
            private_preview: None,
            preview_fingerprint: String::new(),
        }
    }
}
fn route(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    {
        Err("기기 workspace·문서 식별자를 확인하세요".into())
    } else {
        Ok(value)
    }
}
fn reference_value(reference: &Reference, revision: &str) -> Result<Value, String> {
    let mut value = serde_json::to_value(reference).map_err(|_| "참조 형식 오류")?;
    if !revision.is_empty() {
        if revision != "HEAD"
            && (!(7..=64).contains(&revision.len())
                || !revision.bytes().all(|c| c.is_ascii_hexdigit()))
        {
            return Err("revision은 HEAD 또는 commit hash여야 합니다".into());
        }
        value["revision"] = json!(revision);
    } else if value["revision"].is_string() {
        value.as_object_mut().unwrap().remove("revision");
    }
    Ok(value)
}
fn reference_operation(
    object: &Object,
    reference: &Reference,
    revision: &str,
) -> Result<Operation, String> {
    if object
        .data
        .get("codeReference")
        .is_some_and(|reference| reference["namespace"] != NS)
    {
        return Err("다른 namespace의 코드 참조 원문을 보존했습니다".into());
    }
    let mut candidate = object.clone();
    candidate.data["codeReference"] = reference_value(reference, revision)?;
    wa_core::restore(
        &wa_core::state(&wa_core::new_doc()),
        std::slice::from_ref(&candidate),
    )
    .map_err(|e| e.to_string())?;
    Ok(Operation::Patch {
        id: object.id.clone(),
        changes: serde_json::Map::from_iter([("data".into(), candidate.data)]),
    })
}
fn relative_file(value: &str) -> bool {
    !value.is_empty()
        && value.encode_utf16().count() <= 500
        && !value.starts_with(['/', '~'])
        && !value.contains(['\\', ':', '\r', '\n', '\0'])
        && value
            .split('/')
            .all(|p| !p.is_empty() && p != "." && p != "..")
}
fn resource(canvas: &str, workspace: &str) -> Result<String, String> {
    Ok(format!(
        "/api/canvases/{}/runtime/workspaces/{}/file",
        route(canvas)?,
        route(workspace)?
    ))
}
fn read(
    device: &DeviceClient,
    canvas: &str,
    workspace: &str,
    path: &str,
) -> Result<PrivateFile, String> {
    if !relative_file(path) {
        return Err("연결 폴더의 상대 파일을 지정하세요".into());
    }
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("path", path)
        .finish();
    let value = device
        .request(
            "GET",
            &format!("{}?{query}", resource(canvas, workspace)?),
            None,
        )
        .map_err(|e| e.to_string())?;
    let bytes = STANDARD
        .decode(value["content"].as_str().ok_or("파일 응답 본문 오류")?)
        .map_err(|_| "파일 base64 오류")?;
    if bytes.len() > LIMIT {
        return Err("개인 파일은 최대1MiB입니다".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "UTF-8 소스 파일만 편집할 수 있습니다")?;
    let sha = value["sha256"]
        .as_str()
        .filter(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or("파일 SHA256 응답 오류")?
        .into();
    if format!("{:x}", Sha256::digest(text.as_bytes())) != sha {
        return Err("개인 파일 내용과 응답 지문이 일치하지 않습니다".into());
    }
    let git = device
        .request(
            "GET",
            &format!(
                "/api/canvases/{}/runtime/git/{}?view=status",
                route(canvas)?,
                route(workspace)?
            ),
            None,
        )
        .unwrap_or(Value::Null);
    Ok(PrivateFile {
        path: path.into(),
        text,
        sha,
        git,
    })
}
fn selected_lines(source: &str, start: u32, end: u32) -> Result<String, String> {
    if start < 1 || end < start || end > 1_000_000 {
        return Err("행 범위를 확인하세요".into());
    }
    let lines = source.split_inclusive('\n').collect::<Vec<_>>();
    if source.is_empty() && start == 1 && end == 1 {
        return Ok(String::new());
    }
    if end as usize > lines.len() {
        return Err(format!(
            "현재 파일은 {}행입니다. 참조 범위를 다시 확인하세요",
            lines.len()
        ));
    }
    Ok(lines[start as usize - 1..end as usize].concat())
}
fn replace_lines(source: &str, start: u32, end: u32, replacement: &str) -> Result<String, String> {
    selected_lines(source, start, end)?;
    let lines = source.split_inclusive('\n').collect::<Vec<_>>();
    if source.is_empty() {
        return Ok(replacement.into());
    }
    let mut output = lines[..start as usize - 1].concat();
    let newline = if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let normalized = replacement.replace("\r\n", "\n").replace('\n', newline);
    output.push_str(&normalized);
    if (end as usize) < lines.len() && !normalized.ends_with('\n') {
        output.push_str(newline);
    }
    output.push_str(&lines[end as usize..].concat());
    if output.len() > LIMIT {
        return Err("패치 결과는 최대1MiB입니다".into());
    }
    Ok(output)
}
fn propose(file: &PrivateFile, content: String) -> Result<Proposal, String> {
    if content.len() > LIMIT {
        return Err("개인 소스는 최대1MiB입니다".into());
    }
    let diff = similar::TextDiff::from_lines(file.text.as_str(), content.as_str())
        .unified_diff()
        .context_radius(3)
        .header(&format!("a/{}", file.path), &format!("b/{}", file.path))
        .to_string();
    if diff.len() > 4 * LIMIT {
        return Err("패치 diff 크기 제한 초과".into());
    }
    Ok(Proposal {
        path: file.path.clone(),
        expected: file.sha.clone(),
        content,
        diff,
    })
}
impl CodeReferencePanel {
    pub fn take_private_preview(&mut self) -> Option<(String, String, Value)> {
        self.private_preview.take()
    }
    pub fn close(&mut self) {
        self.scope.clear();
        self.epoch = self.epoch.wrapping_add(1);
        let (tx, rx) = mpsc::channel();
        self.tx = tx;
        self.rx = rx;
        self.busy = false;
        self.reference = Reference::default();
        self.baseline = Value::Null;
        self.baseline_form = Value::Null;
        self.revision.clear();
        self.loaded = None;
        self.draft.clear();
        self.proposal = None;
        self.confirm_write = false;
        self.confirm_share = false;
        self.comment.clear();
        self.private_preview = None;
        self.preview_fingerprint.clear();
        self.pending = None;
        self.error.clear();
        self.notice.clear();
    }
    fn reset_reference(&mut self, object: &Object) {
        self.baseline = object
            .data
            .get("codeReference")
            .cloned()
            .unwrap_or(Value::Null);
        self.reference = serde_json::from_value(self.baseline.clone()).unwrap_or_default();
        self.revision = self
            .reference
            .extra
            .get("revision")
            .and_then(Value::as_str)
            .unwrap_or("")
            .into();
        self.baseline_form =
            reference_value(&self.reference, &self.revision).unwrap_or(Value::Null);
    }
    fn poll(&mut self, session: &DocumentSession) {
        for event in self.rx.try_iter() {
            let epoch = match &event {
                Event::Read { epoch, .. }
                | Event::Preview { epoch, .. }
                | Event::Written { epoch, .. } => *epoch,
            };
            if epoch != self.epoch {
                continue;
            }
            self.busy = false;
            match event {
                Event::Read { result, .. } => match result {
                    Ok(file) => {
                        if file.path != self.reference.file {
                            self.notice = "파일 참조가 바뀌어 이전 읽기 응답을 버렸습니다".into();
                            continue;
                        }
                        let pristine = self
                            .loaded
                            .as_ref()
                            .is_none_or(|previous| self.draft == previous.text);
                        if pristine {
                            self.draft = file.text.clone();
                        } else {
                            self.notice="현재 파일을 다시 읽었습니다. 개인 편집 초안은 보존했으며 새 diff 검토가 필요합니다".into();
                        }
                        self.loaded = Some(file);
                        self.generation = self.generation.wrapping_add(1);
                        self.proposal = None;
                        self.confirm_write = false;
                    }
                    Err(e) => self.error = e,
                },
                Event::Preview {
                    generation, result, ..
                } => {
                    if generation != self.generation {
                        continue;
                    } else {
                        match result {
                            Ok(plan) => {
                                self.proposal = Some(plan);
                                self.confirm_write = false;
                            }
                            Err(e) => self.error = e,
                        }
                    }
                }
                Event::Written { result, .. } => match result {
                    Ok(value) => {
                        if let Some(plan) = self.proposal.take() {
                            if let Some(file) = &mut self.loaded {
                                file.text = plan.content.clone();
                                file.sha = value["sha256"].as_str().unwrap_or("").into();
                                self.draft = plan.content;
                            }
                        }
                        self.confirm_write = false;
                        self.notice="현재 digest 조건을 확인한 뒤 개인 파일에 저장했습니다. 공유 문서는 자동으로 바꾸지 않았습니다".into();
                    }
                    Err(e) => {
                        self.error = e;
                        self.confirm_write = false;
                        self.proposal = None;
                    }
                },
            }
        }
        if let Some(pending) = &self.pending {
            if let Some(value) = session.command_result(&pending.request) {
                if value["ok"] == true {
                    self.notice =
                        format!("{}: 서버 저장 확인 · {}", pending.label, value["revision"]);
                    self.confirm_share = false;
                } else {
                    self.error = format!("{}: {}", value["code"], value["message"]);
                }
                let reset = if value["ok"] == true && pending.label != "코드 원본 의견" {
                    Some(pending.object.clone())
                } else {
                    None
                };
                self.pending = None;
                if let Some(object) = reset.and_then(|id| {
                    session
                        .status()
                        .objects
                        .iter()
                        .find(|o| o.id == id)
                        .cloned()
                }) {
                    self.reset_reference(&object);
                }
            }
        }
    }
    fn execute(
        &mut self,
        session: &mut DocumentSession,
        operations: Vec<Operation>,
        label: &'static str,
    ) {
        let expected = session.status().revision.clone();
        let object = operations
            .first()
            .and_then(|op| match op {
                Operation::Patch { id, .. } => Some(id.clone()),
                _ => None,
            })
            .unwrap_or_default();
        match session.execute_at_revision(operations, expected) {
            Ok(request) => {
                self.pending = Some(Pending {
                    request,
                    label,
                    object,
                })
            }
            Err(e) => self.error = e.to_string(),
        }
    }
    fn preview(&mut self, ctx: &Context, content: String) {
        let Some(file) = self.loaded.clone() else {
            return;
        };
        self.busy = true;
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let generation = self.generation;
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(Event::Preview {
                epoch,
                generation,
                result: propose(&file, content),
            });
            ctx.request_repaint();
        });
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        context: CodeContext<'_>,
        session: &mut DocumentSession,
        object: &Object,
    ) -> Result<(), String> {
        if object.kind != "code" {
            self.close();
            return Ok(());
        }
        let current_object = session
            .status()
            .objects
            .iter()
            .find(|current| current.id == object.id)
            .cloned()
            .ok_or("현재 코드 오브젝트를 찾을 수 없습니다")?;
        let object = &current_object;
        let auth = session.api().auth().ok_or("로그인이 필요합니다")?;
        let device = context.device.filter(|device| {
            device.descriptor().owner_id == auth.user.id
                && device.descriptor().authority.trim_end_matches('/')
                    == session.api().endpoint().trim_end_matches('/')
        });
        let scope = format!(
            "{}:{}:{}:{}:{}:{}:{}",
            session.api().endpoint(),
            auth.user.id,
            session.canvas_id(),
            object.id,
            device
                .map(|d| d.descriptor().device_id.as_str())
                .unwrap_or(""),
            context.workspace_id,
            context.binding_token
        );
        if self.scope != scope {
            self.close();
            self.scope = scope;
            self.reset_reference(object);
        }
        self.poll(session);
        if self
            .loaded
            .as_ref()
            .is_some_and(|file| file.path != self.reference.file)
        {
            self.loaded = None;
            self.proposal = None;
            self.draft.clear();
            self.preview_fingerprint.clear();
            self.private_preview = None;
            self.generation = self.generation.wrapping_add(1);
        }
        if let Some(file) = &self.loaded {
            if let Ok(text) = selected_lines(
                &file.text,
                self.reference.start_line,
                self.reference.end_line,
            ) {
                let value = json!({"kind":"file","private":true,"text":text.chars().take(65536).collect::<String>(),"path":file.path,"sha256":file.sha,"language":self.reference.language,"startLine":self.reference.start_line,"endLine":self.reference.end_line});
                let next = format!("{:x}", Sha256::digest(value.to_string().as_bytes()));
                if next != self.preview_fingerprint {
                    self.preview_fingerprint = next;
                    self.private_preview =
                        Some((object.id.clone(), context.binding_token.clone(), value));
                }
            }
        }
        let current = object
            .data
            .get("codeReference")
            .cloned()
            .unwrap_or(Value::Null);
        let pristine = reference_value(&self.reference, &self.revision)
            .is_ok_and(|value| value == self.baseline_form);
        if current != self.baseline && pristine {
            self.reset_reference(object);
        }
        let foreign = current
            .get("namespace")
            .is_some_and(|namespace| namespace != NS);
        ui.heading("코드 언어·파일 참조");
        if foreign {
            ui.label("다른 namespace의 코드 참조는 원문을 보존합니다. 새 코드 오브젝트에서 제품 참조를 사용하세요.");
            crate::content::json_tree(ui, "참조 원문", &current);
            return Ok(());
        }
        let editable = session.editable()
            && session.status().connection == Connection::Online
            && session.status().pending == 0
            && self.pending.is_none();
        let mut changed = false;
        ui.add_enabled_ui(editable, |ui| {
            egui::ComboBox::from_id_salt("code-reference-language")
                .selected_text(&self.reference.language)
                .show_ui(ui, |ui| {
                    for language in LANGUAGES {
                        changed |= ui
                            .selectable_value(
                                &mut self.reference.language,
                                language.into(),
                                language,
                            )
                            .changed();
                    }
                });
            ui.label("공유 저장소 논리 ID 또는 인증정보 없는 HTTPS URL");
            changed |= ui
                .add(egui::TextEdit::singleline(&mut self.reference.repository).char_limit(300))
                .changed();
            ui.label("저장소 상대 파일");
            changed |= ui
                .add(egui::TextEdit::singleline(&mut self.reference.file).char_limit(500))
                .changed();
            ui.horizontal(|ui| {
                ui.label("시작 행");
                changed |= ui
                    .add(egui::DragValue::new(&mut self.reference.start_line).range(1..=1_000_000))
                    .changed();
                ui.label("끝 행");
                changed |= ui
                    .add(
                        egui::DragValue::new(&mut self.reference.end_line)
                            .range(self.reference.start_line..=1_000_000),
                    )
                    .changed();
            });
            ui.label("참조 revision (선택 · HEAD 또는 commit hash)");
            changed |= ui.text_edit_singleline(&mut self.revision).changed();
        });
        if changed {
            self.generation = self.generation.wrapping_add(1);
            self.proposal = None;
            self.confirm_write = false;
        }
        let stale = current != self.baseline;
        if stale {
            ui.label("다른 참여자가 참조를 바꿨습니다. 개인 초안을 보존했으며 현재 참조를 다시 읽어야 합니다.");
        }
        ui.horizontal(|ui| {
            if ui
                .add_enabled(
                    editable && !stale,
                    egui::Button::new("검토한 논리 참조 저장"),
                )
                .clicked()
            {
                match reference_operation(object, &self.reference, &self.revision) {
                    Ok(op) => self.execute(session, vec![op], "코드 참조"),
                    Err(e) => self.error = e,
                }
            }
            if ui.button("현재 문서 참조 다시 읽기").clicked() {
                self.reset_reference(object);
                self.proposal = None;
            }
        });
        if self.busy || self.pending.is_some() {
            ui.spinner();
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_millis(50));
        }
        if !self.error.is_empty() {
            ui.colored_label(egui::Color32::DARK_RED, &self.error);
        }
        if !self.notice.is_empty() {
            ui.label(&self.notice);
        }
        ui.separator();
        ui.heading("내 기기의 연결 파일");
        ui.small("절대 경로와 workspace 실행 연결은 개인 기기에만 있습니다. 읽기·diff는 문서를 변경하지 않습니다. 파일 쓰기와 소스 공유는 별도 확인합니다.");
        let Some(device) = device else {
            ui.label("내 기기 연결에서 이 계정의 작업 폴더를 먼저 연결하세요.");
            return Ok(());
        };
        ui.label(format!(
            "내 기기 {} · 개인 workspace {}",
            device.descriptor().device_id,
            context.workspace_id
        ));
        if ui
            .add_enabled(
                !self.busy && relative_file(&self.reference.file),
                egui::Button::new("현재 연결 파일 읽기"),
            )
            .clicked()
        {
            let device = device.clone();
            let canvas = session.canvas_id().to_owned();
            let workspace = context.workspace_id.to_owned();
            let path = self.reference.file.clone();
            self.busy = true;
            self.error.clear();
            let tx = self.tx.clone();
            let epoch = self.epoch;
            let ctx = ui.ctx().clone();
            std::thread::spawn(move || {
                let _ = tx.send(Event::Read {
                    epoch,
                    result: read(&device, &canvas, &workspace, &path),
                });
                ctx.request_repaint();
            });
        }
        let Some(file) = self.loaded.clone() else {
            return Ok(());
        };
        if file.path != self.reference.file {
            ui.label("현재 참조와 읽은 파일이 다릅니다. 새 상대 파일을 직접 읽으세요.");
            return Ok(());
        }
        ui.monospace(format!("SHA256 {}", file.sha));
        if let Some(head) = file.git["observedHead"].as_str() {
            ui.small(format!(
                "관찰한 Git HEAD {head} · 작업 파일 내용이 이 commit과 같다는 뜻은 아닙니다"
            ));
        }
        let excerpt = selected_lines(
            &file.text,
            self.reference.start_line,
            self.reference.end_line,
        );
        match &excerpt {
            Ok(text) => {
                egui::CollapsingHeader::new("읽은 행 범위 · 개인 원본").show(ui, |ui| {
                    ui.add(
                        egui::TextEdit::multiline(&mut text.as_str())
                            .code_editor()
                            .desired_rows(8),
                    );
                });
            }
            Err(e) => {
                ui.label(e);
            }
        }
        egui::CollapsingHeader::new("개인 파일 편집 초안").show(ui, |ui| {
            if ui
                .add(
                    egui::TextEdit::multiline(&mut self.draft)
                        .code_editor()
                        .desired_rows(12)
                        .char_limit(LIMIT),
                )
                .changed()
            {
                self.generation = self.generation.wrapping_add(1);
                self.proposal = None;
                self.confirm_write = false;
            }
            ui.horizontal(|ui| {
                if ui
                    .add_enabled(!self.busy, egui::Button::new("개인 초안 전체 diff 검토"))
                    .clicked()
                {
                    self.preview(ui.ctx(), self.draft.clone());
                }
                if ui
                    .add_enabled(
                        !self.busy && excerpt.is_ok(),
                        egui::Button::new("코드 본문으로 선택 행 패치 검토"),
                    )
                    .clicked()
                {
                    match replace_lines(
                        &file.text,
                        self.reference.start_line,
                        self.reference.end_line,
                        &object.text,
                    ) {
                        Ok(text) => self.preview(ui.ctx(), text),
                        Err(e) => self.error = e,
                    }
                }
            });
        });
        if let Some(plan) = &self.proposal {
            ui.heading("개인 파일 쓰기 전 unified diff");
            ui.label(format!(
                "상대 파일 {} · 기준 SHA256 {}",
                plan.path, plan.expected
            ));
            let mut diff = plan.diff.as_str();
            ui.add(
                egui::TextEdit::multiline(&mut diff)
                    .code_editor()
                    .desired_rows(12),
            );
            ui.checkbox(
                &mut self.confirm_write,
                "이 diff의 결과로 내 기기 파일을 변경합니다",
            );
            if ui
                .add_enabled(
                    !self.busy
                        && self.confirm_write
                        && plan.path == file.path
                        && plan.expected == file.sha,
                    egui::Button::new("현재 digest 조건으로 개인 파일 저장"),
                )
                .clicked()
            {
                let body = json!({"path":plan.path,"content":STANDARD.encode(plan.content.as_bytes()),"expectedSha256":plan.expected,"confirm":true});
                let path = resource(session.canvas_id(), context.workspace_id)?;
                let device = device.clone();
                let tx = self.tx.clone();
                let epoch = self.epoch;
                let ctx = ui.ctx().clone();
                self.busy = true;
                std::thread::spawn(move || {
                    let _ = tx.send(Event::Written {
                        epoch,
                        result: device
                            .request("PUT", &path, Some(&body))
                            .map_err(|e| e.to_string()),
                    });
                    ctx.request_repaint();
                });
            }
        }
        ui.separator();
        ui.heading("선택한 원본을 공유 문서에 기록");
        ui.checkbox(
            &mut self.confirm_share,
            "선택 행의 원문·논리 참조·파일 지문을 팀과 공유합니다",
        );
        if ui
            .add_enabled(
                editable && !stale && self.confirm_share && excerpt.is_ok(),
                egui::Button::new("선택 행을 코드 snapshot으로 공유"),
            )
            .clicked()
        {
            match snapshot_operations(
                object,
                &self.reference,
                &self.revision,
                &file,
                session.status().revision.as_str(),
            ) {
                Ok(ops) => self.execute(session, ops, "코드 소스 snapshot"),
                Err(e) => self.error = e,
            }
        }
        ui.add(
            egui::TextEdit::multiline(&mut self.comment)
                .hint_text("이 원본 행 범위에 의견 남기기")
                .desired_rows(2),
        );
        if ui
            .add_enabled(
                editable
                    && !stale
                    && self.confirm_share
                    && !self.comment.trim().is_empty()
                    && excerpt.is_ok(),
                egui::Button::new("작성 시점 원본과 의견 기록"),
            )
            .clicked()
        {
            match anchored_comment(object, &self.reference, &file, session, &self.comment) {
                Ok(op) => {
                    self.execute(session, vec![op], "코드 원본 의견");
                    self.comment.clear();
                }
                Err(e) => self.error = e,
            }
        }
        Ok(())
    }
}
fn logical(reference: &Reference) -> String {
    format!(
        "{}:{}#L{}-L{}",
        reference.repository, reference.file, reference.start_line, reference.end_line
    )
}
fn snapshot_operations(
    object: &Object,
    reference: &Reference,
    revision: &str,
    file: &PrivateFile,
    document_revision: &str,
) -> Result<Vec<Operation>, String> {
    if reference.file != file.path {
        return Err("읽은 파일과 현재 참조가 다릅니다".into());
    }
    let Operation::Patch { mut changes, .. } = reference_operation(object, reference, revision)?
    else {
        unreachable!()
    };
    let text = selected_lines(&file.text, reference.start_line, reference.end_line)?;
    let data = changes.get_mut("data").unwrap();
    if data
        .get("codeSnapshot")
        .is_some_and(|v| v["namespace"] != "workanything.code-snapshot.v1")
    {
        return Err("다른 namespace의 소스 snapshot 원문을 보존했습니다".into());
    }
    data["codeSnapshot"] = json!({"namespace":"workanything.code-snapshot.v1","sourceRef":logical(reference),"sha256":file.sha,"observedHead":file.git["observedHead"],"sourceRevision":document_revision,"capturedAt":chrono::Utc::now().to_rfc3339()});
    let mut operations = vec![Operation::Patch {
        id: object.id.clone(),
        changes,
    }];
    if !object.text.is_empty() {
        operations.push(Operation::TextDelete {
            id: object.id.clone(),
            index: 0,
            length: object.text.encode_utf16().count() as u32,
        });
    }
    if !text.is_empty() {
        operations.push(Operation::TextInsert {
            id: object.id.clone(),
            index: 0,
            text,
        });
    }
    Ok(operations)
}
fn anchored_comment(
    object: &Object,
    reference: &Reference,
    file: &PrivateFile,
    session: &DocumentSession,
    comment: &str,
) -> Result<Operation, String> {
    if reference.file != file.path {
        return Err("읽은 파일과 현재 참조가 다릅니다".into());
    }
    if comment.len() > 2000 {
        return Err("의견은 최대2000byte입니다".into());
    }
    let auth = session.api().auth().ok_or("로그인이 필요합니다")?;
    let mut data = object.data.clone();
    if data
        .get("review")
        .is_some_and(|r| r["namespace"] != wa_core::REVIEW_NAMESPACE)
    {
        return Err("다른 namespace의 검토 원문을 보존했습니다".into());
    }
    let mut review = data
        .get("review")
        .cloned()
        .unwrap_or_else(|| json!({"namespace":wa_core::REVIEW_NAMESPACE,"comments":{},"votes":{}}));
    let excerpt = selected_lines(&file.text, reference.start_line, reference.end_line)?
        .chars()
        .take(10000)
        .collect::<String>();
    let id = uuid::Uuid::new_v4().to_string();
    review["comments"][&id] = json!({"id":id,"authorId":auth.user.id,"authorName":auth.user.name,"text":comment,"createdAt":chrono::Utc::now().to_rfc3339(),"status":"open","anchor":{"kind":"object","sourceTitle":object.title,"sourceRevision":session.status().revision,"sourceRef":logical(reference),"sourceText":excerpt,"sourceFingerprint":file.sha}});
    data["review"] = review;
    Ok(Operation::Patch {
        id: object.id.clone(),
        changes: serde_json::Map::from_iter([("data".into(), data)]),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn line_range_replacement_preserves_utf8_crlf_and_other_lines() {
        let source = "첫 줄\r\n두 번째😀\r\n마지막\r\n";
        assert_eq!(selected_lines(source, 2, 2).unwrap(), "두 번째😀\r\n");
        assert_eq!(
            replace_lines(source, 2, 2, "수정한글\n새 행").unwrap(),
            "첫 줄\r\n수정한글\r\n새 행\r\n마지막\r\n"
        );
        assert!(selected_lines(source, 4, 4).is_err());
        for path in ["../x", "/tmp/x", "a//b", "C:/x", "a\\b"] {
            assert!(!relative_file(path));
        }
    }
    #[test]
    fn memory_patch_is_real_unified_diff_and_never_writes_a_file() {
        let source = PrivateFile {
            path: "src/main.rs".into(),
            text: "before\n".into(),
            sha: "a".repeat(64),
            git: Value::Null,
        };
        let plan = propose(&source, "after\n".into()).unwrap();
        assert!(plan.diff.contains("-before") && plan.diff.contains("+after"));
        assert_eq!(plan.expected, source.sha);
    }
    #[test]
    #[ignore = "fresh authority and device service; task verify:rust-code-reference"]
    fn real_code_reference_api() {
        use std::{
            net::TcpListener,
            path::PathBuf,
            process::{Child, Command, Stdio},
            sync::{Arc, Barrier},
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
                    start.elapsed() < Duration::from_secs(30),
                    "code reference fixture timeout"
                );
                thread::sleep(Duration::from_millis(20));
            }
        }
        fn command(session: &mut DocumentSession, ops: Vec<Operation>) -> Value {
            let expected = session.status().revision.clone();
            let id = session.execute_at_revision(ops, expected).unwrap();
            let mut result = Value::Null;
            wait(|| {
                session.poll();
                if let Some(value) = session.command_result(&id) {
                    result = value.clone();
                    true
                } else {
                    false
                }
            });
            result
        }
        fn git(path: &std::path::Path, args: &[&str]) {
            assert!(Command::new("git")
                .args([
                    "-c",
                    "core.hooksPath=/dev/null",
                    "-c",
                    "commit.gpgsign=false",
                    "-c",
                    "core.attributesFile=/dev/null"
                ])
                .args(args)
                .current_dir(path)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_AUTHOR_NAME", "Fixture")
                .env("GIT_AUTHOR_EMAIL", "fixture@code.invalid")
                .env("GIT_COMMITTER_NAME", "Fixture")
                .env("GIT_COMMITTER_EMAIL", "fixture@code.invalid")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .unwrap()
                .success());
        }
        let started = Instant::now();
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("wa-server");
        std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = socket.local_addr().unwrap();
        drop(socket);
        let mut process = Command::new(&binary);
        for (key, _) in std::env::vars().filter(|(k, _)| k.starts_with("WA_")) {
            process.env_remove(key);
        }
        let _server = Owned(
            process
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
        let api = anon.authenticated(
            anon.register("Writer", "writer@code-reference.invalid", &password, None)
                .unwrap(),
        );
        let viewer = anon.authenticated(
            anon.register("Viewer", "viewer@code-reference.invalid", &password, None)
                .unwrap(),
        );
        let project = api.create_project("Code reference fixture").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        api.set_member(&project, "viewer@code-reference.invalid", "viewer")
            .unwrap();
        let canvas = api.create_canvas(&project, "Code object").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let workspace = temp.path().join("checkout");
        std::fs::create_dir_all(workspace.join("src")).unwrap();
        let file = workspace.join("src/main.rs");
        let original = "비공개 첫 줄\r\n기존 한글😀\r\n마지막 원문\r\n";
        std::fs::write(&file, original).unwrap();
        git(&workspace, &["init", "--template="]);
        git(&workspace, &["add", "src/main.rs"]);
        git(
            &workspace,
            &[
                "commit",
                "--no-verify",
                "--no-gpg-sign",
                "-m",
                "fixture source",
            ],
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let mut device = DeviceService::start(DeviceConfig {
            authority: api.endpoint().into(),
            token: api.auth().unwrap().token.clone(),
            profile_dir: temp.path().join("device-profile"),
            workspace_root: Some(workspace.clone()),
            server_binary: binary.clone(),
            label: "Native code fixture".into(),
        })
        .unwrap();
        let local = device.client();
        local
            .request(
                "POST",
                &format!("/api/canvases/{canvas}/runtime/workspaces"),
                Some(&json!({"workspaceId":"repo","path":workspace})),
            )
            .unwrap();
        let seed = json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"operations":[{"type":"create","object":{"id":"code","kind":"code","title":"Source card","x":0,"y":0,"width":350,"height":200,"text":"교체😀\n새 코드","data":{"foreign":{"nested":[1,2]},"review":{"namespace":wa_core::REVIEW_NAMESPACE,"comments":{"historical-comment":{"id":"historical-comment","authorId":api.auth().unwrap().user.id,"authorName":api.auth().unwrap().user.name,"text":"기존 소스 의견","createdAt":chrono::Utc::now().to_rfc3339(),"anchor":{"kind":"object","sourceRef":"previous/logical.rs#L1","sourceText":"이전 원문","sourceRevision":"previous-revision"}}},"votes":{}}}}}]});
        api.request(
            "POST",
            &format!("/api/canvases/{canvas}/commands"),
            Some(&seed),
        )
        .unwrap();
        let mut session =
            DocumentSession::open(api.clone(), &canvas, temp.path().join("cache")).unwrap();
        wait(|| {
            session.poll();
            session.status().connection == Connection::Online
        });
        let reference = Reference {
            language: "rust".into(),
            repository: "team/repo".into(),
            file: "src/main.rs".into(),
            start_line: 2,
            end_line: 2,
            ..Reference::default()
        };
        let object = session.status().objects[0].clone();
        assert_eq!(
            command(
                &mut session,
                vec![reference_operation(&object, &reference, "").unwrap()]
            )["ok"],
            true
        );
        let mut panel = CodeReferencePanel::default();
        panel.reset_reference(&session.status().objects[0]);
        panel.reference = reference.clone();
        let tx = panel.tx.clone();
        let local_read = local.clone();
        let scope = canvas.clone();
        let epoch = panel.epoch;
        thread::spawn(move || {
            let _ = tx.send(Event::Read {
                epoch,
                result: read(&local_read, &scope, "repo", "src/main.rs"),
            });
        });
        wait(|| {
            panel.poll(&session);
            panel.loaded.is_some()
        });
        assert!(panel.error.is_empty());
        let private = panel.loaded.as_ref().unwrap().clone();
        let old_generation = panel.generation;
        panel.generation = panel.generation.wrapping_add(1);
        panel
            .tx
            .send(Event::Preview {
                epoch: panel.epoch,
                generation: old_generation,
                result: propose(&private, "old draft".into()),
            })
            .unwrap();
        panel.poll(&session);
        assert!(panel.proposal.is_none());
        panel.reference.file = "src/different.rs".into();
        panel.loaded = None;
        panel
            .tx
            .send(Event::Read {
                epoch: panel.epoch,
                result: Ok(private.clone()),
            })
            .unwrap();
        panel.poll(&session);
        assert!(
            panel.loaded.is_none(),
            "a different file cannot accept a late read"
        );
        panel.reference = reference.clone();
        let ctx = egui::Context::default();
        let current = session.status().objects[0].clone();
        let _ = ctx.run(Default::default(), |ctx| {
            egui::CentralPanel::default().show(ctx, |ui| {
                panel
                    .show(
                        ui,
                        CodeContext {
                            device: Some(&local),
                            workspace_id: "repo",
                            binding_token: "first-binding".into(),
                        },
                        &mut session,
                        &current,
                    )
                    .unwrap();
            });
        });
        panel.loaded = Some(private.clone());
        let _ = ctx.run(Default::default(), |ctx| {
            egui::CentralPanel::default().show(ctx, |ui| {
                panel
                    .show(
                        ui,
                        CodeContext {
                            device: Some(&local),
                            workspace_id: "repo",
                            binding_token: "first-binding".into(),
                        },
                        &mut session,
                        &current,
                    )
                    .unwrap();
            });
        });
        let (_, token, preview) = panel.take_private_preview().unwrap();
        assert_eq!(token, "first-binding");
        assert_eq!(preview["text"], "기존 한글😀\r\n");
        assert_eq!(preview["private"], true);
        let old_sender = panel.tx.clone();
        let old_epoch = panel.epoch;
        let _ = ctx.run(Default::default(), |ctx| {
            egui::CentralPanel::default().show(ctx, |ui| {
                panel
                    .show(
                        ui,
                        CodeContext {
                            device: Some(&local),
                            workspace_id: "repo",
                            binding_token: "reconnected-binding".into(),
                        },
                        &mut session,
                        &current,
                    )
                    .unwrap();
            });
        });
        assert!(panel.loaded.is_none());
        assert!(old_sender
            .send(Event::Read {
                epoch: old_epoch,
                result: Ok(private.clone())
            })
            .is_err());
        assert_eq!(private.text, original);
        assert_eq!(private.git["observedHead"].as_str().unwrap().len(), 40);
        assert_eq!(session.status().objects[0].text, "교체😀\n새 코드");
        assert!(!serde_json::to_string(&session.status().objects)
            .unwrap()
            .contains("비공개 첫 줄"));
        let proposed =
            replace_lines(&private.text, 2, 2, &session.status().objects[0].text).unwrap();
        let plan = propose(&private, proposed.clone()).unwrap();
        assert!(plan.diff.contains("-기존 한글😀") && plan.diff.contains("+교체😀"));
        let result=local.request("PUT",&resource(&canvas,"repo").unwrap(),Some(&json!({"path":plan.path,"content":STANDARD.encode(plan.content.as_bytes()),"expectedSha256":plan.expected,"confirm":true}))).unwrap();
        assert_eq!(result["ok"], true);
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "비공개 첫 줄\r\n교체😀\r\n새 코드\r\n마지막 원문\r\n"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o755
            );
        }
        assert!(local.request("PUT",&resource(&canvas,"repo").unwrap(),Some(&json!({"path":"src/main.rs","content":STANDARD.encode(b"stale"),"expectedSha256":private.sha,"confirm":true}))).is_err());
        let current = read(&local, &canvas, "repo", "src/main.rs").unwrap();
        let barrier = Arc::new(Barrier::new(3));
        let request_path = resource(&canvas, "repo").unwrap();
        let mut handles = vec![];
        for content in ["app writer A\n", "app writer B\n"] {
            let gate = barrier.clone();
            let client = local.clone();
            let path = request_path.clone();
            let digest = current.sha.clone();
            handles.push(thread::spawn(move||{gate.wait();client.request("PUT",&path,Some(&json!({"path":"src/main.rs","content":STANDARD.encode(content.as_bytes()),"expectedSha256":digest,"confirm":true})))}));
        }
        barrier.wait();
        let outcomes = handles
            .into_iter()
            .map(|h| h.join().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(outcomes.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(
            outcomes
                .iter()
                .filter(
                    |r| matches!(r,Err(wa_device::DeviceError::Api{code,..})if code=="FILE_CHANGED")
                )
                .count(),
            1
        );
        assert!(local
            .request(
                "GET",
                &format!(
                    "{}?path=..%2Foutside.txt",
                    resource(&canvas, "repo").unwrap()
                ),
                None
            )
            .is_err());
        std::fs::write(&file, vec![b'x'; LIMIT + 1]).unwrap();
        assert!(read(&local, &canvas, "repo", "src/main.rs").is_err());
        std::fs::write(&file, original).unwrap();
        let private = read(&local, &canvas, "repo", "src/main.rs").unwrap();
        let snapshot = snapshot_operations(
            &session.status().objects[0],
            &reference,
            private.git["observedHead"].as_str().unwrap(),
            &private,
            &session.status().revision,
        )
        .unwrap();
        assert_eq!(command(&mut session, snapshot)["ok"], true);
        let saved = session.status().objects[0].clone();
        assert_eq!(saved.text, "기존 한글😀\r\n");
        assert_eq!(saved.data["foreign"]["nested"], json!([1, 2]));
        assert_eq!(saved.data["codeSnapshot"]["sha256"], private.sha);
        assert!(!serde_json::to_string(&saved)
            .unwrap()
            .contains(workspace.to_str().unwrap()));
        let comment = anchored_comment(
            &saved,
            &reference,
            &private,
            &session,
            "작성 당시 원본 검토",
        )
        .unwrap();
        assert_eq!(command(&mut session, vec![comment])["ok"], true);
        let comments = session.status().objects[0].data["review"]["comments"]
            .as_object()
            .unwrap();
        let anchor = comments
            .values()
            .find(|comment| comment["text"] == "작성 당시 원본 검토")
            .unwrap()["anchor"]
            .clone();
        assert_eq!(
            comments["historical-comment"]["anchor"]["sourceText"],
            "이전 원문"
        );
        assert_eq!(anchor["sourceText"], "기존 한글😀\r\n");
        assert_eq!(anchor["sourceRef"], "team/repo:src/main.rs#L2-L2");
        assert_eq!(anchor["sourceFingerprint"], private.sha);
        std::fs::write(&file, "외부 편집 후 새 내용\n").unwrap();
        assert_eq!(
            session.status().objects[0].data["review"]["comments"]
                .as_object()
                .unwrap()
                .values()
                .find(|comment| comment["text"] == "작성 당시 원본 검토")
                .unwrap()["anchor"],
            anchor
        );
        session.undo().unwrap();
        wait(|| {
            session.poll();
            session.status().pending == 0
                && session.status().objects[0].data["review"]["comments"]
                    .as_object()
                    .unwrap()
                    .len()
                    == 1
        });
        session.undo().unwrap();
        wait(|| {
            session.poll();
            session.status().pending == 0 && session.status().objects[0].text == "교체😀\n새 코드"
        });
        assert_eq!(
            session.status().objects[0].data["foreign"]["nested"],
            json!([1, 2])
        );
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "외부 편집 후 새 내용\n"
        );
        let mut foreign = session.status().objects[0].clone();
        foreign.data["codeReference"] =
            json!({"namespace":"foreign.source.v9","raw":{"retain":true}});
        assert!(reference_operation(&foreign, &reference, "").is_err());
        let viewer_file = temp.path().join("viewer-workspace");
        std::fs::create_dir_all(&viewer_file).unwrap();
        std::fs::write(viewer_file.join("own.txt"), "viewer own file").unwrap();
        let mut viewer_device = DeviceService::start(DeviceConfig {
            authority: viewer.endpoint().into(),
            token: viewer.auth().unwrap().token.clone(),
            profile_dir: temp.path().join("viewer-device"),
            workspace_root: Some(viewer_file.clone()),
            server_binary: binary.clone(),
            label: "Viewer own device".into(),
        })
        .unwrap();
        let client = viewer_device.client();
        client
            .request(
                "POST",
                &format!("/api/canvases/{canvas}/runtime/workspaces"),
                Some(&json!({"workspaceId":"own","path":viewer_file})),
            )
            .unwrap();
        let own = read(&client, &canvas, "own", "own.txt").unwrap();
        assert!(client.request("PUT",&resource(&canvas,"own").unwrap(),Some(&json!({"path":"own.txt","content":STANDARD.encode(b"viewer changed own file"),"expectedSha256":own.sha,"confirm":true}))).is_ok());
        assert!(viewer.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"operations":[{"type":"patch","id":"code","changes":{"text":"viewer forbidden"}}]}))).is_err());
        panel.close();
        assert!(panel.loaded.is_none() && panel.draft.is_empty() && panel.proposal.is_none());
        viewer_device.shutdown();
        device.shutdown();
        let result = json!({"schema":1,"success":true,"elapsedMs":started.elapsed().as_millis(),"scope":"Rust CodeReferencePanel source/patch helpers, background API and headless egui scope state against actual fresh authority, own device files, real isolated Git and native DocumentSession; locked pointer/IME/visual excluded","cases":["logical reference WS CAS","UTF8 CRLF line-range read","actual device SHA256 verified locally","real Git observed HEAD distinguished from worktree","private read does not publish source","pure memory unified patch review","explicit digest-conditional private file write","file mode preserved","stale digest rejected","simultaneous app file CAS has one winner","path traversal and file size denied","explicit snapshot preserves foreign data","source anchor remains immutable after file change","personal document undo leaves private file unchanged","foreign source namespace preserved","viewer own file write separate from document write ACL","scope close clears private source drafts","stale background diff does not restore an old review","existing source comment anchor remains preserved","different-file late read rejected","private card receives selected UTF8 source range only","workspace rebinding clears loaded source and late response"],"panelSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("code_reference.rs"))),"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"secrets":"No token, absolute checkout path or private file content included"});
        let output = std::env::var_os("WA_NATIVE_CODE_REFERENCE_EVIDENCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                root.join(".analysis/task-runs")
                    .join(format!("rust-code-reference-{}.json", uuid::Uuid::new_v4()))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{result}");
        println!("근거: {}", output.display());
    }
}
