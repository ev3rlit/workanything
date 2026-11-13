//! Ephemeral, per-principal editor context. TEMP tables never enter backups or shared CRDTs.
use crate::{auth, personal_owner, store, ApiError, ApiResult, App, Input};
use axum::{extract::State, http::HeaderMap, routing::get, Extension, Json, Router};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::sync::Arc;

pub fn router() -> Router<App> {
    Router::new().route("/ui-design/selection", get(read).post(write))
}
fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TEMP TABLE IF NOT EXISTS ui_design_selections(principal TEXT NOT NULL,window_id TEXT NOT NULL,canvas_id TEXT NOT NULL,value TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(principal,window_id));")?;
    db.execute(
        "DELETE FROM ui_design_selections WHERE expires < ?",
        [store::now()],
    )?;
    Ok(())
}
fn text<'a>(input: &'a Value, name: &str) -> ApiResult<&'a str> {
    input[name]
        .as_str()
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .ok_or_else(|| {
            ApiError::bad(
                "SELECTION_INVALID",
                "선택의 창·문서·요소 식별자를 확인하세요",
            )
        })
}
pub(crate) fn publish(
    db: &Connection,
    principal: &str,
    input: &Value,
    document: &Value,
) -> ApiResult<Value> {
    initialize(db)?;
    let window = text(input, "windowId")?;
    if input["objectId"].is_null() {
        db.execute(
            "DELETE FROM ui_design_selections WHERE principal=? AND window_id=?",
            params![principal, window],
        )?;
        return Ok(json!({"cleared":true}));
    }
    let canvas = text(input, "canvasId")?;
    let object = text(input, "objectId")?;
    let element = text(input, "elementId")?;
    let width = input["width"]
        .as_u64()
        .filter(|width| (240..=2560).contains(width))
        .ok_or_else(|| ApiError::bad("SELECTION_INVALID", "시안 폭은 240~2560 CSS px입니다"))?;
    let value = json!({"windowId":window,"canvasId":canvas,"objectId":object,"elementId":element,"width":width});
    resolve(&value, document)?;
    let count: i64 = db.query_row(
        "SELECT count(*) FROM ui_design_selections WHERE principal=? AND window_id<>?",
        params![principal, window],
        |row| row.get(0),
    )?;
    if count >= 32 {
        return Err(ApiError::bad(
            "SELECTION_LIMIT",
            "열린 선택 창이 너무 많습니다. 사용하지 않는 창을 닫으세요",
        ));
    }
    db.execute("INSERT INTO ui_design_selections VALUES(?,?,?,?,?) ON CONFLICT(principal,window_id) DO UPDATE SET canvas_id=excluded.canvas_id,value=excluded.value,expires=excluded.expires", params![principal,window,canvas,value.to_string(),store::now()+90])?;
    Ok(json!({"published":true,"expiresInSeconds":90,"shared":false}))
}
pub(crate) fn entries(db: &Connection, principal: &str) -> ApiResult<Vec<Value>> {
    initialize(db)?;
    let mut statement =
        db.prepare("SELECT value FROM ui_design_selections WHERE principal=? ORDER BY window_id")?;
    let rows = statement
        .query_map([principal], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(|row| serde_json::from_str(&row).map_err(|_| ApiError::internal()))
        .collect()
}
pub(crate) fn resolve(selection: &Value, document: &Value) -> ApiResult<Value> {
    let objects = document["objects"]
        .as_array()
        .ok_or_else(ApiError::internal)?;
    let object = objects
        .iter()
        .find(|object| object["id"] == selection["objectId"])
        .ok_or_else(|| {
            ApiError::conflict(
                "SELECTION_GONE",
                "선택한 시안이 삭제되었습니다. 다시 선택하세요",
            )
        })?;
    let mut source = object;
    let mut chain = vec![object];
    let mut seen = std::collections::HashSet::new();
    while let Some(base) = source["data"]["uiDesign"]["baseId"].as_str() {
        if !seen.insert(base) || seen.len() > 16 {
            return Err(ApiError::bad(
                "SELECTION_INVALID",
                "공통 화면 참조가 순환합니다",
            ));
        }
        source = objects
            .iter()
            .find(|object| object["id"] == base)
            .ok_or_else(|| ApiError::conflict("SELECTION_GONE", "공통 화면이 삭제되었습니다"))?;
        chain.push(source);
    }
    let id = text(selection, "elementId")?;
    let element = &source["data"]["uiDesign"]["elements"][id];
    if source["kind"] != "ui-design" || !element.is_object() {
        return Err(ApiError::conflict(
            "SELECTION_GONE",
            "선택한 내부 요소가 없습니다. 다시 선택하세요",
        ));
    }
    let mut result = selection.clone();
    result["sourceObjectId"] = source["id"].clone();
    result["element"] = element.clone();
    let mut display = element.clone();
    for variant in chain.iter().rev() {
        if let Some(overrides) = variant["data"]["uiDesign"]["overrides"][id].as_object() {
            for (key, value) in overrides {
                display[key] = value.clone();
            }
        }
    }
    result["displayElement"] = display;
    result["source"] = source["data"]["uiDesign"].clone();
    result["variant"] = object["data"]["uiDesign"].clone();
    result["revision"] = document["revision"].clone();
    result["role"] = document["role"].clone();
    result["format"] = json!("workanything.ui-design-selection.v1");
    Ok(result)
}
pub(crate) fn personal_publish(db: &Connection, input: &Value) -> ApiResult<Value> {
    let document = personal_owner::execute(
        db,
        "documentContext",
        &json!({"id":text(input,"canvasId")?}),
    )?;
    publish(db, "@personal", input, &document)
}
async fn write(
    State(app): State<App>,
    capability: Option<Extension<Arc<personal_owner::Capability>>>,
    headers: HeaderMap,
    Input(input): Input<Value>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    if personal_owner::authorized(capability.as_ref().map(|value| value.0.as_ref()), &headers) {
        let db = store
            .project_files
            .header_connection(&headers)?
            .unwrap_or(&store.db);
        return Ok(Json(personal_publish(db, &input)?));
    }
    let user = auth(&store, &headers)?;
    let document = store.canvas(&user, text(&input, "canvasId")?)?;
    Ok(Json(publish(&store.db, &user, &input, &document)?))
}
async fn read(
    State(app): State<App>,
    capability: Option<Extension<Arc<personal_owner::Capability>>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    if let Some(link) = crate::browser_design::session(&store.db, &headers)? {
        return Ok(Json(crate::browser_design::selection(&store.db, &link)?));
    }
    let personal =
        personal_owner::authorized(capability.as_ref().map(|value| value.0.as_ref()), &headers);
    let user = if personal {
        "@personal".to_owned()
    } else {
        auth(&store, &headers)?
    };
    let mut selections = Vec::new();
    let db = if personal {
        store
            .project_files
            .header_connection(&headers)?
            .unwrap_or(&store.db)
    } else {
        &store.db
    };
    for entry in entries(db, &user)? {
        // Recheck current permissions on every read, including revocation after selection.
        let document = if personal {
            personal_owner::execute(db, "documentContext", &json!({"id":entry["canvasId"]}))
        } else {
            store.canvas(&user, text(&entry, "canvasId")?)
        };
        if let Ok(document) = document {
            match resolve(&entry, &document) {
                Ok(value) => selections.push(value),
                Err(error) => selections.push(json!({"windowId":entry["windowId"],"canvasId":entry["canvasId"],"error":{"code":error.code,"message":error.message}})),
            }
        }
    }
    Ok(Json(json!({"selections":selections,"shared":false})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selection_is_private_temporary_and_resolves_internal_source() {
        let db = Connection::open_in_memory().unwrap();
        let doc = json!({"role":"editor","revision":"r1","objects":[{"id":"home","kind":"ui-design","data":{"uiDesign":{"elements":{"title":{"tag":"h1","text":"hello"}}}}},{"id":"modal","kind":"ui-design","data":{"uiDesign":{"baseId":"home","overrides":{}}}}]});
        let input = json!({"windowId":"one","canvasId":"canvas","objectId":"modal","elementId":"title","width":390});
        publish(&db, "alice", &input, &doc).unwrap();
        assert!(entries(&db, "bob").unwrap().is_empty());
        let resolved = resolve(&entries(&db, "alice").unwrap()[0], &doc).unwrap();
        assert_eq!(resolved["sourceObjectId"], "home");
        assert_eq!(resolved["element"]["text"], "hello");
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM sqlite_master WHERE name='ui_design_selections'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        db.execute("UPDATE ui_design_selections SET expires=0", [])
            .unwrap();
        assert!(entries(&db, "alice").unwrap().is_empty());
    }
}
