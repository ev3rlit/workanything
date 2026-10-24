//! Explicit data inspection and HTTP requests. Secrets/results are not persisted or broadcast.
use crate::*;
use axum::{
    extract::{Path, State},
    routing::post,
    Router,
};
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};
type RequestKey = (String, String, String);
#[derive(Default)]
pub(crate) struct HttpRequests(
    Mutex<HashMap<RequestKey, Option<tokio::sync::oneshot::Sender<()>>>>,
);
struct RequestGuard<'a>(&'a HttpRequests, RequestKey);
impl Drop for RequestGuard<'_> {
    fn drop(&mut self) {
        self.0 .0.lock().unwrap().remove(&self.1);
    }
}
impl HttpRequests {
    pub(crate) fn revoke(&self, canvas: Option<&str>) {
        for ((scope, _, _), sender) in self.0.lock().unwrap().iter_mut() {
            if canvas.is_none_or(|canvas| scope == canvas) {
                if let Some(sender) = sender.take() {
                    let _ = sender.send(());
                }
            }
        }
    }
    fn begin(
        &self,
        key: RequestKey,
    ) -> ApiResult<(RequestGuard<'_>, tokio::sync::oneshot::Receiver<()>)> {
        let mut requests = self.0.lock().unwrap();
        if requests.len() >= 128 || requests.contains_key(&key) {
            return Err(ApiError::bad(
                "HTTP_REQUEST_BUSY",
                "같은 요청이 실행 중이거나 실행 한도에 도달했습니다",
            ));
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        requests.insert(key.clone(), Some(tx));
        Ok((RequestGuard(self, key), rx))
    }
    fn cancel(&self, key: &RequestKey) -> bool {
        // Keep the entry until the request future exits, so the ID cannot be
        // reused while a cancellation is still being delivered.
        let mut requests = self.0.lock().unwrap();
        if let Some(tx) = requests.get_mut(key).and_then(Option::take) {
            let _ = tx.send(());
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod cancellation_tests {
    use super::*;
    #[tokio::test]
    async fn http_cancellation_is_scoped_and_retains_inflight_id() {
        let requests = HttpRequests::default();
        let key = (
            "canvas".into(),
            "alice".into(),
            uuid::Uuid::new_v4().to_string(),
        );
        let (guard, cancelled) = requests.begin(key.clone()).unwrap();
        assert!(!requests.cancel(&(key.0.clone(), "bob".into(), key.2.clone())));
        assert!(!requests.cancel(&("other".into(), key.1.clone(), key.2.clone())));
        assert!(requests.cancel(&key));
        assert!(cancelled.await.is_ok());
        assert!(requests.begin(key.clone()).is_err());
        drop(guard);
        let (guard, cancelled) = requests.begin(key.clone()).unwrap();
        requests.revoke(Some("other"));
        assert!(requests.0.lock().unwrap().get(&key).unwrap().is_some());
        requests.revoke(Some("canvas"));
        assert!(cancelled.await.is_ok());
        drop(guard);
        assert!(requests.0.lock().unwrap().is_empty());
    }
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/validate-json", post(validate_json))
        .route("/canvases/{id}/runtime/http", post(http_request))
        .route("/canvases/{id}/runtime/http/cancel", post(cancel_http))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SchemaInput {
    schema: Value,
    value: Value,
}
async fn validate_json(
    State(app): State<App>,
    headers: HeaderMap,
    Input(input): Input<SchemaInput>,
) -> ApiResult<Json<Value>> {
    auth(&app.store.lock().unwrap(), &headers)?;
    if input.value.to_string().len() > 1024 * 1024 {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "JSON 값은 최대 1MiB입니다",
        ));
    }
    let validator = crate::plugins::validator(&input.schema)?;
    let errors = validator
        .iter_errors(&input.value)
        .take(100)
        .map(|error| json!({"path":error.instance_path.to_string(),"message":error.to_string()}))
        .collect::<Vec<_>>();
    Ok(Json(
        json!({"valid":errors.is_empty(),"errors":errors,"maxErrors":100}),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HttpInput {
    #[serde(default)]
    request_id: Option<String>,
    url: String,
    #[serde(default = "get")]
    method: String,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    body: Option<String>,
    #[serde(default)]
    confirm_write: bool,
}
fn get() -> String {
    "GET".into()
}
pub(crate) async fn extension_get(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    url: String,
    headers: BTreeMap<String, String>,
) -> ApiResult<Value> {
    Ok(http_request(
        State(app.clone()),
        h.clone(),
        Path(canvas.into()),
        Input(HttpInput {
            request_id: None,
            url,
            method: "GET".into(),
            headers,
            body: None,
            confirm_write: false,
        }),
    )
    .await?
    .0)
}
fn authorization(app: &App, headers: &HeaderMap, canvas: &str) -> ApiResult<String> {
    if app.device.is_some() {
        let identity = crate::device::authorize_blocking(app, headers, canvas)?;
        identity.require_owner()?;
        return Ok(identity.user);
    }
    #[cfg(not(test))]
    return Err(ApiError::bad(
        "RUNTIME_DEVICE_REQUIRED",
        "HTTP 요청은 내 기기 실행 서비스를 연결하세요",
    ));
    #[cfg(test)]
    {
        let store = app.store.lock().unwrap();
        let user = auth(&store, headers)?;
        store.admin(&user, &store.canvas_project(canvas)?)?;
        crate::identity::admin(&store.db, &user)?;
        app.runtime.enabled()?;
        Ok(user)
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CancelInput {
    request_id: String,
}
fn request_id(value: &str) -> ApiResult<()> {
    uuid::Uuid::parse_str(value)
        .map_err(|_| ApiError::bad("HTTP_REQUEST_ID", "요청 ID는 UUID여야 합니다"))?;
    Ok(())
}
async fn cancel_http(
    State(app): State<App>,
    headers: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<CancelInput>,
) -> ApiResult<Json<Value>> {
    let user = authorization(&app, &headers, &canvas)?;
    request_id(&input.request_id)?;
    Ok(Json(
        json!({"cancelled":app.runtime.http_requests.cancel(&(canvas,user,input.request_id))}),
    ))
}
async fn http_request(
    State(app): State<App>,
    headers: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<HttpInput>,
) -> ApiResult<Json<Value>> {
    let user = authorization(&app, &headers, &canvas)?;
    if let Some(id) = &input.request_id {
        request_id(id)?;
    }
    let id = input
        .request_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (_guard, cancel) = app
        .runtime
        .http_requests
        .begin((canvas.clone(), user, id))?;
    tokio::select! {
        result = perform_http(&app, &headers, &canvas, input) => result,
        _ = cancel => Err(ApiError::bad("HTTP_REQUEST_CANCELLED", "요청을 취소했습니다. 이미 전달된 외부 변경은 되돌리지 않습니다.")),
    }
}
async fn perform_http(
    app: &App,
    headers: &HeaderMap,
    canvas: &str,
    input: HttpInput,
) -> ApiResult<Json<Value>> {
    let url = reqwest::Url::parse(&input.url)
        .map_err(|_| ApiError::bad("INVALID_URL", "HTTP(S) URL이 필요합니다"))?;
    if !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(ApiError::bad(
            "INVALID_URL",
            "인증정보 없는 HTTP(S) URL이 필요합니다",
        ));
    }
    let method = input.method.to_uppercase();
    if !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].contains(&method.as_str()) {
        return Err(ApiError::bad("HTTP_METHOD", "지원하지 않는 HTTP 메서드"));
    }
    if !["GET", "HEAD", "OPTIONS"].contains(&method.as_str()) && !input.confirm_write {
        return Err(ApiError::bad(
            "CONFIRM_WRITE",
            "외부 상태를 변경할 수 있는 요청은 명시적인 실행 확인이 필요합니다",
        ));
    }
    if input.body.as_ref().is_some_and(|b| b.len() > 1024 * 1024) || input.headers.len() > 64 {
        return Err(ApiError::bad(
            "REQUEST_SIZE",
            "요청 본문·헤더 제한을 초과했습니다",
        ));
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ApiError::internal())?;
    let mut request = client.request(reqwest::Method::from_bytes(method.as_bytes()).unwrap(), url);
    for (key, value) in input.headers {
        let name = reqwest::header::HeaderName::from_bytes(key.as_bytes())
            .map_err(|_| ApiError::bad("HTTP_HEADER", "헤더 이름을 확인하세요"))?;
        if [
            "host",
            "content-length",
            "connection",
            "transfer-encoding",
            "upgrade",
            "proxy-authorization",
        ]
        .contains(&name.as_str())
        {
            return Err(ApiError::bad(
                "HTTP_HEADER",
                "전송·프록시 헤더를 직접 설정할 수 없습니다",
            ));
        }
        let value = reqwest::header::HeaderValue::from_str(&value)
            .map_err(|_| ApiError::bad("HTTP_HEADER", "헤더 값 형식을 확인하세요"))?;
        request = request.header(name, value);
    }
    if let Some(body) = input.body {
        request = request.body(body);
    }
    let start = std::time::Instant::now();
    let mut response = request.send().await.map_err(|_| {
        ApiError::bad(
            "HTTP_REQUEST_FAILED",
            "요청에 실패했습니다. 주소·TLS·실행 host 네트워크를 확인하세요",
        )
    })?;
    let status = response.status().as_u16();
    let result_headers: BTreeMap<_, _> = response
        .headers()
        .iter()
        .filter(|(key, _)| {
            ![
                "set-cookie",
                "authorization",
                "proxy-authenticate",
                "www-authenticate",
            ]
            .contains(&key.as_str())
        })
        .filter_map(|(key, value)| {
            value
                .to_str()
                .ok()
                .map(|v| (key.to_string(), v.to_string()))
        })
        .collect();
    let mut bytes = Vec::new();
    let mut truncated = false;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ApiError::bad("HTTP_RESPONSE_FAILED", "응답을 읽지 못했습니다"))?
    {
        let remaining = (1024 * 1024usize).saturating_sub(bytes.len());
        if chunk.len() > remaining {
            bytes.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        bytes.extend_from_slice(&chunk);
    }
    authorization(app, headers, canvas)?;
    let binary = std::str::from_utf8(&bytes).is_err();
    Ok(Json(
        json!({"status":status,"headers":result_headers,"body":if binary{"[binary response]".to_owned()}else{String::from_utf8_lossy(&bytes).into_owned()},"bytes":bytes.len(),"binary":binary,"elapsedMs":start.elapsed().as_millis(),"truncated":truncated,"stored":false,"redirectsFollowed":false}),
    ))
}
