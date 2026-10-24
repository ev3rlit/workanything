//! Git is read on the selected owner's private device. Only explicit immutable
//! source snapshots and authored comments enter the common document command.
use egui::{Color32, Context, Ui};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::mpsc;
use wa_client::{Connection, DocumentSession};
use wa_core::{Object, Operation};
use wa_device::DeviceClient;

const NS: &str = "workanything.git-snapshot.v1";
const LIMIT: usize = 1024 * 1024;
pub struct GitContext<'a> {
    pub device: Option<&'a DeviceClient>,
    pub workspace_id: &'a str,
    pub binding_token: String,
}
#[derive(Clone, Debug)]
struct Line {
    path: String,
    side: &'static str,
    number: u32,
    text: String,
    added: bool,
}
#[derive(Clone)]
struct Selection {
    source: String,
    line: Line,
}
enum Event {
    Summary(u64, Result<Value, String>),
    Diff(u64, Result<Value, String>),
    Files(u64, String, Result<Value, String>),
}
pub struct GitPanel {
    scope: String,
    epoch: u64,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    busy: bool,
    target: String,
    base: String,
    head: String,
    repository: String,
    summary: Option<Value>,
    result: Option<Value>,
    directory: String,
    entries: Vec<Value>,
    selected: Option<Selection>,
    comment: String,
    confirm: bool,
    pending: Option<String>,
    notice: String,
    preview: Option<(String, String, Value)>,
}
impl Default for GitPanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            scope: String::new(),
            epoch: 0,
            tx,
            rx,
            busy: false,
            target: "worktree".into(),
            base: "HEAD".into(),
            head: "HEAD".into(),
            repository: String::new(),
            summary: None,
            result: None,
            directory: String::new(),
            entries: Vec::new(),
            selected: None,
            comment: String::new(),
            confirm: false,
            pending: None,
            notice: String::new(),
            preview: None,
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
        return Err("문서·workspace 식별자를 확인하세요".into());
    }
    Ok(value)
}
fn revision(value: &str) -> bool {
    value == "HEAD"
        || (7..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit())
}
fn relative(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 512
        && !value.starts_with(['/', '~'])
        && !value.contains(['\\', '\0', '\r', '\n', ':'])
        && value
            .split('/')
            .all(|p| !p.is_empty() && p != "." && p != "..")
}
fn fingerprint(value: &Value) -> String {
    format!("{:x}", Sha256::digest(value.to_string().as_bytes()))
}
fn request(
    device: &DeviceClient,
    canvas: &str,
    workspace: &str,
    pairs: &[(&str, &str)],
) -> Result<Value, String> {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(pairs.iter().copied())
        .finish();
    device
        .request(
            "GET",
            &format!(
                "/api/canvases/{}/runtime/git/{}?{query}",
                route(canvas)?,
                route(workspace)?
            ),
            None,
        )
        .map_err(|e| e.to_string())
}
fn summary(
    device: &DeviceClient,
    canvas: &str,
    workspace: &str,
    target: &str,
    base: &str,
    head: &str,
) -> Result<Value, String> {
    if !revision(base) || !revision(head) {
        return Err("HEAD 또는 commit hash를 지정하세요".into());
    }
    let mut value = json!({});
    let base = if target == "worktree" { "HEAD" } else { base };
    for view in ["status", "log", "branches", "files"] {
        value[view] = request(
            device,
            canvas,
            workspace,
            &[
                ("view", view),
                ("target", target),
                ("base", base),
                ("head", head),
            ],
        )?;
    }
    Ok(value)
}
fn snapshot(result: &Value, repository: &str) -> Result<Value, String> {
    if repository.len() > 300
        || repository.starts_with(['/', '~'])
        || repository.contains(['\\', '\0', '\r', '\n'])
    {
        return Err("공유 저장소는 논리 식별자 또는 인증정보 없는 HTTPS URL이어야 합니다".into());
    }
    if repository.contains("://") {
        let url = url::Url::parse(repository).map_err(|_| "저장소 URL을 확인하세요")?;
        if url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("공유 저장소 URL에 인증정보·query를 넣지 마세요".into());
        }
    } else if repository.contains(':') {
        return Err("공유 저장소에 기기 경로를 넣지 마세요".into());
    }
    let text = result["output"].as_str().ok_or("Git 출력이 없습니다")?;
    if text.len() > LIMIT {
        return Err("공유 Git 결과는 최대1MiB입니다".into());
    }
    let mut value = json!({"namespace":NS,"type":"git","repository":repository,"text":text,"observedAt":chrono::Utc::now().to_rfc3339(),"sourceFingerprint":format!("{:x}",Sha256::digest(text.as_bytes()))});
    for key in [
        "view",
        "target",
        "base",
        "head",
        "observedHead",
        "capturedAtUnixSeconds",
        "truncated",
        "path",
        "oldPath",
        "diffSha256",
    ] {
        if let Some(field) = result.get(key) {
            value[key] = field.clone();
        }
    }
    Ok(value)
}
fn snapshot_operation(
    object: &Object,
    result: &Value,
    repository: &str,
) -> Result<Operation, String> {
    if object
        .data
        .get("snapshot")
        .is_some_and(|s| s["type"] != "git" || s.get("namespace").is_some_and(|n| n != NS))
    {
        return Err("기존 다른 종류의 snapshot 원문을 보존했습니다".into());
    }
    let mut data = object.data.clone();
    data["snapshot"] = snapshot(result, repository)?;
    Ok(Operation::Patch {
        id: object.id.clone(),
        changes: serde_json::Map::from_iter([("data".into(), data)]),
    })
}
// Git's C-quoted header paths use octal UTF-8 bytes. Never turn those paths into
// commands; this decoder only labels immutable diff lines and their anchors.
fn header_path(value: &str) -> Option<String> {
    let value = value.trim_end_matches('\r');
    // A real unquoted Git header terminates a whitespace-containing path with
    // a TAB. Literal tabs in filenames are C-quoted, so this is a separator.
    let value = value.split_once('\t').map_or(value, |(path, _)| path);
    let decoded = if let Some(value) = value.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        let bytes = value.as_bytes();
        let mut out = Vec::new();
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] != b'\\' {
                out.push(bytes[i]);
                i += 1;
                continue;
            }
            i += 1;
            if i == bytes.len() {
                return None;
            }
            if bytes[i].is_ascii_digit() && bytes[i] < b'8' {
                let mut n = 0u16;
                let mut count = 0;
                while i < bytes.len() && (b'0'..=b'7').contains(&bytes[i]) && count < 3 {
                    n = n * 8 + u16::from(bytes[i] - b'0');
                    i += 1;
                    count += 1;
                }
                out.push(u8::try_from(n).ok()?);
            } else {
                out.push(match bytes[i] {
                    b't' => b'\t',
                    b'n' => b'\n',
                    b'r' => b'\r',
                    b'\\' => b'\\',
                    b'"' => b'"',
                    _ => return None,
                });
                i += 1;
            }
        }
        String::from_utf8(out).ok()?
    } else {
        value.into()
    };
    let path = decoded
        .strip_prefix("a/")
        .or_else(|| decoded.strip_prefix("b/"))
        .unwrap_or(&decoded);
    relative(path).then(|| path.into())
}
fn changed_lines(text: &str) -> Vec<Line> {
    if text.len() > LIMIT {
        return Vec::new();
    }
    let (mut before_path, mut after_path) = (None, None);
    let (mut before, mut after) = (0u32, 0u32);
    let mut result = Vec::new();
    let mut in_hunk = false;
    for text in text.lines() {
        if text.starts_with("diff --git ") {
            before_path = None;
            after_path = None;
            in_hunk = false;
        }
        if let Some(p) = text.strip_prefix("--- ").filter(|_| !in_hunk) {
            before_path = header_path(p);
            in_hunk = false;
        } else if let Some(p) = text.strip_prefix("+++ ").filter(|_| !in_hunk) {
            after_path = header_path(p);
        } else if text.starts_with("@@ ") {
            let parts = text.split_whitespace().collect::<Vec<_>>();
            before = parts
                .get(1)
                .and_then(|v| v.strip_prefix('-'))
                .and_then(|v| v.split(',').next())
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            after = parts
                .get(2)
                .and_then(|v| v.strip_prefix('+'))
                .and_then(|v| v.split(',').next())
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            in_hunk = true;
        } else if in_hunk {
            let added = text.starts_with('+');
            let removed = text.starts_with('-');
            if added || removed {
                let (number, path, side) = if added {
                    (after, after_path.as_ref(), "after")
                } else {
                    (before, before_path.as_ref(), "before")
                };
                if let Some(path) = path.filter(|_| number > 0) {
                    result.push(Line {
                        path: path.clone(),
                        side,
                        number,
                        text: text.chars().take(1000).collect(),
                        added,
                    });
                    if result.len() == 3000 {
                        break;
                    }
                }
            }
            if added || text.starts_with(' ') {
                after = after.saturating_add(1);
            }
            if removed || text.starts_with(' ') {
                before = before.saturating_add(1);
            }
        }
    }
    result
}
fn comment_operation(
    object: &Object,
    selected: &Selection,
    session: &DocumentSession,
    text: &str,
) -> Result<Operation, String> {
    if fingerprint(&object.data["snapshot"]) != selected.source {
        return Err("고정 패치가 바뀌었습니다. 현재 변경 행을 다시 선택하세요".into());
    }
    if text.trim().is_empty() || text.len() > 2000 {
        return Err("의견은 1~2000byte입니다".into());
    }
    if object
        .data
        .get("review")
        .is_some_and(|r| r["namespace"] != wa_core::REVIEW_NAMESPACE)
    {
        return Err("다른 namespace의 검토 원문을 보존했습니다".into());
    }
    let auth = session.api().auth().ok_or("로그인이 필요합니다")?;
    let source = &object.data["snapshot"];
    snapshot(
        &json!({"output":""}),
        source["repository"].as_str().unwrap_or(""),
    )?;
    let line = &selected.line;
    let excerpt = line.text.chars().take(100).collect::<String>();
    let fixed = ["base", "head"].iter().all(|key| {
        source[key].as_str().is_some_and(|s| {
            (40..=64).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_hexdigit())
        })
    });
    let mut anchor = json!({"kind":"object","sourceRevision":session.status().revision,"sourceTitle":object.title,"sourceFingerprint":selected.source,"sourceText":excerpt,"sourceRef":format!("{}:{}:{}:{}#L{}",source["repository"].as_str().unwrap_or("git"),source["base"].as_str().unwrap_or("unborn"),if fixed {"commit"} else {"worktree"},line.path,line.number)});
    if fixed {
        anchor["kind"] = json!("git-line");
        anchor["git"] = json!({"path":line.path,"side":line.side,"line":line.number,"base":source["base"],"head":source["head"],"excerpt":excerpt});
    }
    let mut data = object.data.clone();
    let review = data
        .as_object_mut()
        .ok_or("오브젝트 데이터 형식 오류")?
        .entry("review")
        .or_insert_with(|| json!({"namespace":wa_core::REVIEW_NAMESPACE,"comments":{},"votes":{}}));
    let id = uuid::Uuid::new_v4().to_string();
    review["comments"][&id] = json!({"id":id,"authorId":auth.user.id,"authorName":auth.user.name,"createdAt":chrono::Utc::now().to_rfc3339(),"text":text,"status":"open","anchor":anchor});
    Ok(Operation::Patch {
        id: object.id.clone(),
        changes: serde_json::Map::from_iter([("data".into(), data)]),
    })
}
impl GitPanel {
    pub fn close(&mut self) {
        let next = self.epoch.wrapping_add(1);
        *self = Self::default();
        self.epoch = next;
    }
    pub fn take_private_preview(&mut self) -> Option<(String, String, Value)> {
        self.preview.take()
    }
    fn poll(&mut self, session: &DocumentSession, object: &Object, token: &str) {
        while let Ok(event) = self.rx.try_recv() {
            let epoch = match &event {
                Event::Summary(e, _) | Event::Diff(e, _) | Event::Files(e, _, _) => *e,
            };
            if epoch != self.epoch {
                continue;
            }
            self.busy = false;
            let failure = match event {
                Event::Summary(_, Ok(value)) => {
                    self.summary = Some(value);
                    self.result = None;
                    None
                }
                Event::Diff(_, Ok(value)) => {
                    self.preview = Some((object.id.clone(), token.into(), value.clone()));
                    self.result = Some(value);
                    self.confirm = false;
                    None
                }
                Event::Files(_, directory, Ok(value)) => {
                    self.directory = directory;
                    self.entries = value["entries"].as_array().cloned().unwrap_or_default();
                    None
                }
                Event::Summary(_, Err(e)) | Event::Diff(_, Err(e)) | Event::Files(_, _, Err(e)) => {
                    Some(e)
                }
            };
            if let Some(error) = failure {
                self.notice = error;
            }
        }
        if let Some(id) = &self.pending {
            if let Some(value) = session.command_result(id) {
                self.notice = if value["ok"] == true {
                    self.confirm = false;
                    self.comment.clear();
                    format!("서버 저장 확인 · {}", value["revision"])
                } else {
                    format!("{}: {}", value["code"], value["message"])
                };
                self.pending = None;
            }
        }
    }
    fn execute(&mut self, session: &mut DocumentSession, operation: Result<Operation, String>) {
        match operation.and_then(|op| {
            session
                .execute_at_revision(vec![op], session.status().revision.clone())
                .map_err(|e| e.to_string())
        }) {
            Ok(id) => self.pending = Some(id),
            Err(e) => self.notice = e,
        }
    }
    fn load_summary(
        &mut self,
        ctx: &Context,
        device: DeviceClient,
        canvas: String,
        workspace: String,
    ) {
        let (target, base, head) = (self.target.clone(), self.base.clone(), self.head.clone());
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        self.busy = true;
        std::thread::spawn(move || {
            let _ = tx.send(Event::Summary(
                epoch,
                summary(&device, &canvas, &workspace, &target, &base, &head),
            ));
            ctx.request_repaint();
        });
    }
    fn load_diff(
        &mut self,
        ctx: &Context,
        device: DeviceClient,
        canvas: String,
        workspace: String,
        path: String,
    ) {
        if !relative(&path) {
            self.notice = "저장소 상대 파일을 확인하세요".into();
            return;
        }
        let files = self.summary.as_ref().map(|v| &v["files"]);
        let target = files
            .and_then(|v| v["target"].as_str())
            .unwrap_or(&self.target)
            .to_owned();
        let base = if target == "worktree" {
            "HEAD".into()
        } else {
            files
                .and_then(|v| v["base"].as_str())
                .unwrap_or(&self.base)
                .to_owned()
        };
        let head = files
            .and_then(|v| v["head"].as_str())
            .unwrap_or(&self.head)
            .to_owned();
        let old_path = files
            .and_then(|v| v["files"].as_array())
            .and_then(|items| items.iter().find(|f| f["path"] == path))
            .and_then(|f| f["oldPath"].as_str())
            .map(str::to_owned);
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        self.busy = true;
        std::thread::spawn(move || {
            let mut pairs = vec![
                ("view", "diff"),
                ("target", target.as_str()),
                ("base", base.as_str()),
                ("head", head.as_str()),
                ("path", path.as_str()),
            ];
            if let Some(old) = &old_path {
                pairs.push(("oldPath", old));
            }
            let _ = tx.send(Event::Diff(
                epoch,
                request(&device, &canvas, &workspace, &pairs),
            ));
            ctx.request_repaint();
        });
    }
    fn browse(
        &mut self,
        ctx: &Context,
        device: DeviceClient,
        canvas: String,
        workspace: String,
        directory: String,
    ) {
        if !directory.is_empty() && !relative(&directory) {
            return;
        }
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        self.busy = true;
        std::thread::spawn(move || {
            let query = url::form_urlencoded::Serializer::new(String::new())
                .append_pair("path", &directory)
                .finish();
            let result = (|| {
                device
                    .request(
                        "GET",
                        &format!(
                            "/api/canvases/{}/runtime/workspaces/{}/files?{query}",
                            route(&canvas)?,
                            route(&workspace)?
                        ),
                        None,
                    )
                    .map_err(|e| e.to_string())
            })();
            let _ = tx.send(Event::Files(epoch, directory, result));
            ctx.request_repaint();
        });
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        context: GitContext<'_>,
        session: &mut DocumentSession,
        object: &Object,
    ) -> Result<(), String> {
        if !matches!(object.kind.as_str(), "git" | "workspace") {
            self.close();
            return Ok(());
        }
        let current = session
            .status()
            .objects
            .iter()
            .find(|o| o.id == object.id)
            .cloned()
            .ok_or("현재 Git 오브젝트를 찾을 수 없습니다")?;
        let object = &current;
        let auth = session.api().auth().ok_or("로그인이 필요합니다")?;
        let device = context.device.filter(|d| {
            d.descriptor().owner_id == auth.user.id
                && d.descriptor().authority.trim_end_matches('/')
                    == session.api().endpoint().trim_end_matches('/')
        });
        let scope = format!(
            "{}\0{}\0{}\0{}\0{}\0{}\0{}",
            session.api().endpoint(),
            auth.user.id,
            session.canvas_id(),
            object.id,
            device.map_or("", |d| d.descriptor().device_id.as_str()),
            context.workspace_id,
            context.binding_token
        );
        if self.scope != scope {
            self.close();
            self.scope = scope;
            self.repository = object.data["snapshot"]["repository"]
                .as_str()
                .unwrap_or("")
                .into();
        }
        self.poll(session, object, &context.binding_token);
        ui.heading("Git 커밋·변경 검토");
        ui.label("개인 checkout 조회는 내 기기에서 실행합니다. 공유 문서는 명시한 고정 결과와 의견만 보관합니다.");
        if let Some(device) = device {
            let before_form = (self.target.clone(), self.base.clone(), self.head.clone());
            ui.horizontal(|ui| {
                ui.selectable_value(
                    &mut self.target,
                    "worktree".into(),
                    "HEAD → 현재 index·worktree",
                );
                ui.selectable_value(&mut self.target, "commits".into(), "고정 commit 비교");
            });
            if self.target == "commits" {
                ui.label("기준 commit / 대상 commit (HEAD 또는 hash)");
                ui.horizontal(|ui| {
                    ui.text_edit_singleline(&mut self.base);
                    ui.text_edit_singleline(&mut self.head);
                });
            }
            if before_form != (self.target.clone(), self.base.clone(), self.head.clone()) {
                self.epoch = self.epoch.wrapping_add(1);
                self.busy = false;
                self.summary = None;
                self.result = None;
                self.confirm = false;
                self.preview = None;
            }
            if ui
                .add_enabled(
                    !self.busy,
                    egui::Button::new("커밋·브랜치·변경 파일 새로 조회"),
                )
                .clicked()
            {
                self.load_summary(
                    ui.ctx(),
                    device.clone(),
                    session.canvas_id().into(),
                    context.workspace_id.into(),
                );
            }
            if let Some(value) = self.summary.clone() {
                ui.collapsing("현재 상태", |ui| {
                    ui.monospace(value["status"]["output"].as_str().unwrap_or(""));
                });
                ui.collapsing("커밋 (최근100개)", |ui| {
                    egui::ScrollArea::vertical()
                        .max_height(220.)
                        .show(ui, |ui| {
                            for line in value["log"]["output"]
                                .as_str()
                                .unwrap_or("")
                                .lines()
                                .take(100)
                            {
                                let parts = line.splitn(4, '\t').collect::<Vec<_>>();
                                if parts.len() == 4 {
                                    ui.horizontal(|ui| {
                                        ui.monospace(&parts[0][..parts[0].len().min(10)]);
                                        ui.label(format!(
                                            "{} · {} · {}",
                                            parts[3], parts[1], parts[2]
                                        ));
                                        if ui.small_button("기준").clicked() {
                                            self.base = parts[0].into();
                                            self.target = "commits".into();
                                        }
                                        if ui.small_button("대상").clicked() {
                                            self.head = parts[0].into();
                                            self.target = "commits".into();
                                        }
                                    });
                                }
                            }
                        });
                });
                ui.collapsing("브랜치·원격 추적", |ui| {
                    for line in value["branches"]["output"]
                        .as_str()
                        .unwrap_or("")
                        .lines()
                        .take(200)
                    {
                        if let Some((name, hash)) = line.split_once('\t') {
                            if ui
                                .button(format!("{name} · {}", &hash[..hash.len().min(10)]))
                                .clicked()
                            {
                                self.head = hash.into();
                                self.target = "commits".into();
                            }
                        }
                    }
                });
                ui.label("변경 파일을 선택해 실제 patch를 조회합니다.");
                for file in value["files"]["files"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .take(200)
                {
                    let path = file["path"].as_str().unwrap_or("");
                    let title = if let Some(old) = file["oldPath"].as_str() {
                        format!("{} {old} → {path}", file["status"].as_str().unwrap_or("?"))
                    } else {
                        format!("{} {path}", file["status"].as_str().unwrap_or("?"))
                    };
                    if ui
                        .add_enabled(!self.busy, egui::Button::new(title))
                        .clicked()
                    {
                        self.load_diff(
                            ui.ctx(),
                            device.clone(),
                            session.canvas_id().into(),
                            context.workspace_id.into(),
                            path.into(),
                        );
                    }
                }
                for file in value["files"]["untracked"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .take(100)
                {
                    ui.label(format!(
                        "? {} · 미추적 파일은 Git patch에 포함되지 않습니다",
                        file["path"].as_str().unwrap_or("")
                    ));
                }
            }
            ui.collapsing("개인 worktree 폴더 탐색", |ui| {
                ui.label(if self.directory.is_empty() {
                    "/ (연결 폴더)"
                } else {
                    &self.directory
                });
                if ui
                    .add_enabled(!self.busy, egui::Button::new("이 폴더 읽기"))
                    .clicked()
                {
                    self.browse(
                        ui.ctx(),
                        device.clone(),
                        session.canvas_id().into(),
                        context.workspace_id.into(),
                        self.directory.clone(),
                    );
                }
                if !self.directory.is_empty() && ui.button("상위 폴더").clicked() {
                    let parent = self
                        .directory
                        .rsplit_once('/')
                        .map_or("", |p| p.0)
                        .to_owned();
                    self.browse(
                        ui.ctx(),
                        device.clone(),
                        session.canvas_id().into(),
                        context.workspace_id.into(),
                        parent,
                    );
                }
                for entry in self.entries.clone() {
                    let name = entry["name"].as_str().unwrap_or("");
                    if entry["symlink"] == true {
                        ui.label(format!("{name} · 심볼릭 링크"));
                        continue;
                    }
                    if entry["directory"] == true {
                        if ui
                            .add_enabled(!self.busy, egui::Button::new(format!("📁 {name}")))
                            .clicked()
                        {
                            let path = if self.directory.is_empty() {
                                name.into()
                            } else {
                                format!("{}/{name}", self.directory)
                            };
                            self.browse(
                                ui.ctx(),
                                device.clone(),
                                session.canvas_id().into(),
                                context.workspace_id.into(),
                                path,
                            );
                        }
                    } else if ui
                        .add_enabled(!self.busy, egui::Button::new(name))
                        .clicked()
                    {
                        let path = if self.directory.is_empty() {
                            name.into()
                        } else {
                            format!("{}/{name}", self.directory)
                        };
                        self.load_diff(
                            ui.ctx(),
                            device.clone(),
                            session.canvas_id().into(),
                            context.workspace_id.into(),
                            path,
                        );
                    }
                }
            });
        } else {
            ui.label("내 기기와 이 오브젝트의 workspace를 연결하면 개인 Git을 조회할 수 있습니다. 공유된 고정 결과는 아래에서 계속 검토할 수 있습니다.");
        }
        if self.busy {
            ui.spinner();
        }
        if let Some(result) = self.result.clone() {
            ui.separator();
            ui.heading("내 기기에서 조회한 결과 · 아직 비공유");
            ui.label(format!(
                "{} · base {} · head {}",
                result["path"].as_str().unwrap_or(""),
                result["base"],
                result["head"]
            ));
            let mut text = result["output"].as_str().unwrap_or("");
            ui.add(
                egui::TextEdit::multiline(&mut text)
                    .code_editor()
                    .desired_rows(14),
            );
            ui.label("공유 저장소 논리 식별자 (개인 절대 경로 제외)");
            ui.text_edit_singleline(&mut self.repository);
            ui.checkbox(
                &mut self.confirm,
                "이 고정 결과의 소스·commit·파일·내용을 팀과 공유합니다",
            );
            if ui
                .add_enabled(
                    self.confirm
                        && self.pending.is_none()
                        && session.status().connection == Connection::Online
                        && matches!(session.status().role.as_str(), "admin" | "editor"),
                    egui::Button::new("현재 문서 revision 조건으로 결과 게시"),
                )
                .clicked()
            {
                self.execute(
                    session,
                    snapshot_operation(object, &result, &self.repository),
                );
            }
        }
        let source = &object.data["snapshot"];
        if source["type"] == "git" {
            ui.separator();
            ui.heading("공유된 고정 Git 결과");
            ui.label(format!(
                "{} · {} → {}",
                source["repository"].as_str().unwrap_or(""),
                source["base"],
                source["head"]
            ));
            if source["target"] == "worktree" {
                ui.label("commit 결과가 아닌 관측한 worktree 내용입니다. 의견은 고정 내용의 지문·상대 파일·행을 보존합니다.");
            }
            let text = source["text"].as_str().unwrap_or("");
            ui.collapsing("고정 원문", |ui| {
                let mut text = text;
                ui.add(
                    egui::TextEdit::multiline(&mut text)
                        .code_editor()
                        .desired_rows(12),
                );
            });
            let source_hash = fingerprint(source);
            egui::ScrollArea::vertical()
                .max_height(350.)
                .id_salt("git-diff-lines")
                .show(ui, |ui| {
                    for line in changed_lines(text) {
                        let color = if line.added {
                            Color32::from_rgb(40, 155, 90)
                        } else {
                            Color32::from_rgb(195, 80, 75)
                        };
                        if ui
                            .selectable_label(
                                self.selected.as_ref().is_some_and(|s| {
                                    s.source == source_hash
                                        && s.line.path == line.path
                                        && s.line.side == line.side
                                        && s.line.number == line.number
                                }),
                                egui::RichText::new(format!(
                                    "{} {} {} · {}",
                                    line.path, line.side, line.number, line.text
                                ))
                                .monospace()
                                .color(color),
                            )
                            .clicked()
                        {
                            self.selected = Some(Selection {
                                source: source_hash.clone(),
                                line,
                            });
                        }
                    }
                });
            if let Some(selected) = self.selected.clone() {
                ui.label(format!(
                    "{} · {} {}행",
                    selected.line.path, selected.line.side, selected.line.number
                ));
                ui.text_edit_multiline(&mut self.comment);
                let stale = selected.source != source_hash;
                if stale {
                    ui.label("고정 결과가 바뀌었습니다. 새 변경 행을 선택하세요.");
                }
                if ui
                    .add_enabled(
                        !stale
                            && !self.comment.trim().is_empty()
                            && self.pending.is_none()
                            && session.status().connection == Connection::Online
                            && matches!(session.status().role.as_str(), "admin" | "editor"),
                        egui::Button::new("선택 변경 행에 의견 저장"),
                    )
                    .clicked()
                {
                    self.execute(
                        session,
                        comment_operation(object, &selected, session, &self.comment),
                    );
                }
            }
            for comment in object.data["review"]["comments"]
                .as_object()
                .into_iter()
                .flat_map(|c| c.values())
            {
                ui.group(|ui| {
                    ui.label(format!(
                        "{} · {}",
                        comment["authorName"].as_str().unwrap_or(""),
                        comment["status"].as_str().unwrap_or("open")
                    ));
                    ui.label(comment["text"].as_str().unwrap_or(""));
                    let anchor = &comment["anchor"];
                    ui.small(anchor["sourceRef"].as_str().unwrap_or("이전 고정 원문"));
                    ui.monospace(anchor["sourceText"].as_str().unwrap_or(""));
                });
            }
        }
        if !self.notice.is_empty() {
            ui.label(&self.notice);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn immutable_git_lines_decode_paths_and_side_numbers() {
        let text="diff --git a/a b/a\n--- \"a/\\355\\225\\234 file.rs\"\n+++ \"b/\\355\\225\\234 file.rs\"\n@@ -3,2 +3,2 @@\n context\n-before\n+after\n";
        let lines = changed_lines(text);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].path, "한 file.rs");
        assert_eq!(lines[0].side, "before");
        assert_eq!(lines[0].number, 4);
        assert_eq!(lines[1].side, "after");
        assert_eq!(lines[1].number, 4);
        assert!(!relative("../private"));
        assert!(header_path("a/../secret").is_none());
        assert_eq!(
            header_path("b/src/새 이름.rs\t"),
            Some("src/새 이름.rs".into())
        );
        let lines = changed_lines("--- a/file\n+++ b/file\n@@ -1 +1 @@\n--- old\n+++ new\n");
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].text, "--- old");
    }
    #[test]
    fn snapshot_whitelist_keeps_private_binding_out() {
        let value=snapshot(&json!({"view":"diff","target":"worktree","base":"a".repeat(40),"head":null,"output":"private-reviewed-content","workspaceId":"private-id","hostId":"device-id","path":"src/한글.rs"}),"team/repo").unwrap();
        assert!(!value.to_string().contains("private-id"));
        assert!(value["head"].is_null());
        assert_eq!(value["text"], "private-reviewed-content");
        assert!(snapshot(&json!({"output":"x"}), "https://user:password@host/repo").is_err());
    }
    #[test]
    #[ignore = "actual isolated Rust authority/device/Git; task verify:rust-git-panel"]
    fn real_git_panel_api() {
        use std::{
            net::TcpListener,
            path::{Path, PathBuf},
            process::{Child, Command, Stdio},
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
        fn wait(mut condition: impl FnMut() -> bool) {
            let began = Instant::now();
            while !condition() {
                assert!(
                    began.elapsed() < Duration::from_secs(25),
                    "Git fixture condition timed out"
                );
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        fn git(path: &Path, args: &[&str]) -> String {
            let output = Command::new("git")
                .arg("-C")
                .arg(path)
                .args(args)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_AUTHOR_NAME", "Fixture")
                .env("GIT_AUTHOR_EMAIL", "fixture@git.invalid")
                .env("GIT_COMMITTER_NAME", "Fixture")
                .env("GIT_COMMITTER_EMAIL", "fixture@git.invalid")
                .output()
                .unwrap();
            assert!(output.status.success(), "own fixture Git command failed");
            String::from_utf8(output.stdout).unwrap().trim().into()
        }
        fn command(
            a: &mut DocumentSession,
            b: &mut DocumentSession,
            operation: Operation,
        ) -> Value {
            let id = a
                .execute_at_revision(vec![operation], a.status().revision.clone())
                .unwrap();
            wait(|| {
                a.poll();
                b.poll();
                a.command_result(&id).is_some()
                    && a.status().pending == 0
                    && b.status().revision == a.status().revision
            });
            a.command_result(&id).unwrap().clone()
        }
        let began = Instant::now();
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
        let mut start = Command::new(&binary);
        for (key, _) in std::env::vars().filter(|(k, _)| k.starts_with("WA_")) {
            start.env_remove(key);
        }
        let _authority = Owned(
            start
                .args(["--bind", &address.to_string(), "--data-dir"])
                .arg(temp.path().join("authority"))
                .args(["--web-dir", "/no-web-required"])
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
            anon.register("Writer", "writer@git-panel.invalid", &password, None)
                .unwrap(),
        );
        let peer = anon.authenticated(
            anon.register("Peer", "peer@git-panel.invalid", &password, None)
                .unwrap(),
        );
        let project = api.create_project("Git actual native panel").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        api.set_member(&project, "peer@git-panel.invalid", "admin")
            .unwrap();
        let canvas = api
            .create_canvas(&project, "Private source, explicit fixed review")
            .unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let checkout = temp.path().join("private-checkout");
        std::fs::create_dir_all(checkout.join("src")).unwrap();
        let before_path = "src/한 글.rs";
        let after_path = "src/새 이름.rs";
        let original = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n";
        std::fs::write(checkout.join(before_path), original).unwrap();
        std::fs::write(checkout.join("deleted.txt"), "deleted tracked\n").unwrap();
        git(&checkout, &["init", "--template="]);
        git(&checkout, &["add", "--all"]);
        git(
            &checkout,
            &["commit", "--no-verify", "--no-gpg-sign", "-m", "first"],
        );
        let base = git(&checkout, &["rev-parse", "HEAD"]);
        git(&checkout, &["branch", "review-base"]);
        std::fs::rename(checkout.join(before_path), checkout.join(after_path)).unwrap();
        std::fs::write(
            checkout.join(after_path),
            original.replace("two\n", "new two\n"),
        )
        .unwrap();
        std::fs::remove_file(checkout.join("deleted.txt")).unwrap();
        git(&checkout, &["add", "--all"]);
        git(
            &checkout,
            &[
                "commit",
                "--no-verify",
                "--no-gpg-sign",
                "-m",
                "rename and edit",
            ],
        );
        let head = git(&checkout, &["rev-parse", "HEAD"]);
        std::fs::write(
            checkout.join(after_path),
            original.replace("two\n", "working two\n"),
        )
        .unwrap();
        std::fs::write(checkout.join("untracked.txt"), "private untracked\n").unwrap();
        let mut service = DeviceService::start(DeviceConfig {
            authority: api.endpoint().into(),
            token: api.auth().unwrap().token.clone(),
            profile_dir: temp.path().join("device"),
            workspace_root: Some(checkout.clone()),
            server_binary: binary.clone(),
            label: "Git panel own device".into(),
        })
        .unwrap();
        let device = service.client();
        device
            .request(
                "POST",
                &format!("/api/canvases/{canvas}/runtime/workspaces"),
                Some(&json!({"workspaceId":"repo","path":checkout})),
            )
            .unwrap();
        let seed: Object=serde_json::from_value(json!({"id":"git","kind":"git","title":"Fixed Git","x":0,"y":0,"width":500,"height":300,"data":{"foreign":{"nested":[1,2,3]}}})).unwrap();
        api.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4(),"operations":[{"type":"create","object":seed}]}))).unwrap();
        let before = api.canvas(&canvas).unwrap();
        let commits = summary(&device, &canvas, "repo", "commits", &base, &head).unwrap();
        assert!(commits["log"]["output"]
            .as_str()
            .unwrap()
            .contains("rename and edit"));
        assert!(commits["branches"]["output"]
            .as_str()
            .unwrap()
            .contains("review-base"));
        let files = commits["files"]["files"].as_array().unwrap();
        assert!(files
            .iter()
            .any(|f| f["path"] == after_path && f["oldPath"] == before_path));
        assert!(files
            .iter()
            .any(|f| f["path"] == "deleted.txt" && f["status"] == "D"));
        let patch = request(
            &device,
            &canvas,
            "repo",
            &[
                ("view", "diff"),
                ("base", &base),
                ("head", &head),
                ("path", after_path),
                ("oldPath", before_path),
            ],
        )
        .unwrap();
        assert_eq!(patch["base"], base);
        assert_eq!(patch["head"], head);
        assert_eq!(patch["path"], after_path);
        let lines = changed_lines(patch["output"].as_str().unwrap());
        assert!(
            lines
                .iter()
                .any(|l| l.path == after_path && l.added && l.text.contains("new two")),
            "actual Git headers {:?}; parsed paths {:?}",
            patch["output"]
                .as_str()
                .unwrap()
                .lines()
                .filter(|s| s.starts_with("+++ ") || s.starts_with("--- ") || s.starts_with("@@"))
                .collect::<Vec<_>>(),
            lines
                .iter()
                .map(|l| (&l.path, l.side, l.number))
                .collect::<Vec<_>>()
        );
        assert!(
            lines
                .iter()
                .any(|l| l.path == before_path && !l.added && l.text.contains("two")),
            "rename patch must retain the old-side changed line"
        );
        assert!(!patch["output"]
            .as_str()
            .unwrap()
            .contains("deleted tracked"));
        let worktree = summary(&device, &canvas, "repo", "worktree", &base, &head).unwrap();
        assert_eq!(worktree["files"]["base"], head);
        assert!(worktree["files"]["head"].is_null());
        assert!(worktree["files"]["untracked"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["path"] == "untracked.txt"));
        assert!(request(
            &device,
            &canvas,
            "repo",
            &[
                ("view", "diff"),
                ("base", &base),
                ("head", &head),
                ("path", "../secret")
            ]
        )
        .is_err());
        assert!(request(
            &device,
            &canvas,
            "repo",
            &[("view", "diff"), ("base", "--help"), ("head", &head)]
        )
        .is_err());
        assert_eq!(before["revision"], api.canvas(&canvas).unwrap()["revision"]);
        let mut a =
            DocumentSession::open(api.clone(), &canvas, temp.path().join("a-cache")).unwrap();
        let mut b =
            DocumentSession::open(peer.clone(), &canvas, temp.path().join("b-cache")).unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().connection == Connection::Online
                && b.status().connection == Connection::Online
        });
        let object = a.status().objects[0].clone();
        assert_eq!(
            command(
                &mut a,
                &mut b,
                snapshot_operation(&object, &patch, "team/repo").unwrap()
            )["ok"],
            true
        );
        assert_eq!(
            a.status().objects[0].data["foreign"]["nested"],
            json!([1, 2, 3])
        );
        assert_eq!(a.status().objects[0].data["snapshot"]["head"], head);
        let selection = Selection {
            source: fingerprint(&a.status().objects[0].data["snapshot"]),
            line: changed_lines(
                a.status().objects[0].data["snapshot"]["text"]
                    .as_str()
                    .unwrap(),
            )
            .into_iter()
            .find(|l| l.added)
            .unwrap(),
        };
        let peer_move = Operation::Patch {
            id: "git".into(),
            changes: serde_json::Map::from_iter([("x".into(), json!(123))]),
        };
        assert_eq!(command(&mut b, &mut a, peer_move)["ok"], true);
        let object = a.status().objects[0].clone();
        let comment =
            comment_operation(&object, &selection, &a, "변경된 이 행을 검토했습니다").unwrap();
        assert_eq!(command(&mut a, &mut b, comment)["ok"], true);
        let stored = a.status().objects[0].clone();
        let comment = stored.data["review"]["comments"]
            .as_object()
            .unwrap()
            .values()
            .next()
            .unwrap()
            .clone();
        assert_eq!(comment["anchor"]["kind"], "git-line");
        assert_eq!(comment["anchor"]["git"]["base"], base);
        assert_eq!(comment["anchor"]["git"]["head"], head);
        assert_eq!(comment["authorId"], api.auth().unwrap().user.id);
        assert_eq!(stored.x, 123.);
        a.undo().unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().pending == 0
                && a.status().objects[0].data["review"]["comments"]
                    .as_object()
                    .unwrap()
                    .is_empty()
        });
        assert_eq!(a.status().objects[0].x, 123.);
        a.redo().unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().pending == 0
                && !a.status().objects[0].data["review"]["comments"]
                    .as_object()
                    .unwrap()
                    .is_empty()
        });
        assert_eq!(
            a.status().objects[0].data["review"]["comments"]
                .as_object()
                .unwrap()
                .values()
                .next()
                .unwrap()["anchor"],
            comment["anchor"]
        );
        let working = request(
            &device,
            &canvas,
            "repo",
            &[
                ("view", "diff"),
                ("target", "worktree"),
                ("base", "HEAD"),
                ("path", after_path),
            ],
        )
        .unwrap();
        let object = a.status().objects[0].clone();
        assert_eq!(
            command(
                &mut a,
                &mut b,
                snapshot_operation(&object, &working, "team/repo").unwrap()
            )["ok"],
            true
        );
        assert!(comment_operation(&a.status().objects[0], &selection, &a, "stale").is_err());
        assert_eq!(
            a.status().objects[0].data["review"]["comments"]
                .as_object()
                .unwrap()
                .values()
                .next()
                .unwrap()["anchor"],
            comment["anchor"]
        );
        let current = &a.status().objects[0];
        let selection = Selection {
            source: fingerprint(&current.data["snapshot"]),
            line: changed_lines(current.data["snapshot"]["text"].as_str().unwrap())
                .into_iter()
                .find(|l| l.added)
                .unwrap(),
        };
        let operation =
            comment_operation(current, &selection, &a, "관측된 worktree 내용 의견").unwrap();
        assert_eq!(command(&mut a, &mut b, operation)["ok"], true);
        assert!(a.status().objects[0].data["review"]["comments"]
            .as_object()
            .unwrap()
            .values()
            .any(|c| c["anchor"]["kind"] == "object"
                && c["anchor"]["sourceRef"]
                    .as_str()
                    .unwrap()
                    .contains(":worktree:")));
        peer.set_member(&project, "writer@git-panel.invalid", "viewer")
            .unwrap();
        wait(|| {
            a.poll();
            a.status().role == "viewer"
        });
        assert!(request(&device, &canvas, "repo", &[("view", "log")]).is_ok());
        assert!(a
            .execute_at_revision(
                vec![snapshot_operation(&a.status().objects[0], &patch, "team/repo").unwrap()],
                a.status().revision.clone()
            )
            .is_err());
        let mut panel = GitPanel {
            scope: "old".into(),
            ..GitPanel::default()
        };
        let old = panel.tx.clone();
        let epoch = panel.epoch;
        panel.close();
        assert!(old.send(Event::Diff(epoch, Ok(patch))).is_err());
        assert!(panel.result.is_none());
        assert!(panel.take_private_preview().is_none());
        service.shutdown();
        let result = json!({"schema":1,"success":true,"elapsedMs":began.elapsed().as_millis(),"scope":"Rust GitPanel helpers and background API with actual isolated Git, private device and two DocumentSession clients; locked native pointer/visual/IME excluded","cases":["actual commit and branch exploration","structured changed rename/deletion files","UTF8 space and C-quoted path preservation","actual single-file commit patch","actual worktree HEAD/index/content and untracked separation","path traversal and option injection rejected","private reads leave document revision unchanged","explicit snapshot WS CAS converges","snapshot keeps foreign namespace and excludes host binding","line comment pins real commit/path/side/line/source fingerprint","peer geometry retained through comment and personal undo/redo","previous anchor preserved after newer worktree snapshot","stale line selection rejected","worktree comment uses observed-content fingerprint rather than fake commit","viewer own-device read separate from document write","scope close discards late private result"],"panelSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("git_panel.rs"))),"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"secrets":"No token, local checkout path or private file result stored in evidence"});
        let output = std::env::var_os("WA_NATIVE_GIT_EVIDENCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                root.join(".analysis/task-runs")
                    .join(format!("rust-git-panel-{}.json", uuid::Uuid::new_v4()))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{result}");
        println!("근거: {}", output.display());
    }
}
