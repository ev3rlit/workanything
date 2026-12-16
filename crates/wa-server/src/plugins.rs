//! Versioned, portable extension packages. No filesystem/process/network authority is granted.
use crate::*;
use axum::{
    extract::{Path, State},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::OnceLock,
};
use wa_core::{Command, Object, Operation};

const HOST_API: u32 = 1;
const RESERVED: &[&str] = &["pluginId", "pluginVersion"];
#[path = "personal_plugins.rs"]
pub(crate) mod personal;

pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS plugin_versions(id TEXT NOT NULL,package_version TEXT NOT NULL,manifest TEXT NOT NULL,owner TEXT NOT NULL REFERENCES users(id),enabled INTEGER NOT NULL DEFAULT 1,installed INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(id,package_version)); CREATE TABLE IF NOT EXISTS plugin_assets(plugin_id TEXT NOT NULL,package_version TEXT NOT NULL,path TEXT NOT NULL,mime TEXT NOT NULL,bytes BLOB NOT NULL,PRIMARY KEY(plugin_id,package_version,path),FOREIGN KEY(plugin_id,package_version) REFERENCES plugin_versions(id,package_version));")?;
    let mut stmt = db.prepare("SELECT id,manifest,created_by FROM plugins")?;
    let old = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for (id, text, owner) in old {
        let mut manifest: Value = serde_json::from_str(&text).map_err(|_| ApiError::internal())?;
        let version = manifest["version"].as_str().unwrap_or("0.0.0").to_owned();
        manifest["packageVersion"] = json!(version);
        manifest["hostApiVersion"] = json!(HOST_API);
        manifest["dataSchema"] = legacy_schema(&manifest)?;
        if let Ok((normalized, _)) = normalize(&manifest) {
            manifest = normalized;
        }
        db.execute("INSERT OR IGNORE INTO plugin_versions(id,package_version,manifest,owner) VALUES(?,?,?,?)",params![id,version,manifest.to_string(),owner])?;
    }
    Ok(())
}
fn legacy_schema(manifest: &Value) -> ApiResult<Value> {
    let mut properties = serde_json::Map::new();
    let mut required = Vec::new();
    for field in manifest["fields"].as_array().into_iter().flatten() {
        let key = field["key"]
            .as_str()
            .ok_or_else(|| ApiError::bad("PLUGIN_SCHEMA", "fields.key가 필요합니다"))?;
        if RESERVED.contains(&key)
            || key.is_empty()
            || key.len() > 128
            || properties.contains_key(key)
        {
            return Err(ApiError::bad(
                "PLUGIN_SCHEMA",
                "중복 또는 예약된 확장 필드입니다",
            ));
        }
        let kind = field["type"].as_str().unwrap_or_default();
        if ![
            "string", "number", "integer", "boolean", "color", "object", "array",
        ]
        .contains(&kind)
        {
            return Err(ApiError::bad(
                "PLUGIN_SCHEMA",
                "지원하지 않는 확장 필드 type입니다",
            ));
        }
        properties.insert(
            key.into(),
            json!({"type":if kind=="color"{"string"}else{kind}}),
        );
        if field["required"] == true {
            required.push(key.to_owned());
        }
    }
    Ok(json!({"type":"object","properties":properties,"required":required}))
}
fn bounded_schema(schema: &Value, depth: usize) -> ApiResult<()> {
    if depth > 64 {
        return Err(ApiError::bad("PLUGIN_SCHEMA", "schema 중첩 제한 초과"));
    }
    if let Some(map) = schema.as_object() {
        if map.contains_key("$id")
            || map.contains_key("$dynamicRef")
            || map
                .get("$ref")
                .is_some_and(|v| v.as_str().is_none_or(|s| !s.starts_with('#')))
        {
            return Err(ApiError::bad(
                "PLUGIN_SCHEMA",
                "schema는 로컬 $ref만 사용할 수 있습니다",
            ));
        }
        for value in map.values() {
            bounded_schema(value, depth + 1)?;
        }
    } else if let Some(items) = schema.as_array() {
        for value in items {
            bounded_schema(value, depth + 1)?;
        }
    }
    Ok(())
}
pub(crate) fn validator(schema: &Value) -> ApiResult<Arc<jsonschema::Validator>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Arc<jsonschema::Validator>>>> = OnceLock::new();
    let serialized = schema.to_string();
    if serialized.len() > 128 * 1024 {
        return Err(ApiError::bad(
            "PLUGIN_SCHEMA",
            "dataSchema는 최대 128KiB입니다",
        ));
    }
    let key = store::digest(serialized.as_bytes());
    let cache = CACHE.get_or_init(Mutex::default);
    if let Some(validator) = cache.lock().unwrap().get(&key).cloned() {
        return Ok(validator);
    }
    bounded_schema(schema, 0)?;
    let validator = Arc::new(
        jsonschema::draft202012::options()
            .with_pattern_options(jsonschema::PatternOptions::regex())
            .should_validate_formats(true)
            .build(schema)
            .map_err(|_| ApiError::bad("PLUGIN_SCHEMA", "유효하지 않은 JSON Schema입니다"))?,
    );
    let mut cache = cache.lock().unwrap();
    if cache.len() >= 128 {
        cache.clear();
    }
    cache.insert(key, validator.clone());
    Ok(validator)
}
fn payload(data: &Value) -> Value {
    let mut value = data.clone();
    if let Some(map) = value.as_object_mut() {
        for key in RESERVED {
            map.remove(*key);
        }
        if wa_core::official_review(data).is_some() {
            map.remove("review");
        }
    }
    value
}
fn check_data(manifest: &Value, data: &Value) -> ApiResult<()> {
    if !validator(&manifest["dataSchema"])?.is_valid(&payload(data)) {
        return Err(ApiError::bad(
            "PLUGIN_SCHEMA",
            "오브젝트 데이터가 확장 schema에 맞지 않습니다",
        ));
    }
    Ok(())
}
fn review_schema_claim(
    schema: &Value,
    root: &Value,
    depth: usize,
    seen: &mut HashSet<usize>,
) -> bool {
    if depth > 64 || !seen.insert(schema as *const Value as usize) {
        return false;
    }
    if schema["properties"].get("review").is_some()
        || schema["required"]
            .as_array()
            .is_some_and(|fields| fields.iter().any(|field| field == "review"))
    {
        return true;
    }
    if schema["$ref"]
        .as_str()
        .and_then(|r| r.strip_prefix('#'))
        .and_then(|p| root.pointer(p))
        .is_some_and(|target| review_schema_claim(target, root, depth + 1, seen))
    {
        return true;
    }
    ["allOf", "anyOf", "oneOf"].iter().any(|key| {
        schema[key].as_array().is_some_and(|items| {
            items
                .iter()
                .any(|item| review_schema_claim(item, root, depth + 1, seen))
        })
    }) || ["if", "then", "else", "not"].iter().any(|key| {
        schema
            .get(*key)
            .is_some_and(|item| review_schema_claim(item, root, depth + 1, seen))
    })
}
struct Asset {
    path: String,
    mime: String,
    bytes: Vec<u8>,
}
fn normalize(input: &Value) -> ApiResult<(Value, Vec<Asset>)> {
    let mut manifest = input.clone();
    if !manifest.is_object() {
        return Err(ApiError::bad(
            "PLUGIN_MANIFEST",
            "manifest는 JSON 객체여야 합니다",
        ));
    }
    for key in ["enabled", "installed", "owner", "recommended"] {
        manifest.as_object_mut().unwrap().remove(key);
    }
    let id = manifest["id"].as_str().unwrap_or_default();
    if !id.contains('.')
        || id.split('.').any(str::is_empty)
        || id.len() > 120
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(ApiError::bad(
            "PLUGIN_MANIFEST",
            "plugin id는 점이 있는 영문·숫자·._- 1~120자입니다",
        ));
    }
    let version = manifest["packageVersion"]
        .as_str()
        .or_else(|| manifest["version"].as_str())
        .unwrap_or_default()
        .to_owned();
    if manifest.get("packageVersion").is_some()
        && manifest.get("version").is_some()
        && manifest["packageVersion"] != manifest["version"]
    {
        return Err(ApiError::bad(
            "PLUGIN_VERSION",
            "version alias와 packageVersion이 일치해야 합니다",
        ));
    }
    if version.len() > 128 || semver::Version::parse(&version).is_err() {
        return Err(ApiError::bad(
            "PLUGIN_VERSION",
            "packageVersion은 semantic version이어야 합니다",
        ));
    }
    let host = manifest
        .get("hostApiVersion")
        .or_else(|| manifest.get("hostAPIVersion"))
        .cloned()
        .unwrap_or(json!(HOST_API));
    if host != HOST_API {
        return Err(ApiError::bad(
            "PLUGIN_HOST_API",
            "이 패키지는 host API 1과 호환되지 않습니다",
        ));
    }
    let content = manifest["schemaVersion"].as_u64().unwrap_or(0);
    if content == 0 || content > 100_000 {
        return Err(ApiError::bad(
            "PLUGIN_SCHEMA",
            "content schemaVersion은 1~100000입니다",
        ));
    }
    manifest["packageVersion"] = json!(version);
    manifest["version"] = json!(version);
    manifest["hostApiVersion"] = host;
    manifest.as_object_mut().unwrap().remove("hostAPIVersion");
    if manifest.get("title").is_none() {
        manifest["title"] = manifest["id"].clone();
    }
    if manifest["title"]
        .as_str()
        .is_none_or(|s| s.is_empty() || s.len() > 200)
    {
        return Err(ApiError::bad("PLUGIN_MANIFEST", "확장 title 형식 오류"));
    }
    if manifest.get("fields").is_none() {
        manifest["fields"] = json!([]);
    }
    if manifest["fields"].as_array().is_none_or(|v| v.len() > 128)
        || manifest.get("assets").is_some_and(|v| !v.is_array())
        || manifest
            .get("migrations")
            .is_some_and(|v| v.as_array().is_none_or(|v| v.len() > 64))
    {
        return Err(ApiError::bad(
            "PLUGIN_MANIFEST",
            "fields/assets/migrations는 제한된 배열이어야 합니다",
        ));
    }
    let _ = legacy_schema(&manifest)?;
    if manifest.get("dataSchema").is_none() {
        manifest["dataSchema"] = legacy_schema(&manifest)?;
    }
    validator(&manifest["dataSchema"])?;
    if review_schema_claim(
        &manifest["dataSchema"],
        &manifest["dataSchema"],
        0,
        &mut HashSet::new(),
    ) || manifest["defaults"].get("review").is_some()
        || manifest["fields"]
            .as_array()
            .is_some_and(|fields| fields.iter().any(|field| field["key"] == "review"))
    {
        return Err(ApiError::bad(
            "PLUGIN_SCHEMA",
            "review는 공통 주석·투표용 예약 필드입니다. 기존 패키지 원본은 보존됩니다",
        ));
    }
    if let Some(defaults) = manifest.get("defaults") {
        check_data(&manifest, defaults)?;
    }
    let permissions = manifest.get("permissions").cloned().unwrap_or(json!([]));
    if permissions.as_array().is_none_or(|list| {
        list.iter()
            .any(|p| !matches!(p.as_str(), Some("document.read" | "document.write")))
    }) {
        return Err(ApiError::bad("PLUGIN_PERMISSION","확장은 document.read/write만 요청할 수 있습니다. 파일·네트워크·프로세스·runtime 권한은 부여되지 않습니다"));
    }
    manifest["permissions"] = permissions;
    wa_core::ade::validate_manifest_channels(&manifest)
        .map_err(|e| ApiError::bad("PLUGIN_CHANNELS", &e.0))?;
    let mut assets = Vec::new();
    let mut metadata = Vec::new();
    let mut names = HashSet::new();
    let mut total = 0;
    for asset in manifest["assets"].as_array().into_iter().flatten() {
        let path = asset["path"].as_str().unwrap_or_default();
        if path.is_empty()
            || path.len() > 256
            || path.contains('\\')
            || path
                .split('/')
                .any(|s| s.is_empty() || s == "." || s == "..")
            || !names.insert(path.to_owned())
        {
            return Err(ApiError::bad(
                "PLUGIN_ASSET",
                "자산 path는 중복 없는 상대 경로여야 합니다",
            ));
        }
        let mime = asset["mime"].as_str().unwrap_or("application/octet-stream");
        let bytes = if let Some(text) = asset["text"].as_str() {
            text.as_bytes().to_vec()
        } else {
            STANDARD
                .decode(asset["base64"].as_str().ok_or_else(|| {
                    ApiError::bad("PLUGIN_ASSET", "자산 source text 또는 base64가 필요합니다")
                })?)
                .map_err(|_| ApiError::bad("PLUGIN_ASSET", "자산 base64 형식 오류"))?
        };
        if asset
            .get("sha256")
            .is_some_and(|hash| hash.as_str() != Some(store::digest(&bytes).as_str()))
        {
            return Err(ApiError::bad(
                "PLUGIN_ASSET_HASH",
                "자산 checksum이 일치하지 않습니다",
            ));
        }
        total += bytes.len();
        if bytes.len() > 1024 * 1024
            || total > 8 * 1024 * 1024
            || assets.len() >= 32
            || mime.len() > 100
        {
            return Err(ApiError::bad(
                "PLUGIN_ASSET",
                "자산은 파일당 1MiB·패키지당 8MiB·32개 이내입니다",
            ));
        }
        metadata.push(
            json!({"path":path,"mime":mime,"bytes":bytes.len(),"sha256":store::digest(&bytes)}),
        );
        assets.push(Asset {
            path: path.into(),
            mime: mime.into(),
            bytes,
        });
    }
    metadata.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    assets.sort_by(|a, b| a.path.cmp(&b.path));
    manifest["assets"] = json!(metadata);
    crate::agents::validate_templates(&manifest)?;
    if let Some(renderer) = manifest.get("renderer") {
        let entry = renderer["entry"].as_str().unwrap_or_default();
        if renderer["kind"] != "iframe"
            || !assets
                .iter()
                .any(|a| a.path == entry && a.mime == "text/html")
        {
            return Err(ApiError::bad(
                "PLUGIN_RENDERER",
                "iframe renderer entry는 패키지의 text/html 자산이어야 합니다",
            ));
        }
    }
    let mut edges = HashSet::new();
    let mut starts = HashSet::new();
    for migration in manifest["migrations"].as_array().into_iter().flatten() {
        let from = migration["from"].as_u64().unwrap_or(0);
        let to = migration["to"].as_u64().unwrap_or(0);
        if from == 0
            || to == 0
            || from == to
            || from > 100_000
            || to > 100_000
            || !edges.insert((from, to))
            || !starts.insert(from)
        {
            return Err(ApiError::bad(
                "PLUGIN_MIGRATION",
                "migration 버전·중복 경로 오류",
            ));
        }
        let patch: json_patch::Patch =
            serde_json::from_value(migration["patch"].clone()).map_err(|_| {
                ApiError::bad("PLUGIN_MIGRATION", "migration은 RFC6902 patch여야 합니다")
            })?;
        if patch.len() > 100 {
            return Err(ApiError::bad(
                "PLUGIN_MIGRATION",
                "migration patch는 최대 100개입니다",
            ));
        }
    }
    if manifest.to_string().len() > 512 * 1024 {
        return Err(ApiError::bad(
            "PLUGIN_MANIFEST",
            "manifest metadata는 최대 512KiB입니다",
        ));
    }
    Ok((manifest, assets))
}
pub fn list(db: &Connection) -> ApiResult<Value> {
    let mut stmt = db.prepare(
        "SELECT manifest,enabled,installed,owner FROM plugin_versions ORDER BY id,package_version",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, bool>(1)?,
                r.get::<_, bool>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut all = Vec::new();
    for (text, enabled, installed, owner) in rows {
        let mut manifest: Value = serde_json::from_str(&text).map_err(|_| ApiError::internal())?;
        manifest["enabled"] = json!(enabled);
        manifest["installed"] = json!(installed);
        manifest["owner"] = json!(owner);
        all.push(manifest);
    }
    all.sort_by(|a, b| {
        a["id"].as_str().cmp(&b["id"].as_str()).then_with(|| {
            let av = a["packageVersion"].as_str().unwrap_or_default();
            let bv = b["packageVersion"].as_str().unwrap_or_default();
            let a = semver::Version::parse(av).unwrap_or_else(|_| semver::Version::new(0, 0, 0));
            let b = semver::Version::parse(bv).unwrap_or_else(|_| semver::Version::new(0, 0, 0));
            b.cmp_precedence(&a).then_with(|| bv.cmp(av))
        })
    });
    let mut recommended = HashSet::new();
    let mut active = Vec::new();
    for manifest in &mut all {
        let available = manifest["enabled"] == true && manifest["installed"] == true;
        let first = available && recommended.insert(manifest["id"].as_str().unwrap().to_owned());
        manifest["recommended"] = json!(first);
        if available {
            active.push(manifest.clone());
        }
    }
    Ok(json!({"plugins":active,"packages":all,"hostApiVersion":HOST_API}))
}
pub fn install(db: &Connection, user: &str, input: &Value) -> ApiResult<Value> {
    // An archived pre-namespace package can only be re-enabled byte-for-byte from
    // its own exported source. New packages cannot claim the reserved namespace.
    if let (Some(id), Some(version)) = (
        input["id"].as_str(),
        input["packageVersion"]
            .as_str()
            .or_else(|| input["version"].as_str()),
    ) {
        if let Some(previous) = package(db, id, version, false)? {
            let collision = review_schema_claim(
                &previous["dataSchema"],
                &previous["dataSchema"],
                0,
                &mut HashSet::new(),
            ) || previous["defaults"].get("review").is_some()
                || previous["fields"]
                    .as_array()
                    .is_some_and(|fields| fields.iter().any(|field| field["key"] == "review"));
            if collision && export_package(db, id, version)? == *input {
                owner(db, user, id, version)?;
                db.execute("UPDATE plugin_versions SET installed=1,enabled=1 WHERE id=? AND package_version=?",params![id,version])?;
                return Ok(
                    json!({"ok":true,"plugin":previous,"reinstalled":true,"legacyReviewPayload":true,"diagnostic":"기존 review 필드를 확장 원문으로 보존합니다. 공통 주석 namespace로 자동 전환하지 않습니다"}),
                );
            }
        }
    }
    let (manifest, assets) = normalize(input)?;
    let id = manifest["id"].as_str().unwrap();
    let version = manifest["packageVersion"].as_str().unwrap();
    let owner: Option<String> = db
        .query_row(
            "SELECT owner FROM plugin_versions WHERE id=? LIMIT 1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    if owner.as_deref().is_some_and(|owner| owner != user) {
        return Err(ApiError::forbidden());
    }
    let previous: Option<String> = db
        .query_row(
            "SELECT manifest FROM plugin_versions WHERE id=? AND package_version=?",
            params![id, version],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(previous) = previous {
        let previous: Value = serde_json::from_str(&previous).map_err(|_| ApiError::internal())?;
        if previous != manifest {
            return Err(ApiError::conflict(
                "PLUGIN_VERSION_IMMUTABLE",
                "같은 packageVersion의 코드는 바꿀 수 없습니다. 새 버전을 설치하세요",
            ));
        }
        db.execute(
            "UPDATE plugin_versions SET installed=1,enabled=1 WHERE id=? AND package_version=?",
            params![id, version],
        )?;
        return Ok(json!({"ok":true,"plugin":manifest,"reinstalled":true}));
    }
    let tx = db.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO plugin_versions(id,package_version,manifest,owner) VALUES(?,?,?,?)",
        params![id, version, manifest.to_string(), user],
    )?;
    for asset in assets {
        tx.execute(
            "INSERT INTO plugin_assets VALUES(?,?,?,?,?)",
            params![id, version, asset.path, asset.mime, asset.bytes],
        )?;
    }
    tx.commit()?;
    Ok(json!({"ok":true,"plugin":manifest,"reinstalled":false}))
}
fn package(db: &Connection, id: &str, version: &str, active: bool) -> ApiResult<Option<Value>> {
    let row:Option<(String,bool,bool)>=db.query_row("SELECT manifest,enabled,installed FROM plugin_versions WHERE id=? AND package_version=?",params![id,version],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
    match row {
        Some((text, enabled, installed)) if !active || enabled && installed => Ok(Some(
            serde_json::from_str(&text).map_err(|_| ApiError::internal())?,
        )),
        _ => Ok(None),
    }
}
fn object_package(db: &Connection, object: &Object) -> ApiResult<Option<Value>> {
    let Some(id) = object.kind.strip_prefix("plugin:") else {
        return Ok(None);
    };
    if object
        .data
        .get("pluginVersion")
        .is_some_and(|v| !v.is_string())
    {
        return Ok(None);
    }
    if let Some(version) = object.data["pluginVersion"].as_str() {
        return Ok(package(db, id, version, true)?.filter(|p| {
            p["schemaVersion"] == object.content_version && p["hostApiVersion"] == HOST_API
        }));
    }
    let mut stmt = db.prepare(
        "SELECT manifest,enabled,installed FROM plugin_versions WHERE id=? ORDER BY rowid",
    )?;
    let rows = stmt
        .query_map([id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, bool>(1)?,
                r.get::<_, bool>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for (text, enabled, installed) in rows {
        let manifest: Value = serde_json::from_str(&text).map_err(|_| ApiError::internal())?;
        if manifest["schemaVersion"] == object.content_version {
            return Ok(if enabled && installed {
                Some(manifest)
            } else {
                None
            });
        }
    }
    Ok(None)
}
fn transformed(manifest: &Value, source: &Object) -> ApiResult<Value> {
    let target = manifest["schemaVersion"].as_u64().unwrap() as u32;
    let initial = payload(&source.data);
    let mut queue = VecDeque::from([(source.content_version, initial)]);
    let mut visited = HashSet::new();
    while let Some((version, data)) = queue.pop_front() {
        if version == target {
            if !data.is_object()
                || RESERVED.iter().any(|key| data.get(*key).is_some())
                || (wa_core::official_review(&source.data).is_some()
                    && data.get("review").is_some())
            {
                return Err(ApiError::bad(
                    "PLUGIN_MIGRATION",
                    "migration이 예약 필드를 변경했습니다",
                ));
            }
            check_data(manifest, &data)?;
            let mut data = data;
            data["pluginVersion"] = manifest["packageVersion"].clone();
            if let Some(id) = source.data.get("pluginId") {
                data["pluginId"] = id.clone();
            }
            if let Some(review) = wa_core::official_review(&source.data) {
                data["review"] = review.clone();
            }
            // Migration transforms plugin content only. Legacy review defaults
            // require the explicit audited InitializeReview command.
            return Ok(data);
        }
        if !visited.insert(version) {
            continue;
        }
        let mut edges: Vec<_> = manifest["migrations"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| m["from"] == version)
            .collect();
        edges.sort_by_key(|m| m["to"].as_u64());
        for edge in edges {
            let patch: json_patch::Patch = serde_json::from_value(edge["patch"].clone())
                .map_err(|_| ApiError::bad("PLUGIN_MIGRATION", "migration patch 형식 오류"))?;
            let mut next = data.clone();
            json_patch::patch(&mut next, &patch).map_err(|_| {
                ApiError::bad(
                    "PLUGIN_MIGRATION",
                    "migration patch를 원본 데이터에 적용할 수 없습니다",
                )
            })?;
            queue.push_back((edge["to"].as_u64().unwrap() as u32, next));
        }
    }
    Err(ApiError::bad(
        "PLUGIN_MIGRATION",
        "원본에서 대상 schema로 가는 migration이 없습니다",
    ))
}
fn content_data(data: &Value) -> Value {
    let mut data = data.clone();
    if wa_core::official_review(&data).is_some() {
        data.as_object_mut().unwrap().remove("review");
    }
    data
}
fn historical(
    db: &Connection,
    canvas: &str,
    object: &Object,
    include_text: bool,
) -> ApiResult<bool> {
    let mut stmt =
        db.prepare("SELECT state FROM history WHERE canvas_id=? ORDER BY id DESC LIMIT 100")?;
    let mut rows = stmt.query([canvas])?;
    while let Some(row) = rows.next()? {
        let bytes: Vec<u8> = row.get(0)?;
        if wa_core::objects(&wa_core::load(&bytes)?)?
            .iter()
            .any(|old| {
                old.id == object.id
                    && old.kind == object.kind
                    && old.content_version == object.content_version
                    && content_data(&old.data) == content_data(&object.data)
                    && (!include_text || old.text == object.text)
            })
        {
            return Ok(true);
        }
    }
    Ok(false)
}
pub fn validate_change(
    db: &Connection,
    canvas: &str,
    bytes: &[u8],
    objects: &[Object],
    command: Option<&Command>,
) -> ApiResult<()> {
    validate_change_scope(db, canvas, bytes, objects, command, true)
}
/// Private documents never consult team history, even if a canvas ID collides.
pub(crate) fn validate_personal_change(
    db: &Connection,
    canvas: &str,
    bytes: &[u8],
    objects: &[Object],
    command: Option<&Command>,
) -> ApiResult<()> {
    validate_change_scope(db, canvas, bytes, objects, command, false)?;
    personal::remember(db, canvas, &wa_core::objects(&wa_core::load(bytes)?)?)?;
    personal::remember(db, canvas, objects)
}
fn validate_change_scope(
    db: &Connection,
    canvas: &str,
    bytes: &[u8],
    objects: &[Object],
    command: Option<&Command>,
    team_history: bool,
) -> ApiResult<()> {
    let previous = wa_core::objects(&wa_core::load(bytes)?)?;
    for old in previous.iter().filter(|o| o.kind.starts_with("plugin:")) {
        if objects.iter().any(|o| o.id == old.id && o.kind != old.kind) {
            return Err(ApiError::bad(
                "PLUGIN_KIND_IMMUTABLE",
                "확장 종류를 바꿔 원본 데이터 보호를 우회할 수 없습니다",
            ));
        }
    }
    if command.is_some_and(|cmd| {
        cmd.operations
            .iter()
            .any(|o| matches!(o, Operation::Migrate { .. }))
            && cmd.expected_revision.is_none()
    }) {
        return Err(ApiError::bad(
            "MIGRATION_REVISION_REQUIRED",
            "migration은 expectedRevision이 필요합니다",
        ));
    }
    for object in objects.iter().filter(|o| o.kind.starts_with("plugin:")) {
        let old = previous.iter().find(|o| o.id == object.id);
        let content_changed = old.is_some_and(|old| {
            old.kind != object.kind
                || old.content_version != object.content_version
                || content_data(&old.data) != content_data(&object.data)
                || old.text != object.text
        });
        let manifest = if team_history {
            object_package(db, object)?
        } else {
            personal::object_package(db, object)?
        };
        if let Some(manifest) = manifest {
            if let Err(error) = check_data(&manifest, &object.data) {
                let preserved_original = if team_history {
                    historical(db, canvas, object, true)?
                } else {
                    personal::historical(db, canvas, object)?
                };
                if (content_changed || old.is_none()) && !preserved_original {
                    return Err(error);
                }
            }
            if let Some(old) = old.filter(|old| {
                old.content_version != object.content_version
                    || old.data["pluginVersion"] != object.data["pluginVersion"]
            }) {
                if (team_history && historical(db, canvas, object, false)?)
                    || (!team_history && personal::historical(db, canvas, object)?)
                {
                    continue;
                }
                let explicit = command.is_some_and(|command| {
                    command
                        .operations
                        .iter()
                        .any(|op| matches!(op,Operation::Migrate{id,..} if id==&object.id))
                });
                if explicit && transformed(&manifest, old).is_ok_and(|data| data == object.data) {
                    continue;
                }
                return Err(ApiError::bad(
                    "PLUGIN_MIGRATION",
                    "버전 변경은 expectedRevision이 있는 migrate 명령 또는 검증된 이력 복원만 가능합니다. 이후 다른 참여자가 콘텐츠를 편집했다면 재검토하세요",
                ));
            }
        } else if content_changed
            && !((team_history
                && historical(
                    db,
                    canvas,
                    object,
                    old.is_some_and(|old| old.text != object.text),
                )?)
                || (!team_history && personal::historical(db, canvas, object)?))
        {
            return Err(ApiError::bad(
                "PLUGIN_UNAVAILABLE_READ_ONLY",
                "미설치·비활성·알 수 없는 확장 버전의 원본 데이터는 읽기 전용입니다",
            ));
        }
    }
    Ok(())
}

pub fn router() -> Router<App> {
    Router::new()
        .route(
            "/plugins/{id}/versions/{version}",
            get(descriptor).post(state).delete(uninstall),
        )
        .route("/plugins/{id}/versions/{version}/export", get(export))
        .route("/canvases/{canvas}/plugins/{object}/resolve", get(resolve))
        .route(
            "/canvases/{canvas}/plugins/migrations/preview",
            post(preview),
        )
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Enabled {
    enabled: bool,
}
fn owner(db: &Connection, user: &str, id: &str, version: &str) -> ApiResult<()> {
    let owner: Option<String> = db
        .query_row(
            "SELECT owner FROM plugin_versions WHERE id=? AND package_version=?",
            params![id, version],
            |r| r.get(0),
        )
        .optional()?;
    if owner.as_deref() != Some(user) {
        return Err(ApiError::forbidden());
    }
    Ok(())
}
async fn descriptor(
    State(app): State<App>,
    h: HeaderMap,
    Path((id, version)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    auth(&s, &h)?;
    let manifest = package(&s.db, &id, &version, false)?.ok_or_else(ApiError::not_found)?;
    Ok(Json(
        json!({"plugin":manifest,"available":package(&s.db,&id,&version,true)?.is_some()}),
    ))
}
async fn state(
    State(app): State<App>,
    h: HeaderMap,
    Path((id, version)): Path<(String, String)>,
    Input(input): Input<Enabled>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    owner(&s.db, &user, &id, &version)?;
    let installed: bool = s.db.query_row(
        "SELECT installed FROM plugin_versions WHERE id=? AND package_version=?",
        params![id, version],
        |r| r.get(0),
    )?;
    if !installed {
        return Err(ApiError::bad(
            "PLUGIN_NOT_INSTALLED",
            "패키지를 다시 설치하세요",
        ));
    }
    s.db.execute(
        "UPDATE plugin_versions SET enabled=? WHERE id=? AND package_version=?",
        params![input.enabled, id, version],
    )?;
    let _ = app.events.send(json!({"type":"plugins"}));
    Ok(Json(json!({"ok":true,"enabled":input.enabled})))
}
async fn uninstall(
    State(app): State<App>,
    h: HeaderMap,
    Path((id, version)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    owner(&s.db, &user, &id, &version)?;
    s.db.execute(
        "UPDATE plugin_versions SET installed=0,enabled=0 WHERE id=? AND package_version=?",
        params![id, version],
    )?;
    let _ = app.events.send(json!({"type":"plugins"}));
    Ok(Json(
        json!({"ok":true,"documentDataPreserved":true,"packageArchived":true}),
    ))
}
fn export_package(db: &Connection, id: &str, version: &str) -> ApiResult<Value> {
    let mut manifest = package(db, id, version, false)?.ok_or_else(ApiError::not_found)?;
    let mut stmt=db.prepare("SELECT path,mime,bytes FROM plugin_assets WHERE plugin_id=? AND package_version=? ORDER BY path")?;
    let assets=stmt.query_map(params![id,version],|r|{let bytes:Vec<u8>=r.get(2)?;Ok(json!({"path":r.get::<_,String>(0)?,"mime":r.get::<_,String>(1)?,"base64":STANDARD.encode(&bytes),"sha256":store::digest(&bytes)}))})?.collect::<Result<Vec<_>,_>>()?;
    manifest["assets"] = json!(assets);
    Ok(manifest)
}
async fn export(
    State(app): State<App>,
    h: HeaderMap,
    Path((id, version)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    auth(&s, &h)?;
    Ok(Json(export_package(&s.db, &id, &version)?))
}
async fn resolve(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, object)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let state = s.canvas(&user, &canvas)?;
    let objects: Vec<Object> =
        serde_json::from_value(state["objects"].clone()).map_err(|_| ApiError::internal())?;
    let object = objects
        .iter()
        .find(|o| o.id == object)
        .ok_or_else(ApiError::not_found)?;
    let Some(manifest) = object_package(&s.db, object)? else {
        return Ok(Json(
            json!({"available":false,"reason":"PLUGIN_UNAVAILABLE","dataPreserved":true}),
        ));
    };
    if check_data(&manifest, &object.data).is_err() {
        return Ok(Json(
            json!({"available":false,"reason":"PLUGIN_SCHEMA","dataPreserved":true}),
        ));
    }
    let package = export_package(
        &s.db,
        manifest["id"].as_str().unwrap(),
        manifest["packageVersion"].as_str().unwrap(),
    )?;
    Ok(Json(
        json!({"available":true,"plugin":package,"revision":state["revision"]}),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preview {
    plugin_id: String,
    target_package_version: String,
    object_ids: Option<Vec<String>>,
}
async fn preview(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Preview>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let state = s.canvas(&user, &canvas)?;
    let manifest = package(&s.db, &input.plugin_id, &input.target_package_version, true)?
        .ok_or_else(|| {
            ApiError::bad("PLUGIN_NOT_INSTALLED", "대상 확장 버전을 설치·활성화하세요")
        })?;
    Ok(Json(preview_value(&manifest, &state, input)?))
}
fn preview_value(manifest: &Value, state: &Value, input: Preview) -> ApiResult<Value> {
    let objects: Vec<Object> =
        serde_json::from_value(state["objects"].clone()).map_err(|_| ApiError::internal())?;
    let mut operations = Vec::new();
    let mut changes = Vec::new();
    for object in objects.iter().filter(|o| {
        o.kind == format!("plugin:{}", input.plugin_id)
            && input
                .object_ids
                .as_ref()
                .is_none_or(|ids| ids.contains(&o.id))
    }) {
        if object.content_version == manifest["schemaVersion"].as_u64().unwrap() as u32
            && object.data["pluginVersion"] == input.target_package_version
        {
            continue;
        }
        let data = transformed(manifest, object)?;
        changes.push(json!({"id":object.id,"fromVersion":object.content_version,"toVersion":manifest["schemaVersion"],"diff":json_patch::diff(&object.data,&data)}));
        operations.push(Operation::Migrate {
            id: object.id.clone(),
            from_version: object.content_version,
            to_version: manifest["schemaVersion"].as_u64().unwrap() as u32,
            from_package_version: object.data["pluginVersion"].as_str().map(String::from),
            to_package_version: input.target_package_version.clone(),
            data,
        });
    }
    let command = Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: store::id(),
        expected_revision: state["revision"].as_str().map(String::from),
        operations,
    };
    Ok(
        json!({"previewOnly":true,"changes":changes,"command":command,"expectedRevision":state["revision"]}),
    )
}

#[cfg(test)]
#[path = "plugins_tests.rs"]
mod tests;
