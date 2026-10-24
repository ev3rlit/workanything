//! Derived document navigation index. CRDT state remains authoritative.
use crate::*;
use axum::{
    extract::{Query, State},
    routing::{get, post},
    Router,
};
use rusqlite::{params, Connection};
use serde::Deserialize;
use wa_core::Object;
pub const INFO_ID: &str = "workanything-canvas-info";
pub const INFO_NAMESPACE: &str = "workanything.canvas-info.v1";
pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS canvas_summaries(canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,revision TEXT NOT NULL,status TEXT NOT NULL,category TEXT NOT NULL,summary TEXT NOT NULL); CREATE INDEX IF NOT EXISTS canvas_summary_filter ON canvas_summaries(status,category);")?;
    Ok(())
}
fn metadata(object: &Object) -> bool {
    ["variable", "theme", "font", "library", "canvas-info"].contains(&object.kind.as_str())
        || (!object.kind.starts_with("plugin:")
            && object
                .data
                .pointer("/libraryMember/namespace")
                .and_then(Value::as_str)
                == Some("workanything.library-member.v1")
            && object
                .data
                .pointer("/libraryMember/libraryId")
                .and_then(Value::as_str)
                .is_some()
            && object
                .data
                .pointer("/libraryMember/sourceId")
                .and_then(Value::as_str)
                .is_some())
}
pub fn summary(objects: &[Object]) -> Value {
    let info = objects.iter().find(|o| o.id == INFO_ID);
    let conflict = info.is_some_and(|o| {
        o.kind != "canvas-info"
            || o.data
                .pointer("/canvasInfo/namespace")
                .and_then(Value::as_str)
                != Some(INFO_NAMESPACE)
            || o.data.pointer("/canvasInfo/status").is_some_and(|v| {
                !v.as_str()
                    .is_some_and(|s| matches!(s, "draft" | "active" | "archived"))
            })
            || o.data.pointer("/canvasInfo/category").is_some_and(|v| {
                !v.as_str()
                    .is_some_and(|s| matches!(s, "board" | "design-system"))
            })
    });
    let data = info.map(|o| &o.data["canvasInfo"]);
    let status = if conflict {
        "unknown"
    } else {
        match data.and_then(|d| d.get("status")) {
            None => "active",
            Some(value) => value
                .as_str()
                .filter(|s| matches!(*s, "draft" | "active" | "archived"))
                .unwrap_or("unknown"),
        }
    };
    let category = if conflict {
        "unknown"
    } else {
        match data.and_then(|d| d.get("category")) {
            None => "board",
            Some(value) => value
                .as_str()
                .filter(|s| matches!(*s, "board" | "design-system"))
                .unwrap_or("unknown"),
        }
    };
    let visible: Vec<&Object> = objects
        .iter()
        .filter(|o| !metadata(o) && o.data["hidden"] != true)
        .collect();
    let frames = visible
        .iter()
        .filter(|o| ["frame", "section"].contains(&o.kind.as_str()) && o.parent_id.is_none())
        .count();
    let preview:Vec<Value>=visible.iter().filter(|o|o.parent_id.is_none()).take(24).map(|o|json!({"id":o.id,"kind":o.kind,"x":o.x,"y":o.y,"width":o.width,"height":o.height,"color":o.color})).collect();
    let description = if conflict {
        String::new()
    } else {
        info.map(|object| object.text.trim().chars().take(500).collect::<String>())
            .unwrap_or_default()
    };
    json!({"status":status,"category":category,"description":description,"metadataConflict":conflict,"objectCount":visible.len(),"frameCount":frames,"preview":preview})
}
pub fn record(db: &Connection, canvas: &str, revision: &str, objects: &[Object]) -> ApiResult<()> {
    let value = summary(objects);
    db.execute("INSERT INTO canvas_summaries VALUES(?,?,?,?,?) ON CONFLICT(canvas_id) DO UPDATE SET revision=excluded.revision,status=excluded.status,category=excluded.category,summary=excluded.summary",params![canvas,revision,value["status"].as_str(),value["category"].as_str(),value.to_string()])?;
    Ok(())
}
fn rebuild_batch(s: &Store, user: &str) -> ApiResult<(usize, i64)> {
    let mut stmt=s.db.prepare("SELECT c.id,c.revision,c.state FROM canvases c JOIN members m ON m.project_id=c.project_id LEFT JOIN canvas_summaries d ON d.canvas_id=c.id WHERE m.user_id=? AND (d.canvas_id IS NULL OR d.revision!=c.revision OR CASE WHEN json_valid(d.summary) THEN json_type(d.summary,'$.description') IS NULL ELSE 1 END) ORDER BY c.updated DESC,c.id LIMIT 64")?;
    let rows = stmt
        .query_map([user], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Vec<u8>>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);
    let tx = s.db.unchecked_transaction()?;
    for (canvas, revision, bytes) in &rows {
        record(
            &tx,
            canvas,
            revision,
            &wa_core::objects(&wa_core::load(bytes)?)?,
        )?;
    }
    tx.commit()?;
    let pending=s.db.query_row("SELECT COUNT(*) FROM canvases c JOIN members m ON m.project_id=c.project_id LEFT JOIN canvas_summaries d ON d.canvas_id=c.id WHERE m.user_id=? AND (d.canvas_id IS NULL OR d.revision!=c.revision OR CASE WHEN json_valid(d.summary) THEN json_type(d.summary,'$.description') IS NULL ELSE 1 END)",[user],|r|r.get(0))?;
    Ok((rows.len(), pending))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Filter {
    project_id: Option<String>,
    status: Option<String>,
    category: Option<String>,
    search: Option<String>,
    sort: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    ids: Option<String>,
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/dashboard", get(list))
        .route("/dashboard/rebuild", post(rebuild))
}
async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Query(q): Query<Filter>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let (processed, pending) = rebuild_batch(&s, &user)?;
    let status = q.status.as_deref().filter(|s| *s != "all");
    let category = q.category.as_deref().filter(|s| *s != "all");
    if status.is_some_and(|s| !matches!(s, "draft" | "active" | "archived" | "unknown"))
        || category.is_some_and(|s| !matches!(s, "board" | "design-system" | "unknown"))
    {
        return Err(ApiError::bad(
            "DASHBOARD_FILTER",
            "지원하는 문서 분류를 선택하세요",
        ));
    }
    let search = q.search.unwrap_or_default();
    if search.len() > 500 {
        return Err(ApiError::bad(
            "DASHBOARD_FILTER",
            "검색어는 500byte까지입니다",
        ));
    }
    let pattern = format!(
        "%{}%",
        search
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    let ids = q
        .ids
        .map(|raw| {
            if raw.len() > 66000 {
                return Err(ApiError::bad(
                    "DASHBOARD_FILTER",
                    "최근 문서 범위가 너무 큽니다",
                ));
            }
            let values: Vec<&str> = raw.split(',').filter(|v| !v.is_empty()).collect();
            if values.len() > 500 || values.iter().any(|v| v.len() > 128) {
                return Err(ApiError::bad(
                    "DASHBOARD_FILTER",
                    "최근 문서는 최대 500개 ID입니다",
                ));
            }
            Ok(serde_json::to_string(&values).unwrap())
        })
        .transpose()?;
    let order = match q.sort.as_deref().unwrap_or("updated") {
        "updated" => "c.updated DESC,c.id",
        "oldest" => "c.updated ASC,c.id",
        "title" => "c.title COLLATE NOCASE ASC,c.id",
        "title-desc" => "c.title COLLATE NOCASE DESC,c.id",
        "recent" if ids.is_some() => {
            "CAST((SELECT key FROM json_each(?6) WHERE value=c.id LIMIT 1) AS INTEGER),c.id"
        }
        _ => {
            return Err(ApiError::bad(
                "DASHBOARD_FILTER",
                "지원하는 정렬을 선택하세요",
            ))
        }
    };
    let limit = q.limit.unwrap_or(36).clamp(1, 100);
    let offset = q.offset.unwrap_or(0);
    const WHERE:&str="FROM canvases c JOIN projects p ON p.id=c.project_id JOIN members m ON m.project_id=c.project_id JOIN canvas_summaries d ON d.canvas_id=c.id AND d.revision=c.revision WHERE m.user_id=?1 AND (?2 IS NULL OR c.project_id=?2) AND (?3 IS NULL OR d.status=?3) AND (?4 IS NULL OR d.category=?4) AND c.title LIKE ?5 ESCAPE '\\' AND (?6 IS NULL OR c.id IN (SELECT value FROM json_each(?6)))";
    let total: i64 = s.db.query_row(
        &format!("SELECT COUNT(*) {WHERE}"),
        params![user, q.project_id, status, category, pattern, ids],
        |r| r.get(0),
    )?;
    let mut stmt=s.db.prepare(&format!("SELECT c.id,c.title,c.project_id,p.title,m.role,c.revision,c.updated,d.summary {WHERE} ORDER BY {order} LIMIT ?7 OFFSET ?8"))?;
    let rows = stmt
        .query_map(
            params![
                user,
                q.project_id,
                status,
                category,
                pattern,
                ids,
                limit,
                offset
            ],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, String>(7)?,
                ))
            },
        )?
        .collect::<Result<Vec<_>, _>>()?;
    let documents=rows.into_iter().map(|(id,title,project,project_title,role,revision,updated,raw)|{let summary:Value=serde_json::from_str(&raw).map_err(|_|ApiError::bad("DASHBOARD_INDEX","문서 색인을 다시 생성하세요. 원본 CRDT는 변경하지 않았습니다"))?;Ok(json!({"id":id,"title":title,"projectId":project,"projectTitle":project_title,"role":role,"revision":revision,"updatedAt":updated,"summary":summary}))}).collect::<ApiResult<Vec<_>>>()?;
    Ok(Json(
        json!({"documents":documents,"total":total,"offset":offset,"limit":limit,"index":{"processed":processed,"pending":pending,"authoritative":false}}),
    ))
}
async fn rebuild(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    s.db.execute("DELETE FROM canvas_summaries WHERE canvas_id IN (SELECT c.id FROM canvases c JOIN members m ON m.project_id=c.project_id WHERE m.user_id=?)",[&user])?;
    let (processed, pending) = rebuild_batch(&s, &user)?;
    Ok(Json(
        json!({"ok":true,"processed":processed,"pending":pending,"documentMutated":false}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn derived_index_rebuilds_from_crdt_without_altering_source_and_is_member_scoped() {
        let root = std::env::temp_dir().join(format!("wa-dashboard-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut s = Store::open(&root.join("db.sqlite")).unwrap();
        let a = s
            .register("a@dashboard.test", "Alice", "fixture-password-123")
            .unwrap();
        let b = s
            .register("b@dashboard.test", "Bob", "fixture-password-123")
            .unwrap();
        let user = a["user"]["id"].as_str().unwrap();
        let project = s.create_project(user, "Navigation").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_string();
        let canvas = s.create_canvas(user, &project, "Draft").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_string();
        let payload = json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"classify","expectedRevision":null,"operations":[{"type":"create","object":{"id":INFO_ID,"kind":"canvas-info","x":0,"y":0,"width":1,"height":1,"data":{"canvasInfo":{"namespace":INFO_NAMESPACE,"status":"draft","category":"design-system"}}}},{"type":"create","object":{"id":"visible","kind":"sticky","x":20,"y":20,"width":200,"height":100,"text":"do not leak in preview"}}]});
        let command = serde_json::from_value(payload.clone()).unwrap();
        s.apply(
            user,
            &canvas,
            store::ApplyRequest {
                key: "classify",
                payload: &payload,
                expected: None,
                command: Some(&command),
                update: None,
            },
        )
        .unwrap();
        let before: (Vec<u8>, String) =
            s.db.query_row(
                "SELECT state,revision FROM canvases WHERE id=?",
                [&canvas],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        let cached: String =
            s.db.query_row(
                "SELECT summary FROM canvas_summaries WHERE canvas_id=?",
                [&canvas],
                |r| r.get(0),
            )
            .unwrap();
        let value: Value = serde_json::from_str(&cached).unwrap();
        assert_eq!(value["status"], "draft");
        assert_eq!(value["category"], "design-system");
        assert_eq!(value["objectCount"], 1);
        assert!(!cached.contains("do not leak"));
        s.db.execute("DELETE FROM canvas_summaries", []).unwrap();
        assert_eq!(
            rebuild_batch(&s, b["user"]["id"].as_str().unwrap()).unwrap(),
            (0, 0)
        );
        assert_eq!(rebuild_batch(&s, user).unwrap(), (1, 0));
        let after: (Vec<u8>, String) =
            s.db.query_row(
                "SELECT state,revision FROM canvases WHERE id=?",
                [&canvas],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(before, after);
        drop(s);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn reserved_id_collision_is_preserved_and_plugin_metadata_is_opaque() {
        let make = |id: &str, kind: &str, data: Value| {
            serde_json::from_value::<Object>(
                json!({"id":id,"kind":kind,"x":0,"y":0,"width":100,"height":100,"data":data}),
            )
            .unwrap()
        };
        let value = summary(&[
            make(
                INFO_ID,
                "plugin:foreign",
                json!({"canvasInfo":{"status":"draft"}}),
            ),
            make(
                "opaque",
                "plugin:foreign",
                json!({"libraryMember":{"namespace":"workanything.library-member.v1","libraryId":"x","sourceId":"y"}}),
            ),
        ]);
        assert_eq!(value["metadataConflict"], true);
        assert_eq!(value["status"], "unknown");
        assert_eq!(value["objectCount"], 2);
    }
    #[test]
    fn description_uses_only_canonical_metadata_and_preserves_korean_boundaries() {
        let mut info: Object=serde_json::from_value(json!({"id":INFO_ID,"kind":"canvas-info","x":0,"y":0,"width":1,"height":1,"text":"한".repeat(501),"data":{"canvasInfo":{"namespace":INFO_NAMESPACE}}})).unwrap();
        let value = summary(&[info.clone()]);
        assert_eq!(value["description"].as_str().unwrap().chars().count(), 500);
        assert_eq!(value["objectCount"], 0);
        assert_eq!(info.text.chars().count(), 501);
        info.kind = "plugin:foreign".into();
        let value = summary(&[info]);
        assert_eq!(value["description"], "");
        assert_eq!(value["metadataConflict"], true);
    }
}
