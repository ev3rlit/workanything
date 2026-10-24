//! Bounded, transient relay for explicitly shared device sessions. No execution on this server.
use crate::*;
use axum::{
    body::Bytes,
    extract::{OriginalUri, Path, State},
    http::{header, Method},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use std::{
    collections::{HashMap, VecDeque},
    sync::OnceLock,
    time::{Duration, Instant},
};
use tokio::sync::{oneshot, Notify};

// Includes base64 JSON wrapping of the bounded 5 MiB reviewed PNG capture.
const MAX_BODY: usize = 8 * 1024 * 1024;
const TTL: Duration = Duration::from_secs(45);
struct Device {
    owner: String,
    label: String,
    lease: String,
    seen: Instant,
    queue: VecDeque<Value>,
    pending: HashMap<String, oneshot::Sender<Reply>>,
    notify: Arc<Notify>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Register {
    device_id: String,
    label: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Reply {
    id: String,
    status: u16,
    body: String,
    content_type: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Replies {
    responses: Vec<Reply>,
}
fn devices() -> &'static Mutex<HashMap<String, Device>> {
    static DEVICES: OnceLock<Mutex<HashMap<String, Device>>> = OnceLock::new();
    DEVICES.get_or_init(Mutex::default)
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}
fn unavailable() -> ApiError {
    ApiError {
        status: StatusCode::SERVICE_UNAVAILABLE,
        code: "DEVICE_OFFLINE".into(),
        message: "소유자의 기기 연결이 끊겼습니다. 서버에서 대신 실행하지 않습니다.".into(),
    }
}
fn token(headers: &HeaderMap) -> ApiResult<String> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
        .ok_or_else(ApiError::unauthorized)
}
fn owner(user: &str, h: &HeaderMap, device: &Device) -> ApiResult<()> {
    if user != device.owner
        || h.get("x-wa-device-lease").and_then(|v| v.to_str().ok()) != Some(device.lease.as_str())
    {
        return Err(ApiError::forbidden());
    }
    Ok(())
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/devices/register", post(register))
        .route("/devices/{device}", axum::routing::delete(unregister))
        .route("/devices/{device}/poll", get(poll))
        .route("/devices/{device}/responses", post(responses))
        .route("/canvases/{canvas}/devices", get(list))
        .route(
            "/canvases/{canvas}/devices/{device}/relay/{*path}",
            axum::routing::any(relay),
        )
}
async fn register(
    State(app): State<App>,
    h: HeaderMap,
    Input(input): Input<Register>,
) -> ApiResult<Json<Value>> {
    let user = auth(&app.store.lock().unwrap(), &h)?;
    if !valid_id(&input.device_id)
        || input.label.is_empty()
        || input.label.chars().count() > 80
        || input.label.chars().any(char::is_control)
    {
        return Err(ApiError::bad(
            "INVALID_DEVICE",
            "기기 ID와 이름을 확인하세요",
        ));
    }
    let mut all = devices().lock().unwrap();
    all.retain(|_, d| d.seen.elapsed() < TTL);
    if all.get(&input.device_id).is_some_and(|d| d.owner != user) {
        return Err(ApiError::forbidden());
    }
    if all.len() >= 256 && !all.contains_key(&input.device_id) {
        return Err(ApiError::bad("DEVICE_LIMIT", "연결된 기기 한도입니다"));
    }
    let lease = format!("{}{}", store::id(), store::id());
    all.insert(
        input.device_id.clone(),
        Device {
            owner: user,
            label: input.label,
            lease: lease.clone(),
            seen: Instant::now(),
            queue: VecDeque::new(),
            pending: HashMap::new(),
            notify: Arc::new(Notify::new()),
        },
    );
    Ok(Json(
        json!({"deviceId":input.device_id,"lease":lease,"expiresInSeconds":TTL.as_secs()}),
    ))
}
async fn unregister(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let user = auth(&app.store.lock().unwrap(), &h)?;
    let mut all = devices().lock().unwrap();
    if let Some(d) = all.get(&id) {
        owner(&user, &h, d)?;
    }
    all.remove(&id);
    Ok(Json(json!({"ok":true})))
}
async fn poll(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let user = auth(&app.store.lock().unwrap(), &h)?;
    let notify = {
        let mut all = devices().lock().unwrap();
        let d = all.get_mut(&id).ok_or_else(unavailable)?;
        owner(&user, &h, d)?;
        d.seen = Instant::now();
        if !d.queue.is_empty() {
            return Ok(Json(
                json!({"requests":d.queue.drain(..).collect::<Vec<_>>()}),
            ));
        }
        d.notify.clone()
    };
    let _ = tokio::time::timeout(Duration::from_secs(20), notify.notified()).await;
    let mut all = devices().lock().unwrap();
    let d = all.get_mut(&id).ok_or_else(unavailable)?;
    owner(&user, &h, d)?;
    d.seen = Instant::now();
    d.pending.retain(|_, tx| !tx.is_closed());
    let active: std::collections::HashSet<_> = d.pending.keys().cloned().collect();
    d.queue
        .retain(|r| r["id"].as_str().is_some_and(|id| active.contains(id)));
    Ok(Json(
        json!({"requests":d.queue.drain(..).collect::<Vec<_>>()}),
    ))
}
async fn responses(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<Replies>,
) -> ApiResult<Json<Value>> {
    let user = auth(&app.store.lock().unwrap(), &h)?;
    if input.responses.len() > 32 {
        return Err(ApiError::bad("DEVICE_LIMIT", "응답 한도 초과"));
    }
    let mut all = devices().lock().unwrap();
    let d = all.get_mut(&id).ok_or_else(unavailable)?;
    owner(&user, &h, d)?;
    d.seen = Instant::now();
    for reply in input.responses {
        if reply.body.len() > MAX_BODY * 4 / 3 + 4 || !(200..=599).contains(&reply.status) {
            return Err(ApiError::bad("DEVICE_LIMIT", "기기 응답 한도 초과"));
        }
        if let Some(tx) = d.pending.remove(&reply.id) {
            let _ = tx.send(reply);
        }
    }
    Ok(Json(json!({"ok":true})))
}
async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let project = s.canvas_project(&canvas)?;
    s.role(&user, &project, false)?;
    let mut all = devices().lock().unwrap();
    all.retain(|_, d| d.seen.elapsed() < TTL);
    let values: Vec<_> = all
        .iter()
        .filter(|(_, d)| s.role(&d.owner, &project, false).is_ok())
        .map(|(id, d)| json!({"id":id,"ownerId":d.owner,"label":d.label}))
        .collect();
    Ok(Json(json!({"devices":values})))
}
/// Only live-session operations may cross the relay. The owning device checks explicit grants.
fn allowed(method: &Method, path: &str) -> bool {
    if path.contains('%') || path.contains('\\') || path.contains("..") {
        return false;
    }
    let p: Vec<_> = path.split('/').collect();
    if p.first() != Some(&"runtime") || p.iter().any(|s| s.is_empty()) {
        return false;
    }
    match p.get(1).copied() {
        Some("terminals") => match p.len() {
            2 | 3 => method == Method::GET,
            4 => method == Method::POST && matches!(p[3], "input" | "resize"),
            _ => false,
        },
        Some("databases") => match p.len() {
            2 => method == Method::GET,
            4 => {
                (method == Method::GET
                    && matches!(
                        p[3],
                        "schema" | "databases" | "schemas" | "tables" | "columns"
                    ))
                    || (method == Method::POST && matches!(p[3], "rows" | "query"))
            }
            _ => false,
        },
        Some("jobs") => p.len() == 3 && (method == Method::GET || method == Method::DELETE),
        Some("connections") => match p.len() {
            2 => method == Method::GET,
            4 => {
                (method == Method::GET && matches!(p[3], "catalog" | "columns"))
                    || (method == Method::POST && matches!(p[3], "rows" | "query"))
            }
            _ => false,
        },
        Some("db-jobs") => p.len() == 3 && (method == Method::GET || method == Method::DELETE),
        Some("browsers" | "native-windows") => match p.len() {
            2 | 3 => method == Method::GET,
            4 => {
                (method == Method::GET && matches!(p[3], "frame" | "state"))
                    || (method == Method::POST && p[3] == "actions")
            }
            _ => false,
        },
        _ => false,
    }
}
async fn relay(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id, path)): Path<(String, String, String)>,
    OriginalUri(uri): OriginalUri,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if !allowed(&method, &path) || body.len() > 64 * 1024 {
        return Err(ApiError::forbidden());
    }
    let bearer = token(&h)?;
    let project = {
        let s = app.store.lock().unwrap();
        let user = auth(&s, &h)?;
        let p = s.canvas_project(&canvas)?;
        s.role(&user, &p, false)?;
        p
    };
    let (tx, rx) = oneshot::channel();
    let request_id = store::id();
    {
        let s = app.store.lock().unwrap();
        let mut all = devices().lock().unwrap();
        let d = all
            .get_mut(&id)
            .filter(|d| d.seen.elapsed() < TTL)
            .ok_or_else(unavailable)?;
        s.role(&d.owner, &project, false)?;
        d.pending.retain(|_, tx| !tx.is_closed());
        if d.pending.len() >= 32 || d.queue.len() >= 32 {
            return Err(ApiError::bad(
                "DEVICE_BUSY",
                "기기 요청이 많습니다. 잠시 뒤 다시 시도하세요",
            ));
        }
        let mut target = format!("/api/canvases/{canvas}/{path}");
        if let Some(query) = uri.query() {
            if query.len() > 2048 {
                return Err(ApiError::bad("DEVICE_LIMIT", "query 한도 초과"));
            }
            target.push('?');
            target.push_str(query);
        }
        d.pending.insert(request_id.clone(), tx);
        d.queue.push_back(json!({"id":request_id,"method":method.as_str(),"path":target,"body":STANDARD.encode(&body),"token":bearer}));
        d.notify.notify_one();
    }
    let reply = tokio::time::timeout(Duration::from_secs(15), rx)
        .await
        .map_err(|_| unavailable())?
        .map_err(|_| unavailable())?;
    // A revoked reader cannot receive a response that was queued before revocation.
    {
        let s = app.store.lock().unwrap();
        let user = auth(&s, &h)?;
        s.role(&user, &s.canvas_project(&canvas)?, false)?;
    }
    let bytes = STANDARD.decode(reply.body).map_err(|_| unavailable())?;
    if bytes.len() > MAX_BODY {
        return Err(ApiError::bad("DEVICE_LIMIT", "기기 응답 한도 초과"));
    }
    let content_type = match reply.content_type.split(';').next().unwrap_or("") {
        "image/jpeg" => "image/jpeg",
        "image/png" => "image/png",
        _ => "application/json",
    };
    Ok((
        StatusCode::from_u16(reply.status).map_err(|_| unavailable())?,
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, "no-store"),
        ],
        bytes,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn relay_never_creates_or_rebinds_resources() {
        for p in [
            "runtime/workspaces",
            "runtime/terminals",
            "runtime/databases",
            "runtime/code/preview",
            "runtime/browser",
            "runtime/native-window",
            "runtime/terminals/id/control",
            "runtime/terminals/id/access",
        ] {
            assert!(!allowed(&Method::POST, p), "{p}");
        }
        assert!(allowed(&Method::GET, "runtime/terminals"));
        assert!(allowed(&Method::POST, "runtime/terminals/id/input"));
        assert!(!allowed(&Method::GET, "runtime/../workspaces"));
        assert!(!allowed(&Method::GET, "runtime/terminals%2fanything"));
    }
}
