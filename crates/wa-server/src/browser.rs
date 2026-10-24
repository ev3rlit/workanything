//! Explicit, operator-enabled HTTP import. No browser session or credentials are forwarded.
use crate::*;
use axum::{
    extract::{Path, State},
    routing::post,
    Router,
};
use serde::Deserialize;
pub fn router() -> Router<App> {
    Router::new().route("/canvases/{id}/runtime/html", post(fetch_html))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    url: String,
}
async fn fetch_html(
    State(app): State<App>,
    headers: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Request>,
) -> ApiResult<Json<Value>> {
    let identity = crate::device::authorize(&app, &headers, &canvas).await?;
    identity.require_owner()?;
    #[cfg(test)]
    if app.device.is_none() {
        let store = app.store.lock().unwrap();
        let user = auth(&store, &headers)?;
        store.admin(&user, &store.canvas_project(&canvas)?)?;
        crate::identity::admin(&store.db, &user)?;
    }
    if app.device.is_none() {
        app.runtime.enabled()?;
    }
    let mut url = reqwest::Url::parse(&input.url)
        .map_err(|_| ApiError::bad("INVALID_URL", "HTTP(S) URL을 입력하세요"))?;
    if !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(ApiError::bad(
            "INVALID_URL",
            "인증정보 없는 HTTP(S) URL만 허용합니다",
        ));
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|_| ApiError::internal())?;
    let mut response = client
        .get(url.clone())
        .header("Accept", "text/html")
        .send()
        .await
        .map_err(|_| {
            ApiError::bad(
                "IMPORT_UNREACHABLE",
                "실행 host에서 URL에 접근할 수 없습니다",
            )
        })?;
    if !response.status().is_success() {
        return Err(ApiError::bad(
            "IMPORT_HTTP_ERROR",
            &format!("원본 HTTP 상태: {}", response.status()),
        ));
    }
    url = response.url().clone();
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ApiError::bad("IMPORT_READ", "HTML 수신에 실패했습니다"))?
    {
        if bytes.len() + chunk.len() > 5 * 1024 * 1024 {
            return Err(ApiError::bad("IMPORT_SIZE", "HTML은 최대 5MiB입니다"));
        }
        bytes.extend_from_slice(&chunk);
    }
    crate::device::authorize(&app, &headers, &canvas)
        .await?
        .require_owner()?;
    // Query strings may contain access tokens. Never persist them as source provenance.
    url.set_query(None);
    url.set_fragment(None);
    let _ = url.set_username("");
    let _ = url.set_password(None);
    let html = String::from_utf8(bytes)
        .map_err(|_| ApiError::bad("IMPORT_ENCODING", "UTF-8 HTML이 필요합니다"))?;
    Ok(Json(
        json!({"html":html,"url":url.to_string(),"warnings":["정적 HTML 응답입니다. JavaScript 실행·로그인 세션은 포함하지 않습니다."]}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{to_bytes, Body},
        http::Request as HttpRequest,
        routing::get,
    };
    use tower::ServiceExt;
    #[tokio::test]
    async fn localhost_html_import_is_opt_in_admin_only_and_does_not_forward_credentials() {
        let root = std::env::temp_dir().join(format!("wa-html-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut storage = Store::open(&root.join("test.db")).unwrap();
        let owner = storage
            .register("owner@example.test", "owner", "long-test-password")
            .unwrap();
        let viewer = storage
            .register("viewer@example.test", "viewer", "long-test-password")
            .unwrap();
        let uid = owner["user"]["id"].as_str().unwrap();
        crate::identity::grant_admin(&storage.db, "owner@example.test").unwrap();
        let project = storage.create_project(uid, "HTML").unwrap();
        let project = project["project"]["id"].as_str().unwrap();
        storage
            .member(uid, project, "viewer@example.test", "viewer")
            .unwrap();
        let canvas = storage.create_canvas(uid, project, "Import").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let (events, _) = broadcast::channel(8);
        let app = App {
            device: None,
            assets: crate::assets::Storage::sqlite(),
            identity: Arc::new(crate::identity::Identity::disabled()),
            store: Arc::new(Mutex::new(storage)),
            events,
            connections: Arc::new(AtomicUsize::new(0)),
            runtime: runtime::Runtime::new(None).unwrap(),
        };
        let target = Router::new().route(
            "/",
            get(|h: HeaderMap| async move {
                assert!(!h.contains_key("authorization"));
                assert!(!h.contains_key("cookie"));
                "<h1>로컬 HTML</h1>"
            })
            .post(|h: HeaderMap, body: String| async move {
                assert!(!h.contains_key("authorization"));
                assert_eq!(h.get("x-explicit").unwrap(), "fixture");
                ([("set-cookie", "private=not-forwarded")], body)
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, target).await.unwrap() });
        let request = |token: &str, url: &str| {
            HttpRequest::builder()
                .method("POST")
                .uri(format!("/canvases/{canvas}/runtime/html"))
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/json")
                .body(Body::from(json!({"url":url}).to_string()))
                .unwrap()
        };
        let url = format!("http://{address}/?access_token=private");
        let token = owner["token"].as_str().unwrap();
        let disabled = router()
            .with_state(app.clone())
            .oneshot(request(token, &url))
            .await
            .unwrap();
        assert_eq!(disabled.status(), StatusCode::BAD_REQUEST);
        let mut enabled = app;
        enabled.runtime = runtime::Runtime::new(Some(root.clone())).unwrap();
        let denied = router()
            .with_state(enabled.clone())
            .oneshot(request(viewer["token"].as_str().unwrap(), &url))
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);
        let response = router()
            .with_state(enabled.clone())
            .oneshot(request(token, &url))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let value: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
                .unwrap();
        assert_eq!(value["html"], "<h1>로컬 HTML</h1>");
        assert!(!value["url"].as_str().unwrap().contains("private"));
        let http = |write: bool| {
            HttpRequest::builder().method("POST").uri(format!("/canvases/{canvas}/runtime/http")).header("Authorization",format!("Bearer {token}")).header("Content-Type","application/json").body(Body::from(json!({"url":url,"method":"POST","headers":{"x-explicit":"fixture"},"body":"explicit request body","confirmWrite":write}).to_string())).unwrap()
        };
        let denied = crate::data_tools::router()
            .with_state(enabled.clone())
            .oneshot(http(false))
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::BAD_REQUEST);
        let response = crate::data_tools::router()
            .with_state(enabled.clone())
            .oneshot(http(true))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let value: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
                .unwrap();
        assert_eq!(value["body"], "explicit request body");
        assert!(value["headers"]["set-cookie"].is_null());
        assert_eq!(value["stored"], false);
        let schema=HttpRequest::builder().method("POST").uri("/validate-json").header("Authorization",format!("Bearer {token}")).header("Content-Type","application/json").body(Body::from(json!({"schema":{"type":"object","properties":{"count":{"type":"number"}},"required":["count"]},"value":{"count":"invalid"}}).to_string())).unwrap();
        let response = crate::data_tools::router()
            .with_state(enabled.clone())
            .oneshot(schema)
            .await
            .unwrap();
        let value: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
                .unwrap();
        assert_eq!(value["valid"], false);
        assert_eq!(value["errors"][0]["path"], "/count");
        assert_eq!(
            enabled.store.lock().unwrap().canvas(uid, &canvas).unwrap()["objects"],
            json!([])
        );
        server.abort();
        drop(enabled);
        std::fs::remove_dir_all(root).unwrap();
    }
}
