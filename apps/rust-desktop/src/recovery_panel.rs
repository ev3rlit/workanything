//! Device-private original comparisons. Restoring copies is an explicit normal
//! document import with new identifiers, never a resurrection of deleted nodes.
use egui::{Color32, Ui};
use std::{collections::HashSet, sync::mpsc};
use wa_client::{DocumentSession, RecoverySnapshot, RecoverySummary};

enum Loaded {
    List(Vec<RecoverySummary>),
    Snapshot(RecoverySnapshot),
    Written,
}
#[derive(Default)]
pub struct RecoveryPanel {
    scope: String,
    observed_notice: String,
    records: Vec<RecoverySummary>,
    snapshot: Option<RecoverySnapshot>,
    selected: HashSet<String>,
    focused: String,
    confirm: bool,
    message: String,
    job: Option<(String, mpsc::Receiver<Result<Loaded, String>>)>,
    next_selection: Option<String>,
}
impl RecoveryPanel {
    pub fn close(&mut self) {
        *self = Self::default();
    }
    fn job(
        &mut self,
        ctx: &egui::Context,
        work: impl FnOnce() -> Result<Loaded, String> + Send + 'static,
    ) {
        let (tx, rx) = mpsc::channel();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(work());
            ctx.request_repaint();
        });
        self.job = Some((self.scope.clone(), rx));
    }
    fn refresh(&mut self, ctx: &egui::Context, session: &DocumentSession) -> Result<(), String> {
        let reader = session
            .recovery_reader()
            .map_err(|error| error.to_string())?;
        self.job(ctx, move || {
            reader
                .summaries()
                .map(Loaded::List)
                .map_err(|error| error.to_string())
        });
        Ok(())
    }
    pub fn take_selection(&mut self) -> Option<String> {
        self.next_selection.take()
    }
    pub fn show(&mut self, ui: &mut Ui, session: &mut DocumentSession) -> Result<(), String> {
        let scope = format!(
            "{}|{}|{}",
            session.api().endpoint(),
            session
                .api()
                .auth()
                .map(|auth| auth.user.id.as_str())
                .unwrap_or_default(),
            session.canvas_id()
        );
        if self.scope != scope {
            self.scope = scope;
            self.records.clear();
            self.snapshot = None;
            self.selected.clear();
            self.job = None;
            self.confirm = false;
            self.message.clear();
            self.next_selection = None;
            self.observed_notice.clear();
            self.refresh(ui.ctx(), session)?;
        }
        if let Some((scope, result)) = self
            .job
            .as_ref()
            .and_then(|(scope, rx)| rx.try_recv().ok().map(|result| (scope.clone(), result)))
        {
            self.job = None;
            if scope == self.scope {
                match result {
                    Ok(Loaded::List(records)) => self.records = records,
                    Ok(Loaded::Snapshot(snapshot)) => {
                        self.selected = snapshot.summary.object_ids.iter().cloned().collect();
                        self.focused = snapshot
                            .local_objects
                            .first()
                            .map(|object| object.id.clone())
                            .unwrap_or_default();
                        self.snapshot = Some(snapshot);
                        self.confirm = false;
                    }
                    Ok(Loaded::Written) => self.message = "복구 원문 사본을 저장했습니다".into(),
                    Err(error) => self.message = error,
                }
            }
        }
        if !session.recovery_notice().is_empty() {
            ui.colored_label(Color32::DARK_RED, session.recovery_notice());
            if self.observed_notice != session.recovery_notice() && self.job.is_none() {
                self.observed_notice = session.recovery_notice().into();
                self.refresh(ui.ctx(), session)?;
            }
        }
        let mut error = None;
        if session.has_retained_recovery() {
            if ui.button("기기 복구 파일 저장 다시 시도").clicked() {
                if let Err(value) = session.retry_retained_recovery() {
                    error = Some(value.to_string())
                } else {
                    self.message = "기기 보존 원문을 다시 저장했습니다".into();
                }
            }
            ui.small("게시하지 못한 새 변경의 원본 CRDT는 이 기기에 보관합니다. 일반 저장이나 공유 문서에 자동 병합하지 않습니다.");
            if ui.button("보존 원문 CRDT 사본 내보내기").clicked() {
                if let Some(path) = rfd::FileDialog::new()
                    .set_file_name("retained-original.ydoc")
                    .save_file()
                {
                    if let Err(value) = session.export_retained_recovery(&path) {
                        error = Some(value.to_string())
                    } else {
                        self.message = "보존 원문 CRDT 사본을 저장했습니다".into();
                    }
                }
            }
        }
        ui.collapsing(format!("이 기기의 복구 원문 · {}개",self.records.len()),|ui| {
            ui.small("재접속·동시 삭제·종류 변경 전의 미전송 원문입니다. 기록은 이 사용자·서버·문서의 기기에만 보관합니다. 공유 문서의 삭제를 자동으로 되돌리지 않습니다.");
            if ui.add_enabled(self.job.is_none(),egui::Button::new("기기 기록 새로고침")).clicked(){if let Err(value)=self.refresh(ui.ctx(),session){error=Some(value);}}
            for summary in self.records.clone(){if ui.add_enabled(self.job.is_none(),egui::Button::new(format!("{} · {}개 · {}",summary.created_at,summary.object_ids.len(),summary.reason))).clicked(){match session.recovery_reader(){Ok(reader)=>self.job(ui.ctx(),move||reader.snapshot(&summary.id).map(Loaded::Snapshot).map_err(|error|error.to_string())),Err(value)=>error=Some(value.to_string())}}}
            if let Some(snapshot)=self.snapshot.take() {
                ui.label(format!("확인된 서버 revision: {}",snapshot.summary.revision));
                for object in &snapshot.local_objects {ui.horizontal(|ui|{let mut selected=self.selected.contains(&object.id);if ui.checkbox(&mut selected,format!("{} · {}",object.title,object.kind)).changed(){if selected{self.selected.insert(object.id.clone());}else{self.selected.remove(&object.id);}}
if ui.selectable_label(self.focused==object.id,"원문 비교").clicked(){self.focused=object.id.clone();}});}
                let local=snapshot.local_objects.iter().find(|object|object.id==self.focused);let remote=snapshot.server_objects.iter().find(|object|object.id==self.focused);
                ui.columns(2,|columns|{let(left,right)=columns.split_at_mut(1);for(column,label,object)in[(&mut left[0],"기기의 병합 전 원문",local),(&mut right[0],"당시 확인된 서버 원문",remote)]{column.strong(label);if let Some(object)=object{column.small(format!("{} · {} · 부모 {}",object.title,object.kind,object.parent_id.as_deref().unwrap_or("없음")));let mut value=serde_json::to_string_pretty(object).unwrap_or_default();egui::ScrollArea::vertical().id_salt(label).max_height(240.).show(column,|ui|{ui.add(egui::TextEdit::multiline(&mut value).code_editor().interactive(false).desired_width(f32::INFINITY));});}else{column.label("해당 오브젝트 없음");}}});
                if ui.button("기기 원문 JSON 사본 저장").clicked(){if let Some(path)=rfd::FileDialog::new().set_file_name("recovered-original.json").save_file(){let objects=snapshot.local_objects.clone();self.job(ui.ctx(),move||{use std::io::Write;let json=wa_canvas::export_document_json(&objects,"기기 복구 원문").map_err(|error|error.to_string())?;let parent=path.parent().ok_or("출력 경로 오류")?;let mut file=tempfile::NamedTempFile::new_in(parent).map_err(|error|error.to_string())?;file.write_all(json.as_bytes()).and_then(|()|file.as_file().sync_all()).map_err(|error|error.to_string())?;file.persist(path).map_err(|error|error.to_string())?;Ok(Loaded::Written)});}}
                if ui.add_enabled(session.editable()&&!self.selected.is_empty(),egui::Button::new("선택 원문을 새 ID의 사본으로 문서에 추가")).clicked(){let objects:Vec<_>=snapshot.local_objects.iter().filter(|object|self.selected.contains(&object.id)).cloned().collect();match wa_canvas::remap_objects(&objects,40.){Ok(objects)=>{let first=objects.first().map(|object|object.id.clone());match session.import_objects(objects){Ok(())=>{self.next_selection=first;self.message="선택 원문을 새 사본으로 추가했습니다. 서버 ACK를 확인하세요".into();},Err(value)=>error=Some(value.to_string())}},Err(value)=>error=Some(value.to_string())}}
                ui.checkbox(&mut self.confirm,"미전송 원문은 기록에 보존하고 현재 편집 상태를 확인된 서버 사본으로 바꾸겠습니다");
                if ui.add_enabled(self.confirm&&self.job.is_none(),egui::Button::new("확인된 서버 상태로 재연결")).clicked(){if let Err(value)=session.use_server_recovery(&snapshot.summary.id){error=Some(value.to_string());}else{self.confirm=false;self.message="기기 원문을 보존하고 서버에 다시 연결합니다".into();}}
                self.snapshot=Some(snapshot);
            }
            if self.job.is_some(){ui.spinner();}
            if !self.message.is_empty(){ui.label(&self.message);}
        });
        error.map_or(Ok(()), Err)
    }
}
