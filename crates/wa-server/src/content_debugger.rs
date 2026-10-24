//! Owner-only raw JavaScript debugging. No expression evaluation or document writes.
use super::*;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const MAX_BREAKPOINTS: usize = 64;
const MAX_SCRIPTS: usize = 512;
const MAX_OBJECTS: usize = 2000;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SnapshotFile {
    id: String,
    path: String,
    media_type: String,
    encoding: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    asset_ref: Option<String>,
    digest: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Snapshot {
    id: String,
    project_id: String,
    entry_id: String,
    entry_path: String,
    profile_id: String,
    profile_version: u32,
    #[serde(default)]
    lock_file_id: Option<String>,
    files: Vec<SnapshotFile>,
    created_at: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Identity<'a> {
    project_id: &'a str,
    entry_id: &'a str,
    entry_path: &'a str,
    profile_id: &'a str,
    profile_version: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    lock_file_id: Option<&'a str>,
    files: &'a [SnapshotFile],
}
#[derive(Clone)]
struct File {
    id: String,
    path: String,
    digest: String,
    line_count: usize,
}
struct Script {
    file: File,
    script_id: String,
}
struct Breakpoint {
    id: String,
    file: File,
    line: u64,
    column: u64,
    native: Vec<String>,
    actual: Vec<Value>,
}
pub(super) struct DebugSession {
    snapshot_id: String,
    prefix: String,
    files: Vec<File>,
    pending_scripts: Vec<Value>,
    scripts: HashMap<String, Script>,
    seen_scripts: HashSet<String>,
    rejected: usize,
    paused: bool,
    pause_id: u64,
    reason: String,
    frames: Vec<Value>,
    objects: HashSet<String>,
    breakpoints: Vec<Breakpoint>,
}
fn error(message: &str) -> ApiError {
    bad("BROWSER_DEBUGGER", message)
}
fn conflict(message: &str) -> ApiError {
    ApiError::conflict("BROWSER_DEBUGGER_STALE", message)
}
fn sha(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn raw_js(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("js") || ext.eq_ignore_ascii_case("mjs"))
}

fn snapshot_files(input: &Value, policy: &SnapshotPolicy) -> ApiResult<Vec<File>> {
    let snapshot: Snapshot = serde_json::from_value(input.clone())
        .map_err(|_| error("실행 snapshot 형식을 확인하세요"))?;
    if snapshot.id != policy.isolation.snapshot_id
        || snapshot.project_id != policy.isolation.project_id
        || snapshot.entry_id != policy.isolation.entry_id
        || snapshot.entry_path != policy.entry_path
        || snapshot.profile_id != policy.isolation.profile_id
        || snapshot.profile_version != 1
        || snapshot.created_at.len() > 128
        || snapshot.files.is_empty()
        || snapshot.files.len() > 512
    {
        return Err(error("현재 기기 실행에 속한 snapshot만 디버깅합니다"));
    }
    let mut ids = HashSet::new();
    let mut paths = HashSet::new();
    let mut bytes = 0;
    for file in &snapshot.files {
        if file.id.is_empty()
            || file.id.len() > 128
            || !file
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
            || !file.id.as_bytes()[0].is_ascii_alphanumeric()
            || ["constructor", "prototype", "__proto__"].contains(&file.id.as_str())
        {
            return Err(error("snapshot 파일 ID를 확인하세요"));
        }
        if !ids.insert(&file.id)
            || !paths.insert(&file.path)
            || !wa_core::canvas_ide::valid_relative_path(&file.path)
            || !sha(&file.digest)
        {
            return Err(error("snapshot 파일 식별·경로·digest를 확인하세요"));
        }
        match (file.encoding.as_str(), &file.text, &file.asset_ref) {
            ("utf-8", Some(text), None)
                if text.len() <= 1_000_000 && store::digest(text.as_bytes()) == file.digest =>
            {
                bytes += text.len()
            }
            ("binary", None, Some(reference)) if reference.len() <= 4096 => {}
            _ => return Err(error("snapshot 원문과 파일 digest가 일치하지 않습니다")),
        }
    }
    if bytes > 16 * 1024 * 1024 {
        return Err(error("snapshot 원문 크기 제한을 초과했습니다"));
    }
    let identity = Identity {
        project_id: &snapshot.project_id,
        entry_id: &snapshot.entry_id,
        entry_path: &snapshot.entry_path,
        profile_id: &snapshot.profile_id,
        profile_version: 1,
        lock_file_id: snapshot.lock_file_id.as_deref(),
        files: &snapshot.files,
    };
    if store::digest(&serde_json::to_vec(&identity).map_err(|_| ApiError::internal())?)
        != snapshot.id
    {
        return Err(error(
            "snapshot ID가 당시 파일·entry·profile 원문과 다릅니다",
        ));
    }
    Ok(snapshot
        .files
        .into_iter()
        .filter(|file| file.encoding == "utf-8" && raw_js(&file.path))
        .map(|file| File {
            id: file.id,
            path: file.path,
            digest: file.digest,
            line_count: file.text.unwrap().split('\n').count(),
        })
        .collect())
}
fn stale(file: &File, document: &Value, project: &str) -> bool {
    let Some(object) = document["objects"]
        .as_array()
        .and_then(|objects| objects.iter().find(|object| object["id"] == file.id))
    else {
        return true;
    };
    object["kind"] != "ide-file"
        || object["data"]["ideFile"]["projectId"] != project
        || object["data"]["ideFile"]["path"] != file.path
        || object["data"]["ideFile"]["deleted"] == true
        || object["data"]["ideFile"]["encoding"] != "utf-8"
        || object["text"]
            .as_str()
            .is_none_or(|text| store::digest(text.as_bytes()) != file.digest)
}
impl DebugSession {
    fn event(&mut self, value: &Value) {
        match value["method"].as_str() {
            Some("Debugger.scriptParsed") => {
                let script = &value["params"];
                let Some(url) = script["url"]
                    .as_str()
                    .filter(|url| url.len() <= 8192 && url.starts_with(&self.prefix))
                else {
                    return;
                };
                if script["hasSourceURL"] == true {
                    self.rejected += 1;
                    return;
                }
                if let Some(id) = script["scriptId"].as_str() {
                    if id.len() <= 256
                        && self.seen_scripts.len() < MAX_SCRIPTS
                        && self.seen_scripts.insert(id.to_owned())
                    {
                        self.pending_scripts
                            .push(json!({"scriptId":id,"url":url,"hasSourceURL":false}));
                    }
                }
            }
            Some("Debugger.paused") => {
                self.paused = true;
                self.pause_id += 1;
                self.reason = value["params"]["reason"]
                    .as_str()
                    .unwrap_or("paused")
                    .chars()
                    .take(100)
                    .collect();
                self.frames = value["params"]["callFrames"].as_array().into_iter().flatten().take(100).map(|frame|json!({"callFrameId":frame["callFrameId"].as_str().unwrap_or("").chars().take(256).collect::<String>(),"functionName":self.clean(frame["functionName"].as_str().unwrap_or(""),&self.prefix),"location":{"scriptId":frame["location"]["scriptId"].as_str().unwrap_or("").chars().take(256).collect::<String>(),"lineNumber":frame["location"]["lineNumber"],"columnNumber":frame["location"]["columnNumber"]},"scopeChain":frame["scopeChain"].as_array().into_iter().flatten().take(10).map(|scope|json!({"type":scope["type"],"name":self.clean(scope["name"].as_str().unwrap_or(""),&self.prefix),"object":{"type":scope["object"]["type"],"subtype":scope["object"]["subtype"],"objectId":scope["object"]["objectId"],"description":self.clean(scope["object"]["description"].as_str().unwrap_or(""),&self.prefix)}})).collect::<Vec<_>>()})).collect();
                self.objects.clear();
            }
            Some("Debugger.resumed") => {
                self.paused = false;
                self.frames.clear();
                self.objects.clear();
            }
            _ => {}
        }
    }
    fn clean(&self, value: &str, prefix: &str) -> String {
        value
            .replace(prefix, "snapshot:/")
            .chars()
            .take(1000)
            .collect()
    }
    fn remote(&mut self, value: &Value, prefix: &str) -> Value {
        let kind = value["type"].as_str().unwrap_or("undefined");
        let subtype = value["subtype"].as_str().unwrap_or("");
        let expandable = kind == "object" && subtype != "null" && subtype != "proxy";
        let object_id = value["objectId"]
            .as_str()
            .filter(|id| id.len() <= 256 && expandable && self.objects.len() < MAX_OBJECTS)
            .map(str::to_owned);
        if let Some(id) = &object_id {
            self.objects.insert(id.clone());
        }
        let primitive = match value.get("value") {
            Some(Value::String(text)) => json!(self.clean(text, prefix)),
            Some(value) if value.is_null() || value.is_boolean() || value.is_number() => {
                value.clone()
            }
            _ => Value::Null,
        };
        json!({"type":kind,"subtype":subtype,"value":primitive,"description":self.clean(value["unserializableValue"].as_str().or(value["description"].as_str()).unwrap_or(""),prefix),"objectId":object_id,"expandable":object_id.is_some(),"proxyNotExpanded":subtype=="proxy"})
    }
    fn frame_value(&self, frame: &Value, document: &Value, policy: &SnapshotPolicy) -> Value {
        let mapped = frame["location"]["scriptId"]
            .as_str()
            .and_then(|id| self.scripts.get(id));
        json!({"id":frame["callFrameId"],"functionName":self.clean(frame["functionName"].as_str().unwrap_or(""),&policy.prefix),"line":frame["location"]["lineNumber"].as_u64().unwrap_or(0)+1,"column":frame["location"]["columnNumber"].as_u64().unwrap_or(0)+1,"file":mapped.map(|script|json!({"id":script.file.id,"path":script.file.path,"digest":script.file.digest,"stale":stale(&script.file,document,&policy.isolation.project_id)}))})
    }
    fn state(&self, document: &Value, policy: &SnapshotPolicy) -> Value {
        json!({"enabled":true,"paused":self.paused,"pauseId":self.pause_id,"reason":self.reason,"snapshotId":self.snapshot_id,"scope":"raw-external-js-mjs","sourceMaps":false,"expressions":false,"rejectedScripts":self.rejected,"frames":self.frames.iter().map(|frame|self.frame_value(frame,document,policy)).collect::<Vec<_>>(),"files":self.files.iter().map(|file|json!({"id":file.id,"path":file.path,"digest":file.digest,"stale":stale(file,document,&policy.isolation.project_id),"mapped":self.scripts.values().any(|script|script.file.id==file.id)})).collect::<Vec<_>>(),"breakpoints":self.breakpoints.iter().map(|point|json!({"id":point.id,"fileId":point.file.id,"path":point.file.path,"digest":point.file.digest,"line":point.line,"column":point.column,"actual":point.actual,"stale":stale(&point.file,document,&policy.isolation.project_id)})).collect::<Vec<_>>()})
    }
}

impl Cdp {
    pub(super) fn debug_event(&mut self, value: &Value) {
        if let Some(session) = &mut self.debugger {
            session.event(value);
        }
    }
    pub(super) fn debug_enabled(&self) -> bool {
        self.debugger.is_some()
    }
    pub(super) fn debug_paused(&self) -> bool {
        self.debugger.as_ref().is_some_and(|session| session.paused)
    }
    pub(super) fn debug_summary(&self) -> Value {
        json!({"enabled":self.debug_enabled(),"paused":self.debug_paused()})
    }
    fn resolve_debug_scripts(&mut self, policy: &SnapshotPolicy) -> ApiResult<()> {
        let pending = std::mem::take(
            &mut self
                .debugger
                .as_mut()
                .ok_or_else(|| error("디버거에 연결하세요"))?
                .pending_scripts,
        );
        for parsed in pending {
            let Some(id) = parsed["scriptId"].as_str() else {
                continue;
            };
            let Some(url) = parsed["url"]
                .as_str()
                .filter(|url| url.starts_with(&policy.prefix))
            else {
                continue;
            };
            let path = reqwest::Url::parse(url)
                .ok()
                .and_then(|url| {
                    url.path()
                        .strip_prefix(reqwest::Url::parse(&policy.prefix).ok()?.path())
                        .map(str::to_owned)
                })
                .and_then(|path| {
                    percent_encoding::percent_decode_str(&path)
                        .decode_utf8()
                        .ok()
                        .map(|path| path.into_owned())
                });
            let file = path.as_deref().and_then(|path| {
                self.debugger
                    .as_ref()?
                    .files
                    .iter()
                    .find(|file| file.path == path)
                    .cloned()
            });
            let Some(file) = file else { continue };
            if parsed["hasSourceURL"] == true {
                self.debugger.as_mut().unwrap().rejected += 1;
                continue;
            }
            let source = self.call("Debugger.getScriptSource", json!({"scriptId":id}))?;
            let valid = source["scriptSource"].as_str().is_some_and(|text| {
                text.len() <= 1_000_000 && store::digest(text.as_bytes()) == file.digest
            });
            if valid {
                self.debugger.as_mut().unwrap().scripts.insert(
                    id.to_owned(),
                    Script {
                        file,
                        script_id: id.to_owned(),
                    },
                );
            } else {
                self.debugger.as_mut().unwrap().rejected += 1;
            }
        }
        Ok(())
    }
    fn debug_properties(&mut self, object_id: &str, policy: &SnapshotPolicy) -> ApiResult<Value> {
        if !self
            .debugger
            .as_ref()
            .is_some_and(|session| session.paused && session.objects.contains(object_id))
        {
            return Err(conflict(
                "변수 참조가 오래되었습니다. 현재 중단 상태를 다시 읽으세요",
            ));
        }
        let result = self.call(
            "Runtime.getProperties",
            json!({"objectId":object_id,"ownProperties":true,"generatePreview":false}),
        )?;
        let mut values = Vec::new();
        for property in result["result"].as_array().into_iter().flatten().take(200) {
            let session = self.debugger.as_mut().unwrap();
            let accessor = property.get("get").is_some() || property.get("set").is_some();
            let remote = if accessor {
                json!({"type":"accessor","description":"접근자 · 자동 평가하지 않음","expandable":false})
            } else {
                session.remote(&property["value"], &policy.prefix)
            };
            values.push(json!({"name":session.clean(property["name"].as_str().unwrap_or(""),&policy.prefix),"value":remote,"accessor":accessor}));
        }
        Ok(
            json!({"properties":values,"truncated":result["result"].as_array().is_some_and(|values|values.len()>200)}),
        )
    }
    pub(super) fn debug_action(
        &mut self,
        input: &Value,
        document: &Value,
        policy: &SnapshotPolicy,
    ) -> ApiResult<Value> {
        let action = input["action"].as_str().unwrap_or("");
        if action == "attach" {
            let files = snapshot_files(&input["snapshot"], policy)?;
            if self.debug_enabled() {
                return Err(error("이미 연결된 디버거를 먼저 해제하세요"));
            }
            self.debugger = Some(DebugSession {
                snapshot_id: policy.isolation.snapshot_id.clone(),
                prefix: policy.prefix.clone(),
                files,
                pending_scripts: Vec::new(),
                scripts: HashMap::new(),
                seen_scripts: HashSet::new(),
                rejected: 0,
                paused: false,
                pause_id: 0,
                reason: String::new(),
                frames: Vec::new(),
                objects: HashSet::new(),
                breakpoints: Vec::new(),
            });
            if let Err(failure) = self.call(
                "Debugger.enable",
                json!({"maxScriptsCacheSize":16*1024*1024}),
            ) {
                let _ = self.call("Debugger.disable", json!({}));
                self.debugger = None;
                return Err(failure);
            }
            self.resolve_debug_scripts(policy)?;
            return Ok(self.debugger.as_ref().unwrap().state(document, policy));
        }
        if input["snapshotId"] != policy.isolation.snapshot_id {
            return Err(conflict("현재 실행 snapshot이 아닙니다"));
        }
        if action == "detach" {
            if self.debug_enabled() {
                self.call("Debugger.disable", json!({}))?;
                self.debugger = None;
            }
            return Ok(
                json!({"enabled":false,"paused":false,"snapshotId":policy.isolation.snapshot_id}),
            );
        }
        if !self.debug_enabled() {
            return Err(error("현재 실행의 디버거에 먼저 연결하세요"));
        }
        self.call("Page.getNavigationHistory", json!({}))?;
        self.resolve_debug_scripts(policy)?;
        match action {
            "state" => {}
            "pause" => {
                if !self.debug_paused() {
                    self.call("Debugger.pause", json!({}))?;
                }
            }
            "resume" | "stepOver" | "stepInto" | "stepOut" => {
                let session = self.debugger.as_ref().unwrap();
                if !session.paused || input["pauseId"].as_u64() != Some(session.pause_id) {
                    return Err(conflict(
                        "중단 상태가 변경되었습니다. 현재 스택을 확인하세요",
                    ));
                }
                self.call(
                    match action {
                        "resume" => "Debugger.resume",
                        "stepOver" => "Debugger.stepOver",
                        "stepInto" => "Debugger.stepInto",
                        _ => "Debugger.stepOut",
                    },
                    json!({}),
                )?;
            }
            "breakpoint" => {
                let session = self.debugger.as_ref().unwrap();
                if session.breakpoints.len() >= MAX_BREAKPOINTS {
                    return Err(error("중단점은 실행당 최대 64개입니다"));
                }
                let file = session
                    .files
                    .iter()
                    .find(|file| {
                        input["fileId"] == file.id
                            && input["path"] == file.path
                            && input["digest"] == file.digest
                    })
                    .cloned()
                    .ok_or_else(|| conflict("선택한 파일·원문 digest가 현재 실행과 다릅니다"))?;
                if stale(&file, document, &policy.isolation.project_id) {
                    return Err(conflict("소스가 변경되었습니다. 이전 코드 위치에 중단점을 적용하지 않았습니다. 다시 실행하세요"));
                }
                let line = input["line"]
                    .as_u64()
                    .filter(|line| *line >= 1 && *line <= file.line_count as u64)
                    .ok_or_else(|| error("파일 안의 유효한 행 번호를 입력하세요"))?;
                let column = input["column"]
                    .as_u64()
                    .filter(|column| *column >= 1 && *column <= 1_000_000)
                    .ok_or_else(|| error("유효한 열 번호를 입력하세요"))?;
                if session.breakpoints.iter().any(|point| {
                    point.file.id == file.id && point.line == line && point.column == column
                }) {
                    return Err(conflict("같은 위치에 중단점이 이미 있습니다"));
                }
                let scripts = session
                    .scripts
                    .values()
                    .filter(|script| script.file.id == file.id)
                    .map(|script| script.script_id.clone())
                    .collect::<Vec<_>>();
                if scripts.is_empty() {
                    return Err(error("실제로 로드한 외부 JS와 source SHA가 아직 일치하지 않습니다. inline/sourceURL/TS 위치는 연결하지 않습니다"));
                }
                let mut native = Vec::new();
                let mut actual = Vec::new();
                for script in scripts {
                    let result=match self.call("Debugger.setBreakpoint",json!({"location":{"scriptId":script,"lineNumber":line-1,"columnNumber":column-1}})){Ok(result)=>result,Err(failure)=>{for id in native {let _=self.call("Debugger.removeBreakpoint",json!({"breakpointId":id}));}return Err(failure);}};
                    if let Some(id) = result["breakpointId"].as_str() {
                        native.push(id.to_owned());
                    }
                    actual.push(json!({"line":result["actualLocation"]["lineNumber"].as_u64().unwrap_or(0)+1,"column":result["actualLocation"]["columnNumber"].as_u64().unwrap_or(0)+1}));
                }
                self.debugger
                    .as_mut()
                    .unwrap()
                    .breakpoints
                    .push(Breakpoint {
                        id: store::id(),
                        file,
                        line,
                        column,
                        native,
                        actual,
                    });
            }
            "removeBreakpoint" => {
                let session = self.debugger.as_ref().unwrap();
                let index = session
                    .breakpoints
                    .iter()
                    .position(|point| input["breakpointId"] == point.id)
                    .ok_or_else(|| conflict("이미 제거된 중단점입니다"))?;
                let native = session.breakpoints[index].native.clone();
                for id in native {
                    self.call("Debugger.removeBreakpoint", json!({"breakpointId":id}))?;
                }
                self.debugger.as_mut().unwrap().breakpoints.remove(index);
            }
            "frame" => {
                let session = self.debugger.as_ref().unwrap();
                if !session.paused || input["pauseId"].as_u64() != Some(session.pause_id) {
                    return Err(conflict("스택이 변경되었습니다"));
                }
                let frame = session
                    .frames
                    .iter()
                    .find(|frame| frame["callFrameId"] == input["frameId"])
                    .cloned()
                    .ok_or_else(|| conflict("현재 중단 스택이 아닙니다"))?;
                let mut scopes = Vec::new();
                for scope in frame["scopeChain"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .take(10)
                {
                    let remote = self
                        .debugger
                        .as_mut()
                        .unwrap()
                        .remote(&scope["object"], &policy.prefix);
                    scopes.push(json!({"type":scope["type"],"name":self.debugger.as_ref().unwrap().clean(scope["name"].as_str().unwrap_or(""),&policy.prefix),"object":remote}));
                }
                let locals = if let Some(id) = scopes
                    .iter()
                    .find(|scope| scope["type"] == "local")
                    .and_then(|scope| scope["object"]["objectId"].as_str())
                {
                    self.debug_properties(id, policy)?
                } else {
                    json!({"properties":[]})
                };
                return Ok(
                    json!({"state":self.debugger.as_ref().unwrap().state(document,policy),"scopes":scopes,"locals":locals}),
                );
            }
            "properties" => {
                if input["pauseId"].as_u64()
                    != self.debugger.as_ref().map(|session| session.pause_id)
                {
                    return Err(conflict("변수 중단 상태가 변경되었습니다"));
                }
                return self.debug_properties(input["objectId"].as_str().unwrap_or(""), policy);
            }
            _ => {
                return Err(error(
                    "지원하지 않는 디버거 작업입니다. 임의 표현식 평가는 제공하지 않습니다",
                ))
            }
        }
        Ok(self.debugger.as_ref().unwrap().state(document, policy))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Value, SnapshotPolicy) {
        let files = vec![SnapshotFile {
            id: "source:js".into(),
            path: "src/main.mjs".into(),
            media_type: "text/javascript".into(),
            encoding: "utf-8".into(),
            text: Some("export const value=1;\n".into()),
            asset_ref: None,
            digest: store::digest(b"export const value=1;\n"),
        }];
        let identity = Identity {
            project_id: "project",
            entry_id: "main",
            entry_path: "index.html",
            profile_id: "static",
            profile_version: 1,
            lock_file_id: None,
            files: &files,
        };
        let id = store::digest(&serde_json::to_vec(&identity).unwrap());
        let mut snapshot = serde_json::to_value(identity).unwrap();
        snapshot["id"] = json!(id);
        snapshot["createdAt"] = json!("2026-10-25T00:00:00Z");
        let policy = SnapshotPolicy {
            isolation: SnapshotIsolation {
                kind: "snapshot-only".into(),
                snapshot_id: id,
                project_id: "project".into(),
                entry_id: "main".into(),
                profile_id: "static".into(),
                profile_version: 1,
            },
            prefix: format!("http://localhost:4792/r/{}/", "a".repeat(64)),
            entry_path: "index.html".into(),
        };
        (snapshot, policy)
    }
    #[test]
    fn debugger_snapshot_identity_binds_exact_raw_source_and_file_metadata() {
        let (snapshot, policy) = fixture();
        let files = snapshot_files(&snapshot, &policy).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].id, "source:js");
        assert_eq!(files[0].line_count, 2);
        for mutate in ["text", "digest", "path", "id", "projectId"] {
            let mut changed = snapshot.clone();
            match mutate {
                "text" => changed["files"][0]["text"] = json!("export const value=2;\n"),
                "digest" => changed["files"][0]["digest"] = json!("b".repeat(64)),
                "path" => changed["files"][0]["path"] = json!("../secret.js"),
                "id" => changed["files"][0]["id"] = json!("other"),
                _ => changed["projectId"] = json!("other"),
            }
            assert!(snapshot_files(&changed, &policy).is_err(), "{mutate}");
        }
        let document = json!({"objects":[{"id":files[0].id,"kind":"ide-file","text":"export const value=1;\n","data":{"ideFile":{"projectId":"project","path":"src/main.mjs","encoding":"utf-8"}}}]});
        assert!(!stale(&files[0], &document, "project"));
        assert!(stale(&files[0], &document, "other"));
        let mut changed = document;
        changed["objects"][0]["text"] = json!("export const value=2;\n");
        assert!(stale(&files[0], &changed, "project"));
    }
    #[test]
    fn debugger_scripts_are_run_scoped_and_sourceurl_spoofs_are_rejected() {
        let (snapshot, policy) = fixture();
        let mut session = DebugSession {
            snapshot_id: policy.isolation.snapshot_id.clone(),
            prefix: policy.prefix.clone(),
            files: snapshot_files(&snapshot, &policy).unwrap(),
            pending_scripts: Vec::new(),
            scripts: HashMap::new(),
            seen_scripts: HashSet::new(),
            rejected: 0,
            paused: false,
            pause_id: 0,
            reason: String::new(),
            frames: Vec::new(),
            objects: HashSet::new(),
            breakpoints: Vec::new(),
        };
        for (id, url, source_url) in [
            (
                "outside",
                "http://localhost:4792/r/old/src/main.mjs".to_owned(),
                false,
            ),
            ("spoof", format!("{}src/main.mjs", policy.prefix), true),
            ("actual", format!("{}src/main.mjs", policy.prefix), false),
        ] {
            session.event(&json!({"method":"Debugger.scriptParsed","params":{"scriptId":id,"url":url,"hasSourceURL":source_url,"sourceMapURL":"secret"}}));
        }
        assert_eq!(session.pending_scripts.len(), 1);
        assert_eq!(session.pending_scripts[0]["scriptId"], "actual");
        assert_eq!(session.rejected, 1);
        assert!(session.pending_scripts[0].get("sourceMapURL").is_none());
        let remote=session.remote(&json!({"type":"object","subtype":"proxy","objectId":"not-registered","description":format!("{}src/main.mjs",policy.prefix)}),&policy.prefix);
        assert_eq!(remote["expandable"], false);
        assert!(session.objects.is_empty());
        assert!(!remote.to_string().contains("/r/"));
    }
}
