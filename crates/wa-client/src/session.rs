use crate::{
    cache::{Cache, Saved},
    transport::{self, Control, Event},
    ApiClient, Error, Result,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    path::Path,
    sync::mpsc,
    time::{Duration, Instant},
};
use uuid::Uuid;
use wa_core::{Command, Object, Operation};
use yrs::{
    sync::{Awareness, AwarenessUpdate},
    undo::UndoManager,
    updates::{decoder::Decode, encoder::Encode},
    Assoc, Doc, GetString, IndexedSequence, Map, Out, ReadTxn, StickyIndex, Text, TextRef,
    Transact, Update,
};

const LOCAL: &str = "workanything-native-local";
/// A live UndoManager can retain a child whose peer deletes its parent map.
/// Yrs 0.24's own nested-undo fixtures also disable GC. Keep the
/// complete bounded live graph; isolated server/core validation still uses its
/// normal GC policy and the existing 16MiB state limit remains authoritative.
fn live_doc(bytes: &[u8]) -> Result<Doc> {
    if bytes.len() > wa_core::MAX_STATE_BYTES {
        return Err(Error::Message("문서 상태 크기 제한 초과".into()));
    }
    let doc = Doc::with_options(yrs::Options {
        skip_gc: true,
        offset_kind: yrs::OffsetKind::Utf16,
        ..Default::default()
    });
    doc.get_or_insert_map("objects");
    if !bytes.is_empty() {
        doc.transact_mut()
            .apply_update(
                Update::decode_v1(bytes)
                    .map_err(|_| Error::Message("기기 문서 해독 실패".into()))?,
            )
            .map_err(|_| Error::Message("기기 문서 적용 실패".into()))?;
    }
    wa_core::validate(&doc)?;
    Ok(doc)
}
/// Smallest contiguous character-boundary edit, with UTF-16 indices matching
/// the existing Yjs document. Shared by typing and reviewed server CAS commands.
pub fn text_edit_operations(id: &str, before: &str, after: &str) -> Vec<Operation> {
    wa_core::text_edit_operations(id, before, after)
}
const REMOTE: &str = "workanything-native-remote";
const OWN_COMMAND: &str = "workanything-native-own-command";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Connection {
    Connecting,
    Online,
    Offline,
    Denied,
}

