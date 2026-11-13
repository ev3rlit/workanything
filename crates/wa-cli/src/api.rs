use reqwest::blocking::Client;
use reqwest::{Method, Url};
use serde_json::Value;
use std::time::Duration;

#[derive(Debug)]
pub struct Failure {
    pub code: String,
    pub message: String,
    pub exit: i32,
    pub details: Option<Value>,
}

impl Failure {
    pub fn input(message: impl Into<String>) -> Self {
        Self {
            code: "INVALID_INPUT".into(),
            message: message.into(),
            exit: 2,
            details: None,
        }
    }
    pub fn local(message: impl Into<String>) -> Self {
        Self {
            code: "LOCAL_IO_FAILED".into(),
            message: message.into(),
            exit: 1,
            details: None,
        }
    }
}

pub type Result<T> = std::result::Result<T, Failure>;

#[derive(Clone)]
pub struct Api {
    pub server: String,
    token: Option<String>,
    client: Client,
    device: Option<Device>,
    project_session: Option<String>,
}

#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    schema_version: u32,
    authority: String,
    endpoint: String,
    key: String,
}

fn device_route(segments: &[&str]) -> bool {
    segments.get(1) == Some(&"runtime")
        || (segments.get(1) == Some(&"canvases") && segments.get(3) == Some(&"runtime"))
}

