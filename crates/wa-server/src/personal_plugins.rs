//! Private registry reuses package/schema validation without creating a team user.
use super::*;
const BUCKET: &str = "plugins";
const HISTORY: &str = "pluginHistory";
fn key(id: &str, version: &str) -> String {
    format!("{id}@{version}")
}
fn record(db: &Connection, id: &str, version: &str) -> ApiResult<Value> {
    crate::personal_owner::get(db, BUCKET, &key(id, version))?.ok_or_else(ApiError::not_found)
}
fn available(record: &Value) -> bool {
    record["installed"] == true && record["enabled"] == true
}
pub(super) fn object_package(db: &Connection, object: &Object) -> ApiResult<Option<Value>> {
    let Some(id) = object.kind.strip_prefix("plugin:") else {
        return Ok(None);
    };
    if object
        .data
        .get("pluginVersion")
        .is_some_and(|value| !value.is_string())
    {
        return Ok(None);
    }
    let mut entries = crate::personal_owner::all(db, BUCKET)?;
    entries.sort_by_key(|record| record["order"].as_u64().unwrap_or(0));
    Ok(entries
        .into_iter()
        .find(|record| {
            let manifest = &record["manifest"];
            manifest["id"] == id
                && manifest["schemaVersion"] == object.content_version
                && manifest["hostApiVersion"] == HOST_API
                && object.data["pluginVersion"]
                    .as_str()
                    .is_none_or(|version| manifest["packageVersion"] == version)
        })
        .filter(available)
        .map(|record| record["manifest"].clone()))
}
fn history_key(canvas: &str, object: &Object) -> String {
    let content = json!({"kind":object.kind,"version":object.content_version,"data":content_data(&object.data),"text":object.text});
    format!(
        "{canvas}:{}:{}",
        object.id,
        store::digest(content.to_string().as_bytes())
    )
}
pub(super) fn historical(db: &Connection, canvas: &str, object: &Object) -> ApiResult<bool> {
    Ok(crate::personal_owner::get(db, HISTORY, &history_key(canvas, object))?.is_some())
}
pub(super) fn remember(db: &Connection, canvas: &str, objects: &[Object]) -> ApiResult<()> {
    for object in objects
        .iter()
        .filter(|object| object.kind.starts_with("plugin:"))
    {
        crate::personal_owner::put(db, HISTORY, &history_key(canvas, object), &json!(true))?;
    }
    Ok(())
}
pub(crate) fn remove_canvas(db: &Connection, canvas: &str) -> ApiResult<()> {
    let prefix = format!("{canvas}:");
    db.execute(
        "DELETE FROM personal_records WHERE bucket=? AND substr(id,1,length(?))=?",
        params![HISTORY, prefix, prefix],
    )?;
    Ok(())
}
pub(crate) fn request(db: &Connection, input: &Value) -> ApiResult<Value> {
    let path = input["path"].as_str().unwrap_or_default();
    let method = input["method"].as_str().unwrap_or("GET");
    let body = &input["body"];
    if !path.starts_with('/') || path.contains(['?', '#']) {
        return Err(ApiError::not_found());
    }
    let parts = path
        .trim_start_matches('/')
        .split('/')
        .map(|segment| {
            percent_encoding::percent_decode_str(segment)
                .decode_utf8()
                .map(|decoded| decoded.into_owned())
                .map_err(|_| ApiError::bad("PLUGIN_PATH", "UTF-8 오브젝트 경로를 확인하세요"))
        })
        .collect::<ApiResult<Vec<_>>>()?;
    let parts = parts.iter().map(String::as_str).collect::<Vec<_>>();
    match parts.as_slice() {
        ["plugins"] if method == "GET" => {
            let worker =
                crate::personal_owner::execute_uncommitted(db, "personalAuth", &Value::Null)?;
            let mut records = crate::personal_owner::all(db, BUCKET)?;
            records.sort_by(|a, b| {
                a["manifest"]["id"]
                    .as_str()
                    .cmp(&b["manifest"]["id"].as_str())
                    .then_with(|| {
                        let version = |v: &Value| {
                            semver::Version::parse(
                                v["manifest"]["packageVersion"].as_str().unwrap_or("0.0.0"),
                            )
                            .unwrap_or_else(|_| semver::Version::new(0, 0, 0))
                        };
                        version(b).cmp(&version(a))
                    })
            });
            let mut recommended = HashSet::new();
            let installation_order = records
                .iter()
                .map(|record| {
                    (
                        key(
                            record["manifest"]["id"].as_str().unwrap(),
                            record["manifest"]["packageVersion"].as_str().unwrap(),
                        ),
                        record["order"].as_u64().unwrap_or(0),
                    )
                })
                .collect::<std::collections::BTreeMap<_, _>>();
            let packages = records
                .iter()
                .map(|record| {
                    let mut manifest = record["manifest"].clone();
                    manifest["enabled"] = record["enabled"].clone();
                    manifest["installed"] = record["installed"].clone();
                    manifest["owner"] = worker["user"]["id"].clone();
                    manifest["recommended"] = json!(
                        available(record)
                            && recommended.insert(manifest["id"].as_str().unwrap().to_owned())
                    );
                    manifest
                })
                .collect::<Vec<_>>();
            Ok(
                json!({"plugins":packages.iter().filter(|p|p["enabled"]==true&&p["installed"]==true).collect::<Vec<_>>(),"packages":packages,"hostApiVersion":HOST_API,"installationOrder":installation_order}),
            )
        }
        ["plugins"] if method == "POST" => {
            let (manifest, assets) = normalize(body)?;
            let id = manifest["id"].as_str().unwrap();
            let version = manifest["packageVersion"].as_str().unwrap();
            let previous = crate::personal_owner::get(db, BUCKET, &key(id, version))?;
            if previous
                .as_ref()
                .is_some_and(|previous| previous["manifest"] != manifest)
            {
                return Err(ApiError::conflict(
                    "PLUGIN_VERSION_IMMUTABLE",
                    "같은 packageVersion의 코드는 바꿀 수 없습니다. 새 버전을 설치하세요",
                ));
            }
            let mut portable = manifest.clone();
            portable["assets"]=json!(assets.into_iter().map(|asset|json!({"path":asset.path,"mime":asset.mime,"base64":STANDARD.encode(&asset.bytes),"sha256":store::digest(&asset.bytes)})).collect::<Vec<_>>());
            let order = previous
                .as_ref()
                .and_then(|previous| previous["order"].as_u64())
                .unwrap_or(crate::personal_owner::all(db, BUCKET)?.len() as u64 + 1);
            crate::personal_owner::put(
                db,
                BUCKET,
                &key(id, version),
                &json!({"manifest":manifest,"package":portable,"enabled":true,"installed":true,"order":order}),
            )?;
            Ok(json!({"ok":true,"plugin":manifest,"reinstalled":previous.is_some()}))
        }
        ["plugins", id, "versions", version, "export"] if method == "GET" => {
            Ok(record(db, id, version)?["package"].clone())
        }
        ["plugins", id, "versions", version] => {
            let mut value = record(db, id, version)?;
            if method == "GET" {
                return Ok(json!({"plugin":value["manifest"],"available":available(&value)}));
            }
            if method == "DELETE" {
                value["installed"] = json!(false);
                value["enabled"] = json!(false);
            } else if method == "POST" {
                if value["installed"] != true {
                    return Err(ApiError::bad(
                        "PLUGIN_NOT_INSTALLED",
                        "패키지를 다시 설치하세요",
                    ));
                }
                value["enabled"] = json!(body["enabled"]
                    .as_bool()
                    .ok_or_else(|| ApiError::bad("PLUGIN_STATE", "enabled는 boolean입니다"))?);
            } else {
                return Err(ApiError::not_found());
            }
            crate::personal_owner::put(db, BUCKET, &key(id, version), &value)?;
            Ok(
                json!({"ok":true,"enabled":value["enabled"],"documentDataPreserved":true,"packageArchived":true}),
            )
        }
        ["canvases", canvas, "plugins", object, "resolve"] if method == "GET" => {
            let state = crate::personal_owner::execute_uncommitted(
                db,
                "documentContext",
                &json!({"id":canvas}),
            )?;
            let objects: Vec<Object> = serde_json::from_value(state["objects"].clone())
                .map_err(|_| ApiError::internal())?;
            let object = objects
                .iter()
                .find(|item| item.id == *object)
                .ok_or_else(ApiError::not_found)?;
            let Some(manifest) = object_package(db, object)? else {
                return Ok(
                    json!({"available":false,"reason":"PLUGIN_UNAVAILABLE","dataPreserved":true}),
                );
            };
            if check_data(&manifest, &object.data).is_err() {
                return Ok(
                    json!({"available":false,"reason":"PLUGIN_SCHEMA","dataPreserved":true}),
                );
            }
            let record = record(
                db,
                manifest["id"].as_str().unwrap(),
                manifest["packageVersion"].as_str().unwrap(),
            )?;
            Ok(json!({"available":true,"plugin":record["package"],"revision":state["revision"]}))
        }
        ["canvases", canvas, "plugins", "migrations", "preview"] if method == "POST" => {
            let state = crate::personal_owner::execute_uncommitted(
                db,
                "documentContext",
                &json!({"id":canvas}),
            )?;
            let input: Preview = serde_json::from_value(body.clone()).map_err(|_| {
                ApiError::bad("PLUGIN_MIGRATION", "버전 전환 요청 형식을 확인하세요")
            })?;
            let target = record(db, &input.plugin_id, &input.target_package_version)?;
            if !available(&target) {
                return Err(ApiError::bad(
                    "PLUGIN_NOT_INSTALLED",
                    "대상 확장 버전을 설치·활성화하세요",
                ));
            }
            preview_value(&target["manifest"], &state, input)
        }
        _ => Err(ApiError::not_found()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::personal_owner::execute;
    fn request(db: &Connection, path: &str, method: &str, body: Value) -> ApiResult<Value> {
        execute(
            db,
            "pluginRequest",
            &json!({"path":path,"method":method,"body":body}),
        )
    }
    fn command(db: &Connection, canvas: &Value, operations: Value) -> ApiResult<Value> {
        execute(
            db,
            "command",
            &json!({"id":canvas,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":store::id(),"operations":operations}}),
        )
    }
    fn manifest() -> Value {
        json!({"id":"org.example.private","version":"1.0.0","schemaVersion":1,"fields":[{"key":"count","type":"integer","required":true}],"defaults":{"count":0},"permissions":["document.read","document.write"],"renderer":{"kind":"iframe","entry":"view.html"},"assets":[{"path":"view.html","mime":"text/html","text":"<button>Own counter</button>"}]})
    }
    #[test]
    fn personal_invalid_original_delete_undo_is_preserved_after_install() {
        let dir = tempfile::tempdir().unwrap();
        let s = store::Store::open(&dir.path().join("owner.db")).unwrap();
        let canvas = execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap()
            ["lastCanvasId"]
            .clone();
        let original = json!({"id":"legacy","kind":"plugin:org.example.private","x":0,"y":0,"width":100,"height":100,"data":{"pluginVersion":"1.0.0","count":"legacy"}});
        command(&s.db, &canvas, json!([{"type":"create","object":original}])).unwrap();
        request(&s.db, "/plugins", "POST", manifest()).unwrap();
        command(&s.db, &canvas, json!([{"type":"delete","id":"legacy"}])).unwrap();
        let restored =
            command(&s.db, &canvas, json!([{"type":"create","object":original}])).unwrap();
        assert_eq!(restored["objects"][0]["data"]["count"], "legacy");
        assert_eq!(
            request(
                &s.db,
                &format!(
                    "/canvases/{}/plugins/legacy/resolve",
                    canvas.as_str().unwrap()
                ),
                "GET",
                Value::Null
            )
            .unwrap()["reason"],
            "PLUGIN_SCHEMA"
        );
        assert!(command(&s.db,&canvas,json!([{"type":"patch","id":"legacy","changes":{"data":{"pluginVersion":"1.0.0","count":"unverified"}}}])).is_err());
    }
    #[test]
    fn personal_resolve_decodes_the_core_utf8_object_id() {
        let dir = tempfile::tempdir().unwrap();
        let s = store::Store::open(&dir.path().join("owner.db")).unwrap();
        let canvas = execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap()
            ["lastCanvasId"]
            .clone();
        request(&s.db, "/plugins", "POST", manifest()).unwrap();
        command(&s.db,&canvas,json!([{"type":"create","object":{"id":"한글:counter/one","kind":"plugin:org.example.private","x":0,"y":0,"width":100,"height":100,"data":{"pluginVersion":"1.0.0","count":1}}}])).unwrap();
        let resolved = request(
            &s.db,
            &format!(
                "/canvases/{}/plugins/%ED%95%9C%EA%B8%80%3Acounter%2Fone/resolve",
                canvas.as_str().unwrap()
            ),
            "GET",
            Value::Null,
        )
        .unwrap();
        assert_eq!(resolved["available"], true);
    }
    #[test]
    fn personal_packages_are_durable_separate_schema_checked_and_account_free() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("owner.db");
        let s = store::Store::open(&file).unwrap();
        let canvas = execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap()
            ["lastCanvasId"]
            .clone();
        request(&s.db, "/plugins", "POST", manifest()).unwrap();
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM users", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM plugin_versions", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        let list = request(&s.db, "/plugins", "GET", Value::Null).unwrap();
        assert_eq!(list["plugins"].as_array().unwrap().len(), 1);
        command(&s.db,&canvas,json!([{"type":"create","object":{"id":"counter","kind":"plugin:org.example.private","x":0,"y":0,"width":100,"height":100,"data":{"pluginVersion":"1.0.0","count":1}}}])).unwrap();
        command(&s.db,&canvas,json!([{"type":"patch","id":"counter","changes":{"data":{"pluginVersion":"1.0.0","count":2}}}])).unwrap();
        assert!(command(&s.db,&canvas,json!([{"type":"patch","id":"counter","changes":{"data":{"pluginVersion":"1.0.0","count":"bad"}}}])).is_err());
        let resolve = format!(
            "/canvases/{}/plugins/counter/resolve",
            canvas.as_str().unwrap()
        );
        assert_eq!(
            request(&s.db, &resolve, "GET", Value::Null).unwrap()["available"],
            true
        );
        let package = request(
            &s.db,
            "/plugins/org.example.private/versions/1.0.0/export",
            "GET",
            Value::Null,
        )
        .unwrap();
        let mut changed = manifest();
        changed["assets"][0]["text"] = json!("changed source");
        assert!(request(&s.db, "/plugins", "POST", changed).is_err());
        request(
            &s.db,
            "/plugins/org.example.private/versions/1.0.0",
            "DELETE",
            Value::Null,
        )
        .unwrap();
        assert_eq!(
            request(&s.db, &resolve, "GET", Value::Null).unwrap()["available"],
            false
        );
        assert!(command(&s.db,&canvas,json!([{"type":"patch","id":"counter","changes":{"data":{"pluginVersion":"1.0.0","count":3}}}])).is_err());
        command(
            &s.db,
            &canvas,
            json!([{"type":"patch","id":"counter","changes":{"x":50}}]),
        )
        .unwrap();
        request(&s.db, "/plugins", "POST", package.clone()).unwrap();
        assert_eq!(
            request(&s.db, &resolve, "GET", Value::Null).unwrap()["plugin"],
            package
        );
        drop(s);
        let s = store::Store::open(&file).unwrap();
        assert_eq!(
            request(&s.db, &resolve, "GET", Value::Null).unwrap()["available"],
            true
        );
        assert_eq!(
            execute(&s.db, "documentContext", &json!({"id":canvas})).unwrap()["objects"][0]["data"]
                ["count"],
            2
        );
    }
    #[test]
    fn personal_migration_uses_common_preview_and_only_own_verified_history() {
        let dir = tempfile::tempdir().unwrap();
        let s = store::Store::open(&dir.path().join("owner.db")).unwrap();
        let canvas = execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap()
            ["lastCanvasId"]
            .clone();
        request(&s.db, "/plugins", "POST", manifest()).unwrap();
        command(&s.db,&canvas,json!([{"type":"create","object":{"id":"counter","kind":"plugin:org.example.private","x":0,"y":0,"width":100,"height":100,"data":{"pluginVersion":"1.0.0","count":4}}}])).unwrap();
        let before = execute(&s.db, "documentContext", &json!({"id":canvas})).unwrap();
        let next = json!({"id":"org.example.private","version":"2.0.0","schemaVersion":2,"fields":[{"key":"value","type":"integer","required":true}],"migrations":[{"from":1,"to":2,"patch":[{"op":"move","from":"/count","path":"/value"}]}]});
        request(&s.db, "/plugins", "POST", next).unwrap();
        let preview = request(
            &s.db,
            &format!(
                "/canvases/{}/plugins/migrations/preview",
                canvas.as_str().unwrap()
            ),
            "POST",
            json!({"pluginId":"org.example.private","targetPackageVersion":"2.0.0"}),
        )
        .unwrap();
        assert_eq!(
            execute(&s.db, "documentContext", &json!({"id":canvas})).unwrap()["revision"],
            before["revision"]
        );
        let changed = execute(
            &s.db,
            "command",
            &json!({"id":canvas,"command":preview["command"]}),
        )
        .unwrap();
        assert_eq!(changed["objects"][0]["data"]["value"], 4);
        let old: Vec<Object> = serde_json::from_value(before["objects"].clone()).unwrap();
        let bytes = STANDARD.decode(changed["state"].as_str().unwrap()).unwrap();
        crate::plugins::validate_personal_change(
            &s.db,
            canvas.as_str().unwrap(),
            &bytes,
            &old,
            None,
        )
        .unwrap();
        assert!(crate::plugins::validate_personal_change(
            &s.db,
            "other-canvas",
            &bytes,
            &old,
            None
        )
        .is_err());
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM users", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}