#[derive(Clone, Debug)]
pub struct SessionStatus {
    pub connection: Connection,
    pub role: String,
    pub revision: String,
    pub pending: usize,
    pub error: String,
    pub local_stored: bool,
    pub local_error: String,
    pub objects: Vec<Object>,
    pub peers: Vec<Value>,
    pub undo: bool,
    pub redo: bool,
    /// A server receipt confirms storage, distinct from peer application.
    pub storage: Option<Value>,
    pub metadata_generation: u64,
    /// Changes only after local/remote document application, for UI caches.
    pub document_generation: u64,
}
#[derive(Clone, Debug)]
pub struct RemoteTextSelection {
    pub user_id: String,
    pub name: String,
    pub color: String,
    pub anchor: u32,
    pub head: u32,
}
pub struct DocumentSession {
    api: ApiClient,
    canvas_id: String,
    doc: Doc,
    undo: UndoManager<()>,
    cache: Cache,
    background_storage: Option<crate::async_cache::AsyncCache>,
    durable_outbox: Vec<(u64, Value)>,
    storage_submission_error: Option<String>,
    state: SessionStatus,
    tx: tokio::sync::mpsc::UnboundedSender<Control>,
    rx: mpsc::Receiver<Event>,
    waiting: BTreeMap<String, String>,
    pending_commands: BTreeMap<String, Command>,
    command_results: BTreeMap<String, Value>,
    peers: HashMap<String, (Value, Instant)>,
    server_client: String,
    local_presence: Value,
    applied_revision: Option<String>,
    composing: bool,
    inbox: Vec<(Value, u64)>,
    inbox_bytes: usize,
    manual_offline: bool,
    permission_version: u64,
    awareness: Awareness,
    last_presence: Instant,
    server_state: Vec<u8>,
    recovery_notice: String,
    retained_blocked: bool,
    retained_pending: Option<Vec<u8>>,
    retained_preserved: bool,
}
impl DocumentSession {
    #[cfg(test)]
    pub(crate) fn test_receive(&mut self, value: Value) -> Result<()> {
        self.receive(value)
    }
    #[cfg(test)]
    pub(crate) fn test_composition_sync_then_role(&mut self) {
        self.set_composing(true);
        self.inbox.push((json!({"type":"sync","state":STANDARD.encode(self.export_state()),"role":"editor","revision":"r2","clientId":"self"}), self.permission_version));
        self.receive(json!({"type":"role","role":"viewer"}))
            .unwrap();
        self.set_composing(false);
    }
    pub fn open(
        api: ApiClient,
        canvas_id: impl Into<String>,
        cache_root: impl AsRef<Path>,
    ) -> Result<Self> {
        Self::open_with_online(api, canvas_id, cache_root, true)
    }
    /// Recover a cached document without starting even a transient connection.
    pub fn open_offline(
        api: ApiClient,
        canvas_id: impl Into<String>,
        cache_root: impl AsRef<Path>,
    ) -> Result<Self> {
        Self::open_with_online(api, canvas_id, cache_root, false)
    }
    fn open_with_online(
        api: ApiClient,
        canvas_id: impl Into<String>,
        cache_root: impl AsRef<Path>,
        online: bool,
    ) -> Result<Self> {
        let canvas_id = canvas_id.into();
        let auth = api
            .auth()
            .ok_or_else(|| Error::Message("로그인이 필요합니다".into()))?;
        let (cache, saved) = Cache::open(
            cache_root.as_ref(),
            api.endpoint(),
            &auth.user.id,
            &canvas_id,
        )?;
        let (doc, role, revision, pending, pending_commands, server_state) =
            if let Some(saved) = saved {
                let bytes = decode(&saved.state)?;
                let doc = live_doc(&bytes)?;
                wa_core::validate(&doc)?;
                let server_state = if saved.server_state.is_empty() {
                    Vec::new()
                } else {
                    let state = decode(&saved.server_state)?;
                    wa_core::validate(&wa_core::load(&state)?)?;
                    state
                };
                (
                    doc,
                    saved.role,
                    saved.revision,
                    saved.pending,
                    saved
                        .commands
                        .into_iter()
                        .map(|command| (command.idempotency_key.clone(), command))
                        .collect(),
                    server_state,
                )
            } else {
                (
                    live_doc(&[])?,
                    "none".into(),
                    String::new(),
                    0,
                    BTreeMap::new(),
                    Vec::new(),
                )
            };
        let root = doc.get_or_insert_map("objects");
        let mut undo = UndoManager::new(&doc, &root);
        undo.include_origin(LOCAL);
        undo.include_origin(OWN_COMMAND);
        let objects = wa_core::objects(&doc)?;
        let awareness = Awareness::new(doc.clone());
        awareness
            .set_local_state(
                json!({"user":{"name":auth.user.name,"color":"#2559d6","colorLight":"#2559d630"}}),
            )
            .map_err(|error| Error::Message(error.to_string()))?;
        let (tx, rx) = transport::spawn(api.socket_url(&canvas_id)?, auth.token.clone(), online);
        Ok(Self {
            api,
            canvas_id,
            doc,
            undo,
            cache,
            background_storage: None,
            durable_outbox: Vec::new(),
            storage_submission_error: None,
            state: SessionStatus {
                connection: if online {
                    Connection::Connecting
                } else {
                    Connection::Offline
                },
                role,
                revision,
                pending,
                error: String::new(),
                local_stored: true,
                local_error: String::new(),
                objects,
                peers: Vec::new(),
                undo: false,
                redo: false,
                storage: None,
                metadata_generation: 0,
                document_generation: 0,
            },
            tx,
            rx,
            waiting: BTreeMap::new(),
            pending_commands,
            command_results: BTreeMap::new(),
            peers: HashMap::new(),
            server_client: String::new(),
            local_presence: json!({}),
            applied_revision: None,
            composing: false,
            inbox: Vec::new(),
            inbox_bytes: 0,
            manual_offline: !online,
            permission_version: 0,
            awareness,
            last_presence: Instant::now(),
            server_state,
            recovery_notice: String::new(),
            retained_blocked: false,
            retained_pending: None,
            retained_preserved: true,
        })
    }
    pub fn status(&self) -> &SessionStatus {
        &self.state
    }
    /// Native frontends keep serialization and durable disk IO off their event
    /// thread. Headless callers retain the synchronous default and flush barrier.
    pub fn enable_background_storage(
        &mut self,
        wake: std::sync::Arc<dyn Fn() + Send + Sync>,
    ) -> Result<()> {
        if self.background_storage.is_none() {
            self.background_storage = Some(crate::async_cache::AsyncCache::new(
                self.cache.reader()?,
                &self.doc,
                wake,
            ));
        }
        Ok(())
    }
    pub fn wait_for_local_storage(&mut self) -> Result<()> {
        if let Some(worker) = &mut self.background_storage {
            worker.wait()?;
        }
        self.poll_storage();
        Ok(())
    }
    fn send_durable(&mut self, value: Value) {
        if let Some(worker) = &self.background_storage {
            self.durable_outbox.push((worker.generation, value));
            self.poll_storage();
        } else {
            self.send(value);
        }
    }
    fn poll_storage(&mut self) -> bool {
        let Some(worker) = &mut self.background_storage else {
            return false;
        };
        let changed = worker.poll();
        let completed = worker.completed;
        self.state.local_stored = completed == worker.generation
            && worker.error.is_none()
            && self.storage_submission_error.is_none();
        self.state.local_error = self
            .storage_submission_error
            .clone()
            .or_else(|| worker.error.clone())
            .unwrap_or_default();
        if self.state.connection == Connection::Online && self.editable() {
            let mut pending = Vec::new();
            for (generation, value) in std::mem::take(&mut self.durable_outbox) {
                if generation <= completed {
                    self.send(value);
                } else {
                    pending.push((generation, value));
                }
            }
            self.durable_outbox = pending;
        }
        changed
    }
    pub fn api(&self) -> &ApiClient {
        &self.api
    }
    pub fn canvas_id(&self) -> &str {
        &self.canvas_id
    }
    pub fn recovery_notice(&self) -> &str {
        &self.recovery_notice
    }
    pub fn recovery_reader(&self) -> Result<crate::RecoveryReader> {
        Ok(crate::RecoveryReader {
            cache: self.cache.reader()?,
        })
    }
    pub fn has_retained_recovery(&self) -> bool {
        self.retained_pending.is_some()
    }
    pub fn retry_retained_recovery(&mut self) -> Result<()> {
        let bytes = self
            .retained_pending
            .clone()
            .ok_or_else(|| Error::Message("다시 저장할 보존 원문이 없습니다".into()))?;
        self.cache.save_overflow(&bytes)?;
        if bytes.len() <= wa_core::MAX_STATE_BYTES {
            let doc = wa_core::load(&bytes)?;
            wa_core::validate(&doc)?;
            let ids = wa_core::objects(&doc)?
                .into_iter()
                .map(|object| object.id)
                .collect();
            self.cache.save_recovery(
                &bytes,
                &self.server_state,
                &self.state.revision,
                "명시 공동 의견 초기화 전 게시하지 못한 의도의 원문",
                ids,
            )?;
            self.retained_preserved = true;
            self.retained_blocked = false;
            self.state.local_stored = true;
            self.state.local_error.clear();
            self.recovery_notice="게시 의도 원문을 기기에 보존했습니다. 공동 의견을 명시적으로 준비한 뒤 다시 게시하세요".into();
            return Ok(());
        }
        let _ = self.preserve_retained_limit(&bytes);
        Ok(())
    }
    pub fn export_retained_recovery(&mut self, path: &Path) -> Result<()> {
        use std::io::Write;
        let bytes = self
            .retained_pending
            .as_ref()
            .ok_or_else(|| Error::Message("내보낼 보존 원문이 없습니다".into()))?;
        let parent = path
            .parent()
            .ok_or_else(|| Error::Message("저장 경로를 확인하세요".into()))?;
        let mut file = tempfile::NamedTempFile::new_in(parent)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.as_file()
                .set_permissions(std::fs::Permissions::from_mode(0o600))?;
        }
        file.write_all(bytes)?;
        file.as_file().sync_all()?;
        file.persist(path).map_err(|error| error.error)?;
        #[cfg(unix)]
        std::fs::File::open(parent)?.sync_all()?;
        self.retained_preserved = true;
        self.state.local_stored = true;
        Ok(())
    }
    pub fn recovery_summaries(&self) -> Result<Vec<crate::RecoverySummary>> {
        self.cache.recovery_summaries()
    }
    pub fn recovery_snapshot(&self, id: &str) -> Result<crate::RecoverySnapshot> {
        self.cache.read_recovery(id)?.snapshot()
    }
    /// Explicitly leave a rejected local merge behind. Its original remains in
    /// private recovery storage; this never restores or resurrects server data.
    pub fn use_server_recovery(&mut self, id: &str) -> Result<()> {
        if self.retained_pending.is_some() && !self.retained_preserved {
            return Err(Error::Message(
                "복구 파일 저장이 실패했습니다. 보존 원문을 먼저 내보낸 뒤 서버 상태를 선택하세요"
                    .into(),
            ));
        }
        let snapshot = self.recovery_snapshot(id)?;
        if !self.retained_blocked
            && self.state.pending > self.pending_commands.len()
            && self.export_state() != snapshot.local_state
        {
            self.cache.save_recovery(
                &self.export_state(),
                &snapshot.server_state,
                &snapshot.summary.revision,
                "서버 상태 선택 전 현재 미전송 원문 추가 보존",
                self.state
                    .objects
                    .iter()
                    .map(|object| object.id.clone())
                    .collect(),
            )?;
        }
        let doc = live_doc(&snapshot.server_state)?;
        wa_core::validate(&doc)?;
        let root = doc.get_or_insert_map("objects");
        let mut undo = UndoManager::new(&doc, &root);
        undo.include_origin(LOCAL);
        undo.include_origin(OWN_COMMAND);
        let awareness = Awareness::new(doc.clone());
        if let Some(auth) = self.api.auth() {
            awareness.set_local_state(json!({"user":{"name":auth.user.name,"color":"#2559d6","colorLight":"#2559d630"}})).map_err(|error|Error::Message(error.to_string()))?;
        }
        self.doc = doc;
        self.retained_blocked = false;
        self.retained_pending = None;
        self.retained_preserved = true;
        self.undo = undo;
        self.awareness = awareness;
        self.server_state = snapshot.server_state;
        self.waiting.clear();
        let commands: Vec<_> = self.pending_commands.keys().cloned().collect();
        for id in commands {
            self.finish_command(&id,json!({"ok":false,"code":"LOCAL_RECOVERY_SELECTED","message":"사용자가 확인된 서버 상태를 선택했습니다"}));
        }
        self.state.pending = 0;
        self.state.revision = snapshot.summary.revision;
        self.applied_revision = None;
        self.inbox.clear();
        self.inbox_bytes = 0;
        self.composing = false;
        self.local_presence = json!({});
        self.refresh()?;
        self.flush()?;
        self.retry();
        self.recovery_notice =
            "기기 복구 원문을 보존하고 확인된 서버 상태로 다시 연결합니다".into();
        Ok(())
    }
    pub fn editable(&self) -> bool {
        !self.retained_blocked
            && self.state.connection != Connection::Denied
            && matches!(self.state.role.as_str(), "admin" | "editor")
    }
    pub fn export_state(&self) -> Vec<u8> {
        wa_core::state(&self.doc)
    }
    pub fn export_objects(&self) -> Result<String> {
        Ok(serde_json::to_string_pretty(&self.state.objects)?)
    }
    pub fn flush(&mut self) -> Result<()> {
        self.state.local_stored = false;
        if let Some(worker) = &mut self.background_storage {
            let result = worker.submit(
                &self.doc,
                crate::async_cache::Metadata {
                    role: self.state.role.clone(),
                    revision: self.state.revision.clone(),
                    pending: self.state.pending,
                    commands: self.pending_commands.values().cloned().collect(),
                    server_state: self.server_state.clone(),
                },
            );
            self.storage_submission_error = result.as_ref().err().map(ToString::to_string);
            self.state.local_error = self.storage_submission_error.clone().unwrap_or_default();
            return result;
        }
        let bytes = self.export_state();
        if bytes.len() > wa_core::MAX_STATE_BYTES {
            return self.preserve_retained_limit(&bytes);
        }
        let saved = Saved {
            version: 1,
            state: STANDARD.encode(bytes),
            role: self.state.role.clone(),
            revision: self.state.revision.clone(),
            pending: self.state.pending,
            commands: self.pending_commands.values().cloned().collect(),
            server_state: STANDARD.encode(&self.server_state),
        };
        match self.cache.save(&saved) {
            Ok(()) => {
                self.state.local_stored = !self.retained_blocked || self.retained_preserved;
                if !self.retained_blocked {
                    self.state.local_error.clear();
                }
                Ok(())
            }
            Err(error) => {
                self.state.local_error = error.to_string();
                Err(error)
            }
        }
    }
    fn preserve_retained_limit(&mut self, bytes: &[u8]) -> Result<()> {
        self.retained_blocked = true;
        let already_preserved =
            self.retained_pending.as_deref() == Some(bytes) && self.retained_preserved;
        self.retained_pending = Some(bytes.to_vec());
        self.manual_offline = true;
        self.state.connection = Connection::Offline;
        let _ = self.tx.send(Control::Online(false));
        let preserved = match self.cache.save_overflow(bytes) {
            Ok(path) => {
                self.retained_preserved = true;
                format!("새 변경 원문을 {} 에 보존했습니다", path.display())
            }
            Err(error) => {
                self.retained_preserved = already_preserved;
                self.state.local_stored = already_preserved;
                format!("복구 파일 저장 실패: {error}. 메모리 변경과 이전 저장 파일을 유지합니다. 앱을 닫기 전에 원문을 내보내세요")
            }
        };
        // A compact read-only comparison uses the server/core GC policy. It is
        // never substituted for the live doc or silently sent to the server.
        let compact = wa_core::new_doc();
        compact.get_or_insert_map("objects");
        let archived = (|| -> Result<()> {
            compact
                .transact_mut()
                .apply_update(
                    Update::decode_v1(bytes)
                        .map_err(|_| Error::Message("복구 해독 오류".into()))?,
                )
                .map_err(|_| Error::Message("복구 적용 오류".into()))?;
            wa_core::validate(&compact)?;
            let state = wa_core::state(&compact);
            let ids = wa_core::objects(&compact)?
                .into_iter()
                .map(|object| object.id)
                .collect();
            self.cache.save_recovery(
                &state,
                &self.server_state,
                &self.state.revision,
                "개인 undo 보존 상태 16MiB 한도로 게시하지 못한 변경의 읽기 전용 비교",
                ids,
            )?;
            Ok(())
        })();
        let guide = if archived.is_ok() {
            "복구 기록에서 변경을 확인하고, 서버 상태를 명시적으로 선택한 뒤 필요한 내용을 새 ID로 복구하세요"
        } else {
            "복구 비교를 열지 못했습니다. 보존한 원문과 이전 저장 파일을 유지하고 원문을 내보내세요"
        };
        self.state.local_error =
            format!("개인 undo 보존 상태가 16MiB 한도를 넘었습니다. {preserved}. {guide}");
        self.recovery_notice = self.state.local_error.clone();
        Err(Error::Message(self.state.local_error.clone()))
    }
    fn ensure_retained_update(&mut self, update: &[u8]) -> Result<()> {
        let state = self.export_state();
        if state
            .len()
            .saturating_add(update.len())
            .saturating_add(1024)
            <= wa_core::MAX_STATE_BYTES
        {
            return Ok(());
        }
        let candidate = live_doc(&state)?;
        candidate
            .transact_mut()
            .apply_update(
                Update::decode_v1(update).map_err(|_| Error::Message("변경 해독 오류".into()))?,
            )
            .map_err(|_| Error::Message("변경 적용 오류".into()))?;
        let state = wa_core::state(&candidate);
        if state.len() > wa_core::MAX_STATE_BYTES {
            return self.preserve_retained_limit(&state);
        }
        Ok(())
    }
    fn refresh(&mut self) -> Result<()> {
        self.state.objects = wa_core::objects(&self.doc)?;
        self.state.undo = self.undo.can_undo();
        self.state.redo = self.undo.can_redo();
        self.state.document_generation = self.state.document_generation.wrapping_add(1);
        Ok(())
    }
    fn send(&self, value: Value) {
        let _ = self.tx.send(Control::Send(value));
    }
    fn queue(&mut self, update: Vec<u8>) -> Result<()> {
        if update.len() <= 2 {
            return Ok(());
        }
        let id = Uuid::new_v4().to_string();
        let encoded = STANDARD.encode(update);
        self.waiting.insert(id.clone(), encoded.clone());
        self.state.pending = self.waiting.len() + self.pending_commands.len();
        self.refresh()?;
        // Keep unsent state safe before any server transmission.
        self.flush()?;
        if self.state.connection == Connection::Online && self.editable() {
            self.send_durable(json!({"type":"update","update":encoded,"idempotencyKey":id}));
        }
        Ok(())
    }
    fn require_review_initialization(&mut self, operations: &[Operation]) -> Result<()> {
        let ids: std::collections::BTreeSet<_> = operations
            .iter()
            .filter_map(|operation| match operation {
                Operation::Patch { id, changes } => changes
                    .get("data")
                    .filter(|data| wa_core::official_review(data).is_some())
                    .map(|_| id),
                Operation::Migrate { id, data, .. } if wa_core::official_review(data).is_some() => {
                    Some(id)
                }
                _ => None,
            })
            .filter(|id| {
                self.state
                    .objects
                    .iter()
                    .find(|object| object.id.as_str() == id.as_str())
                    .is_some_and(|object| object.data.get("review").is_none())
            })
            .cloned()
            .collect();
        if ids.is_empty() {
            return Ok(());
        }
        let initialization = Command {
            protocol_version: wa_core::PROTOCOL_VERSION,
            schema_version: wa_core::SCHEMA_VERSION,
            idempotency_key: Uuid::new_v4().to_string(),
            expected_revision: Some(self.state.revision.clone()),
            operations: ids
                .iter()
                .map(|id| Operation::InitializeReview { id: id.clone() })
                .collect(),
        };
        let prepared = wa_core::command(&self.export_state(), &initialization)?.0;
        let proposed = wa_core::command(
            &prepared,
            &Command {
                operations: operations.to_vec(),
                expected_revision: None,
                ..initialization
            },
        )?
        .0;
        let notice="이전 문서의 공동 의견은 온라인에서 명시적으로 준비해야 합니다. 게시 의도 원문을 기기 복구 기록에 보존했으며 공유 문서는 변경하지 않았습니다";
        if let Err(error) = self.cache.save_recovery(
            &proposed,
            &self.server_state,
            &self.state.revision,
            "명시 공동 의견 초기화 전 게시하지 못한 의도의 원문",
            ids.into_iter().collect(),
        ) {
            self.retained_pending = Some(proposed);
            self.retained_preserved = false;
            self.retained_blocked = true;
            self.state.local_stored = false;
            self.state.local_error=format!("공동 의견 원문 저장 실패: {error}. 메모리 변경과 이전 저장을 유지합니다. 원문을 내보내거나 저장을 재시도하세요");
            self.recovery_notice = self.state.local_error.clone();
            return Err(Error::Message(self.state.local_error.clone()));
        }
        self.recovery_notice = notice.into();
        Err(Error::Message(notice.into()))
    }
    pub fn execute(&mut self, operations: Vec<Operation>) -> Result<()> {
        if !self.editable() {
            return Err(Error::Message("문서 편집 권한이 없습니다".into()));
        }
        self.require_review_initialization(&operations)?;
        let command = Command {
            protocol_version: wa_core::PROTOCOL_VERSION,
            schema_version: wa_core::SCHEMA_VERSION,
            idempotency_key: Uuid::new_v4().to_string(),
            expected_revision: None,
            operations,
        };
        let (_, update, _) = wa_core::command(&self.export_state(), &command)?;
        self.ensure_retained_update(&update)?;
        self.undo.reset();
        self.doc
            .transact_mut_with(LOCAL)
            .apply_update(
                Update::decode_v1(&update).map_err(|_| Error::Message("변경 해독 실패".into()))?,
            )
            .map_err(|_| Error::Message("변경 적용 실패".into()))?;
        self.undo.reset();
        self.queue(update)
    }
    /// Validate a large import in isolated common-core batches, then publish one
    /// CRDT delta, one local undo item, and one atomic server update.
    pub fn import_objects(&mut self, objects: Vec<Object>) -> Result<()> {
        if !self.editable() {
            return Err(Error::Message("문서 편집 권한이 없습니다".into()));
        }
        if objects.is_empty() {
            return Ok(());
        }
        if self.state.objects.len() + objects.len() > 5000 {
            return Err(Error::Message("오브젝트는 합계최대5000개입니다".into()));
        }
        let before = wa_core::vector(&self.doc);
        let mut state = self.export_state();
        for chunk in objects.chunks(1000) {
            let command = Command {
                protocol_version: wa_core::PROTOCOL_VERSION,
                schema_version: wa_core::SCHEMA_VERSION,
                idempotency_key: Uuid::new_v4().to_string(),
                expected_revision: None,
                operations: chunk
                    .iter()
                    .cloned()
                    .map(|object| Operation::Create { object })
                    .collect(),
            };
            state = wa_core::command(&state, &command)?.0;
        }
        let candidate = wa_core::load(&state)?;
        wa_core::validate(&candidate)?;
        let update = wa_core::diff(&candidate, &before);
        self.ensure_retained_update(&update)?;
        self.undo.reset();
        self.doc
            .transact_mut_with(LOCAL)
            .apply_update(
                Update::decode_v1(&update)
                    .map_err(|_| Error::Message("가져오기 CRDT 해독 실패".into()))?,
            )
            .map_err(|_| Error::Message("가져오기 CRDT 적용 실패".into()))?;
        self.undo.reset();
        self.queue(update)
    }
    /// Queue an atomic server CAS command without blocking the egui thread or
    /// optimistically applying an unapproved revision. Wait for command_result.
    pub fn execute_at_revision(
        &mut self,
        operations: Vec<Operation>,
        expected: impl AsRef<str>,
    ) -> Result<String> {
        if !self.editable() {
            return Err(Error::Message("문서 편집 권한이 없습니다".into()));
        }
        self.require_review_initialization(&operations)?;
        if self.state.connection != Connection::Online || self.state.pending != 0 || self.composing
        {
            return Err(Error::Message(
                "검토한 명령은 온라인·저장 완료·조합 종료 상태에서 실행하세요".into(),
            ));
        }
        if expected.as_ref() != self.state.revision {
            return Err(Error::Message(
                "문서가 변경되었습니다. 다시 조회하고 변경 의도를 확인하세요".into(),
            ));
        }
        let command = Command {
            protocol_version: wa_core::PROTOCOL_VERSION,
            schema_version: wa_core::SCHEMA_VERSION,
            idempotency_key: Uuid::new_v4().to_string(),
            expected_revision: Some(expected.as_ref().into()),
            operations,
        };
        if command
            .operations
            .iter()
            .any(|operation| matches!(operation, Operation::Restore { .. }))
        {
            let [Operation::Restore {
                source_revision,
                reason,
                confirm,
            }] = command.operations.as_slice()
            else {
                return Err(Error::Message(
                    "이력 복원은 다른 변경과 묶을 수 없습니다".into(),
                ));
            };
            if self.state.role != "admin"
                || !*confirm
                || source_revision.is_empty()
                || source_revision.len() > 128
                || reason.trim().is_empty()
                || reason.len() > 1000
            {
                return Err(Error::Message(
                    "이력 복원은 관리자·원본 revision·이유·명시 확인이 필요합니다".into(),
                ));
            }
            // The trusted historical state is resolved and validated only by
            // the existing server restore_target path, never by client JSON.
        } else {
            wa_core::command(&self.export_state(), &command)?;
        }
        let id = command.idempotency_key.clone();
        self.pending_commands.insert(id.clone(), command.clone());
        self.state.pending = self.waiting.len() + self.pending_commands.len();
        self.flush()?;
        self.send_durable(json!({"type":"command","command":command}));
        Ok(id)
    }
    pub fn command_result(&self, request_id: &str) -> Option<&Value> {
        self.command_results.get(request_id)
    }
    fn finish_command(&mut self, request_id: &str, result: Value) {
        if self.pending_commands.remove(request_id).is_some() {
            if self.command_results.len() >= 128 {
                self.command_results.pop_first();
            }
            self.command_results.insert(request_id.into(), result);
            self.state.pending = self.waiting.len() + self.pending_commands.len();
        }
    }
    /// Convert a native editor's current content into a minimal Unicode-safe
    /// splice. Indices are UTF-16 to match both existing Yjs and `wa-core`.
    pub fn edit_text(&mut self, id: &str, text: &str) -> Result<()> {
        let old = self
            .state
            .objects
            .iter()
            .find(|item| item.id == id)
            .ok_or_else(|| Error::Message("오브젝트를 찾을 수 없습니다".into()))?
            .text
            .clone();
        let operations = text_edit_operations(id, &old, text);
        if operations.is_empty() {
            Ok(())
        } else {
            self.execute(operations)
        }
    }
    pub fn undo(&mut self) -> Result<()> {
        if !self.editable() {
            return Err(Error::Message("문서 편집 권한이 없습니다".into()));
        }
        let vector = wa_core::vector(&self.doc);
        self.undo.undo_blocking();
        self.queue(wa_core::diff(&self.doc, &vector))
    }
    pub fn redo(&mut self) -> Result<()> {
        if !self.editable() {
            return Err(Error::Message("문서 편집 권한이 없습니다".into()));
        }
        let vector = wa_core::vector(&self.doc);
        self.undo.redo_blocking();
        self.queue(wa_core::diff(&self.doc, &vector))
    }
    pub fn presence(&mut self, patch: Value) {
        if let (Some(local), Some(patch)) = (self.local_presence.as_object_mut(), patch.as_object())
        {
            for (key, value) in patch {
                if !["type", "userId", "clientId", "canvasId", "name"].contains(&key.as_str()) {
                    local.insert(key.clone(), value.clone());
                }
            }
        }
        if self.state.connection == Connection::Online {
            let mut value = self.local_presence.clone();
            value["type"] = json!("presence");
            // Refresh the standard Y-protocols awareness clock, including native
            // relative text selections understood by existing CodeMirror clients.
            if let Some(state) = self.awareness.local_state::<Value>() {
                let _ = self.awareness.set_local_state(state);
            }
            if let Ok(update) = self.awareness.update_with_clients([self.doc.client_id()]) {
                value["awareness"] = json!(STANDARD.encode(update.encode_v1()));
            }
            if value.to_string().len() <= 16_384 {
                self.send(value);
            }
            self.last_presence = Instant::now();
        }
    }
    fn text_ref(&self, id: &str) -> Option<TextRef> {
        let root = self.doc.get_or_insert_map("objects");
        let txn = self.doc.transact();
        let Out::YMap(item) = root.get(&txn, id)? else {
            return None;
        };
        match item.get(&txn, "text") {
            Some(Out::YText(body)) => Some(body),
            _ => None,
        }
    }
    /// Yjs-compatible relative cursor/selection; offsets are UTF-16, never bytes.
    pub fn text_selection(&mut self, id: &str, anchor: u32, head: u32) -> Result<()> {
        let body = self
            .text_ref(id)
            .ok_or_else(|| Error::Message("본문 오브젝트를 찾을 수 없습니다".into()))?;
        let mut txn = self.doc.transact_mut_with(REMOTE);
        let content = body.get_string(&txn);
        let valid = |index| {
            let mut offset = 0;
            for ch in content.chars() {
                if offset == index {
                    return true;
                }
                offset += ch.len_utf16() as u32;
            }
            offset == index
        };
        if !valid(anchor) || !valid(head) {
            return Err(Error::Message("UTF-16 선택 경계 오류".into()));
        }
        let length = content.encode_utf16().count() as u32;
        // Yrs 0.24 returns None for After at the empty/end boundary. Yjs uses
        // the nested type itself for that valid relative position.
        let mut position = |index| {
            body.sticky_index(&mut txn, index, Assoc::After)
                .or_else(|| {
                    (index == length).then(|| StickyIndex::from_type(&txn, &body, Assoc::After))
                })
        };
        let anchor = position(anchor).ok_or_else(|| Error::Message("선택 anchor 오류".into()))?;
        let head = position(head).ok_or_else(|| Error::Message("선택 head 오류".into()))?;
        drop(txn);
        let mut state = self
            .awareness
            .local_state::<Value>()
            .unwrap_or_else(|| json!({}));
        let wire_position = |position: StickyIndex| -> Result<Value> {
            let mut value = serde_json::to_value(position)?;
            // CodeMirror passes this JSON directly to Yjs's absolute resolver,
            // which distinguishes null from undefined for unused scope fields.
            for key in ["item", "type", "tname"] {
                value
                    .as_object_mut()
                    .unwrap()
                    .entry(key)
                    .or_insert(Value::Null);
            }
            Ok(value)
        };
        state["cursor"] = json!({"anchor":wire_position(anchor)?,"head":wire_position(head)?});
        self.awareness
            .set_local_state(state)
            .map_err(|error| Error::Message(error.to_string()))?;
        self.presence(json!({"editing":id}));
        Ok(())
    }
    pub fn clear_text_selection(&mut self) {
        let mut state = self
            .awareness
            .local_state::<Value>()
            .unwrap_or_else(|| json!({}));
        state["cursor"] = Value::Null;
        let _ = self.awareness.set_local_state(state);
        self.presence(json!({"editing":null}));
    }
    /// Current own caret after every CRDT splice, including UTF-16 end anchors.
    pub fn local_text_selection(&self, id: &str) -> Option<(u32, u32)> {
        let body = self.text_ref(id)?;
        let state = self.awareness.local_state::<Value>()?;
        selection_offsets(&self.doc, &body, &state["cursor"])
    }
    /// Resolve peer relative positions against the latest CRDT, so inserting in
    /// front of a remote cursor moves it with its referenced text automatically.
    pub fn remote_text_selections(&self, id: &str) -> Vec<RemoteTextSelection> {
        let Some(body) = self.text_ref(id) else {
            return Vec::new();
        };
        self.state
            .peers
            .iter()
            .filter_map(|peer| {
                let cursor = &peer["awarenessState"]["cursor"];
                let (anchor, head) = selection_offsets(&self.doc, &body, cursor)?;
                Some(RemoteTextSelection {
                    user_id: peer["userId"].as_str().unwrap_or_default().into(),
                    name: peer["name"].as_str().unwrap_or_default().into(),
                    color: peer["awarenessState"]["user"]["color"]
                        .as_str()
                        .unwrap_or("#2559d6")
                        .into(),
                    anchor,
                    head,
                })
            })
            .collect()
    }
    /// Call after egui has displayed the corresponding snapshot. Applying a
    /// transport frame alone must not claim a rendered peer observation.
    pub fn mark_presented(&mut self) {
        if self.composing || self.state.connection != Connection::Online {
            return;
        }
        if let Some(revision) = self.applied_revision.take() {
            self.presence(json!({"appliedRevision":revision}));
        }
    }
    /// Native IME composition keeps its text stable until commit. Permission
    /// events bypass this queue; the queue is bounded and reconnects if full.
    pub fn set_composing(&mut self, composing: bool) {
        self.composing = composing;
        if !composing {
            let inbox = std::mem::take(&mut self.inbox);
            self.inbox_bytes = 0;
            for (mut value, version) in inbox {
                if self.state.connection == Connection::Denied {
                    break;
                }
                if value["type"] == "sync" && version != self.permission_version {
                    value["role"] = json!(self.state.role);
                }
                if let Err(error) = self.receive(value) {
                    self.state.error = error.to_string();
                }
            }
            if !self.manual_offline && self.state.connection == Connection::Offline {
                self.retry();
            }
        }
    }
    pub fn set_online(&mut self, online: bool) {
        self.manual_offline = !online;
        if self.state.connection == Connection::Denied {
            return;
        }
        self.state.connection = if online {
            Connection::Connecting
        } else {
            Connection::Offline
        };
        let _ = self.tx.send(Control::Online(online));
    }
    pub fn retry(&mut self) {
        self.manual_offline = false;
        self.state.connection = Connection::Connecting;
        self.state.error.clear();
        let _ = self.tx.send(Control::Retry);
    }
    pub fn poll(&mut self) -> bool {
        let mut changed = self.poll_storage();
        while let Ok(event) = self.rx.try_recv() {
            changed = true;
            match event {
                Event::Connecting
                    if !self.manual_offline && self.state.connection != Connection::Denied =>
                {
                    self.state.connection = Connection::Connecting
                }
                Event::Offline if self.state.connection != Connection::Denied => {
                    self.state.connection = Connection::Offline
                }
                Event::ConnectionError(error)
                    if !self.manual_offline && self.state.connection != Connection::Denied =>
                {
                    self.state.error = error;
                }
                Event::Message(value) => {
                    if self.state.connection == Connection::Denied {
                        continue;
                    }
                    if self.composing
                        && matches!(
                            value["type"].as_str(),
                            Some("sync" | "update" | "ack" | "presence")
                        )
                    {
                        self.inbox_bytes += value.to_string().len();
                        if self.inbox.len() >= 512 || self.inbox_bytes > 8 * 1024 * 1024 {
                            self.inbox.clear();
                            self.inbox_bytes = 0;
                            let _ = self.tx.send(Control::Online(false));
                            self.state.connection = Connection::Offline;
                            self.state.error = "조합 중 원격 변경 대기 한도에 도달했습니다. 입력 완료 후 다시 연결합니다".into();
                        } else {
                            self.inbox.push((value, self.permission_version));
                        }
                    } else if let Err(error) = self.receive(value) {
                        self.state.error = error.to_string();
                    }
                }
                _ => {}
            }
        }
        let before = self.peers.len();
        self.peers
            .retain(|_, (_, seen)| seen.elapsed() < Duration::from_secs(45));
        if before != self.peers.len() {
            self.refresh_peers();
            changed = true;
        }
        if self.state.connection == Connection::Online
            && self.last_presence.elapsed() >= Duration::from_secs(15)
        {
            self.presence(json!({}));
        }
        changed
    }
    fn refresh_peers(&mut self) {
        self.state.peers = self
            .peers
            .values()
            .map(|(value, _)| value.clone())
            .collect();
    }
    fn apply_remote(
        &mut self,
        bytes: &[u8],
        own: bool,
        revision: &str,
        reconnect: bool,
    ) -> Result<()> {
        // Validate on an isolated candidate before modifying the visible doc.
        let local = self.export_state();
        let candidate = wa_core::merge(&local, bytes);
        if self.state.pending > self.pending_commands.len() {
            let affected = match &candidate {
                Ok((merged, objects)) => {
                    let merged = wa_core::load(merged)?;
                    let before = self.doc.get_or_insert_map("objects");
                    let after = merged.get_or_insert_map("objects");
                    let before_tx = self.doc.transact();
                    let after_tx = merged.transact();
                    self.state
                        .objects
                        .iter()
                        .filter(|object| {
                            let next = objects.iter().find(|next| next.id == object.id);
                            let replaced = match (
                                before.get(&before_tx, object.id.as_str()),
                                after.get(&after_tx, object.id.as_str()),
                            ) {
                                (Some(Out::YMap(before)), Some(Out::YMap(after))) => {
                                    before.as_ref().id() != after.as_ref().id()
                                }
                                _ => true,
                            };
                            next.is_none_or(|next| {
                                next.kind != object.kind
                                    || next.content_version != object.content_version
                                    || replaced
                                    || (reconnect
                                        && serde_json::to_value(next).ok()
                                            != serde_json::to_value(object).ok())
                            })
                        })
                        .map(|object| object.id.clone())
                        .collect::<Vec<_>>()
                }
                Err(_) => self
                    .state
                    .objects
                    .iter()
                    .map(|object| object.id.clone())
                    .collect(),
            };
            if !affected.is_empty() {
                let reason = if candidate.is_err() {
                    "공통 검증을 통과하지 못한 오프라인 병합 원문"
                } else if reconnect {
                    "재접속 전 오프라인 원문과 확인된 서버 상태"
                } else {
                    "동시 삭제·종류 또는 CRDT 오브젝트 교체 전 미전송 원문"
                };
                self.cache
                    .save_recovery(&local, &self.server_state, revision, reason, affected)?;
                self.recovery_notice="오프라인 원문을 기기 복구 기록에 보존했습니다. 서버 삭제·종류 변경은 자동으로 되돌리지 않습니다".into();
            }
        }
        candidate?;
        self.ensure_retained_update(bytes)?;
        if own {
            self.undo.reset();
        }
        self.doc
            .transact_mut_with(if own { OWN_COMMAND } else { REMOTE })
            .apply_update(
                Update::decode_v1(bytes)
                    .map_err(|_| Error::Message("서버 CRDT 해독 실패".into()))?,
            )
            .map_err(|_| Error::Message("서버 CRDT 적용 실패".into()))?;
        if own {
            self.undo.reset();
        }
        self.refresh()?;
        Ok(())
    }
    fn receive(&mut self, value: Value) -> Result<()> {
        match value["type"].as_str() {
            Some("sync") => {
                let bytes = decode(
                    value["state"]
                        .as_str()
                        .ok_or_else(|| Error::Message("서버 상태 누락".into()))?,
                )?;
                let remote = wa_core::load(&bytes)?;
                wa_core::validate(&remote)?;
                let vector = wa_core::vector(&remote);
                self.server_state = bytes.clone();
                self.apply_remote(
                    &bytes,
                    false,
                    value["revision"].as_str().unwrap_or_default(),
                    true,
                )?;
                // A v1 state-vector diff always repeats its delete set. Skip
                // transmission when both clocks and deletions are already the
                // server snapshot, rather than inventing an unpublished edit.
                let diff = if self.doc.transact().snapshot() == remote.transact().snapshot() {
                    Vec::new()
                } else {
                    wa_core::diff(&self.doc, &vector)
                };
                self.state.role = value["role"].as_str().unwrap_or("viewer").into();
                self.state.revision = value["revision"].as_str().unwrap_or_default().into();
                self.server_client = value["clientId"].as_str().unwrap_or_default().into();
                self.state.connection = Connection::Online;
                self.state.metadata_generation = self.state.metadata_generation.wrapping_add(1);
                self.state.error.clear();
                self.peers.clear();
                self.refresh_peers();
                self.waiting.clear();
                self.durable_outbox.clear();
                self.state.pending = self.pending_commands.len();
                if diff.len() > 2 {
                    if self.editable() {
                        self.queue(diff)?;
                    } else {
                        self.state.pending = 1;
                        self.state.error = "이 기기의 미전송 변경을 보존했습니다. 현재 역할로는 게시할 수 없습니다".into();
                    }
                }
                self.applied_revision = Some(self.state.revision.clone());
                self.presence(json!({}));
                self.flush()?;
                if self.editable() {
                    let commands = self.pending_commands.values().cloned().collect::<Vec<_>>();
                    for command in commands {
                        self.send_durable(json!({"type":"command","command":command}));
                    }
                }
            }
            Some("update") => {
                let bytes = decode(
                    value["update"]
                        .as_str()
                        .ok_or_else(|| Error::Message("서버 변경 누락".into()))?,
                )?;
                let own = value
                    .get("command")
                    .is_some_and(|v| v != &Value::Null && v != &Value::Bool(false))
                    && value["actor"] == self.api.auth().unwrap().user.id;
                if let Ok((state, _)) = wa_core::merge(&self.server_state, &bytes) {
                    self.server_state = state;
                }
                self.apply_remote(
                    &bytes,
                    own,
                    value["revision"].as_str().unwrap_or_default(),
                    false,
                )?;
                self.state.revision = value["revision"].as_str().unwrap_or_default().into();
                self.applied_revision = Some(self.state.revision.clone());
                self.flush()?;
            }
            Some("ack") => {
                if let Some(id) = value["requestId"].as_str() {
                    self.waiting.remove(id);
                    self.finish_command(id,json!({"ok":true,"revision":value["revision"],"storage":value["storage"],"replayed":value["replayed"]}));
                }
                self.state.pending = self.waiting.len() + self.pending_commands.len();
                self.state.revision = value["revision"].as_str().unwrap_or_default().into();
                self.state.storage = value.get("storage").cloned();
                self.flush()?;
            }
            Some("presence") => {
                if let Some(id) = value["clientId"].as_str() {
                    if id != self.server_client {
                        let new = !self.peers.contains_key(id);
                        if value["left"] == true {
                            self.peers.remove(id);
                        } else {
                            let mut merged = self
                                .peers
                                .get(id)
                                .map(|(v, _)| v.clone())
                                .unwrap_or_else(|| json!({}));
                            if let (Some(target), Some(source)) =
                                (merged.as_object_mut(), value.as_object())
                            {
                                target.extend(source.clone());
                            }
                            if let Some(encoded) = value["awareness"].as_str() {
                                if let Ok(bytes) = STANDARD.decode(encoded) {
                                    if let Ok(update) = AwarenessUpdate::decode_v1(&bytes) {
                                        for entry in update.clients.values() {
                                            if let Ok(state) =
                                                serde_json::from_str::<Value>(&entry.json)
                                            {
                                                merged["awarenessState"] = state;
                                            }
                                        }
                                        let _ = self.awareness.apply_update(update);
                                    }
                                }
                            }
                            self.peers.insert(id.into(), (merged, Instant::now()));
                        }
                        self.refresh_peers();
                        if new {
                            self.presence(json!({}));
                        }
                    }
                }
            }
            Some("plugins") => {
                self.state.metadata_generation = self.state.metadata_generation.wrapping_add(1);
            }
            Some("role") => {
                self.permission_version += 1;
                self.state.role = value["role"].as_str().unwrap_or("viewer").into();
                self.flush()?;
            }
            Some("error") => {
                if let Some(id) = value["requestId"].as_str() {
                    self.finish_command(
                        id,
                        json!({"ok":false,"code":value["code"],"message":value["message"]}),
                    );
                    self.flush()?;
                }
                let code = value["code"].as_str().unwrap_or_default();
                self.state.error = format!(
                    "{}: {}",
                    code,
                    value["message"].as_str().unwrap_or("서버 오류")
                );
                let code = code.to_ascii_lowercase();
                if [
                    "denied",
                    "forbidden",
                    "revoked",
                    "unauthorized",
                    "unauthenticated",
                    "not_authorized",
                    "permission",
                ]
                .iter()
                .any(|part| code.contains(part))
                {
                    self.state.connection = Connection::Denied;
                    self.state.role = "viewer".into();
                    self.inbox.clear();
                    self.inbox_bytes = 0;
                    self.applied_revision = None;
                    let _ = self.tx.send(Control::Online(false));
                    self.flush()?;
                } else if code == "resync_required" {
                    self.retry();
                }
            }
            _ => {}
        }
        Ok(())
    }
}
impl Drop for DocumentSession {
    fn drop(&mut self) {
        // A failed CRDT operation must not encode the same broken state again
        // during unwinding and abort before other owned resources can close.
        if !std::thread::panicking() {
            if self.background_storage.is_none() {
                let _ = self.flush();
            }
            let _ = self.wait_for_local_storage();
        }
        let _ = self.tx.send(Control::Stop);
    }
}
fn decode(encoded: &str) -> Result<Vec<u8>> {
    if encoded.len() > wa_core::MAX_STATE_BYTES * 2 {
        return Err(Error::Message("CRDT 전송 크기 제한 초과".into()));
    }
    STANDARD
        .decode(encoded)
        .map_err(|_| Error::Message("CRDT base64 형식 오류".into()))
}
fn selection_offsets(doc: &Doc, body: &TextRef, cursor: &Value) -> Option<(u32, u32)> {
    let branch: &yrs::branch::Branch = body.as_ref();
    let txn = doc.transact();
    let position = |value: &Value| -> Option<u32> {
        let sticky: StickyIndex = serde_json::from_value(value.clone()).ok()?;
        let offset = sticky.get_offset(&txn)?;
        if offset.branch.id() != branch.id() {
            return None;
        }
        // Yrs 0.24's Nested branch does not apply the After=end association.
        // Interpret the serialized type-end anchor according to Yjs semantics.
        Some(if sticky.is_nested() && sticky.assoc == Assoc::After {
            body.len(&txn)
        } else {
            offset.index
        })
    };
    Some((position(&cursor["anchor"])?, position(&cursor["head"])?))
}
