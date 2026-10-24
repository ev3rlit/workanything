//! Shared request templates and reviewed responses. Credentials and request bodies
//! belong exclusively to the device binding, never to these document controls.
use egui::Ui;
use serde_json::{json, Value};
use wa_core::{Object, Operation};

pub const METHODS: [&str; 7] = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];
const MAX_SNAPSHOT_BYTES: usize = 256 * 1024;

pub fn template(object: &Object) -> Result<(String, String), String> {
    if object.kind != "request" || !object.data["request"].is_object() {
        return Err("요청 템플릿 형식을 확인하세요. 원문을 보존했습니다.".into());
    }
    let request = &object.data["request"];
    let method = request["method"].as_str().unwrap_or("GET");
    if !METHODS.contains(&method) {
        return Err("이 템플릿의 HTTP 메서드는 지원하지 않습니다.".into());
    }
    Ok((
        method.into(),
        request["urlTemplate"].as_str().unwrap_or("").into(),
    ))
}

/// Suggest a public reference without credentials, query values or fragment.
/// The user still reviews path segments before explicitly publishing it.
pub fn public_url(value: &str) -> String {
    let Ok(mut url) = reqwest::Url::parse(value) else {
        return String::new();
    };
    if !matches!(url.scheme(), "http" | "https") {
        return String::new();
    }
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_query(None);
    url.set_fragment(None);
    url.to_string()
}

pub fn shared_ui(ui: &mut Ui, data: &mut Value, editable: bool) {
    let Some(request) = data.get_mut("request").filter(|value| value.is_object()) else {
        ui.label("요청 템플릿 형식을 확인하세요. 원문은 보존됩니다.");
        return;
    };
    let mut url = request["urlTemplate"].as_str().unwrap_or("").to_owned();
    let mut method = request["method"].as_str().unwrap_or("GET").to_owned();
    ui.label("공유 URL 템플릿 · 비밀번호와 개인 쿼리 값은 넣지 마세요");
    ui.add_enabled_ui(editable, |ui| {
        if ui
            .add(
                egui::TextEdit::singleline(&mut url)
                    .id_salt("shared-request-url")
                    .desired_width(f32::INFINITY),
            )
            .changed()
        {
            request["urlTemplate"] = json!(url);
        }
        egui::ComboBox::from_label("공유 요청 메서드")
            .selected_text(&method)
            .show_ui(ui, |ui| {
                for candidate in METHODS {
                    if ui
                        .selectable_value(&mut method, candidate.into(), candidate)
                        .changed()
                    {
                        request["method"] = json!(method);
                    }
                }
            });
    });
    ui.small(
        "실행은 ‘브라우저·창·HTTP → HTTP · OpenAPI’에서 템플릿을 불러온 뒤 내 기기에 요청합니다.",
    );
    let mut snapshots = request["snapshots"]
        .as_object()
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
    snapshots.sort_by(|(a_id, a), (b_id, b)| {
        a["order"]
            .as_f64()
            .unwrap_or(0.)
            .total_cmp(&b["order"].as_f64().unwrap_or(0.))
            .then(a_id.cmp(b_id))
    });
    let mut remove = None;
    ui.strong(format!("공유된 응답 {}개", snapshots.len()));
    for (id, snapshot) in snapshots {
        egui::CollapsingHeader::new(format!(
            "HTTP {} · {}",
            snapshot["status"],
            snapshot["observedAt"].as_str().unwrap_or("")
        ))
        .id_salt(("request-snapshot", id))
        .show(ui, |ui| {
            ui.label(format!(
                "{} {}",
                snapshot["request"]["method"].as_str().unwrap_or(""),
                snapshot["request"]["url"].as_str().unwrap_or("")
            ));
            egui::ScrollArea::vertical()
                .id_salt(id)
                .max_height(260.)
                .show(ui, |ui| {
                    ui.monospace(snapshot["body"].as_str().unwrap_or(""));
                });
            if ui
                .add_enabled(editable, egui::Button::new("스냅샷 삭제"))
                .clicked()
            {
                remove = Some(id.clone());
            }
        });
    }
    if let Some(id) = remove {
        request["snapshots"].as_object_mut().unwrap().remove(&id);
    }
}

