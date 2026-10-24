//! Bounded, deterministic data-only Script interpreter. No host functions,
//! filesystem/network/module loaders, or device credentials are installed.
use crate::{invalid, validate_objects, Result};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use wa_core::Object;
pub const SCRIPT_SOURCE_BYTES: usize = 64 * 1024;
pub const SCRIPT_INPUT_BYTES: usize = 64 * 1024;
pub const SCRIPT_OUTPUT_BYTES: usize = 512 * 1024;
pub const SCRIPT_NODES: usize = 250;
pub fn script_inputs(spec: &Value) -> Result<Value> {
    if spec["namespace"] != "workanything.script.v1" {
        return Err(invalid("지원하지 않는 Script 형식입니다"));
    }
    let inputs = spec["inputs"]
        .as_object()
        .ok_or_else(|| invalid("Script 입력 정의 누락"))?;
    let values = spec["values"]
        .as_object()
        .ok_or_else(|| invalid("Script 입력값 누락"))?;
    if inputs.len() > 32 {
        return Err(invalid("Script 입력은 최대32개입니다"));
    }
    let mut output = serde_json::Map::new();
    for (id, input) in inputs {
        if id.is_empty()
            || id.len() > 64
            || !id.as_bytes()[0].is_ascii_alphabetic()
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            || ["prototype", "constructor", "__proto__"].contains(&id.as_str())
            || input["id"].as_str() != Some(id)
        {
            return Err(invalid("Script 입력 ID 형식 오류"));
        }
        let value = values.get(id).unwrap_or(&input["default"]);
        let kind = input["type"].as_str().unwrap_or_default();
        let valid = match kind {
            "number" => value.as_f64().is_some_and(|v| {
                v.is_finite()
                    && input["min"].as_f64().is_none_or(|min| v >= min)
                    && input["max"].as_f64().is_none_or(|max| v <= max)
            }),
            "boolean" => value.is_boolean(),
            "string" | "color" | "select" => value.as_str().is_some_and(|v| {
                v.encode_utf16().count() <= 8192
                    && (kind != "color" || hex(v))
                    && (kind != "select"
                        || input["options"].as_array().is_some_and(|options| {
                            options.iter().any(|option| option.as_str() == Some(v))
                        }))
            }),
            _ => false,
        };
        if !valid {
            return Err(invalid("Script 입력 타입·범위를 확인하세요"));
        }
        output.insert(id.clone(), value.clone());
    }
    let output = Value::Object(output);
    if serde_json::to_vec(&output)?.len() > SCRIPT_INPUT_BYTES {
        return Err(invalid("Script 입력은 최대64KiB입니다"));
    }
    Ok(output)
}
fn hex(value: &str) -> bool {
    value.starts_with('#')
        && [7, 9].contains(&value.len())
        && value.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}
