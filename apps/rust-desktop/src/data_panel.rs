use egui::{Color32, Ui};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use wa_client::DocumentSession;
use wa_core::{Object, Operation};

#[derive(Clone, Default, Serialize, Deserialize)]
struct Table {
    #[serde(default)]
    columns: BTreeMap<String, Column>,
    #[serde(default)]
    rows: BTreeMap<String, Row>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Column {
    id: String,
    label: String,
    order: f64,
}
#[derive(Clone, Serialize, Deserialize)]
struct Row {
    id: String,
    order: f64,
    cells: BTreeMap<String, String>,
}
#[derive(Default)]
pub struct DataPanel {
    active: String,
    filter: String,
    sort: String,
    descending: bool,
    comment: String,
    option: String,
    card: BTreeMap<String, String>,
    column: String,
    assignee: String,
    related: String,
    schema_target: String,
    validation: String,
    validation_source: String,
    anchor_kind: String,
    page: u32,
    start: f64,
    end: f64,
    x: f64,
    y: f64,
}

pub fn defaults(kind: &str) -> Value {
    let mut data = json!({"review":{"namespace":wa_core::REVIEW_NAMESPACE,"status":"proposed","relatedIds":{},"options":{},"votes":{},"comments":{}}});
    if kind == "table" {
        data["table"] = json!({"columns":{"a":{"id":"a","label":"항목","order":0},"b":{"id":"b","label":"내용","order":1}},"rows":{"r":{"id":"r","order":0,"cells":{"a":"","b":""}}}});
    }
    if kind == "board" {
        data["board"] = json!({"columns":{"todo":{"id":"todo","title":"할 일","order":0},"doing":{"id":"doing","title":"진행","order":1},"done":{"id":"done","title":"완료","order":2}},"cards":{}});
    }
    if kind == "decision" {
        data["review"]["options"] = json!({"accept":{"id":"accept","title":"채택","order":0},"revise":{"id":"revise","title":"보완 필요","order":1}});
    }
    if kind == "request" {
        data["request"] = json!({"method":"GET","urlTemplate":"","snapshots":{}});
    }
    if kind == "script" {
        data["script"] = json!({"namespace":"workanything.script.v1","inputs":{},"values":{}});
    }
    if kind == "shader" {
        data["shader"] = json!({"namespace":"workanything.shader.v1","uniforms":{}});
    }
    data
}
impl DataPanel {
    pub fn show(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        object: &Object,
        members: &[Value],
    ) -> Result<(), String> {
        if self.active != object.id {
            self.active = object.id.clone();
            self.filter.clear();
            self.sort.clear();
            self.comment.clear();
            self.validation.clear();
        }
        let mut data = object.data.clone();
        let before = data.clone();
        if !session.editable() {
            match object.kind.as_str() {
                "table" => self.table(ui, &mut data, false)?,
                "jsonschema" => self.schema(ui, session, object),
                "request" => crate::request_panel::shared_ui(ui, &mut data, false),
                _ => crate::content::json_tree(ui, "공유 내용", &data),
            }
            return Ok(());
        }
        match object.kind.as_str() {
            "table" => self.table(ui, &mut data, true)?,
            "board" => self.board(ui, &mut data, members),
            "decision" => self.decision(ui, &mut data, session, members),
            "jsonschema" => self.schema(ui, session, object),
            "openapi" => self.openapi(ui, session, object)?,
            "request" => crate::request_panel::shared_ui(ui, &mut data, true),
            _ => {}
        }
        if !object.kind.starts_with("plugin:") {
            egui::CollapsingHeader::new("의견과 검토")
                .id_salt((&object.id, "review"))
                .show(ui, |ui| self.review(ui, &mut data, session, object));
        }
        if data != before {
            session
                .execute(vec![crate::canvas::patch(&object.id, "data", data)])
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    fn table(&mut self, ui: &mut Ui, data: &mut Value, editable: bool) -> Result<(), String> {
        let mut table: Table = serde_json::from_value(data["table"].clone())
            .map_err(|e| format!("표 원본을 보존했습니다: {e}"))?;
        let original = serde_json::to_value(&table).map_err(|e| e.to_string())?;
        ui.horizontal_wrapped(|ui| {
            if ui
                .add_enabled(
                    editable && table.columns.len() < 100,
                    egui::Button::new("열 추가"),
                )
                .clicked()
            {
                let id = uuid::Uuid::new_v4().to_string();
                table.columns.insert(
                    id.clone(),
                    Column {
                        id,
                        label: "새 열".into(),
                        order: table.columns.len() as f64,
                    },
                );
            }
            if ui
                .add_enabled(
                    editable
                        && table.rows.len() < 1000
                        && table.rows.len() * table.columns.len() < 10000,
                    egui::Button::new("행 추가"),
                )
                .clicked()
            {
                let id = uuid::Uuid::new_v4().to_string();
                table.rows.insert(
                    id.clone(),
                    Row {
                        id,
                        order: table.rows.len() as f64,
                        cells: table
                            .columns
                            .keys()
                            .map(|id| (id.clone(), String::new()))
                            .collect(),
                    },
                );
            }
        });
        ui.horizontal(|ui| {
            ui.label("개인 필터");
            ui.text_edit_singleline(&mut self.filter);
        });
        egui::ComboBox::from_label("개인 정렬")
            .selected_text(
                table
                    .columns
                    .get(&self.sort)
                    .map(|c| c.label.as_str())
                    .unwrap_or("원래 순서"),
            )
            .show_ui(ui, |ui| {
                ui.selectable_value(&mut self.sort, String::new(), "원래 순서");
                for c in table.columns.values() {
                    ui.selectable_value(&mut self.sort, c.id.clone(), &c.label);
                }
            });
        ui.checkbox(&mut self.descending, "내림차순");
        let mut columns: Vec<_> = table.columns.values().cloned().collect();
        columns.sort_by(|a, b| a.order.total_cmp(&b.order));
        let mut rows: Vec<_> = table
            .rows
            .values()
            .filter(|r| {
                self.filter.is_empty()
                    || r.cells
                        .values()
                        .any(|v| v.to_lowercase().contains(&self.filter.to_lowercase()))
            })
            .cloned()
            .collect();
        rows.sort_by(|a, b| {
            let c = if self.sort.is_empty() {
                a.order.total_cmp(&b.order)
            } else {
                let a = a.cells.get(&self.sort).map(String::as_str).unwrap_or("");
                let b = b.cells.get(&self.sort).map(String::as_str).unwrap_or("");
                match (a.parse::<f64>(), b.parse::<f64>()) {
                    (Ok(a), Ok(b)) => a.total_cmp(&b),
                    _ => a.cmp(b),
                }
            };
            if self.descending {
                c.reverse()
            } else {
                c
            }
        });
        if !columns.is_empty() {
            egui::ScrollArea::horizontal()
                .id_salt("table-scroll")
                .show(ui, |ui| {
                    egui_extras::TableBuilder::new(ui)
                        .striped(true)
                        .resizable(true)
                        .max_scroll_height(260.0)
                        .columns(
                            egui_extras::Column::initial(125.0).at_least(70.0),
                            columns.len() + 1,
                        )
                        .header(26.0, |mut row| {
                            for c in &columns {
                                row.col(|ui| {
                                    let value = &mut table.columns.get_mut(&c.id).unwrap().label;
                                    ui.add_enabled(
                                        editable,
                                        egui::TextEdit::singleline(value).desired_width(110.0),
                                    );
                                });
                            }
                            row.col(|ui| {
                                ui.label("행");
                            });
                        })
                        .body(|body| {
                            body.rows(28.0, rows.len(), |mut row| {
                                let id = &rows[row.index()].id;
                                for c in &columns {
                                    row.col(|ui| {
                                        if let Some(r) = table.rows.get_mut(id) {
                                            let mut value =
                                                r.cells.get(&c.id).cloned().unwrap_or_default();
                                            if ui
                                                .add_enabled(
                                                    editable,
                                                    egui::TextEdit::singleline(&mut value)
                                                        .id_salt((id, &c.id))
                                                        .desired_width(110.0),
                                                )
                                                .changed()
                                            {
                                                r.cells.insert(c.id.clone(), value);
                                            }
                                        }
                                    });
                                }
                                row.col(|ui| {
                                    if ui
                                        .add_enabled(editable, egui::Button::new("삭제"))
                                        .clicked()
                                    {
                                        table.rows.remove(id);
                                    }
                                });
                            })
                        });
                });
        }
        ui.horizontal(|ui| {
            if ui
                .add_enabled(editable, egui::Button::new("CSV 가져오기"))
                .clicked()
            {
                if let Some(path) = rfd::FileDialog::new()
                    .add_filter("CSV", &["csv"])
                    .pick_file()
                {
                    let result = std::fs::read_to_string(path)
                        .map_err(|e| e.to_string())
                        .and_then(|s| parse_csv(&s));
                    match result {
                        Ok(value) => table = value,
                        Err(error) => self.validation = error,
                    }
                }
            }
            if ui.button("CSV 저장").clicked() {
                if let Some(path) = rfd::FileDialog::new()
                    .set_file_name("table.csv")
                    .save_file()
                {
                    match write_csv(&table)
                        .and_then(|bytes| std::fs::write(path, bytes).map_err(|e| e.to_string()))
                    {
                        Ok(_) => {}
                        Err(error) => self.validation = error,
                    }
                }
            }
        });
        if !self.validation.is_empty() {
            ui.colored_label(Color32::DARK_RED, &self.validation);
        }
        let value = serde_json::to_value(table).map_err(|e| e.to_string())?;
        if value.to_string().len() > 900 * 1024 {
            return Err("표는 최대 900KiB입니다".into());
        }
        if value != original {
            merge_table(&mut data["table"], &value);
        }
        Ok(())
    }
    fn board(&mut self, ui: &mut Ui, data: &mut Value, members: &[Value]) {
        let mut board = data["board"].clone();
        if !board.is_object() {
            board = defaults("board")["board"].clone();
        }
        let original = board.clone();
        let columns: Vec<_> = board["columns"]
            .as_object()
            .map(|m| {
                crate::content::ordered(m.values())
                    .into_iter()
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        ui.horizontal(|ui| {
            ui.add(egui::TextEdit::singleline(&mut self.column).hint_text("새 열 이름"));
            if ui
                .add_enabled(
                    columns.len() < 100 && !self.column.trim().is_empty(),
                    egui::Button::new("열 추가"),
                )
                .clicked()
            {
                let id = uuid::Uuid::new_v4().to_string();
                board["columns"][&id] =
                    json!({"id":id,"title":std::mem::take(&mut self.column),"order":columns.len()});
            }
        });
        for (column_index, column) in columns.iter().enumerate() {
            let id = column["id"].as_str().unwrap_or("");
            egui::CollapsingHeader::new(column["title"].as_str().unwrap_or("열")).id_salt(id).default_open(true).show(ui,|ui|{
                let mut title=column["title"].as_str().unwrap_or("").to_owned();if ui.text_edit_singleline(&mut title).changed(){board["columns"][id]["title"]=json!(title);}
                let cards:Vec<_>=board["cards"].as_object().map(|cards|crate::content::ordered(cards.values().filter(|c|c["columnId"]==id)).into_iter().cloned().collect()).unwrap_or_default();
                ui.horizontal(|ui|{if ui.add_enabled(column_index>0,egui::Button::new("열 위로")).clicked(){swap_order(&mut board["columns"],&columns,column_index,column_index-1);}
if ui.add_enabled(column_index+1<columns.len(),egui::Button::new("열 아래로")).clicked(){swap_order(&mut board["columns"],&columns,column_index,column_index+1);}
if ui.add_enabled(cards.is_empty(),egui::Button::new("빈 열 삭제")).clicked(){if let Some(columns)=board["columns"].as_object_mut(){columns.remove(id);}}});
                for (index,card) in cards.iter().enumerate() {let card_id=card["id"].as_str().unwrap_or("");ui.push_id(card_id,|ui|{
                    let mut title=card["title"].as_str().unwrap_or("").to_owned();if ui.text_edit_singleline(&mut title).changed(){board["cards"][card_id]["title"]=json!(title);}
                    let mut column_id=id.to_owned();egui::ComboBox::from_label("이동").selected_text(column["title"].as_str().unwrap_or(id)).show_ui(ui,|ui|{for c in &columns{let k=c["id"].as_str().unwrap_or("");ui.selectable_value(&mut column_id,k.to_owned(),c["title"].as_str().unwrap_or(k));}});if column_id!=id{board["cards"][card_id]["columnId"]=json!(column_id);board["cards"][card_id]["order"]=json!(board["cards"].as_object().map_or(0,|m|m.len()));}
                    let mut assignee=card["assigneeId"].as_str().unwrap_or("").to_owned();person(ui,&mut assignee,members);if assignee!=card["assigneeId"].as_str().unwrap_or(""){board["cards"][card_id]["assigneeId"]=json!(assignee);}
                    ui.horizontal(|ui|{if ui.add_enabled(index>0,egui::Button::new("↑")).clicked(){swap_order(&mut board["cards"],&cards,index,index-1);}
if ui.add_enabled(index+1<cards.len(),egui::Button::new("↓")).clicked(){swap_order(&mut board["cards"],&cards,index,index+1);}
if ui.small_button("카드 삭제").clicked(){if let Some(cards)=board["cards"].as_object_mut(){cards.remove(card_id);}}});
                });}
                ui.horizontal(|ui|{let draft=self.card.entry(id.into()).or_default();ui.add(egui::TextEdit::singleline(draft).hint_text("새 카드"));if ui.add_enabled(cards.len()<1000&&!draft.trim().is_empty(),egui::Button::new("추가")).clicked(){let key=uuid::Uuid::new_v4().to_string();board["cards"][&key]=json!({"id":key,"title":std::mem::take(draft),"columnId":id,"order":board["cards"].as_object().map_or(0,|m|m.len())});}});
            });
        }
        if board != original {
            data["board"] = board;
        }
    }
    fn decision(
        &mut self,
        ui: &mut Ui,
        data: &mut Value,
        session: &DocumentSession,
        members: &[Value],
    ) {
        let mut review = review_data(data);
        let original = review.clone();
        let mut status = review["status"].as_str().unwrap_or("proposed").to_owned();
        egui::ComboBox::from_label("결정 상태")
            .selected_text(&status)
            .show_ui(ui, |ui| {
                for (id, label) in [
                    ("proposed", "검토 중"),
                    ("accepted", "채택"),
                    ("superseded", "대체됨"),
                ] {
                    ui.selectable_value(&mut status, id.into(), label);
                }
            });
        if status != review["status"].as_str().unwrap_or("proposed") {
            review["status"] = json!(status);
        }
        self.assignee = review["assigneeId"].as_str().unwrap_or("").into();
        person(ui, &mut self.assignee, members);
        if self.assignee != review["assigneeId"].as_str().unwrap_or("") {
            review["assigneeId"] = json!(self.assignee);
        }
        egui::ComboBox::from_label("관련 오브젝트")
            .selected_text(&self.related)
            .show_ui(ui, |ui| {
                for o in &session.status().objects {
                    ui.selectable_value(&mut self.related, o.id.clone(), &o.title);
                }
            });
        if ui.button("관련 항목 연결").clicked() && !self.related.is_empty() {
            review["relatedIds"][&self.related] = json!(true);
        }
        if ui.button("현재 revision을 검토한 것으로 기록").clicked() {
            review["reviewedRevision"] = json!(session.status().revision);
        }
        ui.horizontal(|ui|{ui.add(egui::TextEdit::singleline(&mut self.option).hint_text("투표 선택지"));if ui.button("선택지 추가").clicked()&&!self.option.trim().is_empty(){let id=uuid::Uuid::new_v4().to_string();review["options"][&id]=json!({"id":id,"title":std::mem::take(&mut self.option),"order":review["options"].as_object().map_or(0,|o|o.len())});}});
        let options = review["options"].as_object().cloned().unwrap_or_default();
        if let Some(auth) = session.api().auth() {
            for (id, option) in options {
                let count = review["votes"]
                    .as_object()
                    .map_or(0, |votes| votes.values().filter(|v| **v == id).count());
                if ui
                    .selectable_label(
                        review["votes"][&auth.user.id] == id,
                        format!("{} · {}표", option["title"].as_str().unwrap_or(""), count),
                    )
                    .clicked()
                {
                    review["votes"][&auth.user.id] = json!(id);
                }
            }
        }
        if review != original {
            data["review"] = review;
        }
    }
    fn review(
        &mut self,
        ui: &mut Ui,
        data: &mut Value,
        session: &DocumentSession,
        object: &Object,
    ) {
        if data.get("review").is_some_and(|r| {
            r.get("namespace")
                .is_some_and(|n| n != wa_core::REVIEW_NAMESPACE)
        }) {
            ui.label("다른 형식의 검토 원본을 보존합니다.");
            return;
        }
        let mut review = review_data(data);
        let original = review.clone();
        let comments = review["comments"].as_object().cloned().unwrap_or_default();
        for (id, comment) in comments {
            ui.group(|ui| {
                ui.strong(comment["authorName"].as_str().unwrap_or("작성자"));
                ui.label(comment["text"].as_str().unwrap_or(""));
                ui.small(comment["createdAt"].as_str().unwrap_or(""));
                let status = comment["status"].as_str().unwrap_or("open");
                ui.horizontal(|ui| {
                    ui.label(status);
                    if ui
                        .button(if status == "resolved" {
                            "재검토"
                        } else {
                            "해결"
                        })
                        .clicked()
                    {
                        review["comments"][&id]["status"] = json!(if status == "resolved" {
                            "needs-review"
                        } else {
                            "resolved"
                        });
                    }
                });
            });
        }
        ui.add(
            egui::TextEdit::multiline(&mut self.comment)
                .hint_text("이 오브젝트에 의견 남기기")
                .desired_rows(3),
        );
        egui::ComboBox::from_label("의견 위치")
            .selected_text(if self.anchor_kind.is_empty() {
                "오브젝트"
            } else {
                &self.anchor_kind
            })
            .show_ui(ui, |ui| {
                for kind in ["object", "pdf", "time", "image-point"] {
                    ui.selectable_value(&mut self.anchor_kind, kind.into(), kind);
                }
            });
        match self.anchor_kind.as_str() {
            "pdf" => {
                ui.add(
                    egui::DragValue::new(&mut self.page)
                        .range(1..=10000)
                        .prefix("페이지 "),
                );
            }
            "time" => {
                ui.add(
                    egui::DragValue::new(&mut self.start)
                        .range(0.0..=86400.0)
                        .prefix("시작 초 "),
                );
                ui.add(
                    egui::DragValue::new(&mut self.end)
                        .range(self.start..=86400.0)
                        .prefix("끝 초 "),
                );
            }
            "image-point" => {
                ui.add(
                    egui::DragValue::new(&mut self.x)
                        .range(0.0..=100000.0)
                        .prefix("원본 X "),
                );
                ui.add(
                    egui::DragValue::new(&mut self.y)
                        .range(0.0..=100000.0)
                        .prefix("원본 Y "),
                );
            }
            _ => {}
        }
        let image_dimensions = object.data["imageView"]["sourceWidth"]
            .as_f64()
            .zip(object.data["imageView"]["sourceHeight"].as_f64());
        let anchor_valid = self.anchor_kind != "image-point"
            || image_dimensions
                .is_some_and(|(w, h)| w > 0. && h > 0. && self.x <= w && self.y <= h);
        if !anchor_valid {
            ui.label("이미지의 원본 크기를 확인하고 범위 안의 좌표를 입력하세요.");
        }
        if ui
            .add_enabled(
                anchor_valid && !self.comment.trim().is_empty(),
                egui::Button::new("의견 게시"),
            )
            .clicked()
        {
            if let Some(auth) = session.api().auth() {
                let id = uuid::Uuid::new_v4().to_string();
                let source_ref =
                    if matches!(self.anchor_kind.as_str(), "image-point" | "time" | "pdf") {
                        object.data["url"].as_str().unwrap_or(&object.id)
                    } else {
                        &object.id
                    };
                let mut anchor = json!({"kind":if self.anchor_kind.is_empty(){"object"}else{&self.anchor_kind},"sourceRevision":session.status().revision,"sourceTitle":object.title,"sourceRef":source_ref});
                match self.anchor_kind.as_str() {
                    "pdf" => anchor["page"] = json!(self.page.max(1)),
                    "time" => {
                        anchor["start"] = json!(self.start);
                        anchor["end"] = json!(self.end.max(self.start));
                    }
                    "image-point" => {
                        anchor["x"] = json!(self.x);
                        anchor["y"] = json!(self.y);
                        anchor["sourceWidth"] = object.data["imageView"]["sourceWidth"].clone();
                        anchor["sourceHeight"] = object.data["imageView"]["sourceHeight"].clone();
                    }
                    _ => {}
                }
                review["comments"][&id] = json!({"id":id,"authorId":auth.user.id,"authorName":auth.user.name,"text":std::mem::take(&mut self.comment),"createdAt":chrono::Utc::now().to_rfc3339(),"anchor":anchor,"status":"open"});
            }
        }
        if review != original {
            data["review"] = review;
        }
    }
    fn schema(&mut self, ui: &mut Ui, session: &DocumentSession, object: &Object) {
        let target = session
            .status()
            .objects
            .iter()
            .find(|o| o.id == self.schema_target);
        let fingerprint = format!(
            "{}\0{}\0{}",
            object.text,
            self.schema_target,
            target.map_or("", |o| o.text.as_str())
        );
        if !self.validation.is_empty() && self.validation_source != fingerprint {
            ui.colored_label(
                Color32::from_rgb(146, 91, 0),
                "검사 후 원문이 바뀌었습니다. 다시 검사하세요.",
            );
        }
        egui::ComboBox::from_label("검증할 JSON")
            .selected_text(&self.schema_target)
            .show_ui(ui, |ui| {
                for o in session.status().objects.iter().filter(|o| o.kind == "json") {
                    ui.selectable_value(&mut self.schema_target, o.id.clone(), &o.title);
                }
            });
        if ui.button("스키마로 검사").clicked() {
            self.validation_source = fingerprint;
            let result = (|| -> Result<(), String> {
                let schema: Value =
                    serde_json::from_str(&object.text).map_err(|e| e.to_string())?;
                deny_external_refs(&schema)?;
                let target = session
                    .status()
                    .objects
                    .iter()
                    .find(|o| o.id == self.schema_target)
                    .ok_or("JSON을 선택하세요")?;
                let value: Value = serde_json::from_str(&target.text).map_err(|e| e.to_string())?;
                jsonschema::validate(&schema, &value).map_err(|e| e.to_string())
            })();
            self.validation = match result {
                Ok(()) => format!(
                    "선택한 JSON이 현재 스키마를 통과했습니다 · {}",
                    session.status().revision
                ),
                Err(e) => e,
            };
        }
        ui.label(&self.validation);
    }
    fn openapi(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        object: &Object,
    ) -> Result<(), String> {
        let spec: Value = serde_json::from_str(&object.text).map_err(|e| e.to_string())?;
        if !spec["openapi"]
            .as_str()
            .is_some_and(|s| s.starts_with("3."))
        {
            ui.label("OpenAPI 3.x JSON 원문을 입력하세요.");
            return Ok(());
        }
        let base = spec["servers"][0]["url"].as_str().unwrap_or("");
        for (path, item) in spec["paths"].as_object().into_iter().flatten() {
            for (method, operation) in item.as_object().into_iter().flatten().filter(|(m, _)| {
                [
                    "get", "head", "post", "put", "patch", "delete", "options", "trace",
                ]
                .contains(&m.as_str())
            }) {
                egui::CollapsingHeader::new(format!("{} {path}",method.to_uppercase())).show(ui,|ui|{ui.label(operation["summary"].as_str().unwrap_or(""));crate::content::json_tree(ui,"요청·응답",operation);if ui.button("요청 오브젝트로 복사").clicked(){let id=uuid::Uuid::new_v4().to_string();let request=Object{id,kind:"request".into(),title:format!("{} {path}",method.to_uppercase()),x:object.x+object.width+24.0,y:object.y,width:420.0,height:320.0,z:object.z+1.0,color:"#ffffff".into(),parent_id:None,text:String::new(),data:json!({"request":{"method":method.to_uppercase(),"urlTemplate":format!("{base}{path}"),"snapshots":{}}}),content_version:1};if let Err(e)=session.execute(vec![Operation::Create{object:request}]){self.validation=e.to_string();}}});
            }
        }
        Ok(())
    }
}
fn swap_order(map: &mut Value, values: &[Value], a: usize, b: usize) {
    for (index, value) in values.iter().enumerate() {
        let target = if index == a {
            b
        } else if index == b {
            a
        } else {
            index
        };
        if let Some(id) = value["id"].as_str() {
            map[id]["order"] = json!(target);
        }
    }
}
fn review_data(data: &Value) -> Value {
    let mut review = data
        .get("review")
        .cloned()
        .unwrap_or_else(|| defaults("decision")["review"].clone());
    for key in ["comments", "votes", "options", "relatedIds"] {
        if !review[key].is_object() {
            review[key] = json!({});
        }
    }
    review
}
fn merge_table(original: &mut Value, value: &Value) {
    for key in ["columns", "rows"] {
        if let (Some(old), Some(new)) = (original[key].as_object_mut(), value[key].as_object()) {
            old.retain(|id, _| new.contains_key(id));
            for (id, item) in new {
                let entry = old.entry(id.clone()).or_insert_with(|| json!({}));
                if let (Some(entry), Some(fields)) = (entry.as_object_mut(), item.as_object()) {
                    entry.extend(fields.clone());
                }
            }
        }
    }
}
fn person(ui: &mut Ui, id: &mut String, members: &[Value]) {
    egui::ComboBox::from_label("담당자")
        .selected_text(
            members
                .iter()
                .find(|m| m["id"] == *id)
                .and_then(|m| m["name"].as_str())
                .unwrap_or(if id.is_empty() { "미지정" } else { id }),
        )
        .show_ui(ui, |ui| {
            ui.selectable_value(id, String::new(), "미지정");
            for member in members {
                ui.selectable_value(
                    id,
                    member["id"].as_str().unwrap_or("").into(),
                    member["name"].as_str().unwrap_or("참여자"),
                );
            }
        });
}
fn deny_external_refs(value: &Value) -> Result<(), String> {
    match value {
        Value::Object(map) => {
            if map
                .get("$ref")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.starts_with('#'))
            {
                return Err(
                    "외부 $ref는 자동 조회하지 않습니다. 문서 내부 참조로 가져오세요".into(),
                );
            }
            for v in map.values() {
                deny_external_refs(v)?;
            }
        }
        Value::Array(values) => {
            for v in values {
                deny_external_refs(v)?;
            }
        }
        _ => {}
    }
    Ok(())
}
fn parse_csv(source: &str) -> Result<Table, String> {
    if source.len() > 900 * 1024 {
        return Err("CSV는 최대 900KiB입니다".into());
    }
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(source.as_bytes());
    let headers = reader.headers().map_err(|e| e.to_string())?.clone();
    let records = reader
        .records()
        .take(1001)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let width = headers.len().max(
        records
            .iter()
            .map(csv::StringRecord::len)
            .max()
            .unwrap_or(0),
    );
    if width == 0 || width > 100 || records.len() > 1000 || width * records.len() > 10000 {
        return Err("표는 1~100열·1000행·10000셀 이내입니다".into());
    }
    let columns: Vec<_> = (0..width)
        .map(|i| Column {
            id: uuid::Uuid::new_v4().to_string(),
            label: headers
                .get(i)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| format!("열 {}", i + 1)),
            order: i as f64,
        })
        .collect();
    let rows = records
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let id = uuid::Uuid::new_v4().to_string();
            (
                id.clone(),
                Row {
                    id,
                    order: i as f64,
                    cells: columns
                        .iter()
                        .enumerate()
                        .map(|(i, c)| (c.id.clone(), r.get(i).unwrap_or("").into()))
                        .collect(),
                },
            )
        })
        .collect();
    Ok(Table {
        columns: columns.into_iter().map(|c| (c.id.clone(), c)).collect(),
        rows,
    })
}
fn write_csv(table: &Table) -> Result<Vec<u8>, String> {
    let mut writer = csv::WriterBuilder::new()
        .quote_style(csv::QuoteStyle::Always)
        .terminator(csv::Terminator::CRLF)
        .from_writer(Vec::new());
    let mut columns: Vec<_> = table.columns.values().collect();
    columns.sort_by(|a, b| a.order.total_cmp(&b.order));
    writer
        .write_record(columns.iter().map(|c| &c.label))
        .map_err(|e| e.to_string())?;
    let mut rows: Vec<_> = table.rows.values().collect();
    rows.sort_by(|a, b| a.order.total_cmp(&b.order));
    for row in rows {
        writer
            .write_record(
                columns
                    .iter()
                    .map(|c| row.cells.get(&c.id).map(String::as_str).unwrap_or("")),
            )
            .map_err(|e| e.to_string())?;
    }
    writer.into_inner().map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn csv_preserves_korean_quotes_newlines_and_duplicate_columns() {
        let t = parse_csv("이름,이름\r\n\"가,나\",\"줄1\n줄2\"\r\n\"따옴\"\"표\",\"🙂\"").unwrap();
        let bytes = write_csv(&t).unwrap();
        let r = parse_csv(std::str::from_utf8(&bytes).unwrap()).unwrap();
        assert_eq!(r.columns.len(), 2);
        assert_eq!(r.rows.len(), 2);
        assert!(String::from_utf8(bytes).unwrap().contains("따옴\"\"표"));
    }
    #[test]
    fn schema_never_fetches_external_refs() {
        assert!(
            deny_external_refs(&json!({"properties":{"x":{"$ref":"file:///etc/passwd"}}})).is_err()
        );
        assert!(deny_external_refs(&json!({"$ref":"#/$defs/x"})).is_ok());
    }
    #[test]
    fn merely_showing_table_and_board_preserves_source_and_unknown_fields() {
        let mut panel = DataPanel::default();
        let mut table = defaults("table");
        table["table"]["future"] = json!({"keep":true});
        table["table"]["rows"]["r"]["cells"] = json!({});
        let table_before = table.clone();
        let mut board = defaults("board");
        board["board"]["cards"]["card"] =
            json!({"id":"card","title":"원본","columnId":"todo","order":0});
        let board_before = board.clone();
        let ctx = egui::Context::default();
        let _ = ctx.run(egui::RawInput::default(), |ctx| {
            egui::CentralPanel::default().show(ctx, |ui| {
                panel.table(ui, &mut table, true).unwrap();
                panel.board(ui, &mut board, &[]);
            });
        });
        assert_eq!(table, table_before);
        assert_eq!(board, board_before);
    }
}