pub fn snapshot_operation(
    object: &Object,
    result: &Value,
    source: &Value,
    body: &str,
    url: &str,
) -> Result<Operation, String> {
    if object.kind != "request" || source["objectId"] != object.id {
        return Err("응답을 실행한 요청 오브젝트를 선택하세요.".into());
    }
    if result["binary"] == true
        || result["status"].as_u64().is_none()
        || body.len() > MAX_SNAPSHOT_BYTES
    {
        return Err("텍스트 응답만 공유할 수 있습니다. 본문은 256KiB 이내로 줄이세요.".into());
    }
    let mut data = object.data.clone();
    if !data["request"].is_object() || !data["request"]["snapshots"].is_object() {
        return Err("공유 응답 형식을 확인하세요. 기존 원문은 보존했습니다.".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let order = data["request"]["snapshots"].as_object().unwrap().len();
    data["request"]["snapshots"][&id] = json!({
        "id": id, "order": order, "observedAt": source["observedAt"],
        "status": result["status"], "elapsedMs": result["elapsedMs"],
        "truncated": result["truncated"] == true || result["body"] != body,
        "body": body, "contentType": result["headers"]["content-type"],
        "request": {"method": source["method"], "url": url}
    });
    Ok(crate::canvas::patch(&object.id, "data", data))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request() -> Object {
        serde_json::from_value(json!({"id":"request-one","kind":"request","title":"API","x":0,"y":0,"width":400,"height":300,"z":0,"data":{"request":{"method":"POST","urlTemplate":"https://example.invalid/items/{id}","snapshots":{}},"foreign":{"keep":true}}})).unwrap()
    }
    #[test]
    fn reviewed_snapshot_uses_executed_method_and_only_reviewed_body() {
        let object = request();
        assert_eq!(
            template(&object).unwrap(),
            ("POST".into(), "https://example.invalid/items/{id}".into())
        );
        let result = json!({"status":200,"body":"private response","headers":{"content-type":"application/json","x-secret":"do-not-share"},"elapsedMs":3,"truncated":false});
        let source =
            json!({"objectId":object.id,"method":"POST","observedAt":"2026-10-22T00:00:00Z"});
        let Operation::Patch { changes, .. } =
            snapshot_operation(&object, &result, &source, "reviewed", "public reference").unwrap()
        else {
            panic!("patch required")
        };
        assert_eq!(changes["data"]["foreign"]["keep"], true);
        let snapshot = changes["data"]["request"]["snapshots"]
            .as_object()
            .unwrap()
            .values()
            .next()
            .unwrap();
        assert_eq!(snapshot["body"], "reviewed");
        assert_eq!(snapshot["request"]["method"], "POST");
        assert_eq!(snapshot["truncated"], true);
        assert!(!changes["data"].to_string().contains("do-not-share"));
        assert!(!changes["data"].to_string().contains("private response"));
        let mut other = object.clone();
        other.id = "other".into();
        assert!(snapshot_operation(&other, &result, &source, "", "").is_err());
        assert!(snapshot_operation(
            &object,
            &json!({"status":200,"binary":true}),
            &source,
            "",
            ""
        )
        .is_err());
        assert!(snapshot_operation(
            &object,
            &result,
            &source,
            &"가".repeat(MAX_SNAPSHOT_BYTES / 3 + 1),
            ""
        )
        .is_err());
    }
    #[test]
    fn public_reference_drops_private_url_parts() {
        assert_eq!(
            public_url("https://user:secret@example.invalid/path?token=secret#private"),
            "https://example.invalid/path"
        );
        assert_eq!(public_url("file:///private/path"), "");
    }
}

#[cfg(test)]
#[path = "request_api_tests.rs"]
mod api_tests;
