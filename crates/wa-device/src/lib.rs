//! Desktop-owned execution process and self-hosted session relay.
//!
//! The collaboration endpoint owns documents; this process owns only this user's resources.
//! Tokens and execution capabilities live in a private, temporary directory and are never
//! recovered after restart. Creating this service never attaches or starts a document object.
use base64::{engine::general_purpose::STANDARD, Engine};
use fs2::FileExt;
use reqwest::{blocking::Client, Method, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Debug, thiserror::Error)]
pub enum DeviceError {
    #[error("기기 연결 설정을 확인하세요")]
    Configuration,
    #[error("기기 실행 서비스 파일 또는 프로세스를 열 수 없습니다")]
    Local,
    #[error("협업 서버의 로그인·참여 권한을 확인할 수 없습니다")]
    Authentication,
    #[error("기기 실행 서비스가 응답하지 않습니다")]
    Unavailable,
    #[error("{code}: {message}")]
    Api { code: String, message: String },
}
pub type Result<T> = std::result::Result<T, DeviceError>;

pub struct DeviceConfig {
    pub authority: String,
    pub token: String,
    pub profile_dir: PathBuf,
    pub workspace_root: Option<PathBuf>,
    pub server_binary: PathBuf,
    pub label: String,
}
// Deliberately no Debug: the descriptor contains a local execution capability.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDescriptor {
    pub schema_version: u32,
    pub authority: String,
    pub endpoint: String,
    pub device_id: String,
    pub owner_id: String,
    key: String,
}
pub struct DeviceService {
    descriptor: DeviceDescriptor,
    descriptor_path: PathBuf,
    token: String,
    client: Client,
    child: Option<Child>,
    _private: tempfile::TempDir,
    _profile_lock: File,
    stopped: Arc<AtomicBool>,
    lease: Option<String>,
}
/// Cloneable request handle. It never owns the process and cannot keep execution
/// alive after the UI owner calls shutdown or logs out.
#[derive(Clone)]
pub struct DeviceClient {
    descriptor: DeviceDescriptor,
    token: String,
    http: Client,
    stopped: Arc<AtomicBool>,
}
fn private_file(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|_| DeviceError::Local)?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|_| DeviceError::Local)
}
fn authority(value: &str) -> Result<Url> {
    let mut url = Url::parse(value).map_err(|_| DeviceError::Configuration)?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || (url.scheme() == "http"
            && !matches!(
                url.host_str(),
                Some("127.0.0.1" | "localhost" | "[::1]" | "::1")
            ))
    {
        return Err(DeviceError::Configuration);
    }
    url.set_path(&format!("{}/", url.path().trim_end_matches('/')));
    Ok(url)
}
fn endpoint(base: &str, path: &str) -> Result<Url> {
    let mut url = authority(base)?;
    if !path.starts_with("/api/")
        || path.split('?').next().unwrap_or("").contains('\\')
        || path.split('?').next().unwrap_or("").contains("..")
        || path.split('?').next().unwrap_or("").contains('%')
        || path.contains('#')
    {
        return Err(DeviceError::Configuration);
    }
    let prefix = url.path().trim_end_matches('/');
    let (path, query) = path
        .split_once('?')
        .map_or((path, None), |(p, q)| (p, Some(q)));
    url.set_path(&format!("{prefix}{path}"));
    url.set_query(query);
    Ok(url)
}
fn client(seconds: u64) -> Result<Client> {
    Client::builder()
        .timeout(Duration::from_secs(seconds))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| DeviceError::Configuration)
}
fn bounded(
    mut response: reqwest::blocking::Response,
    limit: u64,
) -> Result<(u16, Vec<u8>, String)> {
    let status = response.status().as_u16();
    let mime = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_owned();
    let mut bytes = Vec::new();
    response
        .by_ref()
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| DeviceError::Unavailable)?;
    if bytes.len() as u64 > limit {
        return Err(DeviceError::Unavailable);
    }
    Ok((status, bytes, mime))
}
fn response_json(response: reqwest::blocking::Response) -> Result<Value> {
    let (status, bytes, _) = bounded(response, 20 * 1024 * 1024)?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| DeviceError::Unavailable)?;
    if !(200..300).contains(&status) {
        return Err(DeviceError::Api {
            code: value["code"]
                .as_str()
                .unwrap_or("DEVICE_DENIED")
                .chars()
                .take(80)
                .collect(),
            message: value["message"]
                .as_str()
                .unwrap_or("기기 요청이 거부되었습니다")
                .chars()
                .take(500)
                .collect(),
        });
    }
    Ok(value)
}
impl DeviceService {
    pub fn start(config: DeviceConfig) -> Result<Self> {
        let authority = authority(&config.authority)?
            .as_str()
            .trim_end_matches('/')
            .to_owned();
        if config.token.is_empty() || config.token.len() > 8192 || config.label.len() > 240 {
            return Err(DeviceError::Configuration);
        }
        let http = client(8)?;
        let identity = response_json(
            http.get(endpoint(&authority, "/api/me")?)
                .bearer_auth(&config.token)
                .send()
                .map_err(|_| DeviceError::Authentication)?,
        )
        .map_err(|_| DeviceError::Authentication)?;
        let user = identity["user"]["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or(DeviceError::Authentication)?;
        let scope = format!(
            "{:x}",
            Sha256::digest(format!("{authority}\0{user}").as_bytes())
        );
        let profile = config.profile_dir.join(scope);
        std::fs::create_dir_all(&profile).map_err(|_| DeviceError::Local)?;
        if std::fs::symlink_metadata(&profile)
            .map_err(|_| DeviceError::Local)?
            .file_type()
            .is_symlink()
        {
            return Err(DeviceError::Configuration);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&profile, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| DeviceError::Local)?;
        }
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let profile_lock = options
            .open(profile.join("service.lock"))
            .map_err(|_| DeviceError::Local)?;
        profile_lock
            .try_lock_exclusive()
            .map_err(|_| DeviceError::Local)?;
        let id_path = profile.join("device-id");
        let device_id = match std::fs::read_to_string(&id_path) {
            Ok(v) => v,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let v = uuid::Uuid::new_v4().to_string();
                private_file(&id_path, v.as_bytes())?;
                v
            }
            Err(_) => return Err(DeviceError::Local),
        };
        uuid::Uuid::parse_str(&device_id).map_err(|_| DeviceError::Configuration)?;
        let mut builder = tempfile::Builder::new();
        builder.prefix("wa-device-private-");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(std::fs::Permissions::from_mode(0o700));
        }
        let private = builder.tempdir().map_err(|_| DeviceError::Local)?;
        let secret_path = private.path().join("key");
        let token_path = private.path().join("token");
        let descriptor_path = private.path().join("device.json");
        private_file(
            &secret_path,
            format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            )
            .as_bytes(),
        )?;
        private_file(&token_path, config.token.as_bytes())?;
        let mut command = Command::new(&config.server_binary);
        command
            .env("TOKIO_WORKER_THREADS", "2")
            .args([
                "--device-authority",
                &authority,
                "--device-id",
                &device_id,
                "--device-secret-file",
            ])
            .arg(&secret_path)
            .arg("--device-token-file")
            .arg(&token_path)
            .arg("--device-descriptor")
            .arg(&descriptor_path)
            .args([
                "--bind",
                "127.0.0.1:0",
                "--exit-on-stdin-close",
                "--device-ephemeral",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        // Host integration is explicit. Never inherit the collaboration operator's provider.
        command
            .env_remove("WA_WORKSPACE_ROOT")
            .env_remove("WA_BROWSER_HOST_URL")
            .env_remove("WA_BROWSER_HOST_TOKEN")
            .env_remove("WA_NATIVE_HOST_URL")
            .env_remove("WA_NATIVE_HOST_TOKEN");
        command
            .env_remove("WA_NATIVE_WINDOW_HOST_URL")
            .env_remove("WA_NATIVE_WINDOW_HOST_TOKEN");
        if std::env::var_os("WA_DEVICE_DIAGNOSTICS").is_some() {
            command.stderr(Stdio::inherit());
        }
        if let Some(root) = config.workspace_root {
            command.arg("--workspace-root").arg(root);
        }
        let mut child = command.spawn().map_err(|_| DeviceError::Local)?;
        let started = Instant::now();
        let descriptor = loop {
            if let Ok(bytes) = std::fs::read(&descriptor_path) {
                if let Ok(v) = serde_json::from_slice::<DeviceDescriptor>(&bytes) {
                    break v;
                }
            }
            if started.elapsed() > Duration::from_secs(15)
                || child.try_wait().map_err(|_| DeviceError::Local)?.is_some()
            {
                let _ = child.kill();
                let _ = child.wait();
                return Err(DeviceError::Unavailable);
            }
            thread::sleep(Duration::from_millis(30));
        };
        if descriptor.owner_id != user
            || descriptor.authority != authority
            || descriptor.device_id != device_id
        {
            let _ = child.kill();
            let _ = child.wait();
            return Err(DeviceError::Authentication);
        }
        let mut service = Self {
            descriptor,
            descriptor_path,
            token: config.token,
            client: http,
            child: Some(child),
            _private: private,
            _profile_lock: profile_lock,
            stopped: Arc::new(AtomicBool::new(false)),
            lease: None,
        };
        // Registering presence exposes no execution or files. Every relayed operation still
        // checks current membership and an explicit grant at the owning execution service.
        // A device-private owner has no team members or remotely shared sessions.
        // Its capability never gets registered with the collaboration relay.
        if identity["scope"] != "personal" {
            service.start_relay(&config.label)?;
        } else if !matches!(
            Url::parse(&authority)
                .ok()
                .as_ref()
                .and_then(|url| url.host_str()),
            Some("127.0.0.1" | "localhost" | "[::1]" | "::1")
        ) {
            return Err(DeviceError::Configuration);
        }
        Ok(service)
    }
    pub fn descriptor(&self) -> &DeviceDescriptor {
        &self.descriptor
    }
    pub fn descriptor_path(&self) -> &Path {
        &self.descriptor_path
    }
    pub fn is_running(&mut self) -> bool {
        !self.stopped.load(Ordering::Acquire)
            && self
                .child
                .as_mut()
                .is_some_and(|child| matches!(child.try_wait(), Ok(None)))
    }
    pub fn client(&self) -> DeviceClient {
        DeviceClient {
            descriptor: self.descriptor.clone(),
            token: self.token.clone(),
            http: self.client.clone(),
            stopped: self.stopped.clone(),
        }
    }
    pub fn request(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
        self.client().request(method, path, body)
    }
    fn start_relay(&mut self, label: &str) -> Result<()> {
        let registered=response_json(self.client.post(endpoint(&self.descriptor.authority,"/api/devices/register")?).bearer_auth(&self.token).json(&json!({"deviceId":self.descriptor.device_id,"label":if label.is_empty(){"내 기기"}else{label}})).send().map_err(|_|DeviceError::Unavailable)?)?;
        let lease = registered["lease"]
            .as_str()
            .ok_or(DeviceError::Unavailable)?
            .to_owned();
        self.lease = Some(lease.clone());
        let descriptor = self.descriptor.clone();
        let token = self.token.clone();
        let stopped = self.stopped.clone();
        thread::spawn(move || {
            let Ok(http) = client(25) else {
                return;
            };
            let poll = format!("/api/devices/{}/poll", descriptor.device_id);
            let replies = format!("/api/devices/{}/responses", descriptor.device_id);
            while !stopped.load(Ordering::Acquire) {
                let result = (|| -> Result<()> {
                    let value = response_json(
                        http.get(endpoint(&descriptor.authority, &poll)?)
                            .bearer_auth(&token)
                            .header("x-wa-device-lease", &lease)
                            .send()
                            .map_err(|_| DeviceError::Unavailable)?,
                    )?;
                    for request in value["requests"].as_array().into_iter().flatten().take(32) {
                        if stopped.load(Ordering::Acquire) {
                            break;
                        }
                        let path = request["path"].as_str().ok_or(DeviceError::Configuration)?;
                        let method =
                            Method::from_bytes(request["method"].as_str().unwrap_or("").as_bytes())
                                .map_err(|_| DeviceError::Configuration)?;
                        let body = STANDARD
                            .decode(request["body"].as_str().unwrap_or(""))
                            .map_err(|_| DeviceError::Configuration)?;
                        if body.len() > 64 * 1024 {
                            return Err(DeviceError::Configuration);
                        }
                        let response = http
                            .request(method, endpoint(&descriptor.endpoint, path)?)
                            .bearer_auth(request["token"].as_str().unwrap_or(""))
                            .header("x-wa-device-key", &descriptor.key)
                            .header("x-wa-device-relay", "1")
                            .header("content-type", "application/json")
                            .body(body)
                            .send();
                        let (status, bytes, mime) = response
                            .map_err(|_| DeviceError::Unavailable)
                            .and_then(|r| bounded(r, 8 * 1024 * 1024))
                            .unwrap_or((
                                503,
                                "{\"code\":\"DEVICE_OFFLINE\",\"message\":\"기기 연결 끊김\"}"
                                    .as_bytes()
                                    .to_vec(),
                                "application/json".into(),
                            ));
                        response_json(http.post(endpoint(&descriptor.authority,&replies)?).bearer_auth(&token).header("x-wa-device-lease",&lease).json(&json!({"responses":[{"id":request["id"],"status":status,"body":STANDARD.encode(bytes),"contentType":mime}]})).send().map_err(|_|DeviceError::Unavailable)?)?;
                    }
                    Ok(())
                })();
                if result.is_err() {
                    stopped.store(true, Ordering::Release);
                    break;
                }
            }
        });
        Ok(())
    }
    pub fn shutdown(&mut self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(mut child) = self.child.take() {
            drop(child.stdin.take());
            let started = Instant::now();
            while started.elapsed() < Duration::from_secs(2) {
                if child.try_wait().ok().flatten().is_some() {
                    break;
                }
                thread::sleep(Duration::from_millis(20));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(lease) = self.lease.take() {
            if let (Ok(http), Ok(url)) = (
                client(1),
                endpoint(
                    &self.descriptor.authority,
                    &format!("/api/devices/{}", self.descriptor.device_id),
                ),
            ) {
                let _ = http
                    .delete(url)
                    .bearer_auth(&self.token)
                    .header("x-wa-device-lease", lease)
                    .send();
            }
        }
        let _ = std::fs::remove_file(&self.descriptor_path);
        let _ = std::fs::remove_file(self._private.path().join("token"));
        let _ = std::fs::remove_file(self._private.path().join("key"));
    }
}
impl DeviceClient {
    /// Explicitly upload a reviewed PNG. The document mutation is still a separate
    /// common command, so viewers cannot publish by using local execution rights.
    pub fn upload_snapshot(&self, canvas: &str, png: Vec<u8>) -> Result<Value> {
        if self.stopped.load(Ordering::Acquire)
            || png.len() > 5 * 1024 * 1024
            || !png.starts_with(b"\x89PNG\r\n\x1a\n")
        {
            return Err(DeviceError::Configuration);
        }
        let doc =
            self.shared_request("GET", &format!("/api/canvases/{}", route_id(canvas)?), None)?;
        let project = doc["projectId"].as_str().ok_or(DeviceError::Unavailable)?;
        let part = reqwest::blocking::multipart::Part::bytes(png)
            .file_name("reviewed-runtime-snapshot.png")
            .mime_str("image/png")
            .map_err(|_| DeviceError::Configuration)?;
        let form = reqwest::blocking::multipart::Form::new().part("file", part);
        let value = response_json(
            self.http
                .post(endpoint(
                    &self.descriptor.authority,
                    &format!("/api/projects/{}/assets", route_id(project)?),
                )?)
                .bearer_auth(&self.token)
                .multipart(form)
                .send()
                .map_err(|_| DeviceError::Unavailable)?,
        )?;
        if self.stopped.load(Ordering::Acquire) {
            return Err(DeviceError::Unavailable);
        }
        Ok(value)
    }
    pub fn descriptor(&self) -> &DeviceDescriptor {
        &self.descriptor
    }
    pub fn devices(&self, canvas: &str) -> Result<Value> {
        self.shared_request(
            "GET",
            &format!("/api/canvases/{}/devices", route_id(canvas)?),
            None,
        )
    }
    pub fn relay(
        &self,
        device: &str,
        canvas: &str,
        method: &str,
        resource: &str,
        body: Option<&Value>,
    ) -> Result<Value> {
        self.shared_request(
            method,
            &format!(
                "/api/canvases/{}/devices/{}/relay/runtime/{resource}",
                route_id(canvas)?,
                route_id(device)?
            ),
            body,
        )
    }
    fn shared_request(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
        if self.stopped.load(Ordering::Acquire) {
            return Err(DeviceError::Unavailable);
        }
        let method =
            Method::from_bytes(method.as_bytes()).map_err(|_| DeviceError::Configuration)?;
        let mut request = self
            .http
            .request(method, endpoint(&self.descriptor.authority, path)?)
            .bearer_auth(&self.token);
        if let Some(body) = body {
            request = request.json(body);
        }
        let value = response_json(request.send().map_err(|_| DeviceError::Unavailable)?)?;
        if self.stopped.load(Ordering::Acquire) {
            return Err(DeviceError::Unavailable);
        }
        Ok(value)
    }
    pub fn relay_binary(
        &self,
        device: &str,
        canvas: &str,
        resource: &str,
    ) -> Result<(Vec<u8>, String)> {
        if self.stopped.load(Ordering::Acquire) {
            return Err(DeviceError::Unavailable);
        }
        let path = format!(
            "/api/canvases/{}/devices/{}/relay/runtime/{resource}",
            route_id(canvas)?,
            route_id(device)?
        );
        let response = self
            .http
            .get(endpoint(&self.descriptor.authority, &path)?)
            .bearer_auth(&self.token)
            .send()
            .map_err(|_| DeviceError::Unavailable)?;
        let (status, bytes, mime) = bounded(response, 3 * 1024 * 1024)?;
        if self.stopped.load(Ordering::Acquire) || !(200..300).contains(&status) {
            return Err(DeviceError::Unavailable);
        }
        Ok((bytes, mime))
    }
    pub fn request(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
        if self.stopped.load(Ordering::Acquire)
            || !(path.starts_with("/api/runtime")
                || path.starts_with("/api/canvases/") && path.contains("/runtime/"))
        {
            return Err(DeviceError::Configuration);
        }
        let method =
            Method::from_bytes(method.as_bytes()).map_err(|_| DeviceError::Configuration)?;
        let mut request = self
            .http
            .request(method, endpoint(&self.descriptor.endpoint, path)?)
            .bearer_auth(&self.token)
            .header("x-wa-device-key", &self.descriptor.key);
        if path.contains("/runtime/imports/") && path.ends_with("/assets") {
            request = request.timeout(Duration::from_secs(120));
        }
        if path.contains("/runtime/extensions/grants/") && path.ends_with("/run") {
            request = request.timeout(Duration::from_secs(60));
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        let value = response_json(request.send().map_err(|_| DeviceError::Unavailable)?)?;
        if self.stopped.load(Ordering::Acquire) {
            return Err(DeviceError::Unavailable);
        }
        Ok(value)
    }
    pub fn binary(&self, path: &str) -> Result<(Vec<u8>, String)> {
        if self.stopped.load(Ordering::Acquire)
            || !path.starts_with("/api/canvases/")
            || !path.contains("/runtime/")
        {
            return Err(DeviceError::Configuration);
        }
        let response = self
            .http
            .get(endpoint(&self.descriptor.endpoint, path)?)
            .bearer_auth(&self.token)
            .header("x-wa-device-key", &self.descriptor.key)
            .send()
            .map_err(|_| DeviceError::Unavailable)?;
        let (status, bytes, mime) = bounded(response, 3 * 1024 * 1024)?;
        if self.stopped.load(Ordering::Acquire) || !(200..300).contains(&status) {
            return Err(DeviceError::Unavailable);
        }
        Ok((bytes, mime))
    }
}
fn route_id(value: &str) -> Result<&str> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(DeviceError::Configuration);
    }
    Ok(value)
}
impl Drop for DeviceService {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn execution_urls_are_scoped() {
        assert!(authority("http://example.test").is_err());
        assert!(authority("https://example.test").is_ok());
        assert!(endpoint("http://127.0.0.1:4780", "/api/canvases/x/runtime/../me").is_err());
        assert!(endpoint("http://127.0.0.1:4780", "/api/canvases/x/runtime/http").is_ok());
    }
    #[test]
    fn private_files_are_create_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("token");
        private_file(&path, b"first").unwrap();
        assert!(private_file(&path, b"replacement").is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"first");
    }
}
