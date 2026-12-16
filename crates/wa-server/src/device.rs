//! A desktop-owned execution authority. Collaboration remains on the configured server.
use crate::*;
use axum::http::Method;
use serde_json::Value;
use std::{collections::HashMap, path::Path, time::Duration};
pub(crate) fn private_tempdir(prefix: &str) -> std::io::Result<tempfile::TempDir> {
    let mut builder = tempfile::Builder::new();
    builder.prefix(prefix);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    builder.tempdir()
}
/// Exactly the app's three temporary authentication files. Unknown files are preserved.
pub(crate) struct EphemeralFiles {
    directory: std::path::PathBuf,
    identity: std::fs::Metadata,
    files: Vec<std::path::PathBuf>,
}
impl EphemeralFiles {
    pub fn new(
        key: &Path,
        token: &Path,
        descriptor: &Path,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let directory = key.parent().ok_or("device ephemeral directory required")?;
        if token.parent() != Some(directory)
            || descriptor.parent() != Some(directory)
            || key.file_name().and_then(|v| v.to_str()) != Some("key")
            || token.file_name().and_then(|v| v.to_str()) != Some("token")
            || descriptor.file_name().and_then(|v| v.to_str()) != Some("device.json")
            || !directory
                .file_name()
                .and_then(|v| v.to_str())
                .is_some_and(|v| v.starts_with("wa-device-private-"))
        {
            return Err("app ephemeral file scope does not match".into());
        }
        let identity = std::fs::symlink_metadata(directory)?;
        if !identity.is_dir() || identity.file_type().is_symlink() {
            return Err("device ephemeral directory must be private".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if identity.permissions().mode() & 0o077 != 0 {
                return Err("device ephemeral directory permissions must be 0700".into());
            }
        }
        Ok(Self {
            directory: directory.into(),
            identity,
            files: vec![key.into(), token.into(), descriptor.into()],
        })
    }
}
impl Drop for EphemeralFiles {
    fn drop(&mut self) {
        let Ok(metadata) = std::fs::symlink_metadata(&self.directory) else {
            return;
        };
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if metadata.dev() != self.identity.dev() || metadata.ino() != self.identity.ino() {
                return;
            }
        }
        #[cfg(not(unix))]
        if metadata.created().ok() != self.identity.created().ok() {
            return;
        }
        for file in &self.files {
            let _ = std::fs::remove_file(file);
        }
        let _ = std::fs::remove_dir(&self.directory);
    }
}

