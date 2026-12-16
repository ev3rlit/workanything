//! Data-only ADE records. An object or connector is never a device grant.
use crate::{Error, Object, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const CHANNEL: &str = "workanything.channel.v1";
pub const NAMESPACE: &str = "workanything.ade.v1";
pub const RESPONSE: &str = "workanything.ade.response.v1";
pub const REQUEST: &str = "workanything.ade.request.v1";
pub const RELATIONS: [&str; 8] = [
    "reference",
    "input",
    "output",
    "depends",
    "trigger",
    "validate",
    "transform",
    "derived",
];

fn port(key: &str) -> bool {
    (1..=64).contains(&key.len())
        && key.as_bytes()[0].is_ascii_alphabetic()
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !matches!(
            key,
            "prototype"
                | "constructor"
                | "toString"
                | "valueOf"
                | "toLocaleString"
                | "hasOwnProperty"
                | "isPrototypeOf"
                | "propertyIsEnumerable"
        )
}
fn contract(value: &str) -> bool {
    let Some((name, version)) = value.split_once("/v") else {
        return false;
    };
    (1..=111).contains(&name.len())
        && name.as_bytes()[0].is_ascii_lowercase()
        && name.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        })
        && (1..=6).contains(&version.len())
        && !version.starts_with('0')
        && version.bytes().all(|b| b.is_ascii_digit())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NumericControl {
    min: f64,
    max: f64,
    step: f64,
    value: f64,
}

fn valid_control(raw: &serde_json::Value) -> bool {
    let Some(mut fields) = raw.as_object().cloned() else {
        return false;
    };
    for (key, limit) in [("title", 80), ("unit", 16)] {
        if fields.remove(key).is_some_and(|label| {
            label
                .as_str()
                .is_none_or(|s| s.encode_utf16().count() > limit || s.chars().any(char::is_control))
        }) {
            return false;
        }
    }
    let Ok(NumericControl {
        min,
        max,
        step,
        value,
    }) = serde_json::from_value(serde_json::Value::Object(fields))
    else {
        return false;
    };
    let ticks = (value - min) / step;
    min < max
        && (min..=max).contains(&value)
        && (max - min).is_finite()
        && step >= (max - min) * 1e-7
        && step <= max - min
        && ticks.is_finite()
        && (ticks.round() - ticks).abs() < 1e-6
}