/// In-process execution is for the isolated worker, never the egui thread.
pub fn run_script_vm(root: &Object) -> Result<Vec<Object>> {
    if root.kind != "script" || root.text.len() > SCRIPT_SOURCE_BYTES {
        return Err(invalid("Script 원문은최대64KiB입니다"));
    }
    let inputs = script_inputs(&root.data["script"])?;
    let context = json!({"inputs":inputs,"canvas":{"width":root.width,"height":root.height}});
    let context = serde_json::to_string(&context)?;
    if context.len() > SCRIPT_INPUT_BYTES {
        return Err(invalid("Script 입력크기제한초과"));
    }
    let runtime = rquickjs::Runtime::new().map_err(|_| invalid("Script VM 생성 실패"))?;
    runtime.set_memory_limit(8 * 1024 * 1024);
    runtime.set_max_stack_size(128 * 1024);
    let deadline = Instant::now() + Duration::from_millis(250);
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
    let vm = rquickjs::Context::full(&runtime).map_err(|_| invalid("Script context 생성 실패"))?;
    let code=format!("\"use strict\";delete globalThis.Date;delete globalThis.Atomics;delete globalThis.SharedArrayBuffer;Math.random=()=>{{throw new Error('비결정적 난수 대신 명시적 입력을 사용하세요');}};Object.freeze(Math);const context=JSON.parse({});const generate=({});if(typeof generate!=='function')throw new Error('함수 원문이 필요합니다');const output=generate(context.inputs,context.canvas);if(!Array.isArray(output))throw new Error('노드 배열을 반환하세요. 비동기 함수는 지원하지 않습니다');if(output.length>{SCRIPT_NODES})throw new Error('생성 결과는 최대250개입니다');JSON.stringify(output);",serde_json::to_string(&context)?,root.text);
    let serialized = vm.with(|ctx| match ctx.eval::<String, _>(code) {
        Ok(value) => Ok(value),
        Err(_) => {
            let value = ctx.catch();
            let message = value
                .into_object()
                .and_then(rquickjs::Exception::from_object)
                .and_then(|error| error.message())
                .unwrap_or_else(|| "Script 실행 실패·시간/메모리/스택 한도".into());
            Err(invalid(&message))
        }
    })?;
    if serialized.len() > SCRIPT_OUTPUT_BYTES {
        return Err(invalid("Script 결과는최대512KiB입니다"));
    }
    let output: Vec<Value> = serde_json::from_str(&serialized)?;
    script_objects(root, &output)
}
pub fn script_objects(root: &Object, output: &[Value]) -> Result<Vec<Object>> {
    if output.len() > SCRIPT_NODES {
        return Err(invalid("생성 노드는최대250개입니다"));
    }
    let mut ids = HashSet::new();
    let mut nodes = Vec::new();
    for (i, item) in output.iter().enumerate() {
        if !item.is_object() {
            return Err(invalid("생성 노드 형식 오류"));
        }
        let id = item["id"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| i.to_string());
        if id.is_empty()
            || id.len() > 64
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || !ids.insert(id.clone())
        {
            return Err(invalid("생성 노드 ID 오류·중복"));
        }
        let kind = item["kind"].as_str().unwrap_or("shape");
        if !["frame", "text", "shape", "path", "sticky", "emoji"].contains(&kind) {
            return Err(invalid("Script에서 생성할 수 없는 오브젝트 종류"));
        }
        let finite = |key: &str, default: f64| -> Result<f64> {
            let value = item
                .get(key)
                .map(|v| v.as_f64().filter(|v| v.is_finite() && v.abs() <= 100000.))
                .unwrap_or(Some(default));
            value.ok_or_else(|| invalid("생성 노드 좌표·크기 범위 오류"))
        };
        let width = finite("width", 120.)?;
        let height = finite("height", 80.)?;
        if width < 1. || height < 1. {
            return Err(invalid("생성 노드 크기는1이상입니다"));
        }
        let text = item["text"].as_str().unwrap_or_default();
        let title = item["title"].as_str().unwrap_or(kind);
        if text.encode_utf16().count() > 16384 || title.encode_utf16().count() > 256 {
            return Err(invalid("생성 노드 문자열 제한 초과"));
        }
        let color = item["color"].as_str().unwrap_or("#e8efff");
        if !hex(color) {
            return Err(invalid("생성 노드 색상은 HEX 형식입니다"));
        }
        let raw = &item["data"];
        let design = &raw["design"];
        let mut safe = json!({});
        if let Some(design) = design.as_object() {
            for (key, value) in design {
                if !["opacity", "radius", "foreground", "typography", "path"]
                    .contains(&key.as_str())
                {
                    return Err(invalid(
                        "Script 스타일에 자산·효과·실행 참조를 넣을 수 없습니다",
                    ));
                }
                match key.as_str() {
                    "opacity" | "radius" => {
                        let max = if key == "opacity" { 1. } else { 10000. };
                        if !value
                            .as_f64()
                            .is_some_and(|v| v.is_finite() && (0.0..=max).contains(&v))
                        {
                            return Err(invalid("생성 스타일 숫자 범위 오류"));
                        }
                        safe[key] = value.clone();
                    }
                    "foreground" => {
                        if !value.as_str().is_some_and(hex) {
                            return Err(invalid("생성 글자색 형식 오류"));
                        }
                        safe[key] = value.clone();
                    }
                    "typography" => {
                        let mut typography = json!({});
                        for (key, low, high) in [
                            ("size", 1., 512.),
                            ("weight", 100., 900.),
                            ("lineHeight", 0.1, 10.),
                        ] {
                            if let Some(v) = value.get(key) {
                                if !v
                                    .as_f64()
                                    .is_some_and(|n| n.is_finite() && (low..=high).contains(&n))
                                {
                                    return Err(invalid("생성 서체 숫자범위오류"));
                                }
                                typography[key] = v.clone();
                            }
                        }
                        for (key, allowed) in [
                            (
                                "family",
                                &["sans-serif", "serif", "monospace", "system-ui"][..],
                            ),
                            ("align", &["left", "center", "right"][..]),
                        ] {
                            if let Some(v) = value.get(key) {
                                if !v.as_str().is_some_and(|v| allowed.contains(&v)) {
                                    return Err(invalid("생성 서체 계열·정렬 오류"));
                                }
                                typography[key] = v.clone();
                            }
                        }
                        safe[key] = typography;
                    }
                    "path" => {
                        let path = value["pathD"]
                            .as_str()
                            .ok_or_else(|| invalid("생성 경로 원문 누락"))?;
                        if path.len() > 65536
                            || !path.chars().all(|c| {
                                c.is_ascii_digit()
                                    || c.is_ascii_whitespace()
                                    || "MmZzLlHhVvCcSsQqTtAaEe+.,-".contains(c)
                            })
                        {
                            return Err(invalid("생성 경로 형식 오류"));
                        }
                        crate::path_to_svg(&json!({"pathD":path}))?;
                        safe[key] = json!({"pathD":path});
                    }
                    _ => {}
                }
            }
        }
        let mut data = json!({"design":safe});
        if raw["shape"] == "ellipse" {
            data["shape"] = json!("ellipse");
        }
        nodes.push(Object {
            id: format!("{}/{}", root.id, id),
            kind: kind.into(),
            title: title.into(),
            text: text.into(),
            x: root.x + finite("x", 0.)?,
            y: root.y + finite("y", 0.)?,
            width,
            height,
            z: finite("z", i as f64)?,
            color: color.into(),
            content_version: 1,
            data,
            parent_id: Some(
                item["parentId"]
                    .as_str()
                    .map(|id| format!("{}/{id}", root.id))
                    .unwrap_or_else(|| root.id.clone()),
            ),
        });
    }
    let lookup: std::collections::HashMap<_, _> =
        nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    for node in &nodes {
        let mut parent = node.parent_id.as_deref();
        let mut seen = HashSet::from([node.id.as_str()]);
        while let Some(id) = parent {
            if id == root.id {
                break;
            }
            if !seen.insert(id) || seen.len() > 32 {
                return Err(invalid("생성 노드 부모 순환·깊이 제한"));
            }
            parent = lookup
                .get(id)
                .ok_or_else(|| invalid("생성 노드 부모 누락"))?
                .parent_id
                .as_deref();
        }
    }
    validate_objects(&nodes)?;
    Ok(nodes)
}
/// Process boundary supplies a hard wall deadline and cancellation even when a
/// native engine intrinsic cannot reach the VM interrupt callback promptly.
pub fn run_script_isolated(
    worker: &Path,
    root: &Object,
    cancel: Arc<AtomicBool>,
) -> Result<Vec<Object>> {
    let mut request = root.clone();
    request.data = json!({"script":root.data["script"]});
    let input = serde_json::to_vec(&request)?;
    if input.len() > 256 * 1024 {
        return Err(invalid("Script worker 입력크기제한초과"));
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(invalid("Script 생성 취소"));
    }
    let mut child = Command::new(worker)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| {
            invalid("wa-script-worker를 앱 옆에 설치하거나 WA_SCRIPT_WORKER를 설정하세요")
        })?;
    let result = (|| {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| invalid("Script worker stdin 오류"))?;
        stdin.write_all(&input)?;
        stdin.write_all(b"\n")?;
        stdin.flush()?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| invalid("Script worker stdout 오류"))?;
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let result = stdout
                .take(SCRIPT_OUTPUT_BYTES as u64 + 64 * 1024 + 1)
                .read_to_end(&mut bytes);
            let _ = tx.send(result.map(|_| bytes));
        });
        let started = Instant::now();
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err(invalid("Script 생성 취소"));
            }
            if started.elapsed() > Duration::from_secs(3) {
                return Err(invalid("Script worker 3초 제한 초과"));
            }
            if let Some(status) = child.try_wait()? {
                let bytes = rx
                    .recv_timeout(Duration::from_millis(100))
                    .map_err(|_| invalid("Script worker 출력수신 실패"))??;
                if bytes.len() > SCRIPT_OUTPUT_BYTES + 64 * 1024 {
                    return Err(invalid("Script worker 출력크기제한초과"));
                }
                if !status.success() {
                    return Err(invalid("Script worker 실행 실패"));
                }
                let response: Value = serde_json::from_slice(&bytes)?;
                if response["ok"] != true {
                    return Err(invalid(
                        response["error"].as_str().unwrap_or("Script 실행 실패"),
                    ));
                }
                let nodes: Vec<Object> = serde_json::from_value(response["nodes"].clone())?;
                validate_objects(&nodes)?;
                return Ok(nodes);
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    })();
    let _ = child.kill();
    let _ = child.wait();
    result
}
pub fn script_worker_main() -> Result<()> {
    use std::io::BufRead;
    let mut input = Vec::new();
    let mut reader = std::io::BufReader::new(std::io::stdin()).take(256 * 1024 + 1);
    reader.read_until(b'\n', &mut input)?;
    if input.len() > 256 * 1024 {
        return Err(invalid("worker 입력크기제한초과"));
    }
    let root: Object = serde_json::from_slice(&input)?;
    // The owning desktop keeps stdin open for this job. EOF also terminates a
    // blocked native intrinsic if the desktop is killed before it can cancel.
    let mut owner = reader.into_inner();
    std::thread::spawn(move || {
        let mut discard = [0u8; 1];
        loop {
            match owner.read(&mut discard) {
                Ok(0) | Err(_) => std::process::exit(0),
                _ => {}
            }
        }
    });
    let response = match run_script_vm(&root) {
        Ok(nodes) => json!({"ok":true,"nodes":nodes}),
        Err(error) => json!({"ok":false,"error":error.to_string()}),
    };
    let bytes = serde_json::to_vec(&response)?;
    if bytes.len() > SCRIPT_OUTPUT_BYTES + 64 * 1024 {
        return Err(invalid("worker 출력크기제한초과"));
    }
    std::io::stdout().write_all(&bytes)?;
    Ok(())
}
pub fn flatten_script(root: &Object, nodes: &[Object]) -> Result<Vec<wa_core::Operation>> {
    if root.kind != "script" || nodes.len() > SCRIPT_NODES {
        return Err(invalid("Script 확정 대상이 유효하지 않습니다"));
    }
    validate_objects(nodes)?;
    let mut frame = root.clone();
    frame.kind = "frame".into();
    frame.text.clear();
    let spec = frame
        .data
        .as_object_mut()
        .ok_or_else(|| invalid("Script 데이터 형식 오류"))?
        .remove("script")
        .unwrap_or(Value::Null);
    frame.data["scriptArchive"] =
        json!({"namespace":"workanything.script-archive.v1","source":root.text,"spec":spec});
    let ids: std::collections::HashMap<_, _> = nodes
        .iter()
        .map(|node| (node.id.clone(), uuid::Uuid::new_v4().to_string()))
        .collect();
    let mut operations = wa_core::builtin_conversion(root, &frame)?;
    for node in nodes {
        let mut node = node.clone();
        node.id = ids[&node.id].clone();
        node.parent_id = Some(
            node.parent_id
                .as_ref()
                .and_then(|id| ids.get(id))
                .cloned()
                .unwrap_or_else(|| root.id.clone()),
        );
        operations.push(wa_core::Operation::Create { object: node });
    }
    Ok(operations)
}
