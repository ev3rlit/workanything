//! Derived document navigation. Classification writes use per-document common
//! command CAS; a multi-document action is never advertised as one transaction.
use egui::{Color32, Context, Ui};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::mpsc,
    time::{Duration, Instant},
};
use wa_client::{ApiClient, DocumentSession};
use wa_core::{Command, Object, Operation};
const INFO_ID: &str = "workanything-canvas-info";
const INFO_NAMESPACE: &str = "workanything.canvas-info.v1";
const PAGE: u32 = 36;
pub enum Action {
    Open {
        project: String,
        canvas: String,
        title: String,
    },
    Create {
        category: String,
    },
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Visit {
    visited_at: u64,
    checked_at: u64,
    revision: String,
    pending: usize,
    local_stored: bool,
    connection: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Local {
    version: u32,
    grid: bool,
    visits: BTreeMap<String, Visit>,
}
impl Default for Local {
    fn default() -> Self {
        Self {
            version: 1,
            grid: true,
            visits: BTreeMap::new(),
        }
    }
}
#[derive(Clone)]
struct Undo {
    canvas: String,
    title: String,
    revision: String,
    operations: Vec<Operation>,
}
struct Batch {
    undo: Vec<Undo>,
    success: usize,
    failures: Vec<String>,
}
enum Event {
    Page {
        epoch: u64,
        generation: u64,
        result: Result<Value, String>,
    },
    Local {
        epoch: u64,
        result: Result<Local, String>,
    },
    Batch {
        epoch: u64,
        result: Batch,
        undoing: bool,
    },
    Saved {
        epoch: u64,
        result: Result<(), String>,
    },
}
#[derive(Clone, PartialEq)]
struct Filter {
    status: String,
    category: String,
    project: String,
    search: String,
    sort: String,
    recent: bool,
    offset: u32,
}
impl Default for Filter {
    fn default() -> Self {
        Self {
            status: "all".into(),
            category: "all".into(),
            project: "all".into(),
            search: String::new(),
            sort: "updated".into(),
            recent: false,
            offset: 0,
        }
    }
}
pub struct Dashboard {
    scope: String,
    epoch: u64,
    generation: u64,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    file: Option<PathBuf>,
    filter: Filter,
    local: Local,
    page: Value,
    projects: Vec<Value>,
    selected: BTreeSet<String>,
    undo: Vec<Undo>,
    loading: bool,
    mutating: bool,
    local_loading: bool,
    load_at: Option<Instant>,
    error: String,
    notice: String,
}
impl Default for Dashboard {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            scope: String::new(),
            epoch: 0,
            generation: 0,
            tx,
            rx,
            file: None,
            filter: Filter::default(),
            local: Local::default(),
            page: json!({"documents":[],"total":0}),
            projects: Vec::new(),
            selected: BTreeSet::new(),
            undo: Vec::new(),
            loading: false,
            mutating: false,
            local_loading: false,
            load_at: None,
            error: String::new(),
            notice: String::new(),
        }
    }
}
fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or("").into()
}
fn scope(api: &ApiClient) -> Option<String> {
    Some(format!("{}:{}", api.endpoint(), api.auth()?.user.id))
}
fn local_path(api: &ApiClient, profile: &Path) -> Result<PathBuf, String> {
    let user = &api.auth().ok_or("로그인이 필요합니다")?.user.id;
    let mut hash = Sha256::new();
    for value in [api.endpoint(), user] {
        hash.update((value.len() as u64).to_le_bytes());
        hash.update(value.as_bytes());
    }
    Ok(profile
        .join("dashboard")
        .join(format!("{:x}.json", hash.finalize())))
}
fn stamp() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u128::from(u64::MAX)) as u64
}
fn read_local(path: &Path) -> Result<Local, String> {
    if std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err(
            "개인 최근 기록의 symlink는 읽거나 대체하지 않습니다. 원본을 보존했습니다".into(),
        );
    }
    let file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Local::default()),
        Err(_) => return Err("개인 최근 기록을 읽지 못했습니다".into()),
    };
    let mut bytes = vec![];
    file.take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "개인 최근 기록 읽기 오류")?;
    if bytes.len() > 1024 * 1024 {
        return Err("개인 최근 기록 크기 제한 초과 · 원본 보존".into());
    }
    let local: Local =
        serde_json::from_slice(&bytes).map_err(|_| "개인 최근 기록 형식 오류 · 원본 보존")?;
    if local.version != 1
        || local.visits.len() > 500
        || local.visits.keys().any(|id| id.len() > 128)
    {
        return Err("지원하지 않는 개인 최근 기록 · 원본 보존".into());
    }
    Ok(local)
}
fn save_local(
    path: &Path,
    visits: &BTreeMap<String, Visit>,
    grid: Option<bool>,
) -> Result<(), String> {
    let directory = path.parent().ok_or("개인 기록 경로 오류")?;
    std::fs::create_dir_all(directory).map_err(|_| "개인 기록 폴더 생성 오류")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        std::fs::set_permissions(directory, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| "개인 기록 권한 오류")?;
        let mut options = std::fs::OpenOptions::new();
        options
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .mode(0o600);
        let lock = options
            .open(path.with_extension("lock"))
            .map_err(|_| "최근 기록 lock 오류")?;
        fs2::FileExt::lock_exclusive(&lock).map_err(|_| "최근 기록 lock 획득 오류")?;
        write_local(path, visits, grid)
    }
    #[cfg(not(unix))]
    {
        let lock = std::fs::OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .open(path.with_extension("lock"))
            .map_err(|_| "최근 기록 lock 오류")?;
        fs2::FileExt::lock_exclusive(&lock).map_err(|_| "최근 기록 lock 획득 오류")?;
        write_local(path, visits, grid)
    }
}
fn write_local(
    path: &Path,
    visits: &BTreeMap<String, Visit>,
    grid: Option<bool>,
) -> Result<(), String> {
    let mut local = read_local(path)?;
    for (id, visit) in visits {
        if local
            .visits
            .get(id)
            .is_none_or(|old| old.checked_at <= visit.checked_at)
        {
            local.visits.insert(id.clone(), visit.clone());
        }
    }
    if let Some(grid) = grid {
        local.grid = grid;
    }
    let mut ordered = local
        .visits
        .iter()
        .map(|(id, v)| (id.clone(), v.visited_at))
        .collect::<Vec<_>>();
    ordered.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    for (id, _) in ordered.into_iter().skip(500) {
        local.visits.remove(&id);
    }
    let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap())
        .map_err(|_| "개인 기록 임시 파일 오류")?;
    file.write_all(&serde_json::to_vec(&local).map_err(|_| "개인 기록 직렬화 오류")?)
        .map_err(|_| "개인 기록 쓰기 오류")?;
    file.as_file()
        .sync_all()
        .map_err(|_| "개인 기록 동기화 오류")?;
    file.persist(path).map_err(|_| "개인 기록 저장 오류")?;
    Ok(())
}
fn query(filter: &Filter, visits: &BTreeMap<String, Visit>) -> Vec<(String, String)> {
    let mut query = vec![
        ("status".into(), filter.status.clone()),
        ("category".into(), filter.category.clone()),
        ("search".into(), filter.search.clone()),
        (
            "sort".into(),
            if filter.recent {
                "recent".into()
            } else {
                filter.sort.clone()
            },
        ),
        ("offset".into(), filter.offset.to_string()),
        ("limit".into(), PAGE.to_string()),
    ];
    if filter.project != "all" {
        query.push(("projectId".into(), filter.project.clone()));
    }
    if filter.recent {
        let mut ordered = visits.iter().collect::<Vec<_>>();
        ordered.sort_by(|a, b| {
            b.1.visited_at
                .cmp(&a.1.visited_at)
                .then_with(|| a.0.cmp(b.0))
        });
        query.push((
            "ids".into(),
            ordered
                .into_iter()
                .take(500)
                .map(|(id, _)| id.as_str())
                .collect::<Vec<_>>()
                .join(","),
        ));
    }
    query
}
fn page(
    api: &ApiClient,
    filter: &Filter,
    visits: &BTreeMap<String, Visit>,
) -> Result<Value, String> {
    let query = query(filter, visits);
    let pairs = query
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect::<Vec<_>>();
    let mut value = api
        .request_query("GET", "/api/dashboard", &pairs, None)
        .map_err(|e| e.to_string())?;
    for _ in 0..16 {
        if value["index"]["pending"].as_u64().unwrap_or(0) == 0 {
            break;
        }
        value = api
            .request_query("GET", "/api/dashboard", &pairs, None)
            .map_err(|e| e.to_string())?;
    }
    value["projects"] = api.projects().map_err(|e| e.to_string())?["projects"].clone();
    Ok(value)
}
fn metadata_change(objects: &[Object], change: &Value) -> Result<(Operation, Operation), String> {
    let previous = objects.iter().find(|object| object.id == INFO_ID);
    let mut data = previous
        .map(|o| o.data.clone())
        .unwrap_or_else(|| json!({}));
    if let Some(previous) = previous {
        let info = &data["canvasInfo"];
        if previous.kind != "canvas-info"
            || info["namespace"] != INFO_NAMESPACE
            || info
                .get("status")
                .is_some_and(|v| !matches!(v.as_str(), Some("draft" | "active" | "archived")))
            || info
                .get("category")
                .is_some_and(|v| !matches!(v.as_str(), Some("board" | "design-system")))
        {
            return Err("예약 ID·종류·namespace·분류 충돌: 원문을 보존했습니다".into());
        }
    }
    if change.as_object().is_none_or(|m| {
        m.is_empty()
            || m.keys()
                .any(|k| !matches!(k.as_str(), "status" | "category"))
    }) || change
        .get("status")
        .is_some_and(|v| !matches!(v.as_str(), Some("draft" | "active" | "archived")))
        || change
            .get("category")
            .is_some_and(|v| !matches!(v.as_str(), Some("board" | "design-system")))
    {
        return Err("분류 변경 형식을 확인하세요".into());
    }
    let mut info = data["canvasInfo"].as_object().cloned().unwrap_or_default();
    info.entry("namespace").or_insert(json!(INFO_NAMESPACE));
    info.entry("status").or_insert(json!("active"));
    info.entry("category").or_insert(json!("board"));
    for (k, v) in change.as_object().unwrap() {
        info.insert(k.clone(), v.clone());
    }
    data["canvasInfo"] = Value::Object(info);
    if let Some(previous) = previous {
        Ok((
            Operation::Patch {
                id: INFO_ID.into(),
                changes: serde_json::Map::from_iter([("data".into(), data)]),
            },
            Operation::Patch {
                id: INFO_ID.into(),
                changes: serde_json::Map::from_iter([("data".into(), previous.data.clone())]),
            },
        ))
    } else {
        let object = Object {
            id: INFO_ID.into(),
            kind: "canvas-info".into(),
            title: "문서 분류".into(),
            x: 0.,
            y: 0.,
            width: 1.,
            height: 1.,
            z: 0.,
            color: "#fff4b8".into(),
            parent_id: None,
            text: String::new(),
            data,
            content_version: 1,
        };
        Ok((
            Operation::Create { object },
            Operation::Delete { id: INFO_ID.into() },
        ))
    }
}
fn apply(
    api: &ApiClient,
    canvas: &str,
    revision: &str,
    operations: Vec<Operation>,
) -> Result<Value, String> {
    api.command(
        canvas,
        &Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: uuid::Uuid::new_v4().to_string(),
            expected_revision: Some(revision.into()),
            operations,
        },
    )
    .map_err(|e| e.to_string())
}
fn classify(api: &ApiClient, items: &[(String, String)], change: &Value) -> Batch {
    let mut batch = Batch {
        undo: Vec::new(),
        success: 0,
        failures: Vec::new(),
    };
    for (id, title) in items {
        let result = (|| {
            let doc = api
                .request("GET", &format!("/api/canvases/{id}"), None)
                .map_err(|e| e.to_string())?;
            let objects: Vec<Object> =
                serde_json::from_value(doc["objects"].clone()).map_err(|_| "문서 형식 오류")?;
            let (op, inverse) = metadata_change(&objects, change)?;
            let result = apply(
                api,
                id,
                doc["revision"].as_str().ok_or("문서 revision 오류")?,
                vec![op],
            )?;
            Ok::<_, String>(Undo {
                canvas: id.clone(),
                title: title.clone(),
                revision: text(&result, "revision"),
                operations: vec![inverse],
            })
        })();
        match result {
            Ok(inverse) => {
                batch.success += 1;
                batch.undo.push(inverse);
            }
            Err(e) => batch.failures.push(format!("{title}: {e}")),
        }
    }
    batch
}
/// Caller invokes this in its create-document background job after creation.
/// It uses the same per-document CAS contract as dashboard classification.
pub fn seed_new_document(api: &ApiClient, canvas: &str, category: &str) -> Result<(), String> {
    let batch = classify(
        api,
        &[(canvas.into(), "새 문서".into())],
        &json!({"status":"draft","category":category}),
    );
    if batch.success == 1 {
        Ok(())
    } else {
        Err(batch.failures.join(" · "))
    }
}
impl Dashboard {
    pub fn close(&mut self) {
        self.scope.clear();
        self.epoch = self.epoch.wrapping_add(1);
        self.generation = 0;
        let (tx, rx) = mpsc::channel();
        self.tx = tx;
        self.rx = rx;
        self.file = None;
        self.filter = Filter::default();
        self.local = Local::default();
        self.page = json!({"documents":[],"total":0});
        self.projects.clear();
        self.selected.clear();
        self.undo.clear();
        self.loading = false;
        self.mutating = false;
        self.local_loading = false;
        self.load_at = None;
        self.error.clear();
        self.notice.clear();
    }
    pub fn invalidate(&mut self) {
        self.load_at = Some(Instant::now());
    }
    fn ensure_scope(
        &mut self,
        ctx: &Context,
        api: &ApiClient,
        profile: &Path,
    ) -> Result<(), String> {
        let key = scope(api).ok_or("로그인이 필요합니다")?;
        let file = local_path(api, profile)?;
        if self.scope != key || self.file.as_ref() != Some(&file) {
            self.close();
            self.scope = key;
            self.file = Some(file.clone());
            self.local_loading = true;
            let tx = self.tx.clone();
            let epoch = self.epoch;
            let ctx = ctx.clone();
            std::thread::spawn(move || {
                let _ = tx.send(Event::Local {
                    epoch,
                    result: read_local(&file),
                });
                ctx.request_repaint();
            });
            self.invalidate();
        }
        Ok(())
    }
    pub fn mark_visited(
        &mut self,
        ctx: &Context,
        api: &ApiClient,
        profile: &Path,
        session: &DocumentSession,
    ) {
        if session.api().endpoint() != api.endpoint()
            || session.api().auth().map(|a| &a.user.id) != api.auth().map(|a| &a.user.id)
        {
            return;
        }
        if let Err(e) = self.ensure_scope(ctx, api, profile) {
            self.error = e;
            return;
        }
        let now = stamp();
        self.local.visits.insert(
            session.canvas_id().into(),
            Visit {
                visited_at: now,
                checked_at: now,
                revision: session.status().revision.clone(),
                pending: session.status().pending,
                local_stored: session.status().local_stored,
                connection: format!("{:?}", session.status().connection),
            },
        );
        self.persist(ctx);
    }
    fn persist(&self, ctx: &Context) {
        let Some(path) = self.file.clone() else {
            return;
        };
        let visits = self.local.visits.clone();
        let grid = if self.local_loading {
            None
        } else {
            Some(self.local.grid)
        };
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(Event::Saved {
                epoch,
                result: save_local(&path, &visits, grid),
            });
            ctx.request_repaint();
        });
    }
    fn load(&mut self, ctx: &Context, api: &ApiClient) {
        self.generation = self.generation.wrapping_add(1);
        let generation = self.generation;
        self.loading = true;
        self.load_at = None;
        let api = api.clone();
        let filter = self.filter.clone();
        let visits = self.local.visits.clone();
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let result = page(&api, &filter, &visits);
            let _ = tx.send(Event::Page {
                epoch,
                generation,
                result,
            });
            ctx.request_repaint();
        });
    }
    fn poll(&mut self, ctx: &Context) {
        let mut save_merged_visits = false;
        for event in self.rx.try_iter() {
            match event {
                Event::Page {
                    epoch,
                    generation,
                    result,
                } if epoch == self.epoch && generation == self.generation => {
                    self.loading = false;
                    match result {
                        Ok(value) => {
                            self.projects =
                                value["projects"].as_array().cloned().unwrap_or_default();
                            let ids = value["documents"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .filter_map(|d| d["id"].as_str())
                                .map(str::to_owned)
                                .collect::<BTreeSet<_>>();
                            self.selected.retain(|id| ids.contains(id));
                            self.page = value;
                            self.error.clear();
                        }
                        Err(e) => self.error = e,
                    }
                }
                Event::Local { epoch, result } if epoch == self.epoch => {
                    self.local_loading = false;
                    match result {
                        Ok(mut local) => {
                            save_merged_visits = !self.local.visits.is_empty();
                            for (id, visit) in &self.local.visits {
                                if local
                                    .visits
                                    .get(id)
                                    .is_none_or(|v| v.checked_at <= visit.checked_at)
                                {
                                    local.visits.insert(id.clone(), visit.clone());
                                }
                            }
                            self.local = local;
                        }
                        Err(e) => self.error = e,
                    }
                    self.load_at = Some(Instant::now());
                }
                Event::Batch {
                    epoch,
                    result,
                    undoing,
                } if epoch == self.epoch => {
                    self.mutating = false;
                    self.undo = result.undo;
                    self.notice = format!(
                        "{}개 문서 분류 {} · {}개 실패{}",
                        result.success,
                        if undoing { "되돌림" } else { "변경" },
                        result.failures.len(),
                        if result.failures.is_empty() {
                            String::new()
                        } else {
                            format!(" · {}", result.failures.join(" · "))
                        }
                    );
                    self.load_at = Some(Instant::now());
                }
                Event::Saved {
                    epoch,
                    result: Err(error),
                } if epoch == self.epoch => self.error = error,
                _ => {}
            }
        }
        if save_merged_visits {
            self.persist(ctx);
        }
        if self.loading || self.local_loading || self.mutating {
            ctx.request_repaint_after(Duration::from_millis(50));
        }
    }
    fn mutate(&mut self, ctx: &Context, api: &ApiClient, change: Value) {
        let items = self.page["documents"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|d| self.selected.contains(d["id"].as_str().unwrap_or("")))
            .map(|d| (text(d, "id"), text(d, "title")))
            .collect::<Vec<_>>();
        self.mutating = true;
        self.error.clear();
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let api = api.clone();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(Event::Batch {
                epoch,
                result: classify(&api, &items, &change),
                undoing: false,
            });
            ctx.request_repaint();
        });
    }
    fn undo(&mut self, ctx: &Context, api: &ApiClient) {
        self.mutating = true;
        let undo = std::mem::take(&mut self.undo);
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let api = api.clone();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let mut result = Batch {
                undo: Vec::new(),
                success: 0,
                failures: Vec::new(),
            };
            for item in undo {
                match apply(&api, &item.canvas, &item.revision, item.operations) {
                    Ok(_) => result.success += 1,
                    Err(e) => result.failures.push(format!(
                        "{}: 이후 변경·권한 때문에 원문 보존 ({e})",
                        item.title
                    )),
                }
            }
            let _ = tx.send(Event::Batch {
                epoch,
                result,
                undoing: true,
            });
            ctx.request_repaint();
        });
    }
    pub fn show(&mut self, ui: &mut Ui, api: &ApiClient, profile: &Path) -> Option<Action> {
        let ctx = ui.ctx().clone();
        if let Err(e) = self.ensure_scope(&ctx, api, profile) {
            ui.label(e);
            return None;
        }
        self.poll(&ctx);
        if !self.local_loading && self.load_at.is_some_and(|time| time <= Instant::now()) {
            self.load(&ctx, api);
        }
        let mut action = None;
        ui.heading("팀의 문서");
        ui.label("최근 작업과 다음 아이디어를 이어 가세요.");
        ui.horizontal(|ui| {
            let create = self
                .projects
                .iter()
                .any(|p| matches!(p["role"].as_str(), Some("admin" | "editor")));
            if ui
                .add_enabled(create, egui::Button::new("새 초안"))
                .clicked()
            {
                action = Some(Action::Create {
                    category: "board".into(),
                });
            }
            if ui
                .add_enabled(create, egui::Button::new("새 디자인 시스템"))
                .clicked()
            {
                action = Some(Action::Create {
                    category: "design-system".into(),
                });
            }
        });
        let before = self.filter.clone();
        ui.add_enabled_ui(!self.mutating && !self.local_loading, |ui| {
            ui.horizontal_wrapped(|ui| {
                for (value, label) in [
                    ("all", "모든 문서"),
                    ("recent", "이 기기 최근"),
                    ("draft", "초안"),
                    ("design-system", "디자인 시스템"),
                    ("archived", "보관함"),
                ] {
                    let active = if value == "recent" {
                        self.filter.recent
                    } else {
                        !self.filter.recent
                            && if value == "design-system" {
                                self.filter.category == value
                            } else {
                                self.filter.category == "all" && self.filter.status == value
                            }
                    };
                    if ui.selectable_label(active, label).clicked() {
                        self.filter.recent = value == "recent";
                        self.filter.status = if matches!(value, "draft" | "archived") {
                            value.into()
                        } else {
                            "all".into()
                        };
                        self.filter.category = if value == "design-system" {
                            value.into()
                        } else {
                            "all".into()
                        };
                    }
                }
            });
            ui.horizontal_wrapped(|ui| {
                ui.label("제목 검색");
                ui.add(egui::TextEdit::singleline(&mut self.filter.search).char_limit(500));
                egui::ComboBox::from_id_salt("dashboard-project")
                    .selected_text(
                        self.projects
                            .iter()
                            .find(|p| p["id"] == self.filter.project)
                            .map(|p| text(p, "title"))
                            .unwrap_or_else(|| "모든 프로젝트".into()),
                    )
                    .show_ui(ui, |ui| {
                        ui.selectable_value(
                            &mut self.filter.project,
                            "all".into(),
                            "모든 프로젝트",
                        );
                        for p in &self.projects {
                            ui.selectable_value(
                                &mut self.filter.project,
                                text(p, "id"),
                                text(p, "title"),
                            );
                        }
                    });
                egui::ComboBox::from_id_salt("dashboard-sort")
                    .selected_text(match self.filter.sort.as_str() {
                        "title" => "이름 오름차순",
                        "title-desc" => "이름 내림차순",
                        "oldest" => "오래된 변경순",
                        _ => "최근 변경순",
                    })
                    .show_ui(ui, |ui| {
                        for (v, l) in [
                            ("updated", "최근 변경순"),
                            ("oldest", "오래된 변경순"),
                            ("title", "이름 오름차순"),
                            ("title-desc", "이름 내림차순"),
                        ] {
                            ui.selectable_value(&mut self.filter.sort, v.into(), l);
                        }
                    });
                if ui.selectable_label(self.local.grid, "격자").clicked() {
                    self.local.grid = true;
                    self.persist(&ctx);
                }
                if ui.selectable_label(!self.local.grid, "목록").clicked() {
                    self.local.grid = false;
                    self.persist(&ctx);
                }
                if ui.button("새로고침").clicked() {
                    self.invalidate();
                }
            });
        });
        if before != self.filter {
            self.filter.offset = 0;
            self.selected.clear();
            self.generation = self.generation.wrapping_add(1);
            self.load_at = Some(Instant::now() + Duration::from_millis(180));
            ctx.request_repaint_after(Duration::from_millis(180));
        }
        if self.loading {
            ui.spinner();
        }
        if !self.error.is_empty() {
            ui.colored_label(Color32::DARK_RED, &self.error);
        }
        if !self.notice.is_empty() {
            ui.label(&self.notice);
        }
        if !self.undo.is_empty()
            && ui
                .add_enabled(!self.mutating, egui::Button::new("이번 분류 되돌리기"))
                .clicked()
        {
            self.undo(&ctx, api);
        }
        let documents = self.page["documents"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        ui.horizontal_wrapped(|ui| {
            let mut all = !documents.is_empty()
                && documents
                    .iter()
                    .all(|d| self.selected.contains(d["id"].as_str().unwrap_or("")));
            if ui.checkbox(&mut all, "현재 목록 전체 선택").changed() {
                self.selected = if all {
                    documents.iter().map(|d| text(d, "id")).collect()
                } else {
                    BTreeSet::new()
                };
            }
            ui.label(format!(
                "{}개 선택 · 전체 {}개",
                self.selected.len(),
                self.page["total"]
            ));
            if !self.selected.is_empty() {
                for (label, change) in [
                    ("보관", json!({"status":"archived"})),
                    ("작업 중", json!({"status":"active"})),
                    ("초안으로", json!({"status":"draft"})),
                    ("디자인 시스템으로", json!({"category":"design-system"})),
                    ("캔버스로", json!({"category":"board"})),
                ] {
                    if ui
                        .add_enabled(!self.mutating, egui::Button::new(label))
                        .clicked()
                    {
                        self.mutate(&ctx, api, change);
                    }
                }
            }
        });
        egui::ScrollArea::vertical()
            .id_salt("native-dashboard-collection")
            .max_height((ui.available_height() - 90.).max(120.))
            .show(ui, |ui| {
                if self.local.grid {
                    let width = ui.available_width();
                    let columns = (width / 260.).floor().max(1.) as usize;
                    egui::Grid::new("native-dashboard-grid")
                        .num_columns(columns)
                        .spacing([12., 12.])
                        .show(ui, |ui| {
                            for (i, document) in documents.iter().enumerate() {
                                ui.allocate_ui(
                                    egui::vec2((width / columns as f32 - 12.).max(180.), 240.),
                                    |ui| {
                                        if let Some(open) = self.card(ui, document, true) {
                                            action = Some(open);
                                        }
                                    },
                                );
                                if (i + 1) % columns == 0 {
                                    ui.end_row();
                                }
                            }
                        });
                } else {
                    for document in &documents {
                        if let Some(open) = self.card(ui, document, false) {
                            action = Some(open);
                        }
                        ui.separator();
                    }
                }
                if documents.is_empty() {
                    ui.label(if self.filter.recent {
                        "이 기기에 열어 본 문서가 없습니다"
                    } else {
                        "해당하는 문서가 없습니다"
                    });
                }
            });
        let total = self.page["total"].as_u64().unwrap_or(0);
        ui.horizontal(|ui| {
            if ui
                .add_enabled(
                    self.filter.offset > 0 && !self.mutating,
                    egui::Button::new("이전"),
                )
                .clicked()
            {
                self.filter.offset = self.filter.offset.saturating_sub(PAGE);
                self.selected.clear();
                self.invalidate();
            }
            ui.label(format!(
                "{}–{} / {total}",
                if total == 0 {
                    0
                } else {
                    self.filter.offset + 1
                },
                u64::from(self.filter.offset + PAGE).min(total)
            ));
            if ui
                .add_enabled(
                    u64::from(self.filter.offset + PAGE) < total && !self.mutating,
                    egui::Button::new("다음"),
                )
                .clicked()
            {
                self.filter.offset += PAGE;
                self.selected.clear();
                self.invalidate();
            }
            if ui
                .add_enabled(
                    !self.loading && !self.mutating,
                    egui::Button::new("목록 색인 재생성"),
                )
                .clicked()
            {
                let api = api.clone();
                let filter = self.filter.clone();
                let visits = self.local.visits.clone();
                let tx = self.tx.clone();
                let epoch = self.epoch;
                self.generation = self.generation.wrapping_add(1);
                let generation = self.generation;
                self.loading = true;
                let ctx = ctx.clone();
                std::thread::spawn(move || {
                    let result = api
                        .request("POST", "/api/dashboard/rebuild", None)
                        .map_err(|e| e.to_string())
                        .and_then(|_| page(&api, &filter, &visits));
                    let _ = tx.send(Event::Page {
                        epoch,
                        generation,
                        result,
                    });
                    ctx.request_repaint();
                });
            }
        });
        ui.small(format!("복구 표시는 이 기기의 마지막 확인입니다. 문서를 열면 현재 권한·서버·기기 저장을 다시 확인합니다. 색인은 원본을 변경하지 않습니다. 대기 {}개",self.page["index"]["pending"].as_u64().unwrap_or(0)));
        action
    }
    fn card(&mut self, ui: &mut Ui, document: &Value, grid: bool) -> Option<Action> {
        let id = text(document, "id");
        let mut open = None;
        ui.push_id(&id, |ui| {
            ui.group(|ui| {
                let mut selected = self.selected.contains(&id);
                ui.horizontal(|ui| {
                    if ui.checkbox(&mut selected, "선택").changed() {
                        if selected {
                            self.selected.insert(id.clone());
                        } else {
                            self.selected.remove(&id);
                        }
                    }
                    ui.label(text(document, "role"));
                });
                if grid {
                    preview(ui, &document["summary"]["preview"]);
                }
                if ui
                    .button(format!("{} 열기", text(document, "title")))
                    .clicked()
                {
                    open = Some(Action::Open {
                        project: text(document, "projectId"),
                        canvas: id.clone(),
                        title: text(document, "title"),
                    });
                }
                ui.label(format!(
                    "{} · {} · {}",
                    text(document, "projectTitle"),
                    text(&document["summary"], "status"),
                    text(&document["summary"], "category")
                ));
                ui.small(format!(
                    "오브젝트 {} · 프레임 {}",
                    document["summary"]["objectCount"], document["summary"]["frameCount"]
                ));
                if let Some(visit) = self.local.visits.get(&id) {
                    ui.small(if visit.pending > 0 {
                        "마지막 확인: 이 기기 미전송 변경 있음"
                    } else if !visit.local_stored {
                        "마지막 확인: 기기 저장 실패"
                    } else if visit.revision != text(document, "revision") {
                        "다른 서버 버전 · 열어 비교하세요"
                    } else {
                        "마지막 확인: 기기 사본·서버 revision 일치"
                    });
                } else {
                    ui.small("이 기기 확인 기록 없음");
                }
                if document["summary"]["metadataConflict"] == true {
                    ui.colored_label(Color32::DARK_RED, "분류 충돌 · 원문 보존");
                }
            });
        });
        open
    }
}
fn preview(ui: &mut Ui, value: &Value) {
    let (rect, _) = ui.allocate_exact_size(
        egui::vec2(ui.available_width().min(260.), 110.),
        egui::Sense::hover(),
    );
    ui.painter()
        .rect_filled(rect, 4., Color32::from_rgb(246, 248, 251));
    let items = value.as_array().cloned().unwrap_or_default();
    let mut bounds = egui::Rect::from_min_max(egui::pos2(0., 0.), egui::pos2(400., 260.));
    for item in &items {
        let x = item["x"].as_f64().unwrap_or(0.) as f32;
        let y = item["y"].as_f64().unwrap_or(0.) as f32;
        let w = item["width"].as_f64().unwrap_or(1.) as f32;
        let h = item["height"].as_f64().unwrap_or(1.) as f32;
        bounds = bounds.union(egui::Rect::from_min_size(
            egui::pos2(x, y),
            egui::vec2(w, h),
        ));
    }
    let transform = egui::emath::RectTransform::from_to(bounds.expand(24.), rect.shrink(8.));
    for item in &items {
        let r = egui::Rect::from_min_size(
            egui::pos2(
                item["x"].as_f64().unwrap_or(0.) as f32,
                item["y"].as_f64().unwrap_or(0.) as f32,
            ),
            egui::vec2(
                item["width"].as_f64().unwrap_or(1.) as f32,
                item["height"].as_f64().unwrap_or(1.) as f32,
            ),
        );
        ui.painter().rect_filled(
            transform.transform_rect(r),
            2.,
            crate::content::color(item["color"].as_str().unwrap_or("#e7edfa")),
        );
    }
    if items.is_empty() {
        ui.painter().text(
            rect.center(),
            egui::Align2::CENTER_CENTER,
            "빈 캔버스",
            egui::FontId::proportional(12.),
            Color32::GRAY,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn namespace_collision_is_preserved_and_extra_metadata_survives() {
        let mut object: Object=serde_json::from_value(json!({"id":INFO_ID,"kind":"canvas-info","x":0,"y":0,"width":1,"height":1,"data":{"foreign":{"nested":[1,2]},"canvasInfo":{"namespace":"foreign.v1","status":"draft"}}})).unwrap();
        assert!(metadata_change(&[object.clone()], &json!({"status":"archived"})).is_err());
        object.data["canvasInfo"] = json!({"namespace":INFO_NAMESPACE,"status":"draft","category":"board","extra":{"retained":true}});
        let (op, inverse) =
            metadata_change(&[object.clone()], &json!({"category":"design-system"})).unwrap();
        let Operation::Patch { changes, .. } = op else {
            panic!()
        };
        assert_eq!(changes["data"]["foreign"], object.data["foreign"]);
        assert_eq!(
            changes["data"]["canvasInfo"]["extra"],
            object.data["canvasInfo"]["extra"]
        );
        let Operation::Patch { changes, .. } = inverse else {
            panic!()
        };
        assert_eq!(changes["data"], object.data);
    }
    #[test]
    fn recent_query_is_ordered_and_empty_recent_does_not_expand_scope() {
        let filter = Filter {
            recent: true,
            ..Filter::default()
        };
        let q = query(&filter, &BTreeMap::new());
        assert!(q.contains(&("ids".into(), String::new())));
        assert!(q.contains(&("sort".into(), "recent".into())));
    }
    #[test]
    #[ignore = "fresh actual dashboard authority; task verify:rust-dashboard"]
    fn real_dashboard_api() {
        use std::{
            net::TcpListener,
            process::{Child, Command as Process, Stdio},
            thread,
        };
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
                    "dashboard fixture timeout"
                );
                thread::sleep(Duration::from_millis(20));
            }
        }
        fn pump(d: &mut Dashboard, ctx: &Context, api: &ApiClient) {
            wait(|| {
                d.poll(ctx);
                assert!(d.error.is_empty(), "dashboard job failed: {}", d.error);
                if !d.local_loading && d.load_at.is_some_and(|t| t <= Instant::now()) {
                    d.load(ctx, api);
                }
                !d.loading && !d.local_loading && !d.mutating && d.load_at.is_none()
            });
        }
        fn create(api: &ApiClient, canvas: &str, object: Value) {
            api.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"operations":[{"type":"create","object":object}]}))).unwrap();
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
        let mut command = Process::new(&binary);
        for (key, _) in std::env::vars().filter(|(k, _)| k.starts_with("WA_")) {
            command.env_remove(key);
        }
        let _owned = Owned(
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
        let anon = ApiClient::new(format!("http://{address}")).unwrap();
        wait(|| anon.request("GET", "/api/health", None).is_ok());
        let password = format!("fixture-{}", uuid::Uuid::new_v4());
        let api = anon.authenticated(
            anon.register("Owner", "owner@native-dashboard.invalid", &password, None)
                .unwrap(),
        );
        let viewer = anon.authenticated(
            anon.register("Viewer", "viewer@native-dashboard.invalid", &password, None)
                .unwrap(),
        );
        let editor = anon.authenticated(
            anon.register("Editor", "editor@native-dashboard.invalid", &password, None)
                .unwrap(),
        );
        let project = text(
            &api.create_project("Team documents").unwrap()["project"],
            "id",
        );
        api.set_member(&project, "viewer@native-dashboard.invalid", "viewer")
            .unwrap();
        api.set_member(&project, "editor@native-dashboard.invalid", "editor")
            .unwrap();
        let hidden_project = text(
            &viewer.create_project("Other private team").unwrap()["project"],
            "id",
        );
        let hidden = text(
            &viewer
                .create_canvas(&hidden_project, "Private title must not leak")
                .unwrap()["canvas"],
            "id",
        );
        let mut ids = vec![];
        for index in 0..38 {
            ids.push(text(
                &api.create_canvas(&project, &format!("Document {index:02}"))
                    .unwrap()["canvas"],
                "id",
            ));
        }
        let special = text(
            &api.create_canvas(&project, "작업 100%_ literal & #")
                .unwrap()["canvas"],
            "id",
        );
        create(
            &api,
            &ids[0],
            json!({"id":INFO_ID,"kind":"canvas-info","x":0,"y":0,"width":1,"height":1,"data":{"foreign":{"literal":[1,{"untouched":true}]},"canvasInfo":{"namespace":INFO_NAMESPACE,"status":"active","category":"board","extra":{"kept":true}}}}),
        );
        create(
            &api,
            &ids[1],
            json!({"id":INFO_ID,"kind":"plugin:foreign.meta","x":0,"y":0,"width":1,"height":1,"data":{"canvasInfo":{"namespace":"foreign.canvas.v7","status":"draft"},"opaque":{"nested":[1,2,3]}}}),
        );
        let foreign_before = api
            .request("GET", &format!("/api/canvases/{}", ids[1]), None)
            .unwrap();
        seed_new_document(&api, &ids[3], "design-system").unwrap();
        let mut dashboard = Dashboard::default();
        let ctx = Context::default();
        let profile = temp.path().join("profile");
        dashboard.ensure_scope(&ctx, &api, &profile).unwrap();
        pump(&mut dashboard, &ctx, &api);
        assert_eq!(dashboard.page["total"], 39);
        assert_eq!(dashboard.page["documents"].as_array().unwrap().len(), 36);
        assert!(!dashboard
            .page
            .to_string()
            .contains("Private title must not leak"));
        dashboard.filter.sort = "title".into();
        dashboard.invalidate();
        pump(&mut dashboard, &ctx, &api);
        assert_eq!(dashboard.page["documents"][0]["title"], "Document 00");
        dashboard.filter.offset = 36;
        dashboard.invalidate();
        pump(&mut dashboard, &ctx, &api);
        assert_eq!(dashboard.page["documents"].as_array().unwrap().len(), 3);
        dashboard.filter = Filter {
            search: "100%_ literal & #".into(),
            ..Filter::default()
        };
        dashboard.invalidate();
        pump(&mut dashboard, &ctx, &api);
        assert_eq!(dashboard.page["total"], 1);
        assert_eq!(dashboard.page["documents"][0]["id"], special);
        dashboard.filter = Filter {
            status: "draft".into(),
            category: "design-system".into(),
            ..Filter::default()
        };
        dashboard.invalidate();
        pump(&mut dashboard, &ctx, &api);
        assert_eq!(dashboard.page["total"], 1);
        assert_eq!(dashboard.page["documents"][0]["id"], ids[3]);
        let recent = viewer
            .request_query(
                "GET",
                "/api/dashboard",
                &[("sort", "recent"), ("ids", &format!("{hidden},{}", ids[0]))],
                None,
            )
            .unwrap();
        assert_eq!(recent["total"], 2);
        let restricted = api
            .request_query(
                "GET",
                "/api/dashboard",
                &[("sort", "recent"), ("ids", &format!("{hidden},{}", ids[0]))],
                None,
            )
            .unwrap();
        assert_eq!(restricted["total"], 1);
        assert_eq!(restricted["documents"][0]["id"], ids[0]);
        dashboard.filter = Filter {
            sort: "title".into(),
            ..Filter::default()
        };
        dashboard.invalidate();
        pump(&mut dashboard, &ctx, &api);
        dashboard.selected = BTreeSet::from([ids[0].clone(), ids[1].clone(), ids[2].clone()]);
        dashboard.mutate(&ctx, &api, json!({"status":"archived"}));
        pump(&mut dashboard, &ctx, &api);
        assert_eq!(dashboard.undo.len(), 2);
        assert!(dashboard.notice.contains("1개 실패"));
        let updated = api
            .request("GET", &format!("/api/canvases/{}", ids[0]), None)
            .unwrap();
        assert_eq!(
            updated["objects"][0]["data"]["canvasInfo"]["extra"]["kept"],
            true
        );
        assert_eq!(
            updated["objects"][0]["data"]["foreign"]["literal"],
            json!([1,{"untouched":true}])
        );
        let foreign_after = api
            .request("GET", &format!("/api/canvases/{}", ids[1]), None)
            .unwrap();
        assert_eq!(foreign_before["revision"], foreign_after["revision"]);
        assert_eq!(foreign_before["objects"], foreign_after["objects"]);
        create(
            &editor,
            &ids[2],
            json!({"id":"concurrent-edit","kind":"sticky","x":50,"y":50,"width":100,"height":100,"text":"preserve later edit"}),
        );
        dashboard.undo(&ctx, &api);
        pump(&mut dashboard, &ctx, &api);
        assert!(dashboard.notice.contains("1개 문서 분류 되돌림 · 1개 실패"));
        let preserved = api
            .request("GET", &format!("/api/canvases/{}", ids[2]), None)
            .unwrap();
        assert!(preserved["objects"]
            .as_array()
            .unwrap()
            .iter()
            .any(|o| o["id"] == "concurrent-edit"));
        assert_eq!(
            preserved["objects"]
                .as_array()
                .unwrap()
                .iter()
                .find(|o| o["id"] == INFO_ID)
                .unwrap()["data"]["canvasInfo"]["status"],
            "archived"
        );
        let forbidden = classify(
            &viewer,
            &[(ids[0].clone(), "viewer document".into())],
            &json!({"status":"draft"}),
        );
        assert_eq!(forbidden.success, 0);
        assert_eq!(forbidden.failures.len(), 1);
        let before_rebuild = api
            .request("GET", &format!("/api/canvases/{}", ids[0]), None)
            .unwrap();
        assert_eq!(
            api.request("POST", "/api/dashboard/rebuild", None).unwrap()["documentMutated"],
            false
        );
        let rebuilt = page(&api, &Filter::default(), &BTreeMap::new()).unwrap();
        assert_eq!(rebuilt["total"], 39);
        let after_rebuild = api
            .request("GET", &format!("/api/canvases/{}", ids[0]), None)
            .unwrap();
        assert_eq!(before_rebuild["revision"], after_rebuild["revision"]);
        assert_eq!(before_rebuild["objects"], after_rebuild["objects"]);
        let mut session =
            DocumentSession::open(api.clone(), &ids[0], temp.path().join("cache")).unwrap();
        wait(|| {
            session.poll();
            session.status().connection == wa_client::Connection::Online
        });
        dashboard.mark_visited(&ctx, &api, &profile, &session);
        let file = local_path(&api, &profile).unwrap();
        wait(|| read_local(&file).is_ok_and(|local| local.visits.contains_key(&ids[0])));
        let recent = Filter {
            recent: true,
            ..Filter::default()
        };
        assert_eq!(
            page(&api, &recent, &read_local(&file).unwrap().visits).unwrap()["total"],
            1
        );
        assert_ne!(file, local_path(&viewer, &profile).unwrap());
        let saved = std::fs::read_to_string(&file).unwrap();
        assert!(!saved.contains(&api.auth().unwrap().token));
        let one = BTreeMap::from([(
            "parallel-one".into(),
            Visit {
                visited_at: 1,
                checked_at: 1,
                ..Default::default()
            },
        )]);
        let two = BTreeMap::from([(
            "parallel-two".into(),
            Visit {
                visited_at: 2,
                checked_at: 2,
                ..Default::default()
            },
        )]);
        let p1 = file.clone();
        let p2 = file.clone();
        let a = thread::spawn(move || save_local(&p1, &one, Some(true)));
        let b = thread::spawn(move || save_local(&p2, &two, Some(false)));
        a.join().unwrap().unwrap();
        b.join().unwrap().unwrap();
        let local = read_local(&file).unwrap();
        assert!(
            local.visits.contains_key("parallel-one") && local.visits.contains_key("parallel-two")
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                std::fs::metadata(file.parent().unwrap())
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
        let broken = profile.join("dashboard/foreign.json");
        std::fs::write(&broken, b"{\"version\":9,\"grid\":false,\"visits\":{}}").unwrap();
        let original = std::fs::read(&broken).unwrap();
        assert!(save_local(&broken, &BTreeMap::new(), Some(true)).is_err());
        assert_eq!(std::fs::read(&broken).unwrap(), original);
        dashboard.close();
        assert!(
            dashboard.local.visits.is_empty()
                && dashboard.undo.is_empty()
                && dashboard.selected.is_empty()
        );
        let result = json!({"schema":1,"success":true,"elapsedMs":started.elapsed().as_millis(),"scope":"Rust Dashboard background API/private profile persistence against fresh actual authority and an actual native DocumentSession; pointer/IME excluded","cases":["39-document member-scoped paging","title sorting","literal unicode wildcard search query encoding","draft design-system filter","recent ID ordering with server ACL","multi-document partial CAS classification","foreign namespace and nested metadata preserved","classification undo rejects intervening edit","viewer classification denied","derived index rebuild preserves document state/revision","native session visited hint persists without token","private profile server-user isolation","concurrent visit updates preserve both entries","private 0700/0600 file permissions","unsupported private format preserves original","scope close clears account-specific state"],"panelSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("dashboard.rs"))),"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"secrets":"Credentials excluded"});
        let output = std::env::var_os("WA_NATIVE_DASHBOARD_EVIDENCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                root.join(".analysis/task-runs")
                    .join(format!("rust-dashboard-{}.json", uuid::Uuid::new_v4()))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{result}");
        println!("근거: {}", output.display());
    }
}