impl Api {
    pub fn with_project_file(mut self, path: &std::path::Path) -> Result<Self> {
        let path = path
            .canonicalize()
            .map_err(|_| Failure::local("프로젝트 파일의 위치를 확인하세요"))?;
        let opened = self.request(
            Method::POST,
            &["api", "personal"],
            Some(&serde_json::json!({"action":"openProjectFile","payload":{"path":path}})),
            true,
        )?;
        self.project_session = Some(
            opened["session"]
                .as_str()
                .ok_or_else(|| Failure::local("프로젝트 세션을 읽지 못했습니다"))?
                .to_owned(),
        );
        Ok(self)
    }
    pub fn project_session(&self) -> Option<&str> {
        self.project_session.as_deref()
    }
    /// A local capability is read only from an explicitly selected private descriptor.
    pub fn with_device(mut self, path: Option<&std::path::Path>) -> Result<Self> {
        let Some(path) = path else {
            return Ok(self);
        };
        let metadata = std::fs::symlink_metadata(path).map_err(|_| {
            Failure::local("기기 연결 파일을 읽지 못했습니다. 데스크톱에서 내 기기 실행을 켜세요")
        })?;
        if !metadata.is_file() || metadata.len() > 8192 {
            return Err(Failure::input("기기 연결 파일 형식 오류"));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o077 != 0 {
                return Err(Failure::input(
                    "기기 연결 파일은 본인만 읽을 수 있어야 합니다 (0600)",
                ));
            }
        }
        let device: Device = serde_json::from_slice(
            &std::fs::read(path).map_err(|_| Failure::local("기기 연결 파일 읽기 실패"))?,
        )
        .map_err(|_| Failure::input("기기 연결 파일 형식 오류"))?;
        let url = Url::parse(&device.endpoint).map_err(|_| Failure::input("기기 endpoint 오류"))?;
        if device.schema_version != 1
            || device.key.len() < 32
            || device.authority.trim_end_matches('/') != self.server
            || url.scheme() != "http"
            || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || url.path() != "/"
        {
            return Err(Failure::input(
                "기기 연결은 현재 협업 서버와 일치하는 loopback 서비스여야 합니다",
            ));
        }
        self.device = Some(device);
        Ok(self)
    }
    fn target(&self, segments: &[&str]) -> Result<(&str, Option<&str>)> {
        if device_route(segments) {
            let device = self.device.as_ref().ok_or_else(|| Failure {code:"DEVICE_REQUIRED".into(),message:"데스크톱에서 내 기기 실행을 켠 뒤 --device-descriptor PATH를 지정하세요. 협업 서버에서 대신 실행하지 않습니다.".into(),exit:2,details:None})?;
            Ok((&device.endpoint, Some(&device.key)))
        } else {
            Ok((&self.server, None))
        }
    }
    /// Authenticated, bounded binary output. Redirects remain disabled on the shared client.
    pub fn binary(
        &self,
        segments: &[&str],
        limit: u64,
    ) -> Result<(Vec<u8>, reqwest::header::HeaderMap)> {
        use std::io::Read;
        let (target, device_key) = self.target(segments)?;
        let mut url = Url::parse(target).map_err(|_| Failure::input("서버 URL 오류"))?;
        {
            let mut path = url
                .path_segments_mut()
                .map_err(|_| Failure::input("서버 경로 오류"))?;
            path.pop_if_empty();
            for segment in segments {
                path.push(segment);
            }
        }
        let token = self
            .token
            .as_ref()
            .filter(|t| !t.is_empty())
            .ok_or_else(|| Failure {
                code: "NOT_AUTHENTICATED".into(),
                message: "개인 WorkAnything 인증정보가 필요합니다".into(),
                exit: 3,
                details: None,
            })?;
        let mut request = self.client.get(url).bearer_auth(token);
        if let Some(session) = &self.project_session {
            request = request.header("X-WA-Project-Session", session);
        }
        if let Some(key) = device_key {
            request = request.header("X-WA-Device-Key", key);
        }
        let response = request.send().map_err(|_| Failure {
            code: "NETWORK_FAILED".into(),
            message: "출력 파일을 받지 못했습니다".into(),
            exit: 5,
            details: None,
        })?;
        let status = response.status();
        let headers = response.headers().clone();
        let mut bytes = Vec::new();
        response
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Failure::local("응답 읽기 실패"))?;
        if bytes.len() as u64 > limit {
            return Err(Failure::input("파일 응답 크기 제한 초과"));
        }
        if !status.is_success() {
            let value: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            return Err(Failure {
                code: value["code"].as_str().unwrap_or("SERVER_ERROR").into(),
                message: value["message"]
                    .as_str()
                    .unwrap_or("파일 요청이 거부되었습니다")
                    .into(),
                exit: match status.as_u16() {
                    401 | 403 => 3,
                    409 => 4,
                    400 | 413 | 422 => 2,
                    _ => 1,
                },
                details: None,
            });
        }
        Ok((bytes, headers))
    }
    pub fn has_token(&self) -> bool {
        self.token.as_ref().is_some_and(|token| !token.is_empty())
    }
    pub fn new(server: &str, token: Option<String>, timeout: u64) -> Result<Self> {
        let mut url =
            Url::parse(server).map_err(|_| Failure::input("서버 URL이 유효하지 않습니다"))?;
        if !matches!(url.scheme(), "http" | "https")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(Failure::input(
                "서버는 자격증명·query·fragment 없는 HTTP(S) URL이어야 합니다",
            ));
        }
        url.set_path(url.path().trim_end_matches('/').to_owned().as_str());
        let client = Client::builder()
            .timeout(Duration::from_secs(timeout))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| Failure::local("HTTP 클라이언트 초기화 실패"))?;
        Ok(Self {
            server: url.to_string().trim_end_matches('/').into(),
            token,
            client,
            device: None,
            project_session: None,
        })
    }

    pub fn request(
        &self,
        method: Method,
        segments: &[&str],
        body: Option<&Value>,
        authenticated: bool,
    ) -> Result<Value> {
        self.request_query(method, segments, body, authenticated, &[])
    }

    pub fn request_query(
        &self,
        method: Method,
        segments: &[&str],
        body: Option<&Value>,
        authenticated: bool,
        query: &[(&str, String)],
    ) -> Result<Value> {
        self.request_options(method, segments, body, authenticated, query, None)
    }
    pub fn snapshot_request(&self, segments: &[&str], ticket: Option<&str>) -> Result<Value> {
        self.request_options(Method::GET, segments, None, ticket.is_none(), &[], ticket)
    }
    fn request_options(
        &self,
        method: Method,
        segments: &[&str],
        body: Option<&Value>,
        authenticated: bool,
        query: &[(&str, String)],
        ticket: Option<&str>,
    ) -> Result<Value> {
        let (target, device_key) = self.target(segments)?;
        let mut url = Url::parse(target).map_err(|_| Failure::input("서버 URL 오류"))?;
        {
            let mut path = url
                .path_segments_mut()
                .map_err(|_| Failure::input("서버 경로 오류"))?;
            path.pop_if_empty();
            for part in segments {
                path.push(part);
            }
        }
        let mut req = self.client.request(method, url).query(query);
        if let Some(session) = &self.project_session {
            req = req.header("X-WA-Project-Session", session);
        }
        if let Some(key) = device_key {
            req = req.header("X-WA-Device-Key", key);
        }
        if let Some(ticket) = ticket {
            req = req.header("X-Snapshot-Ticket", ticket);
        }
        if authenticated {
            let token = self
                .token
                .as_ref()
                .filter(|t| !t.is_empty())
                .ok_or_else(|| Failure {
                    code: "NOT_AUTHENTICATED".into(),
                    message: "WA_TOKEN 또는 wa login --save로 인증하세요".into(),
                    exit: 3,
                    details: None,
                })?;
            req = req.bearer_auth(token);
        }
        if let Some(body) = body {
            req = req.json(body);
        }
        let response = req.send().map_err(|e| Failure {
            code: if e.is_timeout() { "NETWORK_TIMEOUT" } else { "NETWORK_FAILED" }.into(),
            message: "서버에 연결할 수 없습니다. 요청 성공 여부가 불명확하면 같은 idempotency key와 payload로 재시도하세요".into(),
            exit: 5,
            details: None,
        })?;
        let status = response.status();
        let value: Value = response.json().map_err(|_| Failure {
            code: "INVALID_RESPONSE".into(),
            message: format!(
                "서버가 JSON이 아닌 응답을 반환했습니다 (HTTP {})",
                status.as_u16()
            ),
            exit: 5,
            details: None,
        })?;
        if !status.is_success() || value.get("ok") == Some(&Value::Bool(false)) {
            let code = value
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("SERVER_ERROR")
                .to_string();
            let message = value
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("서버 요청 실패")
                .to_string();
            let exit = match status.as_u16() {
                400 | 413 | 422 => 2,
                401 | 403 => 3,
                409 => 4,
                _ => 1,
            };
            return Err(Failure {
                code,
                message,
                exit,
                details: None,
            });
        }
        Ok(value)
    }
}