/// Strict v1 declarations are portable descriptions. They cannot carry device credentials or requests.
pub fn validate_manifest_channels(manifest: &serde_json::Value) -> Result<()> {
    let Some(data) = manifest.get("channels") else {
        return Ok(());
    };
    let error = || Error("확장 채널 버전·포트·권한을 확인하세요".into());
    let read = |name: &str| {
        manifest["permissions"]
            .as_array()
            .is_some_and(|v| v.iter().any(|p| p == name))
    };
    if data["version"] != 1
        || !read("document.read")
        || manifest["renderer"]["kind"] != "iframe"
        || data.as_object().is_none_or(|fields| {
            fields
                .keys()
                .any(|k| !matches!(k.as_str(), "version" | "inputs" | "outputs" | "controls"))
        })
    {
        return Err(error());
    }
    if let Some(controls) = data.get("controls") {
        let fields = controls.as_object().ok_or_else(error)?;
        if fields.len() > 64
            || fields.iter().any(|(key, control)| {
                !port(key) || data["inputs"][key] != "number" || !valid_control(control)
            })
        {
            return Err(error());
        }
    }
    for side in ["inputs", "outputs"] {
        let Some(ports) = data.get(side) else {
            continue;
        };
        let fields = ports.as_object().ok_or_else(error)?;
        if fields.len() > 64
            || fields.iter().any(|(key, p)| {
                !port(key)
                    || match p.as_str() {
                        Some("number" | "series" | "text" | "flag" | "pulse" | "profile") => false,
                        Some("setNumber") => !read("document.write"),
                        _ => true,
                    }
            })
        {
            return Err(error());
        }
    }
    Ok(())
}
pub(crate) fn validate(object: &Object) -> Result<()> {
    if object.kind == "connector" && object.data["channel"]["namespace"] == CHANNEL {
        let c = &object.data["channel"];
        if object.data["relation"] != "input"
            || c.as_object().is_none_or(|m| m.len() != 5)
            || ["output", "input"]
                .iter()
                .any(|key| !c[key].as_str().is_some_and(port))
            || !matches!(c["mode"].as_str(), Some("state" | "event" | "command"))
            || !c["contract"].as_str().is_some_and(contract)
            || ["fromId", "toId"].iter().any(|key| {
                object.data[key].as_str().is_none_or(|v| {
                    v.is_empty() || v.len() > 128 || v.chars().any(char::is_control)
                })
            })
        {
            return Err(Error(
                "ADE 데이터 연결은 포트·모드·버전 계약만 보관합니다".into(),
            ));
        }
    }
    if object.kind != "ade" {
        return Ok(());
    }
    let data = &object.data["ade"];
    // Preserve opaque future namespaces. They cannot be executed by the v1 client.
    if data["namespace"] != NAMESPACE {
        return Ok(());
    }
    if data["tool"]
        .as_str()
        .is_none_or(|tool| tool.is_empty() || tool.len() > 64)
        || [
            "token",
            "apiKey",
            "password",
            "deviceSession",
            "localPath",
            "endpoint",
            "secretFile",
        ]
        .iter()
        .any(|field| data.get(field).is_some())
    {
        return Err(Error("ADE 도구와 장치별 설정의 분리를 확인하세요".into()));
    }
    if let Some(runs) = data.get("runs") {
        let runs = runs
            .as_object()
            .ok_or_else(|| Error("ADE 작업 기록 형식 오류".into()))?;
        for (id, run) in runs {
            if run["id"] != id.as_str()
                || run["hash"]
                    .as_str()
                    .is_none_or(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
                || !matches!(
                    run["state"].as_str(),
                    Some("waiting" | "paused" | "stopped" | "complete" | "failed")
                )
                || run["inputs"]
                    .as_array()
                    .is_none_or(|v| v.is_empty() || v.len() > 100)
                || run["expires"].as_f64().is_none()
                || run["actor"].as_str().is_none_or(str::is_empty)
            {
                return Err(Error("ADE 작업 영수증 형식 오류".into()));
            }
        }
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Proposal {
    pub id: String,
    pub text: String,
}
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Response {
    pub namespace: String,
    pub agent: String,
    pub canvas: String,
    pub id: String,
    pub request_hash: String,
    pub text: String,
    pub status: String,
    pub cost: Option<f64>,
    #[serde(default)]
    pub changes: Vec<Proposal>,
}
impl Response {
    /// A response can only be recorded as a reviewable artifact. No model-supplied
    /// operation is passed to Command, even if the user requested a code change.
    pub fn check(&self, agent: &Object, canvas: &str, actor: &str, now: u64) -> Result<()> {
        let data = &agent.data["ade"];
        let run = &data["runs"][&self.id];
        if self.namespace != RESPONSE
            || agent.kind != "ade"
            || data["namespace"] != NAMESPACE
            || data["tool"] != "agent"
            || self.canvas != canvas
            || self.agent != agent.id
            || agent.data["locked"] == true
            || run["actor"] != actor
            || run["agent"] != self.agent
            || run["canvas"] != self.canvas
            || run["state"] != "waiting"
            || run["hash"] != self.request_hash
            || run["id"] != self.id
            || run["expires"].as_f64().is_none_or(|v| v <= now as f64)
        {
            return Err(Error(
                "요청·작업자·기한·중단 상태가 일치하지 않습니다".into(),
            ));
        }
        let budget = run["budget"]
            .as_f64()
            .filter(|b| *b >= 0.0)
            .ok_or_else(|| Error("비용 한도 오류".into()))?;
        if self
            .cost
            .is_some_and(|v| !v.is_finite() || v < 0.0 || v > budget)
            || self.text.trim().is_empty()
            || self.text.len() > 500_000
            || !matches!(self.status.as_str(), "failed" | "complete")
            || (self.status == "failed" && !self.changes.is_empty())
            || self.changes.len() > 100
        {
            return Err(Error("응답 상태·크기·비용 한도를 확인하세요".into()));
        }
        let mut seen = HashSet::new();
        if self.changes.iter().any(|change| {
            !seen.insert(&change.id)
                || !run["inputs"].as_array().is_some_and(|inputs| {
                    inputs.iter().any(|v| {
                        v["id"] == change.id && v["canvas"] == self.canvas && v["write"] == true
                    })
                })
        }) {
            return Err(Error("위임 범위 밖의 변경입니다".into()));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn profiler_samples_keep_the_original_double_across_json_transports() {
        // A measured Chromium performance.now() difference. Dropping one bit
        // here made an unchanged profile appear stale after reopening via CLI.
        let raw = r#"{"cpu":0.40000009536743164,"ms":10.100000000000364}"#;
        let value: serde_json::Value = serde_json::from_str(raw).unwrap();
        assert_eq!(value["cpu"].as_f64(), Some(0.40000009536743164));
        assert_eq!(value["ms"].as_f64(), Some(10.100000000000364));
        assert_eq!(serde_json::to_string(&value).unwrap(), raw);
    }

    #[test]
    fn durable_channel_metadata_excludes_authority_and_payloads() {
        let mut wire:Object=serde_json::from_value(json!({"id":"w","kind":"connector","x":0,"y":0,"width":20,"height":20,
        "data":{"fromId":"a","toId":"b","relation":"input","channel":{"namespace":CHANNEL,"output":"speed","input":"value","mode":"state","contract":"wa.number/v1"}}})).unwrap();
        validate(&wire).unwrap();
        for (field, value) in [
            ("input", "toString"),
            ("mode", "notify"),
            ("contract", "wa/v0"),
            ("token", "secret"),
            ("value", "22"),
            ("grant", "yes"),
        ] {
            let mut bad = wire.clone();
            bad.data["channel"][field] = json!(value);
            assert!(validate(&bad).is_err(), "{field}");
        }
        wire.data["channel"] = json!({"namespace":"future"});
        validate(&wire).unwrap();
    }
    #[test]
    fn plugins_need_supported_channel_types_and_matching_permissions() {
        let mut p = json!({"permissions":["document.read"],"renderer":{"kind":"iframe"},"channels":{"version":1,"inputs":{"a":"number"},"outputs":{"measure":"pulse"}}});
        validate_manifest_channels(&p).unwrap();
        p["channels"]["controls"] =
            json!({"a":{"min":0.1,"max":8,"step":0.05,"value":3.2,"title":"속도","unit":"m/s"}});
        validate_manifest_channels(&p).unwrap();
        for invalid in [
            json!({"a":{"min":0,"max":1,"step":0.1,"value":0.35}}),
            json!({"a":{"min":0,"max":1,"step":0.1,"value":2}}),
            json!({"a":{"min":0,"max":1,"step":0.1,"value":0.5,"path":"x"}}),
            json!({"measure":{"min":0,"max":1,"step":0.1,"value":0.5}}),
        ] {
            p["channels"]["controls"] = invalid;
            assert!(validate_manifest_channels(&p).is_err());
        }
        p["channels"].as_object_mut().unwrap().remove("controls");
        p["channels"]["inputs"]["apply"] = json!("setNumber");
        assert!(validate_manifest_channels(&p).is_err());
        p["permissions"] = json!(["document.read", "document.write"]);
        validate_manifest_channels(&p).unwrap();
        p["channels"]["inputs"]["path"] = json!("file");
        assert!(validate_manifest_channels(&p).is_err());
    }
    fn fixture() -> (Object, Response) {
        let hash = "d".repeat(64);
        let agent=serde_json::from_value(json!({"id":"a","kind":"ade","x":0,"y":0,"width":500,"height":300,"data":{"ade":{
            "namespace":NAMESPACE,"tool":"agent","runs":{"r":{"id":"r","hash":hash,"expires":200,"actor":"u","agent":"a","canvas":"c","budget":1,"state":"waiting",
            "inputs":[{"id":"plan","canvas":"c","write":true},{"id":"balance","canvas":"c","write":false}]}}
        }}})).unwrap();
        let response=serde_json::from_value(json!({"namespace":RESPONSE,"agent":"a","canvas":"c","id":"r","requestHash":hash,"cost":0,"text":"done","status":"complete","changes":[{"id":"plan","text":"new"}]})).unwrap();
        (agent, response)
    }
    #[test]
    fn receipt_binds_actor_canvas_deadline_and_exact_write_grants() {
        let (mut agent, mut response) = fixture();
        validate(&agent).unwrap();
        response.check(&agent, "c", "u", 199).unwrap();
        assert!(response.check(&agent, "c", "u", 200).is_err());
        assert!(response.check(&agent, "c", "other", 199).is_err());
        assert!(response.check(&agent, "other", "u", 199).is_err());
        response.changes[0].id = "balance".into();
        assert!(response.check(&agent, "c", "u", 199).is_err());
        response.changes.clear();
        response.cost = Some(2.0);
        assert!(response.check(&agent, "c", "u", 199).is_err());
        response.cost = None;
        agent.data["ade"]["runs"]["r"]["state"] = json!("paused");
        assert!(response.check(&agent, "c", "u", 199).is_err());
        agent.data["ade"]["token"] = json!("local-only");
        assert!(validate(&agent).is_err());
    }
}
