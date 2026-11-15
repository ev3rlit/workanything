//! Raster Data URLs are ingress, never the durable representation of a new image.
//! Call normalization inside the owner's document transaction, after CAS/receipts.
use crate::{store, ApiError, ApiResult};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};
use serde_json::Value;
use std::collections::HashMap;
use wa_core::{Command, Object, Operation};

fn bad(message: &str) -> ApiError {
    ApiError::bad("IMAGE_INPUT", message)
}
pub(crate) fn is_data(value: &str) -> bool {
    value
        .get(..5)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("data:"))
}
pub(crate) fn decode(url: &str) -> ApiResult<(Vec<u8>, String)> {
    if url.len() > crate::media::MAX_BYTES.div_ceil(3) * 4 + 64 {
        return Err(bad("Base64 이미지는 디코딩 후 최대 8MiB입니다"));
    }
    let (header, encoded) = url
        .split_once(',')
        .ok_or_else(|| bad("이미지 Data URL 형식을 확인하세요"))?;
    let mime = match header.to_ascii_lowercase().as_str() {
        "data:image/png;base64" => "image/png",
        "data:image/jpeg;base64" => "image/jpeg",
        "data:image/webp;base64" => "image/webp",
        _ => return Err(bad("Base64 이미지는 PNG·JPEG·WebP만 지원합니다 (SVG 제외)")),
    };
    // data-url handles the URL envelope; base64's strict decoder rejects corrupt
    // padding/trailing bits that forgiving URL decoders might silently accept.
    data_url::DataUrl::process(url).map_err(|_| bad("이미지 Data URL 형식 오류"))?;
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| bad("손상된 이미지 Base64입니다"))?;
    inspect(&bytes, mime)?;
    Ok((bytes, mime.into()))
}
pub(crate) fn inspect(bytes: &[u8], mime: &str) -> ApiResult<()> {
    let expected = match mime {
        "image/png" => image::ImageFormat::Png,
        "image/jpeg" => image::ImageFormat::Jpeg,
        "image/webp" => image::ImageFormat::WebP,
        _ => return Err(bad("PNG·JPEG·WebP 이미지가 필요합니다")),
    };
    if image::guess_format(bytes).ok() != Some(expected) {
        return Err(bad("이미지 MIME과 실제 파일 형식이 일치하지 않습니다"));
    }
    crate::media::inspect(bytes, mime).map_err(|error| bad(&error.message))?;
    Ok(())
}
const PATHS: [&str; 3] = ["/url", "/imageSize/sourceUrl", "/imageView/sourceUrl"];
fn replace(value: &mut Value, replacements: &HashMap<String, String>) {
    match value {
        Value::String(s) => {
            if let Some(url) = replacements.get(s) {
                *s = url.clone();
            }
        }
        Value::Array(values) => values.iter_mut().for_each(|v| replace(v, replacements)),
        Value::Object(values) => values.values_mut().for_each(|v| replace(v, replacements)),
        _ => {}
    }
}
fn normalize_data(
    data: &mut Value,
    before: Option<&Value>,
    save: &mut impl FnMut(&[u8], &str) -> ApiResult<String>,
    seen: &mut HashMap<String, String>,
) -> ApiResult<()> {
    let mut replacements = HashMap::new();
    for path in PATHS {
        if let Some(raw) = data
            .pointer(path)
            .and_then(Value::as_str)
            .filter(|s| is_data(s))
        {
            if before.and_then(|v| v.pointer(path)).and_then(Value::as_str) == Some(raw) {
                continue;
            }
            let url = if let Some(url) = seen.get(raw) {
                url.clone()
            } else {
                let (bytes, mime) = decode(raw)?;
                let url = save(&bytes, &mime)?;
                seen.insert(raw.into(), url.clone());
                url
            };
            replacements.insert(raw.into(), url);
        }
    }
    replace(data, &replacements);
    Ok(())
}
/// Sequentially resolve kinds and partial patches, without ever applying raw
/// Base64 to Yrs (otherwise its deleted items can retain the large string).
pub(crate) fn normalize(
    command: &Command,
    before: &[Object],
    mut save: impl FnMut(&[u8], &str) -> ApiResult<String>,
) -> ApiResult<Command> {
    let mut result = command.clone();
    let mut objects: HashMap<String, Object> =
        before.iter().cloned().map(|o| (o.id.clone(), o)).collect();
    let mut seen = HashMap::new();
    for operation in &mut result.operations {
        match operation {
            Operation::Create { object } => {
                if object.kind == "image" {
                    normalize_data(&mut object.data, None, &mut save, &mut seen)?;
                }
                objects.insert(object.id.clone(), object.clone());
            }
            Operation::Patch { id, changes } => {
                if let Some(old) = objects.get_mut(id) {
                    let kind = changes
                        .get("kind")
                        .and_then(Value::as_str)
                        .unwrap_or(&old.kind)
                        .to_owned();
                    if kind == "image" && old.kind != "image" && !changes.contains_key("data") {
                        changes.insert("data".into(), old.data.clone());
                    }
                    if let Some(data) = changes.get_mut("data") {
                        if kind == "image" {
                            normalize_data(
                                data,
                                (old.kind == "image").then_some(&old.data),
                                &mut save,
                                &mut seen,
                            )?;
                        }
                        // Core Patch replaces the supplied data object.
                        old.data = data.clone();
                    }
                    old.kind = kind;
                }
            }
            Operation::Delete { id } => {
                objects.remove(id);
            }
            _ => {}
        }
    }
    Ok(result)
}
pub(crate) fn check_change(
    db: &Connection,
    scope: &str,
    canvas: &str,
    before: &[Object],
    after: &[Object],
    trusted_restore: bool,
) -> ApiResult<()> {
    // An undo may restore a legacy source after deletion/replacement. Remember
    // only digests, only on an actual edit, in the existing private record store.
    // Reading/displaying a legacy image creates no record and never rewrites it.
    let key = |id: &str, path: &str, raw: &str| {
        store::digest(
            serde_json::json!([scope, canvas, id, path, raw])
                .to_string()
                .as_bytes(),
        )
    };
    for old in before.iter().filter(|o| o.kind == "image") {
        let next = after.iter().find(|o| o.id == old.id && o.kind == "image");
        for path in PATHS {
            if let Some(raw) = old
                .data
                .pointer(path)
                .and_then(Value::as_str)
                .filter(|s| is_data(s))
            {
                if next
                    .and_then(|o| o.data.pointer(path))
                    .and_then(Value::as_str)
                    != Some(raw)
                {
                    crate::personal_owner::put(
                        db,
                        "image-input-history",
                        &key(&old.id, path, raw),
                        &Value::Bool(true),
                    )?;
                }
            }
        }
    }
    if trusted_restore {
        return Ok(());
    }
    for object in after.iter().filter(|o| o.kind == "image") {
        let old = before
            .iter()
            .find(|o| o.id == object.id && o.kind == "image");
        for path in PATHS {
            if let Some(raw) = object
                .data
                .pointer(path)
                .and_then(Value::as_str)
                .filter(|s| is_data(s))
            {
                if old
                    .and_then(|o| o.data.pointer(path))
                    .and_then(Value::as_str)
                    != Some(raw)
                    && crate::personal_owner::get(
                        db,
                        "image-input-history",
                        &key(&object.id, path, raw),
                    )? != Some(Value::Bool(true))
                {
                    return Err(bad("새 Base64 이미지는 이미지 입력 또는 공통 create/patch/apply 명령으로 첨부 저장 후 적용하세요"));
                }
            }
        }
    }
    Ok(())
}
pub(crate) fn personal(
    db: &Connection,
    canvas: &str,
    bytes: &[u8],
    mime: &str,
) -> ApiResult<String> {
    let id = store::id();
    db.execute(
        "INSERT INTO personal_assets VALUES(?,?,?,?,?)",
        params![id, canvas, "image", mime, bytes],
    )?;
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='project_asset_hashes')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        db.execute(
            "INSERT INTO project_asset_hashes VALUES(?,?)",
            params![id, store::digest(bytes)],
        )?;
    }
    Ok(format!("personal-asset:{id}"))
}
pub(crate) fn team(db: &Connection, project: &str, bytes: &[u8], mime: &str) -> ApiResult<String> {
    let id = store::id();
    // SQLite is the existing canonical copy. Optional S3 delivery can backfill
    // on read, exactly as recovered attachments do; no remote call in a DB tx.
    db.execute(
        "INSERT INTO assets VALUES(?,?,?,?,?,?)",
        params![id, project, "image", mime, bytes, store::now()],
    )?;
    Ok(format!("/api/assets/{id}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn raster(format: image::ImageFormat, width: u32, height: u32) -> String {
        let mut output = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, height)
            .write_to(&mut output, format)
            .unwrap();
        format!(
            "data:{};base64,{}",
            format.to_mime_type(),
            STANDARD.encode(output.into_inner())
        )
    }
    fn command(key: &str, url: &str) -> Command {
        serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":key,"operations":[{"type":"create","object":{"id":key,"kind":"image","x":0,"y":0,"width":100,"height":100,"data":{"url":url,"imageSize":{"sourceUrl":url,"width":2,"height":3},"imageView":{"namespace":"workanything.image-view.v1","sourceUrl":url,"sourceWidth":2,"sourceHeight":3,"crop":{"x":0,"y":0,"width":0.5,"height":1}}}}}]})).unwrap()
    }
    #[test]
    fn raster_validation_checks_decoding_format_and_limits() {
        for format in [
            image::ImageFormat::Png,
            image::ImageFormat::Jpeg,
            image::ImageFormat::WebP,
        ] {
            assert!(decode(&raster(format, 2, 3)).is_ok());
        }
        let png = raster(image::ImageFormat::Png, 2, 3);
        for invalid in [
            png.replace("image/png", "image/jpeg"),
            format!("{png}\n"),
            "data:image/png;base64,AAAA".into(),
            "data:image/svg+xml;base64,PHN2Zy8+".into(),
            "data:text/html;base64,SGk=".into(),
            "data:image/png;base64,%%%".into(),
            format!("data:image/png;base64,{}", "A".repeat(12 * 1024 * 1024)),
            raster(image::ImageFormat::Png, 8193, 1),
            raster(image::ImageFormat::Png, 4001, 4000),
        ] {
            assert!(decode(&invalid).is_err());
        }
        let (mut bytes, mime) = decode(&png).unwrap();
        bytes.truncate(bytes.len() / 2);
        assert!(inspect(&bytes, &mime).is_err());
    }
    #[test]
    fn personal_atomic_failure_replay_patch_and_legacy_reads() {
        let directory = tempfile::tempdir().unwrap();
        let s = store::Store::open(&directory.path().join("db")).unwrap();
        let run = |action: &str, p: &Value| crate::personal_owner::execute(&s.db, action, p);
        let canvas = run("ensurePersonalWorkspace", &Value::Null).unwrap()["lastCanvasId"].clone();
        let url = raster(image::ImageFormat::Png, 2, 3);
        let cmd = command("image", &url);
        let input = json!({"id":canvas,"command":cmd});
        s.db.execute_batch("CREATE TRIGGER fail_document BEFORE INSERT ON personal_documents BEGIN SELECT RAISE(ABORT,'disk failure'); END;").unwrap();
        assert!(run("command", &input).is_err());
        let count = || {
            s.db.query_row("SELECT count(*) FROM personal_assets", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        };
        assert_eq!(count(), 0);
        s.db.execute_batch("DROP TRIGGER fail_document").unwrap();
        let result = run("command", &input).unwrap();
        assert_eq!(run("command", &input).unwrap(), result);
        assert_eq!(count(), 1);
        let data = &result["objects"][0]["data"];
        assert_eq!(data["url"], data["imageView"]["sourceUrl"]);
        assert_eq!(data["imageView"]["crop"]["width"], 0.5);
        let state = STANDARD.decode(result["state"].as_str().unwrap()).unwrap();
        assert!(!state.windows(10).any(|b| b == b"data:image"));
        let mut conflict = input.clone();
        conflict["command"]["operations"][0]["object"]["title"] = json!("changed");
        assert_eq!(
            run("command", &conflict).unwrap_err().code,
            "IDEMPOTENCY_CONFLICT"
        );
        let mut stale = command("stale", &url);
        stale.expected_revision = Some("old".into());
        assert!(run("command", &json!({"id":canvas,"command":stale})).is_err());
        let invalid = json!({"id":canvas,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"invalid","operations":[{"type":"patch","id":"image","changes":{"data":{"url":"data:image/png;base64,%%%"}}}]}});
        assert!(run("command", &invalid).is_err());
        assert_eq!(count(), 1);
        assert_eq!(
            run("readDocument", &json!({"id":canvas})).unwrap()["state"],
            result["state"]
        );
        let patch = json!({"id":canvas,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"patch","operations":[{"type":"patch","id":"image","changes":{"data":{"url":url,"imageSize":{"sourceUrl":url,"width":2,"height":3}}}}]}});
        assert!(!run("command", &patch).unwrap()["objects"]
            .to_string()
            .contains("data:image"));
        // Construct a historical fixture through the old core, not the new ingress.
        let (legacy, _, _) = wa_core::command(
            &wa_core::state(&wa_core::new_doc()),
            &command("legacy", &url),
        )
        .unwrap();
        s.db.execute(
            "UPDATE personal_documents SET state=? WHERE id=?",
            params![legacy, canvas.as_str().unwrap()],
        )
        .unwrap();
        let read = run("readDocument", &json!({"id":canvas})).unwrap();
        assert_eq!(read["objects"][0]["data"]["url"], url);
        assert_eq!(
            run(
                "saveDocument",
                &json!({"id":canvas,"state":STANDARD.encode(&legacy)})
            )
            .unwrap()["state"],
            STANDARD.encode(&legacy)
        );
        let raw = wa_core::command(&legacy, &command("new-raw", &url))
            .unwrap()
            .0;
        assert!(run(
            "saveDocument",
            &json!({"id":canvas,"state":STANDARD.encode(raw)})
        )
        .is_err());
        assert_eq!(
            run("readDocument", &json!({"id":canvas})).unwrap()["state"],
            read["state"]
        );
        assert_eq!(
            s.db.query_row(
                "SELECT count(*) FROM personal_records WHERE bucket='image-input-history'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        let mut deletion = command("delete", &url);
        deletion.operations = vec![Operation::Delete {
            id: "legacy".into(),
        }];
        let deleted = wa_core::command(&legacy, &deletion).unwrap().0;
        run(
            "saveDocument",
            &json!({"id":canvas,"state":STANDARD.encode(&deleted)}),
        )
        .unwrap();
        let restored = wa_core::command(&deleted, &command("legacy", &url))
            .unwrap()
            .0;
        let undo = run(
            "saveDocument",
            &json!({"id":canvas,"state":STANDARD.encode(restored)}),
        )
        .unwrap();
        assert_eq!(undo["objects"][0]["data"]["url"], url);
        assert_eq!(
            count(),
            2,
            "undo of a legacy source must not migrate or upload it"
        );
    }
    #[test]
    fn team_authority_transaction_seed_and_history() {
        let directory = tempfile::tempdir().unwrap();
        let mut s = store::Store::open(&directory.path().join("db")).unwrap();
        let owner = s
            .register("owner@image.test", "owner", "fixture-password-123")
            .unwrap()["user"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let viewer = s
            .register("viewer@image.test", "viewer", "fixture-password-123")
            .unwrap()["user"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let project = s.create_project(&owner, "images").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        s.member(&owner, &project, "viewer@image.test", "viewer")
            .unwrap();
        let canvas = s.create_canvas(&owner, &project, "canvas").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let cmd = command("image", &raster(image::ImageFormat::WebP, 2, 3));
        let apply = |s: &mut store::Store, user: &str, cmd: &Command| {
            s.apply(
                user,
                &canvas,
                store::ApplyRequest {
                    key: &cmd.idempotency_key,
                    payload: &serde_json::to_value(cmd).unwrap(),
                    expected: cmd.expected_revision.as_deref(),
                    command: Some(cmd),
                    update: None,
                },
            )
        };
        assert!(apply(&mut s, &viewer, &cmd).is_err());
        s.db.execute_batch("CREATE TRIGGER fail_history BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT,'disk failure'); END;").unwrap();
        assert!(apply(&mut s, &owner, &cmd).is_err());
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM assets", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        s.db.execute_batch("DROP TRIGGER fail_history").unwrap();
        let result = apply(&mut s, &owner, &cmd).unwrap().0;
        assert!(result["objects"][0]["data"]["url"]
            .as_str()
            .unwrap()
            .starts_with("/api/assets/"));
        assert_eq!(apply(&mut s, &owner, &cmd).unwrap().0["replayed"], true);
        let snapshot: Vec<u8> =
            s.db.query_row(
                "SELECT state FROM history WHERE canvas_id=? ORDER BY id DESC LIMIT 1",
                [&canvas],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!snapshot.windows(10).any(|b| b == b"data:image"));
        let objects = cmd
            .operations
            .iter()
            .filter_map(|op| {
                if let Operation::Create { object } = op {
                    Some(object.clone())
                } else {
                    None
                }
            })
            .collect();
        let seeded = s
            .create_canvas_seeded(&owner, &project, "seed", objects)
            .unwrap();
        assert!(!s
            .canvas(&owner, seeded["canvas"]["id"].as_str().unwrap())
            .unwrap()["objects"]
            .to_string()
            .contains("data:image"));
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM personal_assets", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}
