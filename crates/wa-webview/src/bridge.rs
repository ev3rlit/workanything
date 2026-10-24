use crate::document::MemoryAsset;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginState {
    pub object: Value,
    pub revision: String,
    pub read_only: bool,
    #[serde(default = "api_version")]
    pub host_api_version: u8,
}
fn api_version() -> u8 {
    1
}

/// Narrow, untrusted device proposal. It confers no execution authority; only
/// the native owner review can create/run a device-service grant.
#[derive(Clone)]
pub struct DeviceOperation(Value);
impl DeviceOperation {
    pub fn into_value(self) -> Value {
        self.0
    }
}
impl std::fmt::Debug for DeviceOperation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DeviceOperation")
            .field("type", &self.0["type"])
            .finish_non_exhaustive()
    }
}
fn device_operation(value: Value) -> Option<DeviceOperation> {
    let object = value.as_object()?;
    let kind = value["type"].as_str()?;
    let fields: &[&str] = match kind {
        "http.get" => &["type", "url", "headers"],
        "workspace.read" => &["type", "workspaceId", "path"],
        "code.run" => &["type", "previewId"],
        "db.query" => &["type", "connectionId", "query"],
        _ => return None,
    };
    if object.keys().any(|key| !fields.contains(&key.as_str())) {
        return None;
    }
    for key in ["workspaceId", "previewId", "connectionId"] {
        if let Some(id) = value.get(key) {
            let id = id.as_str()?;
            if id.len() > 128
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            {
                return None;
            }
        }
    }
    if kind == "http.get" {
        let url = url::Url::parse(value["url"].as_str()?).ok()?;
        if !matches!(url.scheme(), "http" | "https")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
        {
            return None;
        }
        if let Some(headers) = value.get("headers") {
            let headers = headers.as_object()?;
            if headers.len() > 64
                || headers.iter().any(|(key, value)| {
                    key.is_empty()
                        || key.len() > 128
                        || !key
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
                        || value
                            .as_str()
                            .is_none_or(|v| v.len() > 8192 || v.contains(['\r', '\n', '\0']))
                })
            {
                return None;
            }
        }
    }
    if kind == "workspace.read" {
        if let Some(path) = value.get("path") {
            let path = path.as_str()?;
            if path.len() > 4096
                || path.starts_with(['/', '~'])
                || path.contains(['\\', ':', '\0'])
                || path.split('/').any(|p| p == ".." || p == ".")
            {
                return None;
            }
        }
    }
    if kind == "db.query" {
        if let Some(query) = value.get("query") {
            let query = query.as_object()?;
            if query
                .keys()
                .any(|k| !matches!(k.as_str(), "sql" | "params" | "limits"))
                || query
                    .get("sql")
                    .is_some_and(|v| v.as_str().is_none_or(|s| s.len() > 65536))
                || query
                    .get("params")
                    .is_some_and(|v| v.as_array().is_none_or(|p| p.len() > 1024))
            {
                return None;
            }
            if let Some(limits) = query.get("limits") {
                let limits = limits.as_object()?;
                if limits.iter().any(|(k, v)| {
                    !matches!(
                        k.as_str(),
                        "timeoutMs" | "maxRows" | "maxCellBytes" | "maxResultBytes"
                    ) || v.as_u64().is_none()
                }) {
                    return None;
                }
            }
        }
    }
    Some(DeviceOperation(value))
}

