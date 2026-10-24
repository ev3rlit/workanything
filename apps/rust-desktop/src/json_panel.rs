//! Native JSON comparison and review. Only explicit actions submit common
//! commands; the existing collaborative editor owns ordinary typing.
use egui::{Color32, Ui};
use serde_json::{json, Value};
use std::{collections::HashSet, sync::mpsc};
use wa_canvas::JsonComparison;
use wa_client::{text_edit_operations, DocumentSession};
use wa_core::{Object, Operation};

#[derive(Clone)]
struct Source {
    id: String,
    title: String,
    text: String,
}
fn sources(objects: &[Object], current: &str) -> Vec<Source> {
    let mut sources = Vec::new();
    for object in objects.iter().filter(|object| object.id != current) {
        if object.kind == "json" {
            sources.push(Source {
                id: object.id.clone(),
                title: object.title.clone(),
                text: object.text.clone(),
            });
        }
        if object.kind == "request" {
            for (id, snapshot) in object.data["request"]["snapshots"]
                .as_object()
                .into_iter()
                .flat_map(|map| map.iter())
            {
                if let Some(body) = snapshot["body"].as_str() {
                    sources.push(Source {
                        id: format!("{}/{}", object.id, snapshot["id"].as_str().unwrap_or(id)),
                        title: format!("{} · {}", object.title, snapshot["status"]),
                        text: body.into(),
                    });
                }
            }
        }
    }
    sources.sort_by(|a, b| a.title.cmp(&b.title).then(a.id.cmp(&b.id)));
    sources
}
fn comment_operations(
    object: &Object,
    comparison: &JsonComparison,
    change: &str,
    text: &str,
    user: &wa_client::User,
) -> Result<Vec<Operation>, String> {
    if object.id != comparison.source_id
        || wa_canvas::json_source_digest(&object.text) != comparison.source_digest
    {
        return Err("현재JSON원문이비교기준과다릅니다. 의견작성전에다시비교하세요".into());
    }
    let text = text.trim();
    if text.is_empty() || text.len() > 16384 {
        return Err("의견은1~16384바이트여야합니다".into());
    }
    let anchor = comparison
        .anchor(change, &object.title)
        .map_err(|error| error.to_string())?;
    let mut data = object.data.clone();
    if data
        .get("review")
        .is_some_and(|review| review["namespace"] != wa_core::REVIEW_NAMESPACE)
    {
        return Err("다른형식의review원문을보존합니다. 공통의견을덮어쓸수없습니다".into());
    }
    if !data["review"].is_object() {
        data["review"] = json!({"namespace":wa_core::REVIEW_NAMESPACE,"comments":{},"votes":{}});
    }
    if !data["review"]["comments"].is_object() {
        return Err("기존의견map형식을확인하세요. 원문을보존했습니다".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    data["review"]["comments"][&id] = json!({"id":id,"authorId":user.id,"authorName":user.name,"text":text,"createdAt":chrono::Utc::now().to_rfc3339(),"anchor":anchor,"status":"open"});
    Ok(vec![Operation::Patch {
        id: object.id.clone(),
        changes: serde_json::Map::from_iter([("data".into(), data)]),
    }])
}
#[derive(Default)]
pub struct JsonPanel {
    scope: String,
    generation: Option<u64>,
    sources: Vec<Source>,
    target: String,
    preview: Option<JsonComparison>,
    selected: HashSet<String>,
    selected_change: Option<String>,
    page: usize,
    comment: String,
    message: String,
    request: Option<String>,
    job: Option<(String, mpsc::Receiver<Result<JsonComparison, String>>)>,
    live_source_digest: String,
    live_target_digest: String,
}
impl JsonPanel {
    pub fn close(&mut self) {
        *self = Self::default();
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        object: &Object,
    ) -> Result<(), String> {
        if !matches!(object.kind.as_str(), "json" | "jsonschema") {
            return Ok(());
        }
        let scope = format!(
            "{}|{}|{}|{}",
            session.api().endpoint(),
            session
                .api()
                .auth()
                .map(|auth| auth.user.id.as_str())
                .unwrap_or_default(),
            session.canvas_id(),
            object.id
        );
        if self.scope != scope {
            *self = Self {
                scope,
                ..Default::default()
            };
        }
        let current = session
            .status()
            .objects
            .iter()
            .find(|item| item.id == object.id)
            .cloned()
            .ok_or("JSON오브젝트가삭제되었습니다")?;
        if self.generation != Some(session.status().document_generation) {
            self.generation = Some(session.status().document_generation);
            self.sources = sources(&session.status().objects, &current.id);
            self.live_source_digest = wa_canvas::json_source_digest(&current.text);
            self.live_target_digest = self
                .sources
                .iter()
                .find(|source| source.id == self.target)
                .map(|source| wa_canvas::json_source_digest(&source.text))
                .unwrap_or_default();
        }
        if let Some((scope, result)) = self
            .job
            .as_ref()
            .and_then(|(scope, rx)| rx.try_recv().ok().map(|result| (scope.clone(), result)))
        {
            self.job = None;
            if scope == self.scope {
                match result {
                    Ok(comparison) => {
                        self.selected.clear();
                        self.page = 0;
                        self.preview = Some(comparison);
                        self.selected_change = None;
                        self.message.clear();
                    }
                    Err(error) => self.message = error,
                }
            }
        }
        if let Some(request) = self.request.clone() {
            if let Some(result) = session.command_result(&request) {
                self.message = if result["ok"] == true {
                    "서버ACK로JSON검토변경저장을확인했습니다".into()
                } else {
                    result["message"]
                        .as_str()
                        .unwrap_or("JSON검토저장실패")
                        .into()
                };
                self.request = None;
            }
        }
        let mut error = None;
        ui.collapsing("JSON 두 응답 비교 · 경로별 변경 검토",|ui|{
            let before=self.target.clone();
            egui::ComboBox::from_id_salt(("json-target",&current.id)).selected_text(self.sources.iter().find(|source|source.id==self.target).map(|source|source.title.as_str()).unwrap_or("JSON·공유한HTTP응답선택")).show_ui(ui,|ui|{for source in &self.sources{ui.selectable_value(&mut self.target,source.id.clone(),&source.title);}});
            if before!=self.target{self.live_target_digest=self.sources.iter().find(|source|source.id==self.target).map(|source|wa_canvas::json_source_digest(&source.text)).unwrap_or_default();self.selected_change=None;self.comment.clear();}
            if ui.add_enabled(self.job.is_none()&&!self.target.is_empty(),egui::Button::new("현재 원문 → 선택 응답 비교")).clicked(){
                if let Some(target)=self.sources.iter().find(|source|source.id==self.target).cloned(){let source=current.clone();let revision=session.status().revision.clone();let(ctx,scope)=(ui.ctx().clone(),self.scope.clone());let(tx,rx)=mpsc::channel();std::thread::spawn(move||{let result=JsonComparison::new(&source.id,&source.text,&target.id,&target.title,&target.text,&revision).map_err(|error|error.to_string());let _=tx.send(result);ctx.request_repaint();});self.job=Some((scope,rx));}
            }
            let busy=self.job.is_some()||self.request.is_some();
            if self.job.is_some(){ui.spinner();ui.label("유한한JSON원문·RFC6902변경계산중");}
            if let Some(preview)=&self.preview {
                let target_valid=preview.target_id==self.target&&preview.target_digest==self.live_target_digest;
                let source_changed=preview.source_digest!=self.live_source_digest;
                ui.small(format!("기준 revision: {} · source SHA256 {} · target SHA256 {}",preview.source_revision,&preview.source_digest[..12],&preview.target_digest[..12]));
                if !target_valid{ui.colored_label(Color32::DARK_RED,"비교 대상이바뀌었습니다. 다시비교하세요");}
                if source_changed{ui.colored_label(Color32::DARK_RED,"현재원문이변경됐습니다. 적용할경로를재검사하며관계없는동료필드를보존합니다. 의견은새비교후작성하세요.");}
                let pages=preview.changes.len().div_ceil(100).max(1);self.page=self.page.min(pages-1);
ui.label(format!("{}개변경 · RFC6901경로 · {}/{}페이지",preview.changes.len(),self.page+1,pages));
ui.horizontal(|ui|{if ui.add_enabled(self.page>0,egui::Button::new("이전100개")).clicked(){self.page-=1;}
if ui.add_enabled(self.page+1<pages,egui::Button::new("다음100개")).clicked(){self.page+=1;}});
                ui.horizontal(|ui|{if ui.small_button("현재페이지변경선택").clicked(){self.selected.extend(preview.changes.iter().skip(self.page*100).take(100).map(|change|change.id.clone()));}
if ui.small_button("선택해제").clicked(){self.selected.clear();}});
                egui::ScrollArea::vertical().id_salt("json-changes").max_height(260.).show(ui,|ui|{
                    for change in preview.changes.iter().skip(self.page*100).take(100){ui.push_id(&change.id,|ui|{ui.horizontal_wrapped(|ui|{let mut selected=self.selected.contains(&change.id);if ui.checkbox(&mut selected,format!("{} {}",change.op,if change.path.is_empty(){"(전체)"}else{&change.path})).changed(){if selected{self.selected.insert(change.id.clone());}else{self.selected.remove(&change.id);}}
if ui.add_enabled(target_valid&&!source_changed,egui::Button::new("변경의견선택")).clicked(){self.selected_change=Some(change.id.clone());}});ui.monospace(format!("{} → {}",wa_canvas::excerpt(&change.before.as_ref().map(Value::to_string).unwrap_or_else(||"(없음)".into()),180),wa_canvas::excerpt(&change.after.as_ref().map(Value::to_string).unwrap_or_else(||"(없음)".into()),180)));});}
                });
                ui.small("선택한값을현재JSON에적용하고들여쓰기를정돈합니다. 원문은최소UTF-16삽입·삭제로게시하며서버전체revision의CAS를확인합니다.");
                if ui.add_enabled(session.editable()&&target_valid&&!busy&&!self.selected.is_empty(),egui::Button::new("검토한 선택 경로 적용 · 서버 저장 확인")).clicked(){
                    if let Some(target)=self.sources.iter().find(|source|source.id==self.target){match preview.apply_selected(&current.text,&target.text,&self.selected){Ok(text)=>{let operations=text_edit_operations(&current.id,&current.text,&text);if operations.is_empty(){self.message="적용할원문변경이없습니다".into();}else{match session.execute_at_revision(operations,session.status().revision.clone()){Ok(request)=>self.request=Some(request),Err(value)=>error=Some(value.to_string())}}},Err(value)=>error=Some(value.to_string())}}
                }
                if let Some(change)=&self.selected_change {
                    ui.add(egui::TextEdit::multiline(&mut self.comment).hint_text("선택변경경로에의견남기기").desired_rows(3));
                    if ui.add_enabled(session.editable()&&target_valid&&!source_changed&&!busy&&!self.comment.trim().is_empty(),egui::Button::new("검토 기준을 고정한 변경 의견 게시")).clicked(){
                        if let Some(auth)=session.api().auth(){match comment_operations(&current,preview,change,&self.comment,&auth.user).and_then(|operations|session.execute_at_revision(operations,session.status().revision.clone()).map_err(|error|error.to_string())){Ok(request)=>{self.request=Some(request);self.comment.clear();},Err(value)=>error=Some(value)}}
                    }
                }
            }
            if self.request.is_some(){ui.spinner();ui.label("공통명령의서버ACK대기중");}
            if !self.message.is_empty(){ui.label(&self.message);}
            for comment in current.data["review"]["comments"].as_object().into_iter().flat_map(|comments|comments.values()).filter(|comment|comment["anchor"]["kind"]=="json-change"){
                ui.group(|ui|{ui.strong(format!("{} · {} {}",comment["authorName"].as_str().unwrap_or("작성자"),comment["anchor"]["patch"]["op"].as_str().unwrap_or(""),comment["anchor"]["patch"]["path"].as_str().unwrap_or("")));ui.label(comment["text"].as_str().unwrap_or(""));ui.small(format!("작성당시revision: {} · 대상 {}",comment["anchor"]["sourceRevision"].as_str().unwrap_or("없음"),comment["anchor"]["patch"]["targetTitle"].as_str().unwrap_or("")));ui.collapsing("고정원문·변경위치",|ui|{crate::content::json_tree(ui,"anchor",&comment["anchor"]);});});
            }
        });
        error.map_or(Ok(()), Err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn change_comments_preserve_foreign_namespaces_and_bind_revision_hash_and_path() {
        let comparison = JsonComparison::new(
            "json",
            r#"{"a/b":1}"#,
            "target",
            "대상",
            r#"{"a/b":2}"#,
            "r1",
        )
        .unwrap();
        let user = wa_client::User {
            id: "user".into(),
            name: "사용자".into(),
            email: "u@example.test".into(),
            server_admin: false,
        };
        let mut object:Object=serde_json::from_value(json!({"id":"json","kind":"json","title":"JSON","text":r#"{"a/b":1}"#,"color":"#ffffff","contentVersion":1,"x":0,"y":0,"width":100,"height":100,"data":{"unknown":{"literal":true},"review":{"namespace":wa_core::REVIEW_NAMESPACE,"comments":{},"votes":{},"custom":"보존"}}})).unwrap();
        let operations = comment_operations(
            &object,
            &comparison,
            &comparison.changes[0].id,
            "이경로검토",
            &user,
        )
        .unwrap();
        let Operation::Patch { changes, .. } = &operations[0] else {
            panic!()
        };
        let data = &changes["data"];
        assert_eq!(data["unknown"], object.data["unknown"]);
        assert_eq!(data["review"]["custom"], "보존");
        let comment = data["review"]["comments"]
            .as_object()
            .unwrap()
            .values()
            .next()
            .unwrap();
        assert_eq!(comment["anchor"]["sourceRevision"], "r1");
        assert_eq!(comment["anchor"]["patch"]["path"], "/a~1b");
        object.data["review"] = json!({"namespace":"vendor.review.v1","raw":"유지"});
        assert!(comment_operations(
            &object,
            &comparison,
            &comparison.changes[0].id,
            "덮어쓰지않음",
            &user
        )
        .is_err());
    }

    #[test]
    #[ignore = "fresh authority, two actual WS participants; task verify:rust-json-panel"]
    fn real_json_review_api() {
        use std::{
            net::TcpListener,
            path::PathBuf,
            process::{Child, Command, Stdio},
            time::{Duration, Instant},
        };
        use wa_client::{ApiClient, Connection};
        struct Owned(Child);
        impl Drop for Owned {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        fn wait(
            a: &mut DocumentSession,
            b: &mut DocumentSession,
            label: &str,
            condition: impl Fn(&DocumentSession, &DocumentSession) -> bool,
        ) {
            let start = Instant::now();
            loop {
                a.poll();
                b.poll();
                if condition(a, b) {
                    return;
                }
                assert!(
                    start.elapsed() < Duration::from_secs(30),
                    "{label}: {:?} {:?}",
                    a.status(),
                    b.status()
                );
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        fn current(session: &DocumentSession, id: &str) -> Object {
            session
                .status()
                .objects
                .iter()
                .find(|object| object.id == id)
                .unwrap()
                .clone()
        }
        fn object(id: &str, text: &str) -> Object {
            serde_json::from_value(json!({"id":id,"kind":"json","title":id,"text":text,"x":0,"y":0,"width":320,"height":240,"color":"#ffffff","contentVersion":1,"data":{"unknown":{"namespace":"vendor.original.v1","literal":"보존"}}})).unwrap()
        }
        let started = Instant::now();
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("wa-server");
        std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
        let bind = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .to_string();
        let mut process = Command::new(&binary);
        for (key, _) in std::env::vars().filter(|(key, _)| key.starts_with("WA_")) {
            process.env_remove(key);
        }
        process
            .env("WA_PUBLIC_SIGNUP", "true")
            .env("RUST_LOG", "error");
        let _server = Owned(
            process
                .args(["--bind", &bind, "--data-dir"])
                .arg(temp.path().join("server"))
                .arg("--web-dir")
                .arg(temp.path().join("no-web"))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let api = ApiClient::new(format!("http://{bind}")).unwrap();
        let health = Instant::now();
        while api.request("GET", "/api/health", None).is_err() {
            assert!(health.elapsed() < Duration::from_secs(15));
            std::thread::sleep(Duration::from_millis(50));
        }
        let password = "native-json-fixture-password-2026";
        let admin = api
            .register("프로젝트관리자", "admin@json.invalid", password, None)
            .unwrap();
        let first = api
            .register("첫참여자", "first@json.invalid", password, None)
            .unwrap();
        let second = api
            .register("둘째참여자", "second@json.invalid", password, None)
            .unwrap();
        assert!(!first.user.server_admin && !second.user.server_admin);
        let owner = api.authenticated(admin);
        let project = owner.create_project("native JSON review").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        owner
            .set_member(&project, &first.user.email, "editor")
            .unwrap();
        owner
            .set_member(&project, &second.user.email, "editor")
            .unwrap();
        let canvas = owner.create_canvas(&project, "JSON공동검토").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let first_api = api.authenticated(first.clone());
        let second_api = api.authenticated(second.clone());
        let mut a =
            DocumentSession::open(first_api, &canvas, temp.path().join("profile-a")).unwrap();
        let mut b =
            DocumentSession::open(second_api.clone(), &canvas, temp.path().join("profile-b"))
                .unwrap();
        wait(&mut a, &mut b, "connect", |a, b| {
            a.status().connection == Connection::Online
                && b.status().connection == Connection::Online
        });
        let before = r#"{"a/b":{"~key":"기준🙂"},"peer":1}"#;
        let target = r#"{"a/b":{"~key":"검토🙂"},"peer":1}"#;
        a.execute(vec![
            Operation::Create {
                object: object("source", before),
            },
            Operation::Create {
                object: object("target", target),
            },
        ])
        .unwrap();
        wait(&mut a, &mut b, "seed", |a, b| {
            a.status().pending == 0 && b.status().objects.len() == 2
        });
        let preview = JsonComparison::new(
            "source",
            before,
            "target",
            "검토대상",
            target,
            &a.status().revision,
        )
        .unwrap();
        let selected: HashSet<_> = preview
            .changes
            .iter()
            .map(|change| change.id.clone())
            .collect();
        assert_eq!(preview.changes[0].path, "/a~1b/~0key");
        b.edit_text("source", r#"{"a/b":{"~key":"기준🙂"},"peer":2}"#)
            .unwrap();
        wait(&mut a, &mut b, "unrelated peer edit", |a, b| {
            b.status().pending == 0
                && serde_json::from_str::<Value>(&current(a, "source").text).unwrap()["peer"] == 2
        });
        let source = current(&a, "source");
        let merged = preview
            .apply_selected(&source.text, target, &selected)
            .unwrap();
        let operations = text_edit_operations("source", &source.text, &merged);
        let request = a
            .execute_at_revision(operations, a.status().revision.clone())
            .unwrap();
        wait(&mut a, &mut b, "selected JSON CAS", |a, b| {
            a.command_result(&request)
                .is_some_and(|result| result["ok"] == true)
                && a.status().pending == 0
                && current(a, "source").text == current(b, "source").text
        });
        let updated: Value = serde_json::from_str(&current(&a, "source").text).unwrap();
        assert_eq!(updated["peer"], 2);
        assert_eq!(updated["a/b"]["~key"], "검토🙂");
        assert_eq!(current(&a, "source").data["unknown"]["literal"], "보존");
        a.undo().unwrap();
        wait(&mut a, &mut b, "personal JSON undo keeps peer", |a, b| {
            a.status().pending == 0
                && current(a, "source").text == current(b, "source").text
                && serde_json::from_str::<Value>(&current(b, "source").text).unwrap()["a/b"]["~key"]
                    == "기준🙂"
        });
        assert_eq!(
            serde_json::from_str::<Value>(&current(&a, "source").text).unwrap()["peer"],
            2
        );
        let source = current(&a, "source");
        let reviewed = JsonComparison::new(
            "source",
            &source.text,
            "target",
            "검토대상",
            target,
            &a.status().revision,
        )
        .unwrap();
        let change = reviewed
            .changes
            .iter()
            .find(|change| change.path == "/a~1b/~0key")
            .unwrap();
        let operations = comment_operations(
            &source,
            &reviewed,
            &change.id,
            "이값변경의근거를확인합니다",
            &first.user,
        )
        .unwrap();
        let request = a
            .execute_at_revision(operations, a.status().revision.clone())
            .unwrap();
        wait(&mut a, &mut b, "fixed json-change comment", |a, b| {
            a.command_result(&request)
                .is_some_and(|result| result["ok"] == true)
                && current(b, "source").data["review"]["comments"]
                    .as_object()
                    .is_some_and(|comments| comments.len() == 1)
        });
        let source = current(&a, "source");
        let comments = source.data["review"]["comments"].as_object().unwrap();
        let comment = comments.values().next().unwrap();
        assert_eq!(comment["authorId"], first.user.id);
        assert_eq!(comment["anchor"]["sourceHash"], reviewed.source_digest);
        assert_eq!(
            comment["anchor"]["sourceRevision"],
            reviewed.source_revision
        );
        assert_eq!(comment["anchor"]["patch"]["path"], "/a~1b/~0key");
        let expected = a.status().revision.clone();
        second_api
            .command(
                &canvas,
                &wa_core::Command {
                    protocol_version: 1,
                    schema_version: 1,
                    idempotency_key: uuid::Uuid::new_v4().to_string(),
                    expected_revision: Some(expected.clone()),
                    operations: vec![Operation::TextInsert {
                        id: "source".into(),
                        index: 0,
                        text: " ".into(),
                    }],
                },
            )
            .unwrap();
        let request = a
            .execute_at_revision(
                text_edit_operations("source", &source.text, &merged),
                &expected,
            )
            .unwrap();
        wait(
            &mut a,
            &mut b,
            "unobserved peer mutation rejects CAS",
            |a, b| {
                a.command_result(&request).is_some_and(|result| {
                    result["ok"] == false && result["code"] == "REVISION_CONFLICT"
                }) && current(a, "source").text == current(b, "source").text
            },
        );
        let source = current(&a, "source");
        let reviewed = JsonComparison::new(
            "source",
            &source.text,
            "target",
            "대상",
            target,
            &a.status().revision,
        )
        .unwrap();
        let change = reviewed
            .changes
            .iter()
            .find(|change| change.path == "/a~1b/~0key")
            .unwrap();
        let forged = comment_operations(
            &source,
            &reviewed,
            &change.id,
            "다른작성자위조차단",
            &second.user,
        )
        .unwrap();
        let request = a
            .execute_at_revision(forged, a.status().revision.clone())
            .unwrap();
        wait(
            &mut a,
            &mut b,
            "comment authorship remains strict",
            |a, _| {
                a.command_result(&request).is_some_and(|result| {
                    result["ok"] == false && result["code"] == "REVIEW_AUTHORSHIP"
                })
            },
        );
        assert_eq!(
            current(&a, "source").data["review"]["comments"]
                .as_object()
                .unwrap()
                .len(),
            1
        );
        owner
            .set_member(&project, &first.user.email, "viewer")
            .unwrap();
        wait(&mut a, &mut b, "viewer remains read only", |a, _| {
            a.status().role == "viewer"
        });
        assert!(a
            .execute_at_revision(
                text_edit_operations("source", &current(&a, "source").text, target),
                a.status().revision.clone()
            )
            .is_err());
        use sha2::{Digest, Sha256};
        let mut hashes = serde_json::Map::new();
        for path in [
            "Cargo.lock",
            "apps/rust-desktop/src/json_panel.rs",
            "crates/wa-canvas/src/json_review.rs",
            "crates/wa-client/src/session.rs",
            "crates/wa-server/src/socket.rs",
            "crates/wa-server/src/review.rs",
        ] {
            hashes.insert(
                path.into(),
                json!(format!(
                    "{:x}",
                    Sha256::digest(std::fs::read(root.join(path)).unwrap())
                )),
            );
        }
        let evidence = json!({"date":"2026-10-22","kind":"native-json-review-real-server","passed":["two non-admin Rust WS participants","RFC6901escapedpath selected apply with source/targetSHA and baseline revision","observed unrelated peer JSON fields preserved","actual server CAS ACK and private undo preserves peer change","fixed json-change comment author,sourceSHA,revision,path shared to other participant","unobserved peer change rejects serverCAS without optimistic replacement","forged comment author rejected by server policy","viewer cannot apply reviewed changes"],"count":8,"elapsedMs":started.elapsed().as_millis(),"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"testBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"sourceSha256":hashes,"limitations":["Headless native APIs and common commands; no OS egui pointer/IME input claimed","JSON Schema UI remains separately verified by data_panel"]});
        if let Some(path) = std::env::var_os("WA_NATIVE_JSON_EVIDENCE") {
            let path = PathBuf::from(path);
            let path = if path.is_absolute() {
                path
            } else {
                root.join(path)
            };
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, serde_json::to_vec_pretty(&evidence).unwrap()).unwrap();
        }
        println!("{}", serde_json::to_string_pretty(&evidence).unwrap());
    }
}
