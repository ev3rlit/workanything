use serde_json::json;
use wa_core::Object;

pub const TEMPLATES: &[(&str, &str)] = &[
    ("feature", "기능 검토"),
    ("api", "API 설계"),
    ("bug", "버그 재현"),
];
pub fn create(kind: &str, x: f64, y: f64, z: f64) -> Result<Vec<Object>, String> {
    let title = TEMPLATES
        .iter()
        .find(|(id, _)| *id == kind)
        .ok_or("알 수 없는 템플릿입니다")?
        .1;
    let object = |kind: &str, title: &str, x, y, width, height, z| {
        Object{id:uuid::Uuid::new_v4().to_string(),kind:kind.into(),title:title.into(),x,y,width,height,z,color:"#ffffff".into(),parent_id:None,text:match kind{"openapi"=>"{\n  \"openapi\": \"3.1.0\",\n  \"info\": {\"title\": \"API 계약\", \"version\": \"1.0.0\"},\n  \"paths\": {}\n}","jsonschema"=>"{\n  \"type\": \"object\",\n  \"properties\": {},\n  \"required\": []\n}",_=>""}.into(),data:crate::data_panel::defaults(kind),content_version:1}
    };
    let mut section = object("section", title, x, y, 1280., 920., z);
    section.color = "#edf2ff".into();
    section.data = json!({"template":{"id":kind,"version":1}});
    let mut a = object(
        if kind == "api" { "openapi" } else { "board" },
        match kind {
            "api" => "API 계약",
            "bug" => "재현·수정 작업",
            _ => "구현·검토 작업",
        },
        x + 32.,
        y + 48.,
        640.,
        400.,
        z + 1.,
    );
    let mut b = object(
        match kind {
            "api" => "request",
            "bug" => "table",
            _ => "jsonschema",
        },
        match kind {
            "api" => "명시적 요청 검증",
            "bug" => "기대·실제 결과",
            _ => "인수 데이터 계약",
        },
        x + 720.,
        y + 48.,
        480.,
        400.,
        z + 2.,
    );
    let mut decision = object(
        "decision",
        &format!("{title} 결정"),
        x + 32.,
        y + 500.,
        1160.,
        340.,
        z + 3.,
    );
    decision.text = match kind {
        "api" => "요청·응답 계약과 선택 이유를 기록하세요.",
        "bug" => "재현 단계, 수정 근거와 재검증 결과를 기록하세요.",
        _ => "검토 이유와 인수 조건을 기록하세요.",
    }
    .into();
    for child in [&mut a, &mut b, &mut decision] {
        child.parent_id = Some(section.id.clone());
    }
    decision.data["review"]["relatedIds"] = json!({(a.id.clone()):true,(b.id.clone()):true});
    Ok(vec![section, a, b, decision])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn each_template_has_valid_shared_parent_and_internal_review_targets() {
        for (kind, _) in TEMPLATES {
            let objects = create(kind, 90., 120., 10.).unwrap();
            let state = wa_core::state(&wa_core::new_doc());
            let command = wa_core::Command {
                protocol_version: 1,
                schema_version: 1,
                idempotency_key: uuid::Uuid::new_v4().to_string(),
                expected_revision: None,
                operations: objects
                    .iter()
                    .cloned()
                    .map(|object| wa_core::Operation::Create { object })
                    .collect(),
            };
            wa_core::command(&state, &command).unwrap();
            assert!(objects[1..]
                .iter()
                .all(|o| o.parent_id.as_deref() == Some(objects[0].id.as_str())));
            assert_eq!(
                objects[3].data["review"]["relatedIds"][&objects[1].id],
                true
            );
            assert_eq!(objects[0].data["template"]["id"], *kind);
        }
    }
}