/// ProposePatch is an untrusted proposal. The Rust UI must review and pass it
/// to the authenticated common document command boundary, with revision/CAS.
#[derive(Debug)]
pub enum PluginRequest {
    Ready {
        request_id: String,
    },
    Read {
        request_id: String,
    },
    Asset {
        request_id: String,
        path: String,
    },
    Device {
        request_id: String,
        operation: DeviceOperation,
    },
    ProposePatch {
        request_id: String,
        expected_revision: String,
        changes: serde_json::Map<String, Value>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Packet {
    wa_extension: u8,
    nonce: String,
    request_id: String,
    method: String,
    changes: Option<serde_json::Map<String, Value>>,
    expected_revision: Option<String>,
    path: Option<String>,
    operation: Option<Value>,
}

pub(crate) struct Bridge {
    nonce: String,
    pub state: PluginState,
    pub(crate) assets: Vec<MemoryAsset>,
    seen: HashSet<String>,
    since: Instant,
    count: u32,
    closed: bool,
}
impl Bridge {
    pub fn new(nonce: String, state: PluginState, assets: Vec<MemoryAsset>) -> Self {
        Self {
            nonce,
            state,
            assets,
            seen: HashSet::new(),
            since: Instant::now(),
            count: 0,
            closed: false,
        }
    }
    pub fn close(&mut self) {
        self.closed = true;
        self.assets.clear();
        self.seen.clear();
    }
    pub fn accept(&mut self, input: &str) -> Option<PluginRequest> {
        if self.closed || input.len() > 65536 {
            return None;
        }
        let packet: Packet = serde_json::from_str(input).ok()?;
        if packet.wa_extension != 1
            || packet.nonce != self.nonce
            || packet.request_id.is_empty()
            || packet.request_id.len() > 128
        {
            return None;
        }
        if self.since.elapsed() >= Duration::from_secs(1) {
            self.since = Instant::now();
            self.count = 0;
        }
        self.count += 1;
        if self.count > 20 {
            return None;
        }
        // Never enqueue a request twice or repeat a document command after a
        // response was lost. Reopen a renderer to clear bounded session state.
        if self.seen.len() >= 4096 || self.seen.contains(&packet.request_id) {
            return None;
        }
        let id = packet.request_id.clone();
        let request = match packet.method.as_str() {
            "ready"
                if packet.changes.is_none()
                    && packet.path.is_none()
                    && packet.expected_revision.is_none()
                    && packet.operation.is_none() =>
            {
                PluginRequest::Ready { request_id: id }
            }
            "read"
                if packet.changes.is_none()
                    && packet.path.is_none()
                    && packet.expected_revision.is_none()
                    && packet.operation.is_none() =>
            {
                PluginRequest::Read { request_id: id }
            }
            "asset"
                if packet.changes.is_none()
                    && packet.expected_revision.is_none()
                    && packet.operation.is_none() =>
            {
                let path = packet.path?;
                if !self.assets.iter().any(|a| a.path == path) {
                    return None;
                }
                PluginRequest::Asset {
                    request_id: id,
                    path,
                }
            }
            "device"
                if packet.changes.is_none()
                    && packet.path.is_none()
                    && packet.expected_revision.is_none() =>
            {
                PluginRequest::Device {
                    request_id: id,
                    operation: device_operation(packet.operation?)?,
                }
            }
            "patch"
                if !self.state.read_only && packet.path.is_none() && packet.operation.is_none() =>
            {
                let revision = packet.expected_revision?;
                if revision != self.state.revision {
                    return None;
                }
                let changes = packet.changes?;
                if changes.is_empty()
                    || changes.len() > 128
                    || changes.keys().any(|key| {
                        [
                            "pluginId",
                            "pluginVersion",
                            "__proto__",
                            "prototype",
                            "constructor",
                        ]
                        .contains(&key.as_str())
                    })
                {
                    return None;
                }
                PluginRequest::ProposePatch {
                    request_id: id,
                    expected_revision: revision,
                    changes,
                }
            }
            _ => return None,
        };
        self.seen.insert(packet.request_id);
        Some(request)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn state() -> PluginState {
        PluginState {
            object: serde_json::json!({"id":"object","data":{}}),
            revision: "r1".into(),
            read_only: false,
            host_api_version: 1,
        }
    }
    #[test]
    fn opaque_nonce_and_narrow_capabilities() {
        let mut bridge = Bridge::new("nonce".into(), state(), vec![]);
        let packet = |method: &str, nonce: &str, id: &str| {
            serde_json::json!({"waExtension":1,"nonce":nonce,"requestId":id,"method":method})
                .to_string()
        };
        assert!(bridge.accept(&packet("read", "wrong", "1")).is_none());
        for method in [
            "fs.read",
            "execute",
            "terminal",
            "fetch",
            "token",
            "openExternal",
        ] {
            assert!(bridge.accept(&packet(method, "nonce", method)).is_none());
        }
        assert!(bridge.accept(&packet("read", "nonce", "1")).is_some());
        assert!(bridge.accept(&packet("read", "nonce", "1")).is_none());
        let valid=serde_json::json!({"waExtension":1,"nonce":"nonce","requestId":"patch1","method":"patch","expectedRevision":"r1","changes":{"title":"가나다"}}).to_string();
        assert!(matches!(
            bridge.accept(&valid),
            Some(PluginRequest::ProposePatch { .. })
        ));
        bridge.state.read_only = true;
        assert!(bridge.accept(&valid.replace("patch1", "patch2")).is_none());
        bridge.close();
        assert!(bridge.accept(&packet("read", "nonce", "3")).is_none());
    }
    #[test]
    fn oversized_unknown_fields_revision_and_rate_are_rejected() {
        let mut bridge = Bridge::new("nonce".into(), state(), vec![]);
        assert!(bridge.accept(&" ".repeat(65537)).is_none());
        assert!(bridge.accept(r#"{"waExtension":1,"nonce":"nonce","requestId":"x","method":"read","token":"hidden"}"#).is_none());
        assert!(bridge.accept(r#"{"waExtension":1,"nonce":"nonce","requestId":"x","method":"patch","expectedRevision":"old","changes":{"title":"x"}}"#).is_none());
        let mut bridge = Bridge::new("nonce".into(), state(), vec![]);
        for i in 0..25 {
            let input=serde_json::json!({"waExtension":1,"nonce":"nonce","requestId":format!("r{i}"),"method":"read"}).to_string();
            if i >= 20 {
                assert!(bridge.accept(&input).is_none());
            } else {
                assert!(bridge.accept(&input).is_some());
            }
        }
    }
    #[test]
    fn device_ipc_is_only_a_narrow_owner_review_proposal() {
        let mut readonly = state();
        readonly.read_only = true;
        let mut bridge = Bridge::new("nonce".into(), readonly, vec![]);
        let packet = |id: &str, operation: Value| {
            serde_json::json!({"waExtension":1,"nonce":"nonce","requestId":id,"method":"device","operation":operation}).to_string()
        };
        let good = packet(
            "private-request",
            serde_json::json!({"type":"http.get","url":"https://example.invalid/data","headers":{"Authorization":"private-value"}}),
        );
        let request = bridge.accept(&good).unwrap();
        assert!(matches!(request, PluginRequest::Device { .. }));
        assert!(!format!("{request:?}").contains("private-value"));
        assert!(bridge.accept(&good).is_none());
        for(index,operation)in [serde_json::json!({"type":"execute","command":"sh"}),serde_json::json!({"type":"workspace.read","workspaceId":"w","path":"/etc/passwd"}),serde_json::json!({"type":"workspace.read","workspaceId":"w","path":"../secret"}),serde_json::json!({"type":"http.get","url":"https://user:secret@example.invalid"}),serde_json::json!({"type":"http.get","url":"https://example.invalid","headers":{"X":"value\r\nInjected: yes"}}),serde_json::json!({"type":"db.query","connectionId":"private","query":{"sql":"select 1","dsn":"private-dsn"}})].into_iter().enumerate(){assert!(bridge.accept(&packet(&format!("bad-{index}"),operation)).is_none());}
        assert!(bridge
            .accept(&packet(
                "needs-native-id",
                serde_json::json!({"type":"code.run","previewId":""})
            ))
            .is_some());
        assert!(bridge.accept(r#"{"waExtension":1,"nonce":"nonce","requestId":"wrong-read","method":"read","operation":{"type":"code.run","previewId":"x"}}"#).is_none());
    }
}