pub struct Authority {
    pub id: String,
    server: reqwest::Url,
    secret: String,
    client: reqwest::Client,
    handle: tokio::runtime::Handle,
    owner: Mutex<Option<String>>,
    leases: Mutex<HashMap<String, HeaderMap>>,
}
pub struct Identity {
    pub user: String,
    pub name: String,
    pub role: String,
    pub project: String,
    pub document: Value,
    pub local_owner: bool,
}
impl Identity {
    pub fn require_owner(&self) -> ApiResult<()> {
        if self.local_owner {
            Ok(())
        } else {
            Err(ApiError::forbidden())
        }
    }
    pub fn require_write(&self) -> ApiResult<()> {
        if self.role != "viewer" {
            Ok(())
        } else {
            Err(ApiError::forbidden())
        }
    }
}
impl Authority {
    pub fn new(
        server: &str,
        secret_file: &Path,
        id: String,
    ) -> Result<Arc<Self>, Box<dyn std::error::Error>> {
        let mut server = reqwest::Url::parse(server)?;
        if !matches!(server.scheme(), "http" | "https")
            || server.host_str().is_none()
            || !server.username().is_empty()
            || server.password().is_some()
            || server.query().is_some()
            || server.fragment().is_some()
            || id.is_empty()
            || id.len() > 128
        {
            return Err("device authority URL/id가 유효하지 않습니다".into());
        }
        if server.scheme() == "http"
            && !matches!(
                server.host_str(),
                Some("127.0.0.1" | "localhost" | "[::1]" | "::1")
            )
        {
            return Err("원격 device authority에는 HTTPS가 필요합니다".into());
        }
        server.set_path(&format!("{}/", server.path().trim_end_matches('/')));
        let meta = std::fs::symlink_metadata(secret_file)?;
        if !meta.is_file() || meta.file_type().is_symlink() {
            return Err("device secret은 일반 파일이어야 합니다".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if meta.permissions().mode() & 0o077 != 0 {
                return Err("device secret 권한은 0600이어야 합니다".into());
            }
        }
        let secret = std::fs::read_to_string(secret_file)?.trim().to_owned();
        if secret.len() < 32 || secret.len() > 256 {
            return Err("device secret은32~256bytes입니다".into());
        }
        Ok(Arc::new(Self {
            id,
            server,
            secret,
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            handle: tokio::runtime::Handle::current(),
            owner: Mutex::new(None),
            leases: Mutex::new(HashMap::new()),
        }))
    }
    fn key(&self, headers: &HeaderMap) -> ApiResult<()> {
        let value = headers
            .get("x-wa-device-key")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default();
        // Compare digests, avoiding a secret-length-dependent early string comparison.
        let left = store::digest(value.as_bytes());
        let right = store::digest(self.secret.as_bytes());
        if left
            .bytes()
            .zip(right.bytes())
            .fold(0u8, |diff, (a, b)| diff | (a ^ b))
            != 0
        {
            return Err(ApiError::forbidden());
        }
        Ok(())
    }
    pub(crate) async fn request(
        &self,
        headers: &HeaderMap,
        method: Method,
        path: &[&str],
        body: Option<&Value>,
    ) -> ApiResult<Value> {
        self.key(headers)?;
        let mut url = self.server.clone();
        {
            let mut segments = url.path_segments_mut().map_err(|_| ApiError::internal())?;
            segments.pop_if_empty();
            for part in path {
                segments.push(part);
            }
        }
        let mut request = self
            .client
            .request(method, url)
            .bearer_auth(bearer(headers)?);
        if let Some(session) = headers.get("x-wa-project-session") {
            request = request.header("X-WA-Project-Session", session);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        let mut response = request.send().await.map_err(|_| {
            ApiError::bad(
                "DEVICE_AUTHORITY_UNREACHABLE",
                "협업 서버의 현재 권한을 확인할 수 없습니다. 로컬 실행을 중지했습니다",
            )
        })?;
        let status = response.status();
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| {
            ApiError::bad(
                "DEVICE_AUTHORITY_UNREACHABLE",
                "협업 서버 응답이 끊겼습니다",
            )
        })? {
            if bytes.len() + chunk.len() > 20 * 1024 * 1024 {
                return Err(ApiError::bad(
                    "DEVICE_AUTHORITY_LIMIT",
                    "협업 서버 응답 제한 초과",
                ));
            }
            bytes.extend_from_slice(&chunk);
        }
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| {
            ApiError::bad("DEVICE_AUTHORITY_PROTOCOL", "협업 서버 응답을 확인하세요")
        })?;
        if !status.is_success() {
            return Err(ApiError {
                status: StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_REQUEST),
                code: value["code"]
                    .as_str()
                    .unwrap_or("DEVICE_AUTHORITY_DENIED")
                    .into(),
                message: value["message"]
                    .as_str()
                    .unwrap_or("협업 서버가 요청을 거부했습니다")
                    .into(),
            });
        }
        Ok(value)
    }
    pub(crate) fn server_url(&self) -> &str {
        self.server.as_str().trim_end_matches('/')
    }
    pub async fn actor(&self, headers: &HeaderMap) -> ApiResult<(String, String, bool)> {
        let value = self
            .request(headers, Method::GET, &["api", "me"], None)
            .await?;
        let user = value["user"]["id"]
            .as_str()
            .ok_or_else(ApiError::unauthorized)?
            .to_owned();
        let name = value["user"]["name"]
            .as_str()
            .unwrap_or("참여자")
            .to_owned();
        let relay = headers.get("x-wa-device-relay").is_some_and(|v| v == "1");
        let mut owner = self.owner.lock().unwrap();
        if owner.is_none() && !relay {
            *owner = Some(user.clone());
        }
        let local_owner = owner.as_deref() == Some(&user) && !relay;
        if owner.is_none() {
            return Err(ApiError::forbidden());
        }
        if !local_owner && !relay {
            return Err(ApiError::forbidden());
        }
        let user = if value["scope"] == "personal" {
            headers
                .get("x-wa-project-session")
                .and_then(|v| v.to_str().ok())
                .map(|session| format!("{user}:{session}"))
                .unwrap_or(user)
        } else {
            user
        };
        Ok((user, name, local_owner))
    }
    pub async fn bind_owner(&self, token: &str) -> ApiResult<String> {
        let mut headers = HeaderMap::new();
        headers.insert(
            "authorization",
            format!("Bearer {token}")
                .parse()
                .map_err(|_| ApiError::unauthorized())?,
        );
        headers.insert(
            "x-wa-device-key",
            self.secret.parse().map_err(|_| ApiError::internal())?,
        );
        let (owner, _, _) = self.actor(&headers).await?;
        Ok(owner)
    }
    pub fn descriptor(&self, endpoint: &str, owner: &str) -> Value {
        json!({"schemaVersion":1,"deviceId":self.id,"authority":self.server.as_str().trim_end_matches('/'),"endpoint":endpoint,"key":self.secret,"ownerId":owner,"ephemeral":true})
    }
}
pub async fn actor(app: &App, headers: &HeaderMap) -> ApiResult<(String, String, bool)> {
    if let Some(device) = &app.device {
        device.actor(headers).await
    } else {
        #[cfg(test)]
        {
            let s = app.store.lock().unwrap();
            let user = auth(&s, headers)?;
            let name = s.user(&user)?["name"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            Ok((user, name, true))
        }
        #[cfg(not(test))]
        {
            Err(ApiError::bad(
                "RUNTIME_DEVICE_REQUIRED",
                "실행 기능은 데스크톱의 내 기기 실행 서비스를 연결하세요",
            ))
        }
    }
}
pub async fn authorize(app: &App, headers: &HeaderMap, canvas: &str) -> ApiResult<Identity> {
    if let Some(device) = &app.device {
        let (user, name, local_owner) = device.actor(headers).await?;
        let document = device
            .request(headers, Method::GET, &["api", "canvases", canvas], None)
            .await?;
        let project = document["projectId"]
            .as_str()
            .ok_or_else(ApiError::internal)?
            .to_owned();
        let projects = device
            .request(headers, Method::GET, &["api", "projects"], None)
            .await?;
        let role = projects["projects"]
            .as_array()
            .and_then(|p| p.iter().find(|p| p["id"] == project))
            .and_then(|p| p["role"].as_str())
            .ok_or_else(ApiError::forbidden)?
            .to_owned();
        if local_owner {
            device
                .leases
                .lock()
                .unwrap()
                .insert(canvas.into(), headers.clone());
        }
        Ok(Identity {
            user,
            name,
            role,
            project,
            document,
            local_owner,
        })
    } else {
        #[cfg(test)]
        {
            let s = app.store.lock().unwrap();
            let user = auth(&s, headers)?;
            let project = s.canvas_project(canvas)?;
            let role = s.role(&user, &project, false)?;
            let document = s.canvas(&user, canvas)?;
            let name = s.user(&user)?["name"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            Ok(Identity {
                user,
                name,
                role,
                project,
                document,
                local_owner: true,
            })
        }
        #[cfg(not(test))]
        {
            Err(ApiError::bad(
                "RUNTIME_DEVICE_REQUIRED",
                "실행 기능은 데스크톱의 내 기기 실행 서비스를 연결하세요",
            ))
        }
    }
}
pub fn authorize_blocking(app: &App, headers: &HeaderMap, canvas: &str) -> ApiResult<Identity> {
    if let Some(device) = &app.device {
        tokio::task::block_in_place(|| device.handle.block_on(authorize(app, headers, canvas)))
    } else {
        #[cfg(test)]
        {
            let s = app.store.lock().unwrap();
            let user = auth(&s, headers)?;
            let project = s.canvas_project(canvas)?;
            let role = s.role(&user, &project, false)?;
            let document = s.canvas(&user, canvas)?;
            let name = s.user(&user)?["name"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            Ok(Identity {
                user,
                name,
                role,
                project,
                document,
                local_owner: true,
            })
        }
        #[cfg(not(test))]
        {
            Err(ApiError::forbidden())
        }
    }
}
pub async fn require_member(
    app: &App,
    headers: &HeaderMap,
    canvas: &str,
    user: &str,
    write: bool,
) -> ApiResult<()> {
    let identity = authorize(app, headers, canvas).await?;
    if let Some(device) = &app.device {
        let members = device
            .request(
                headers,
                Method::GET,
                &["api", "projects", &identity.project, "members"],
                None,
            )
            .await?;
        if members["members"].as_array().is_some_and(|items| {
            items
                .iter()
                .any(|item| item["id"] == user && (!write || item["role"] != "viewer"))
        }) {
            Ok(())
        } else {
            Err(ApiError::forbidden())
        }
    } else {
        app.store
            .lock()
            .unwrap()
            .role(user, &identity.project, write)
            .map(|_| ())
    }
}
pub async fn command(
    app: &App,
    headers: &HeaderMap,
    canvas: &str,
    payload: &Value,
) -> ApiResult<Value> {
    let identity = authorize(app, headers, canvas).await?;
    identity.require_write()?;
    if let Some(device) = &app.device {
        device
            .request(
                headers,
                Method::POST,
                &["api", "canvases", canvas, "commands"],
                Some(payload),
            )
            .await
    } else {
        let command: wa_core::Command =
            serde_json::from_value(payload.clone()).map_err(|_| ApiError::internal())?;
        let result = app.store.lock().unwrap().apply(
            &identity.user,
            canvas,
            store::ApplyRequest {
                key: &command.idempotency_key,
                payload,
                expected: payload["expectedRevision"].as_str(),
                command: Some(&command),
                update: None,
            },
        )?;
        Ok(publish(app, result))
    }
}
pub fn watch(app: App) {
    if app.device.is_none() {
        return;
    }
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(1));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            crate::imports::expire();
            crate::extension_device::expire();
            let leases = app.device.as_ref().unwrap().leases.lock().unwrap().clone();
            for (canvas, headers) in leases {
                let authority = authorize(&app, &headers, &canvas).await;
                if authority
                    .as_ref()
                    .is_ok_and(|identity| identity.role == "viewer")
                {
                    crate::content_host::revoke_readonly_snapshots(&app, &canvas);
                }
                if authority.is_err() {
                    app.runtime.revoke_canvas(&canvas);
                    crate::code_runner::revoke_canvas(&app, Some(&canvas));
                    crate::workers::revoke_canvas(&app, Some(&canvas));
                    crate::content_host::revoke_canvas(&app, Some(&canvas));
                    crate::native_content_host::revoke_canvas(&app, Some(&canvas));
                    crate::remote_db::revoke_canvas(&app, &canvas);
                    crate::imports::revoke_canvas(&app, Some(&canvas));
                    crate::extension_device::revoke_canvas(&app, Some(&canvas));
                    app.device
                        .as_ref()
                        .unwrap()
                        .leases
                        .lock()
                        .unwrap()
                        .remove(&canvas);
                }
            }
        }
    });
}
/// Only the actor returned by the authority may carry the personal project scope.
/// Canvas, tab, session and object identifiers keep their own unqualified grammar.
pub(crate) fn scoped_personal_actor(value: &Value) -> Option<String> {
    let text = value.as_str()?;
    let (owner, project) = text.strip_prefix("personal-")?.split_once(':')?;
    for component in [owner, project] {
        if uuid::Uuid::parse_str(component).ok()?.to_string() != component {
            return None;
        }
    }
    Some(text.to_owned())
}

#[test]
fn live_actor_accepts_only_the_exact_personal_project_pair() {
    let owner = store::id();
    let project = store::id();
    let actor = format!("personal-{owner}:{project}");
    assert_eq!(scoped_personal_actor(&json!(actor)), Some(actor.clone()));
    for invalid in [
        owner,
        format!("user:{project}"),
        format!("{actor}:other"),
        format!("{actor}/"),
        format!("personal-x:{project}"),
    ] {
        assert!(scoped_personal_actor(&json!(invalid)).is_none());
    }
}

pub fn shutdown(app: &App) {
    app.runtime.shutdown();
    crate::workers::revoke_canvas(app, None);
    crate::imports::revoke_canvas(app, None);
    crate::extension_device::revoke_canvas(app, None);
    crate::code_runner::shutdown(app);
    crate::content_host::revoke_canvas(app, None);
    crate::native_content_host::revoke_canvas(app, None);
    if let Some(device) = &app.device {
        let canvases: Vec<_> = device.leases.lock().unwrap().keys().cloned().collect();
        for canvas in canvases {
            crate::remote_db::revoke_canvas(app, &canvas);
        }
        device.leases.lock().unwrap().clear();
    }
}
