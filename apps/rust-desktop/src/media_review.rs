use egui::Ui;
use serde_json::json;
use sha2::{Digest, Sha256};
use wa_client::{Connection, DocumentSession};
use wa_core::Object;
use wa_webview::{MediaCommand, MediaState};

#[derive(Default)]
pub struct MediaReview {
    pub state: MediaState,
    pub source: String,
    pub source_revision: String,
    pub source_identity: String,
    pub source_fingerprint: String,
    expected_kind: String,
    page: u32,
    seek: f64,
    start: f64,
    end: f64,
    comment: String,
    pending: Option<(String, Option<String>)>,
    error: String,
}

pub fn source(object: &Object) -> String {
    object.data["url"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| object.data["src"].as_str().filter(|s| !s.is_empty()))
        .map(str::to_owned)
        .or_else(|| {
            object.data["assetId"]
                .as_str()
                .map(|id| format!("/api/assets/{id}"))
        })
        .unwrap_or_else(|| object.text.clone())
}
pub fn identity(object: &Object) -> String {
    format!("{:x}",Sha256::digest(json!({"source":source(object),"kind":object.kind,"mime":object.data["mime"],"assetId":object.data["assetId"],"contentVersion":object.content_version}).to_string().as_bytes()))
}
impl MediaReview {
    pub fn new(object: &Object, revision: &str, fingerprint: String, mime: &str) -> Self {
        Self {
            source: source(object),
            source_revision: revision.into(),
            source_identity: identity(object),
            source_fingerprint: fingerprint,
            expected_kind: if mime == "application/pdf" {
                "pdf"
            } else if mime.starts_with("video/") {
                "video"
            } else {
                "audio"
            }
            .into(),
            page: 1,
            ..Default::default()
        }
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        object: &Object,
    ) -> Vec<MediaCommand> {
        let mut commands = Vec::new();
        if let Some((id, text)) = &self.pending {
            if let Some(result) = session.command_result(id) {
                if result["ok"] == true {
                    if text.as_ref().is_some_and(|text| self.comment == *text) {
                        self.comment.clear();
                    }
                    self.error.clear();
                } else {
                    self.error = result["message"]
                        .as_str()
                        .unwrap_or("의견 게시가 거부되었습니다. 원문을 다시 확인하세요")
                        .into();
                }
                self.pending = None;
            }
        }
        ui.horizontal(|ui| {
            if self.state.kind == "pdf" {
                ui.label(format!("{} / {} 페이지", self.state.page, self.state.pages));
                ui.add(egui::DragValue::new(&mut self.page).range(1..=self.state.pages.max(1)));
                if ui
                    .add_enabled(self.state.ready, egui::Button::new("페이지 이동"))
                    .clicked()
                {
                    commands.push(MediaCommand::Page { page: self.page });
                }
            } else {
                ui.label(format!(
                    "{:.1} / {:.1}초",
                    self.state.time, self.state.duration
                ));
                if ui
                    .add_enabled(
                        self.state.ready,
                        egui::Button::new(if self.state.paused {
                            "재생"
                        } else {
                            "일시정지"
                        }),
                    )
                    .clicked()
                {
                    commands.push(if self.state.paused {
                        MediaCommand::Play
                    } else {
                        MediaCommand::Pause
                    });
                }
                ui.add(
                    egui::DragValue::new(&mut self.seek)
                        .range(0.0..=self.state.duration.max(0.))
                        .suffix("초"),
                );
                if ui
                    .add_enabled(self.state.ready, egui::Button::new("이동"))
                    .clicked()
                {
                    commands.push(MediaCommand::Seek { time: self.seek });
                }
            }
        });
        if !self.state.error.is_empty() {
            ui.colored_label(
                egui::Color32::DARK_RED,
                match self.state.error.as_str() {
                    "PDF_PASSWORD_REQUIRED" => {
                        "암호화된 PDF입니다. 암호를 해제한 사본을 직접 첨부하세요."
                    }
                    "PDF_LOAD_ERROR" => "PDF를 해독하지 못했습니다. 원본 파일을 확인하세요.",
                    "PDF_RENDER_ERROR" => "이 PDF 페이지를 렌더링하지 못했습니다.",
                    "PLAY_BLOCKED" => "콘텐츠의 재생 버튼을 눌러 재생을 시작하세요.",
                    _ => "이 미디어의 형식·코덱을 현재 웹 엔진에서 재생하지 못했습니다.",
                },
            );
        }
        egui::CollapsingHeader::new("페이지·구간 의견")
            .id_salt("native-media-comments")
            .show(ui, |ui| {
                ui.small(format!(
                    "열었을 때의 원본 revision: {}",
                    self.source_revision
                ));
                egui::ScrollArea::vertical()
                    .id_salt("media-comments-list")
                    .max_height(130.)
                    .show(ui, |ui| {
                        let mut comments: Vec<_> = object.data["review"]["comments"]
                            .as_object()
                            .into_iter()
                            .flat_map(|m| m.values())
                            .collect();
                        comments.sort_by_key(|v| v["createdAt"].as_str().unwrap_or(""));
                        for comment in comments {
                            let anchor = &comment["anchor"];
                            if !matches!(anchor["kind"].as_str(), Some("pdf" | "time")) {
                                continue;
                            }
                            ui.horizontal_wrapped(|ui| {
                                ui.strong(comment["authorName"].as_str().unwrap_or("작성자"));
                                ui.label(comment["text"].as_str().unwrap_or(""));
                                let same = anchor["sourceRef"].as_str() == Some(&self.source);
                                let valid = if anchor["kind"] == "pdf" {
                                    anchor["page"]
                                        .as_u64()
                                        .is_some_and(|p| p > 0 && p <= u64::from(self.state.pages))
                                } else {
                                    anchor["start"]
                                        .as_f64()
                                        .is_some_and(|t| t >= 0. && t <= self.state.duration)
                                };
                                if ui
                                    .add_enabled(
                                        same && valid && self.state.ready,
                                        egui::Button::new(if anchor["kind"] == "pdf" {
                                            format!("{}쪽", anchor["page"])
                                        } else {
                                            format!("{}초", anchor["start"])
                                        }),
                                    )
                                    .clicked()
                                {
                                    commands.push(if anchor["kind"] == "pdf" {
                                        MediaCommand::Page {
                                            page: anchor["page"].as_u64().unwrap() as u32,
                                        }
                                    } else {
                                        MediaCommand::Seek {
                                            time: anchor["start"].as_f64().unwrap(),
                                        }
                                    });
                                }
                                if !same {
                                    ui.small("이전 원본의 의견");
                                }
                            });
                        }
                    });
                ui.horizontal(|ui| {
                    if ui
                        .add_enabled(self.state.ready, egui::Button::new("현재 위치로 의견 작성"))
                        .clicked()
                    {
                        self.page = self.state.page.max(1);
                        self.start = self.state.time;
                        self.end = self.start;
                    }
                    if self.state.kind == "pdf" {
                        ui.label(format!("{}페이지", self.page));
                    } else {
                        ui.add(
                            egui::DragValue::new(&mut self.start)
                                .range(0.0..=self.state.duration.max(0.))
                                .prefix("시작 ")
                                .suffix("초"),
                        );
                        ui.add(
                            egui::DragValue::new(&mut self.end)
                                .range(self.start..=self.state.duration.max(self.start))
                                .prefix("끝 ")
                                .suffix("초"),
                        );
                    }
                });
                ui.add(
                    egui::TextEdit::multiline(&mut self.comment)
                        .desired_rows(2)
                        .hint_text("이 페이지나 구간에 대한 의견"),
                );
                let editable = session.editable()
                    && session.status().connection == Connection::Online
                    && session.status().pending == 0;
                let review = object.data.get("review");
                let needs_init = review.is_none()
                    || (object.data["review"]["namespace"] == wa_core::REVIEW_NAMESPACE
                        && ["comments", "votes"].iter().any(|key| object.data["review"].get(key).is_none()));
                if needs_init {
                    ui.small("이전 원문을 보존하고 공동 의견의 빈 맵을 명시적으로 준비합니다. 작성 중인 의견은 이 창에 유지됩니다.");
                    if ui.add_enabled(editable && self.pending.is_none(),egui::Button::new("이 미디어의 공동 의견 준비")).clicked() {
                        match session.execute_at_revision(vec![wa_core::Operation::InitializeReview{id:object.id.clone()}],session.status().revision.clone()) {
                            Ok(id)=>self.pending=Some((id,None)),
                            Err(error)=>self.error=error.to_string(),
                        }
                    }
                }
                if ui
                    .add_enabled(
                        editable
                            && !needs_init
                            && self.state.ready
                            && self.pending.is_none()
                            && !self.comment.trim().is_empty(),
                        egui::Button::new("의견 게시"),
                    )
                    .clicked()
                {
                    match self.operation(session, object).and_then(|op| {
                        session
                            .execute_at_revision(vec![op], session.status().revision.clone())
                            .map_err(|e| e.to_string())
                    }) {
                        Ok(id) => self.pending = Some((id, Some(self.comment.clone()))),
                        Err(error) => self.error = error,
                    }
                }
                if !self.error.is_empty() {
                    ui.colored_label(egui::Color32::DARK_RED, &self.error);
                }
            });
        if self.pending.is_some() {
            ui.spinner();
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_millis(50));
        }
        commands
    }
    fn operation(
        &self,
        session: &DocumentSession,
        object: &Object,
    ) -> Result<wa_core::Operation, String> {
        if self.source_identity != identity(object) {
            return Err("원본이 변경되었습니다. 다시 열어 확인하세요".into());
        }
        if !self.state.ready
            || !self.state.error.is_empty()
            || self.state.kind != self.expected_kind
        {
            return Err("현재 원본의 페이지·재생 정보가 준비된 뒤 의견을 작성하세요".into());
        }
        if self.comment.trim().is_empty() || self.comment.len() > 16384 {
            return Err("의견은 1~16384byte입니다".into());
        }
        let auth = session.api().auth().ok_or("로그인이 필요합니다")?;
        let mut data = object.data.clone();
        if data.get("review").is_none() {
            return Err("속성에서 공동 검토를 먼저 초기화하세요. 기존 원문은 보존했습니다".into());
        }
        if data["review"]["namespace"] != wa_core::REVIEW_NAMESPACE {
            return Err("기존 review 원문을 보존했습니다".into());
        }
        if !data["review"]["comments"].is_object() || !data["review"]["votes"].is_object() {
            return Err("공동 검토 맵을 먼저 준비하세요. 기존 원문은 보존했습니다".into());
        }
        let mut anchor = json!({"sourceRef":self.source,"sourceTitle":object.title,"sourceRevision":self.source_revision,"sourceFingerprint":self.source_fingerprint});
        if self.state.kind == "pdf" {
            if self.page == 0 || self.page > self.state.pages {
                return Err("유효한 PDF 페이지를 선택하세요".into());
            }
            anchor["kind"] = json!("pdf");
            anchor["page"] = json!(self.page);
        } else {
            if !self.start.is_finite()
                || !self.end.is_finite()
                || self.start < 0.
                || self.end < self.start
                || self.end > self.state.duration
            {
                return Err("유효한 미디어 구간을 선택하세요".into());
            }
            anchor["kind"] = json!("time");
            anchor["start"] = json!(self.start);
            anchor["end"] = json!(self.end);
        }
        if anchor.to_string().len() > 4096 {
            return Err("원본 주소가 길어 의견 출처에 저장할 수 없습니다".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        data["review"]["comments"][&id] = json!({"id":id,"authorId":auth.user.id,"authorName":auth.user.name,"text":self.comment,"createdAt":chrono::Utc::now().to_rfc3339(),"status":"open","anchor":anchor});
        Ok(crate::canvas::patch(&object.id, "data", data))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    #[test]
    fn source_identity_covers_asset_kind_mime_and_preserves_review_bounds() {
        let mut object: Object=serde_json::from_value(json!({"id":"pdf","kind":"pdf","x":0,"y":0,"width":300,"height":200,"data":{"assetId":"one"}})).unwrap();
        assert_eq!(source(&object), "/api/assets/one");
        let original = identity(&object);
        object.data["assetId"] = json!("two");
        assert_ne!(identity(&object), original);
        let original = identity(&object);
        object.data["mime"] = json!("application/pdf");
        assert_ne!(identity(&object), original);
        let original = identity(&object);
        object.kind = "video".into();
        assert_ne!(identity(&object), original);
    }
    #[test]
    #[ignore = "fresh authority and two native Rust sessions; task verify:rust-media:api"]
    fn real_media_review_api() {
        use std::{
            net::TcpListener,
            path::PathBuf,
            process::{Child, Command, Stdio},
            time::{Duration, Instant},
        };
        use wa_client::{ApiClient, DocumentSession};
        use wa_core::Operation;
        struct Owned(Child);
        impl Drop for Owned {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        #[track_caller]
        fn wait(mut predicate: impl FnMut() -> bool) {
            let began = Instant::now();
            while !predicate() {
                assert!(
                    began.elapsed() < Duration::from_secs(25),
                    "media API fixture condition timed out"
                );
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        fn apply(a: &mut DocumentSession, b: &mut DocumentSession, operation: Operation) {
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
            assert_eq!(a.command_result(&id).unwrap()["ok"], true);
        }
        fn pdf() -> Vec<u8> {
            let objects = [
                "<< /Type /Catalog /Pages 2 0 R >>",
                "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>",
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 200] >>",
            ];
            let mut bytes = b"%PDF-1.4\n".to_vec();
            let mut offsets = vec![0];
            for (i, item) in objects.iter().enumerate() {
                offsets.push(bytes.len());
                bytes.extend_from_slice(format!("{} 0 obj\n{item}\nendobj\n", i + 1).as_bytes());
            }
            let start = bytes.len();
            bytes.extend_from_slice(
                format!("xref\n0 {}\n0000000000 65535 f \n", offsets.len()).as_bytes(),
            );
            for offset in offsets.iter().skip(1) {
                bytes.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
            }
            bytes.extend_from_slice(
                format!(
                    "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n",
                    offsets.len()
                )
                .as_bytes(),
            );
            bytes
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
        let anon = ApiClient::new(format!("http://{address}")).unwrap();
        wait(|| anon.request("GET", "/api/health", None).is_ok());
        let password = format!("fixture-{}", uuid::Uuid::new_v4());
        let first = anon.authenticated(
            anon.register("First", "first@media-review.invalid", &password, None)
                .unwrap(),
        );
        let peer = anon.authenticated(
            anon.register("Peer", "peer@media-review.invalid", &password, None)
                .unwrap(),
        );
        let viewer = anon.authenticated(
            anon.register("Viewer", "viewer@media-review.invalid", &password, None)
                .unwrap(),
        );
        let project = first.create_project("Native media review").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        first
            .set_member(&project, "peer@media-review.invalid", "editor")
            .unwrap();
        first
            .set_member(&project, "viewer@media-review.invalid", "viewer")
            .unwrap();
        let canvas = first
            .create_canvas(&project, "Source-bound page/time comments")
            .unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let bytes = pdf();
        let fingerprint = format!("{:x}", Sha256::digest(&bytes));
        let asset = first
            .upload_bytes(&project, "two-pages.pdf", "application/pdf", bytes.clone())
            .unwrap()["asset"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let (downloaded, mime) = peer
            .bytes(&format!("/api/assets/{asset}"), 1024 * 1024)
            .unwrap();
        assert_eq!(downloaded, bytes);
        assert_eq!(mime, "application/pdf");
        assert_eq!(
            viewer
                .bytes(&format!("/api/assets/{asset}"), 1024 * 1024)
                .unwrap()
                .0,
            bytes
        );
        let object: Object=serde_json::from_value(json!({"id":"pdf","kind":"pdf","title":"Shared two-page PDF","x":0,"y":0,"width":300,"height":200,"data":{"assetId":asset,"mime":"application/pdf","foreign":{"preserve":[1,2]}}})).unwrap();
        let mut a = DocumentSession::open(first.clone(), &canvas, temp.path().join("a")).unwrap();
        let mut b = DocumentSession::open(peer.clone(), &canvas, temp.path().join("b")).unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().connection == Connection::Online
                && b.status().connection == Connection::Online
        });
        a.execute(vec![Operation::Create { object }]).unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().pending == 0
                && a.status().objects.len() == 1
                && b.status().objects.len() == 1
        });
        assert_eq!(
            a.status().objects[0].data["review"]["namespace"],
            wa_core::REVIEW_NAMESPACE
        );
        assert!(a.status().objects[0].data["review"]["votes"].is_object());
        assert!(a.status().objects[0].data["review"]["comments"]
            .as_object()
            .unwrap()
            .is_empty());
        assert_eq!(
            first.canvas(&canvas).unwrap()["objects"][0]["data"]["review"]["namespace"],
            wa_core::REVIEW_NAMESPACE
        );
        let opened_revision = a.status().revision.clone();
        let mut review = MediaReview::new(
            &a.status().objects[0],
            &opened_revision,
            fingerprint.clone(),
            "application/pdf",
        );
        review.state = MediaState {
            kind: "pdf".into(),
            page: 2,
            pages: 2,
            ready: true,
            ..Default::default()
        };
        review.page = 2;
        review.comment = "두 번째 페이지의 실제 출처를 검토".into();
        apply(
            &mut b,
            &mut a,
            Operation::Patch {
                id: "pdf".into(),
                changes: serde_json::Map::from_iter([("x".into(), json!(99))]),
            },
        );
        let operation = review.operation(&a, &a.status().objects[0]).unwrap();
        apply(&mut a, &mut b, operation);
        let stored = a.status().objects[0].clone();
        assert_eq!(stored.x, 99.);
        assert_eq!(stored.data["foreign"]["preserve"], json!([1, 2]));
        let original_comment = stored.data["review"]["comments"]
            .as_object()
            .unwrap()
            .values()
            .next()
            .unwrap()
            .clone();
        assert_eq!(original_comment["anchor"]["kind"], "pdf");
        assert_eq!(original_comment["anchor"]["page"], 2);
        assert_eq!(original_comment["anchor"]["sourceFingerprint"], fingerprint);
        assert_eq!(
            original_comment["anchor"]["sourceRevision"],
            opened_revision
        );
        assert_eq!(
            original_comment["anchor"]["sourceRef"],
            format!("/api/assets/{asset}")
        );
        assert!(stored.data["review"]["votes"].is_object());
        let mut imported = stored.clone();
        imported.data.as_object_mut().unwrap().remove("review");
        assert!(review
            .operation(&a, &imported)
            .unwrap_err()
            .contains("초기화"));
        imported = stored.clone();
        imported.data["review"]
            .as_object_mut()
            .unwrap()
            .remove("comments");
        assert!(review.operation(&a, &imported).is_err());
        imported = stored.clone();
        imported.data["review"]["comments"] = Value::Null;
        assert!(review.operation(&a, &imported).is_err());
        imported.data["review"] = Value::Null;
        assert!(review.operation(&a, &imported).is_err());
        imported.data["review"] = json!({"namespace":"foreign.review","original":[1,2]});
        assert!(review.operation(&a, &imported).is_err());
        let mut second_review = MediaReview::new(
            &b.status().objects[0],
            &b.status().revision,
            fingerprint.clone(),
            "application/pdf",
        );
        second_review.state = review.state.clone();
        second_review.page = 1;
        second_review.comment = "상대 참여자의 첫 페이지 의견".into();
        let operation = second_review.operation(&b, &b.status().objects[0]).unwrap();
        apply(&mut b, &mut a, operation);
        a.undo().unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().pending == 0
                && a.status().objects[0].data["review"]["comments"]
                    .as_object()
                    .unwrap()
                    .len()
                    == 1
        });
        assert_eq!(a.status().objects[0].x, 99.);
        assert_eq!(
            a.status().objects[0].data["review"]["comments"]
                .as_object()
                .unwrap()
                .values()
                .next()
                .unwrap()["authorId"],
            peer.auth().unwrap().user.id
        );
        a.redo().unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().pending == 0
                && a.status().objects[0].data["review"]["comments"]
                    .as_object()
                    .unwrap()
                    .len()
                    == 2
        });
        let mut changed = a.status().objects[0].clone();
        changed.data["mime"] = json!("video/mp4");
        assert!(review.operation(&a, &changed).is_err());
        changed = a.status().objects[0].clone();
        changed.data["assetId"] = json!("different");
        assert!(review.operation(&a, &changed).is_err());
        review.page = 3;
        assert!(review.operation(&a, &a.status().objects[0]).is_err());
        review.page = 2;
        review.state.ready = false;
        assert!(review.operation(&a, &a.status().objects[0]).is_err());
        review.state.ready = true;
        let stale = a.status().revision.clone();
        let stale_operation = review.operation(&a, &a.status().objects[0]).unwrap();
        apply(
            &mut b,
            &mut a,
            Operation::Patch {
                id: "pdf".into(),
                changes: serde_json::Map::from_iter([("y".into(), json!(50))]),
            },
        );
        let failure = first
            .command(
                &canvas,
                &wa_core::Command {
                    protocol_version: 1,
                    schema_version: 1,
                    idempotency_key: uuid::Uuid::new_v4().to_string(),
                    expected_revision: Some(stale),
                    operations: vec![stale_operation],
                },
            )
            .unwrap_err()
            .to_string();
        assert!(failure.contains("REVISION_CONFLICT"));
        let mut wav = b"RIFF".to_vec();
        wav.extend(32036u32.to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(8000u32.to_le_bytes());
        wav.extend(16000u32.to_le_bytes());
        wav.extend(2u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(32000u32.to_le_bytes());
        wav.resize(32044, 0);
        let audio_sha = format!("{:x}", Sha256::digest(&wav));
        let audio_id = first
            .upload_bytes(&project, "audio.wav", "audio/wav", wav.clone())
            .unwrap()["asset"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let audio:Object=serde_json::from_value(json!({"id":"audio","kind":"audio","title":"Shared WAV","x":400,"y":0,"width":300,"height":200,"data":{"url":format!("/api/assets/{audio_id}"),"mime":"audio/wav"}})).unwrap();
        apply(&mut a, &mut b, Operation::Create { object: audio });
        let (actual_wav, actual_mime) = peer
            .bytes(&format!("/api/assets/{audio_id}"), 1024 * 1024)
            .unwrap();
        assert_eq!(actual_wav, wav);
        assert_eq!(actual_mime, "audio/wav");
        for declared in ["audio/x-wav", "application/octet-stream"] {
            let alias = first
                .upload_bytes(&project, "alias.wav", declared, wav.clone())
                .unwrap()["asset"]["id"]
                .as_str()
                .unwrap()
                .to_owned();
            let (bytes, mime) = viewer
                .bytes(&format!("/api/assets/{alias}"), 1024 * 1024)
                .unwrap();
            assert_eq!(bytes, wav);
            assert_eq!(mime, "audio/wav");
        }
        let spoof = b"<html><script>throw Error('not media')</script></html>".to_vec();
        let spoof_id = first
            .upload_bytes(&project, "spoof.wav", "audio/wav", spoof.clone())
            .unwrap()["asset"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let (spoof_bytes, spoof_mime) = peer
            .bytes(&format!("/api/assets/{spoof_id}"), 1024 * 1024)
            .unwrap();
        assert_eq!(spoof_bytes, spoof);
        assert_eq!(spoof_mime, "application/octet-stream");
        let mut web = crate::web_panel::WebPanel::default();
        web.open_asset(&a, "audio", "application/octet-stream", wav.clone())
            .unwrap();
        assert!(web.is_open());
        web.close();
        assert!(web.open_asset(&a, "audio", "audio/wav", spoof).is_err());
        let audio = a
            .status()
            .objects
            .iter()
            .find(|o| o.id == "audio")
            .unwrap()
            .clone();
        let mut time_review =
            MediaReview::new(&audio, &a.status().revision, audio_sha.clone(), "audio/wav");
        time_review.state = MediaState {
            kind: "audio".into(),
            time: 1.25,
            duration: 2.,
            paused: true,
            ready: true,
            ..Default::default()
        };
        time_review.start = 1.25;
        time_review.end = 1.75;
        time_review.comment = "선택한 소리 구간".into();
        let operation = time_review.operation(&a, &audio).unwrap();
        apply(&mut a, &mut b, operation);
        let current = a
            .status()
            .objects
            .iter()
            .find(|o| o.id == "audio")
            .unwrap()
            .clone();
        let comment = current.data["review"]["comments"]
            .as_object()
            .unwrap()
            .values()
            .next()
            .unwrap();
        assert_eq!(comment["anchor"]["start"], 1.25);
        assert_eq!(comment["anchor"]["end"], 1.75);
        assert_eq!(comment["anchor"]["sourceFingerprint"], audio_sha);
        time_review.end = 2.1;
        assert!(time_review.operation(&a, &current).is_err());
        time_review.end = 1.75;
        time_review.state.kind = "pdf".into();
        assert!(time_review.operation(&a, &current).is_err());
        let mut view =
            DocumentSession::open(viewer.clone(), &canvas, temp.path().join("viewer")).unwrap();
        wait(|| {
            view.poll();
            view.status().connection == Connection::Online
        });
        assert!(!view.editable());
        assert!(view
            .execute_at_revision(
                vec![crate::canvas::patch("pdf", "title", json!("forbidden"))],
                view.status().revision.clone()
            )
            .is_err());
        assert!(viewer.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4(),"operations":[{"type":"patch","id":"pdf","changes":{"title":"forbidden"}}]}))).is_err());
        let final_pdf = a.status().objects.iter().find(|o| o.id == "pdf").unwrap();
        assert!(final_pdf.data["review"]["comments"]
            .as_object()
            .unwrap()
            .values()
            .any(|c| c["anchor"] == original_comment["anchor"]));
        let result = json!({"schema":1,"success":true,"elapsedMs":began.elapsed().as_millis(),"scope":"Actual authenticated PDF/WAV assets and two Rust DocumentSession clients with MediaReview operation helpers and injected bounded player state; PDF/audio/video engine decoding and native pointer interaction are separate","cases":["authenticated actual PDF upload and peer/viewer download","assetId-only source URI supported","explicit page comment actual WS CAS converges","source bytes fingerprint and opening revision retained","legacy missing review requires initialization; null and foreign remain untouched","foreign data and peer geometry preserved","peer authored comments remain through personal undo/redo","same URI MIME and asset replacement invalidate source","invalid page and not-ready state rejected","actual stale server revision rejected","actual WAV upload and selected time range comment","time bound and wrong player kind rejected","viewer media read distinct from document edit denial","previous source anchors remain unchanged","actual WAV and MIME aliases retain media Content-Type","HTML MIME spoof remains download-only and native-rejected","legacy binary media uses actual bytes for typed adapter"],"mediaMimeSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../crates/wa-core/src/media_mime.rs"))),"serverRoutesSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../crates/wa-server/src/routes.rs"))),"webPanelSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("web_panel.rs"))),"sourceSha256":format!("{:x}",Sha256::digest(include_bytes!("media_review.rs"))),"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"secrets":"No token, file bytes or private paths in public result"});
        let output = std::env::var_os("WA_NATIVE_MEDIA_REVIEW_EVIDENCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                root.join(".analysis/task-runs")
                    .join(format!("rust-media-review-{}.json", uuid::Uuid::new_v4()))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{result}");
        println!("근거: {}", output.display());
    }
}
