use crate::{Error, Result};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::Path, time::Duration};
use url::Url;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub name: String,
    pub email: String,
    #[serde(default)]
    pub server_admin: bool,
}

/// Session tokens are held in memory; Debug deliberately omits the credential.
#[derive(Clone, Serialize, Deserialize)]
pub struct Auth {
    pub token: String,
    pub user: User,
}
impl std::fmt::Debug for Auth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Auth")
            .field("user", &self.user)
            .finish_non_exhaustive()
    }
}

#[derive(Clone)]
pub struct ApiClient {
    endpoint: Url,
    client: Client,
    auth: Option<Auth>,
}
impl ApiClient {
    pub fn new(endpoint: impl AsRef<str>) -> Result<Self> {
        let mut endpoint = Url::parse(endpoint.as_ref())
            .map_err(|_| Error::Message("서버 URL이 유효하지 않습니다".into()))?;
        if !matches!(endpoint.scheme(), "http" | "https")
            || endpoint.host_str().is_none()
            || !endpoint.username().is_empty()
            || endpoint.password().is_some()
            || endpoint.query().is_some()
            || endpoint.fragment().is_some()
        {
            return Err(Error::Message(
                "인증정보·query 없는 HTTP(S) 서버 URL을 사용하세요".into(),
            ));
        }
        let loopback = match endpoint.host() {
            Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
            Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
            Some(url::Host::Domain(host)) => host.eq_ignore_ascii_case("localhost"),
            _ => false,
        };
        if endpoint.scheme() == "http" && !loopback {
            return Err(Error::Message("원격 서버는 비밀번호·token 보호를 위해 HTTPS가 필요합니다. HTTP는 loopback 개발 서버만 지원합니다".into()));
        }
        let path = endpoint.path().trim_end_matches('/').to_owned();
        endpoint.set_path(&format!("{path}/"));
        let client = Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| Error::Message("HTTP 클라이언트를 만들 수 없습니다".into()))?;
        Ok(Self {
            endpoint,
            client,
            auth: None,
        })
    }
    pub fn endpoint(&self) -> &str {
        self.endpoint.as_str()
    }
    pub fn auth(&self) -> Option<&Auth> {
        self.auth.as_ref()
    }
    pub fn authenticated(&self, auth: Auth) -> Self {
        let mut next = self.clone();
        next.auth = Some(auth);
        next
    }
    fn url(&self, path: &str) -> Result<Url> {
        if !path.starts_with("/api/") || path.contains("..") || path.contains(['?', '#', '\\']) {
            return Err(Error::Message("API 경로가 유효하지 않습니다".into()));
        }
        self.endpoint
            .join(path.trim_start_matches('/'))
            .map_err(|_| Error::Message("API 경로 오류".into()))
    }
    /// Authenticated JSON API, shared with existing CLI/server routes. The caller
    /// chooses a known `/api/` path; credentials are never sent to redirects.
    pub fn request(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
        self.request_url(method, self.url(path)?, body)
    }
    pub fn request_query(
        &self,
        method: &str,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<Value> {
        let mut url = self.url(path)?;
        if query.len() > 128
            || query
                .iter()
                .any(|(key, value)| key.len() > 4096 || value.len() > 1_000_000)
        {
            return Err(Error::Message("API 필터 크기 제한 초과".into()));
        }
        url.query_pairs_mut().extend_pairs(query.iter().copied());
        self.request_url(method, url, body)
    }
    fn request_url(&self, method: &str, url: Url, body: Option<&Value>) -> Result<Value> {
        let method = reqwest::Method::from_bytes(method.as_bytes())
            .map_err(|_| Error::Message("HTTP 메서드 오류".into()))?;
        let mut request = self.client.request(method, url);
        if let Some(auth) = &self.auth {
            request = request.bearer_auth(&auth.token);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().map_err(|_| {
            Error::Message("서버에 연결할 수 없습니다. 주소·TLS·네트워크를 확인하세요".into())
        })?;
        Self::response(response)
    }
    fn response(response: reqwest::blocking::Response) -> Result<Value> {
        let status = response.status();
        let (bytes, _) = Self::bounded_bytes(response, 32 * 1024 * 1024)?;
        let value: Value = serde_json::from_slice(&bytes)?;
        if !status.is_success() {
            return Err(Error::Api {
                code: value["code"].as_str().unwrap_or("HTTP_ERROR").into(),
                message: value["message"].as_str().unwrap_or("요청 실패").into(),
                status: status.as_u16(),
            });
        }
        Ok(value)
    }
    pub fn register(
        &self,
        name: &str,
        email: &str,
        password: &str,
        invite: Option<&str>,
    ) -> Result<Auth> {
        Ok(serde_json::from_value(self.request(
            "POST",
            "/api/register",
            Some(&json!({"name":name,"email":email,"password":password,"invite":invite})),
        )?)?)
    }
    pub fn login(&self, email: &str, password: &str) -> Result<Auth> {
        Ok(serde_json::from_value(self.request(
            "POST",
            "/api/login",
            Some(&json!({"email":email,"password":password})),
        )?)?)
    }
    pub fn me(&self) -> Result<Value> {
        self.request("GET", "/api/me", None)
    }
    pub fn logout(&self) -> Result<Value> {
        self.request("POST", "/api/logout", None)
    }
    pub fn projects(&self) -> Result<Value> {
        self.request("GET", "/api/projects", None)
    }
    pub fn create_project(&self, title: &str) -> Result<Value> {
        self.request("POST", "/api/projects", Some(&json!({"title":title})))
    }
    pub fn canvases(&self, project: &str) -> Result<Value> {
        self.request(
            "GET",
            &format!("/api/projects/{}/canvases", segment(project)?),
            None,
        )
    }
    pub fn create_canvas(&self, project: &str, title: &str) -> Result<Value> {
        self.request(
            "POST",
            &format!("/api/projects/{}/canvases", segment(project)?),
            Some(&json!({"title":title})),
        )
    }
    pub fn members(&self, project: &str) -> Result<Value> {
        self.request(
            "GET",
            &format!("/api/projects/{}/members", segment(project)?),
            None,
        )
    }
    pub fn set_member(&self, project: &str, email: &str, role: &str) -> Result<Value> {
        self.request(
            "POST",
            &format!("/api/projects/{}/members", segment(project)?),
            Some(&json!({"email":email,"role":role})),
        )
    }
    pub fn canvas(&self, canvas: &str) -> Result<Value> {
        self.request("GET", &format!("/api/canvases/{}", segment(canvas)?), None)
    }
    pub fn command(&self, canvas: &str, command: &wa_core::Command) -> Result<Value> {
        self.request(
            "POST",
            &format!("/api/canvases/{}/commands", segment(canvas)?),
            Some(&serde_json::to_value(command)?),
        )
    }
    pub fn upload_asset(&self, project: &str, path: &Path) -> Result<Value> {
        if std::fs::metadata(path)?.len() > 16 * 1024 * 1024 {
            return Err(Error::Message("첨부파일은 최대16MiB입니다".into()));
        }
        // reqwest Part::file uses mime_guess for the basename's extension.
        let form = reqwest::blocking::multipart::Form::new().file("file", path)?;
        self.upload_form(project, form)
    }
    pub fn upload_bytes(
        &self,
        project: &str,
        name: &str,
        mime: &str,
        bytes: Vec<u8>,
    ) -> Result<Value> {
        if bytes.len() > 16 * 1024 * 1024 {
            return Err(Error::Message("첨부파일은 최대16MiB입니다".into()));
        }
        if name.is_empty() || name.len() > 255 || name.contains(['\r', '\n', '\0', '/', '\\']) {
            return Err(Error::Message(
                "첨부 이름은 경로없는1~255바이트파일명입니다".into(),
            ));
        }
        let part = reqwest::blocking::multipart::Part::bytes(bytes)
            .file_name(name.to_owned())
            .mime_str(mime)
            .map_err(|_| Error::Message("첨부 MIME 형식 오류".into()))?;
        self.upload_form(
            project,
            reqwest::blocking::multipart::Form::new().part("file", part),
        )
    }
    fn upload_form(
        &self,
        project: &str,
        form: reqwest::blocking::multipart::Form,
    ) -> Result<Value> {
        let mut request = self
            .client
            .post(self.url(&format!("/api/projects/{}/assets", segment(project)?))?)
            .multipart(form);
        if let Some(auth) = &self.auth {
            request = request.bearer_auth(&auth.token);
        }
        Self::response(
            request
                .send()
                .map_err(|_| Error::Message("첨부 업로드 연결 실패".into()))?,
        )
    }
    pub fn asset(&self, id: &str) -> Result<Vec<u8>> {
        Ok(self
            .bytes(&format!("/api/assets/{}", segment(id)?), 20 * 1024 * 1024)?
            .0)
    }
    /// Read an immutable publication with its explicit ticket. This deliberately
    /// omits the signed-in account's bearer token and never puts a ticket in a URL.
    pub fn public_snapshot(&self, id: &str, generation: u32, ticket: &str) -> Result<Value> {
        if ticket.is_empty() || ticket.len() > 256 {
            return Err(Error::Message("공유 버전·읽기 티켓 형식 오류".into()));
        }
        let ticket = reqwest::header::HeaderValue::from_str(ticket)
            .map_err(|_| Error::Message("읽기 티켓 형식 오류".into()))?;
        self.snapshot_download(id, generation, Some(ticket))
    }
    /// Member-only publications keep the account's existing project ACL.
    pub fn authenticated_snapshot(&self, id: &str, generation: u32) -> Result<Value> {
        self.snapshot_download(id, generation, None)
    }
    fn snapshot_download(
        &self,
        id: &str,
        generation: u32,
        ticket: Option<reqwest::header::HeaderValue>,
    ) -> Result<Value> {
        if generation == 0 {
            return Err(Error::Message("공유 버전 형식 오류".into()));
        }
        let mut request = self.client.get(self.url(&format!(
            "/api/snapshots/{}/versions/{generation}/download",
            segment(id)?
        ))?);
        if let Some(ticket) = ticket {
            request = request.header("X-Snapshot-Ticket", ticket);
        } else if let Some(auth) = &self.auth {
            request = request.bearer_auth(&auth.token);
        }
        let response = request
            .send()
            .map_err(|_| Error::Message("공유 스냅샷 연결 실패".into()))?;
        if !response.status().is_success() {
            return Err(Error::Message(format!(
                "공유 스냅샷 접근 실패 ({})",
                response.status()
            )));
        }
        // Server publications allow 100MiB original assets, represented as
        // base64 plus bounded document metadata. Keep this route-specific cap.
        let (bytes, _) = Self::bounded_bytes(response, 160 * 1024 * 1024)?;
        Ok(serde_json::from_slice(&bytes)?)
    }
    /// Authenticated same-origin bounded binary GET, including private media.
    pub fn bytes(&self, path: &str, limit: usize) -> Result<(Vec<u8>, String)> {
        if limit == 0 || limit > 64 * 1024 * 1024 {
            return Err(Error::Message(
                "파일 읽기 한도는 1바이트~64MiB입니다".into(),
            ));
        }
        let mut request = self.client.get(self.url(path)?);
        if let Some(auth) = &self.auth {
            request = request.bearer_auth(&auth.token);
        }
        let response = request
            .send()
            .map_err(|_| Error::Message("첨부 연결 실패".into()))?;
        if !response.status().is_success() {
            return Err(Error::Message(format!(
                "첨부 접근 실패 ({})",
                response.status()
            )));
        }
        Self::bounded_bytes(response, limit)
    }
    fn bounded_bytes(
        response: reqwest::blocking::Response,
        limit: usize,
    ) -> Result<(Vec<u8>, String)> {
        use std::io::Read;
        let mime = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_owned();
        if response
            .content_length()
            .is_some_and(|length| length > limit as u64)
        {
            return Err(Error::Message("파일 크기 제한 초과".into()));
        }
        let mut bytes = Vec::new();
        response
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Message("파일 읽기 실패".into()))?;
        if bytes.len() > limit {
            return Err(Error::Message("파일 크기 제한 초과".into()));
        }
        Ok((bytes, mime))
    }
    pub(crate) fn socket_url(&self, canvas: &str) -> Result<String> {
        let mut url = self.url(&format!("/api/canvases/{}/ws", segment(canvas)?))?;
        let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
        url.set_scheme(scheme)
            .map_err(|_| Error::Message("WebSocket URL 오류".into()))?;
        Ok(url.to_string())
    }
}
pub(crate) fn segment(value: &str) -> Result<&str> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(Error::Message("ID 형식 오류".into()));
    }
    Ok(value)
}
