//! Managed project files reuse the document writer and canonical Object/Y.Text.
//! Runtime processes, checkout paths and credentials are deliberately absent.
use crate::{Error, Object, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

pub const PROJECT_NAMESPACE: &str = "workanything.ide-project.v1";
pub const FILE_NAMESPACE: &str = "workanything.ide-file.v1";
pub const VIEW_NAMESPACE: &str = "workanything.ide-view.v1";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManagedProject {
    pub namespace: String,
    pub version: u32,
    pub source: ManagedSource,
    pub entries: BTreeMap<String, Entry>,
    pub profiles: BTreeMap<String, Profile>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ManagedSource {
    Managed,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    pub id: String,
    pub file_id: String,
    pub profile_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub kind: ProfileKind,
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock_file_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProfileKind {
    WebStatic,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManagedFile {
    pub namespace: String,
    pub project_id: String,
    pub path: String,
    pub media_type: String,
    pub encoding: FileEncoding,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub enum FileEncoding {
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "binary")]
    Binary,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileView {
    pub namespace: String,
    pub project_id: String,
    pub target_id: String,
    pub view: ViewKind,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ViewKind {
    Code,
    Table,
    Document,
    Runtime,
}

// Common object visibility/lock/review remain available. All other persisted
// fields must belong to the explicit, versioned contract above.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectData {
    ide: ManagedProject,
    #[serde(default)]
    review: Option<Value>,
    #[serde(default)]
    hidden: Option<bool>,
    #[serde(default)]
    locked: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FileData {
    ide_file: ManagedFile,
    #[serde(default)]
    review: Option<Value>,
    #[serde(default)]
    hidden: Option<bool>,
    #[serde(default)]
    locked: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ViewData {
    ide_view: FileView,
    #[serde(default)]
    review: Option<Value>,
    #[serde(default)]
    hidden: Option<bool>,
    #[serde(default)]
    locked: Option<bool>,
}

fn invalid(message: impl std::fmt::Display) -> Error {
    Error(format!("캔버스 IDE: {message}"))
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !["constructor", "prototype", "__proto__"].contains(&value)
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte))
}

/// Logical, case-sensitive snapshot resource path. No OS paths or URL aliases.
pub fn valid_relative_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 1024
        && !path
            .chars()
            .any(|ch| ch.is_control() || "\\:%?#".contains(ch))
        && path
            .split('/')
            .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

fn valid_media_type(value: &str) -> bool {
    value.len() <= 128
        && value.split_once('/').is_some_and(|(kind, subtype)| {
            !kind.is_empty()
                && !subtype.is_empty()
                && kind
                    .bytes()
                    .chain(subtype.bytes())
                    .all(|byte| byte.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(&byte))
        })
}

fn valid_asset_ref(value: &str) -> bool {
    if let Some(id) = value.strip_prefix("personal-asset:") {
        return uuid::Uuid::parse_str(id).is_ok();
    }
    value.strip_prefix("/api/assets/").is_some_and(valid_id)
}

fn decode<T: for<'de> Deserialize<'de>>(object: &Object) -> Result<T> {
    if object.content_version != 1 {
        return Err(invalid(
            "지원하지 않는 오브젝트 버전입니다. 원본을 보존하세요",
        ));
    }
    serde_json::from_value(object.data.clone()).map_err(|error| invalid(error.to_string()))
}

fn common(review: &Option<Value>, hidden: Option<bool>, locked: Option<bool>) -> Result<()> {
    // These fields are intentionally consumed here; general review validation
    // remains shared with every other document object.
    let _ = (hidden, locked);
    if review.as_ref().is_some_and(|value| !value.is_object()) {
        return Err(invalid("공통 검토 데이터는 object여야 합니다"));
    }
    Ok(())
}

/// A missing referenced object is a recoverable broken reference. An existing
/// object of a different kind/project must never silently become the target.
pub fn validate(items: &[Object]) -> Result<()> {
    let index: HashMap<_, _> = items
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    let mut projects = HashMap::new();
    let mut files = HashMap::new();
    let mut views = Vec::new();
    let mut paths = HashSet::new();
    for object in items {
        for (key, namespace, kind) in [
            ("ide", PROJECT_NAMESPACE, "ide-project"),
            ("ideFile", FILE_NAMESPACE, "ide-file"),
            ("ideView", VIEW_NAMESPACE, "ide-view"),
        ] {
            if object
                .data
                .get(key)
                .and_then(|value| value.get("namespace"))
                .and_then(Value::as_str)
                == Some(namespace)
                && object.kind != kind
            {
                return Err(invalid("오브젝트 종류와 IDE namespace가 일치하지 않습니다"));
            }
        }
        match object.kind.as_str() {
            "ide-project" => {
                let data: ProjectData = decode(object)?;
                common(&data.review, data.hidden, data.locked)?;
                let project = data.ide;
                if !valid_id(&object.id)
                    || project.namespace != PROJECT_NAMESPACE
                    || project.version != 1
                    || !object.text.is_empty()
                    || project.profiles.len() > 32
                    || project.entries.len() > 128
                {
                    return Err(invalid("프로젝트 형식·버전·크기 제한을 확인하세요"));
                }
                for (key, profile) in &project.profiles {
                    if key != &profile.id
                        || !valid_id(key)
                        || profile.version != 1
                        || profile
                            .lock_file_id
                            .as_deref()
                            .is_some_and(|id| !valid_id(id))
                    {
                        return Err(invalid(
                            "실행 profile ID·버전·lock 참조가 유효하지 않습니다",
                        ));
                    }
                }
                for (key, entry) in &project.entries {
                    if key != &entry.id
                        || !valid_id(key)
                        || !valid_id(&entry.file_id)
                        || !valid_id(&entry.profile_id)
                    {
                        return Err(invalid("entry의 ID·파일·profile 참조가 유효하지 않습니다"));
                    }
                    // A removed profile is displayed as a broken reference by
                    // clients, just as a concurrently removed file is.
                }
                projects.insert(object.id.as_str(), project);
            }
            "ide-file" => {
                let data: FileData = decode(object)?;
                common(&data.review, data.hidden, data.locked)?;
                let file = data.ide_file;
                if !valid_id(&object.id)
                    || file.namespace != FILE_NAMESPACE
                    || !valid_id(&file.project_id)
                    || !valid_relative_path(&file.path)
                    || !valid_media_type(&file.media_type)
                    || object.text.len() > 1_000_000
                {
                    return Err(invalid("파일 식별·상대 경로·MIME·크기 제한을 확인하세요"));
                }
                match file.encoding {
                    FileEncoding::Utf8 if file.asset_ref.is_some() => {
                        return Err(invalid(
                            "UTF-8 정본은 text만 사용하며 첨부 사본을 정본으로 두지 않습니다",
                        ));
                    }
                    FileEncoding::Binary
                        if !object.text.is_empty()
                            || !file.asset_ref.as_deref().is_some_and(valid_asset_ref) =>
                    {
                        return Err(invalid(
                            "바이너리는 빈 text와 저장된 첨부 참조가 필요합니다",
                        ));
                    }
                    _ => {}
                }
                if file.deleted != Some(true)
                    && !paths.insert((file.project_id.clone(), file.path.clone()))
                {
                    return Err(invalid("같은 프로젝트에 활성 파일 경로가 중복됩니다"));
                }
                files.insert(object.id.as_str(), file);
            }
            "ide-view" => {
                let data: ViewData = decode(object)?;
                common(&data.review, data.hidden, data.locked)?;
                let view = data.ide_view;
                if !valid_id(&object.id)
                    || view.namespace != VIEW_NAMESPACE
                    || !valid_id(&view.project_id)
                    || !valid_id(&view.target_id)
                    || !object.text.is_empty()
                {
                    return Err(invalid(
                        "보기 식별·파일/entry 참조를 확인하세요. 보기에는 원문을 복사하지 않습니다",
                    ));
                }
                views.push(view);
            }
            _ => {}
        }
    }
    let project_reference = |id: &str| -> Result<()> {
        if index.contains_key(id) && !projects.contains_key(id) {
            return Err(invalid("프로젝트 참조가 다른 종류의 오브젝트를 가리킵니다"));
        }
        Ok(())
    };
    let file_reference = |id: &str, project_id: &str, text_required: bool| -> Result<()> {
        if let Some(file) = files.get(id) {
            if file.project_id != project_id {
                return Err(invalid("파일 참조가 다른 프로젝트를 가리킵니다"));
            }
            if text_required && file.encoding != FileEncoding::Utf8 {
                return Err(invalid("entry와 lock은 UTF-8 파일을 참조해야 합니다"));
            }
        } else if index.contains_key(id) {
            return Err(invalid("파일 참조가 다른 종류의 오브젝트를 가리킵니다"));
        }
        Ok(())
    };
    for file in files.values() {
        project_reference(&file.project_id)?;
    }
    for (project_id, project) in &projects {
        for profile in project.profiles.values() {
            if let Some(id) = &profile.lock_file_id {
                file_reference(id, project_id, true)?;
            }
        }
        for entry in project.entries.values() {
            file_reference(&entry.file_id, project_id, true)?;
        }
    }
    for view in views {
        project_reference(&view.project_id)?;
        if !matches!(view.view, ViewKind::Runtime) {
            file_reference(&view.target_id, &view.project_id, false)?;
        }
        // Runtime targets live in a project's entry map, not the global object
        // map. Removed entries remain a recoverable stale runtime reference.
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        command, load, objects, state, text_edit_operations, validate_objects, Command, Operation,
    };
    use serde_json::json;

    fn object(id: &str, kind: &str, data: Value, text: &str) -> Object {
        serde_json::from_value(json!({
            "id":id,"kind":kind,"x":0,"y":0,"width":400,"height":300,
            "text":text,"data":data
        }))
        .unwrap()
    }

    fn project(id: &str) -> Object {
        object(
            id,
            "ide-project",
            json!({"ide":{
                "namespace":PROJECT_NAMESPACE,"version":1,"source":"managed",
                "entries":{"main":{"id":"main","fileId":"file","profileId":"web"}},
                "profiles":{"web":{"id":"web","kind":"web-static","version":1,"lockFileId":"lock"}}
            }}),
            "",
        )
    }

    fn file(id: &str, project_id: &str, path: &str, text: &str) -> Object {
        object(
            id,
            "ide-file",
            json!({"ideFile":{
                "namespace":FILE_NAMESPACE,"projectId":project_id,"path":path,
                "mediaType":"text/plain","encoding":"utf-8"
            }}),
            text,
        )
    }

    fn view(target: &str, kind: &str) -> Object {
        object(
            "view",
            "ide-view",
            json!({"ideView":{
                "namespace":VIEW_NAMESPACE,"projectId":"project","targetId":target,"view":kind
            }}),
            "",
        )
    }

    fn command_for(operations: Vec<Operation>) -> Command {
        Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "ide-test".into(),
            expected_revision: None,
            operations,
        }
    }

    #[test]
    fn canvas_ide_file_uses_shared_utf16_commands_and_round_trips_without_view_copy() {
        let sample = vec![
            project("project"),
            file("file", "project", "src/한글.js", "한글🙂 원문"),
            view("file", "code"),
        ];
        let (before, _, _) = command(
            &[],
            &command_for(
                sample
                    .into_iter()
                    .map(|object| Operation::Create { object })
                    .collect(),
            ),
        )
        .unwrap();
        let (after, _, changed) = command(
            &before,
            &command_for(text_edit_operations(
                "file",
                "한글🙂 원문",
                "한글🙂 새 원문",
            )),
        )
        .unwrap();
        assert_eq!(
            changed.iter().find(|item| item.id == "file").unwrap().text,
            "한글🙂 새 원문"
        );
        assert!(changed
            .iter()
            .find(|item| item.id == "view")
            .unwrap()
            .text
            .is_empty());
        let doc = load(&after).unwrap();
        crate::validate(&doc).unwrap();
        assert_eq!(
            objects(&load(&state(&doc)).unwrap())
                .unwrap()
                .iter()
                .find(|item| item.id == "file")
                .unwrap()
                .text,
            "한글🙂 새 원문"
        );
        assert!(command(
            &after,
            &command_for(vec![Operation::TextDelete {
                id: "file".into(),
                index: 3,
                length: 1
            }])
        )
        .is_err());
    }

    #[test]
    fn canvas_ide_rejects_unsafe_or_aliased_paths_and_duplicate_active_paths() {
        for path in [
            "",
            "/abs",
            "../outside",
            "src/../main.js",
            "./main.js",
            "src//main.js",
            "src/./main.js",
            "src\\main.js",
            "C:/main.js",
            "src/%2fmain.js",
            "src/%252fmain.js",
            "file?query",
            "file#fragment",
            "a\0b",
            "a\nb",
        ] {
            assert!(
                validate_objects(&[file("file", "project", path, "")]).is_err(),
                "{path:?}"
            );
        }
        assert!(validate_objects(&[
            file("a", "project", "src/a.js", ""),
            file("b", "project", "src/a.js", "")
        ])
        .is_err());
        validate_objects(&[
            file("a", "one", "src/a.js", ""),
            file("b", "two", "src/a.js", ""),
        ])
        .unwrap();
        validate_objects(&[file("file", "project", "자료/한글 🙂.csv", "")]).unwrap();
    }

    #[test]
    fn canvas_ide_strict_namespaces_versions_and_fields_exclude_device_state() {
        for key in ["localPath", "env", "token", "pid", "deviceId"] {
            let mut sample = file("file", "project", "main.js", "");
            sample.data["ideFile"][key] = json!("private");
            assert!(validate_objects(&[sample]).is_err(), "{key}");
            let mut sample = project("project");
            sample.data["ide"]["profiles"]["web"][key] = json!("private");
            assert!(validate_objects(&[sample]).is_err(), "{key}");
        }
        let mut sample = file("file", "project", "main.js", "");
        sample.data["token"] = json!("private");
        assert!(validate_objects(&[sample]).is_err());
        let mut sample = file("file", "project", "main.js", "");
        sample.data["ideFile"]["namespace"] = json!("foreign");
        assert!(validate_objects(&[sample]).is_err());
        let mut sample = file("file", "project", "main.js", "");
        sample.kind = "code".into();
        assert!(validate_objects(&[sample]).is_err());
        let mut sample = project("project");
        sample.content_version = 2;
        assert!(validate_objects(&[sample]).is_err());
        let mut sample = view("file", "code");
        sample.text = "duplicated original".into();
        assert!(validate_objects(&[sample]).is_err());
    }

    #[test]
    fn canvas_ide_tombstones_and_missing_targets_preserve_recoverable_references() {
        let mut deleted = file("file", "project", "main.js", "preserve original");
        deleted.data["ideFile"]["deleted"] = json!(true);
        let samples = vec![
            project("project"),
            deleted,
            file("new-file", "project", "main.js", "new original"),
            view("file", "table"),
        ];
        validate_objects(&samples).unwrap();
        validate_objects(&[view("removed-file", "document"), project("project")]).unwrap();
        validate_objects(&[view("removed-entry", "runtime")]).unwrap();
        let (bytes, _, _) = command(
            &[],
            &command_for(
                samples
                    .into_iter()
                    .map(|object| Operation::Create { object })
                    .collect(),
            ),
        )
        .unwrap();
        let (deleted, _, _) = command(
            &bytes,
            &command_for(vec![Operation::Delete { id: "file".into() }]),
        )
        .unwrap();
        crate::validate(&load(&deleted).unwrap()).unwrap();
    }

    #[test]
    fn canvas_ide_existing_wrong_kind_or_project_cannot_become_a_file_target() {
        assert!(
            validate_objects(&[project("project"), file("file", "other", "main.js", "")]).is_err()
        );
        assert!(validate_objects(&[project("file"), view("file", "code")]).is_err());
        assert!(validate_objects(&[
            file("file", "project", "main.js", ""),
            object("project", "sticky", json!({}), "")
        ])
        .is_err());
    }

    #[test]
    fn canvas_ide_binary_attachment_has_no_second_text_source() {
        let mut sample = file("file", "project", "assets/icon.png", "");
        sample.data["ideFile"]["encoding"] = json!("binary");
        sample.data["ideFile"]["mediaType"] = json!("image/png");
        sample.data["ideFile"]["assetRef"] =
            json!("personal-asset:1dba3ba7-9119-4f8d-a2d2-0d7cd11e613f");
        validate_objects(&[sample.clone()]).unwrap();
        sample.text = "second source".into();
        assert!(validate_objects(&[sample.clone()]).is_err());
        sample.text.clear();
        sample.data["ideFile"]["assetRef"] = json!("https://external.example/secret");
        assert!(validate_objects(&[sample.clone()]).is_err());
        sample.data["ideFile"]["assetRef"] = json!("/api/assets/asset-id");
        validate_objects(&[sample.clone()]).unwrap();
        assert!(validate_objects(&[project("project"), sample]).is_err());
    }
}
