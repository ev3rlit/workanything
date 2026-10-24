//! Organization sign-in without a product web UI or JavaScript token bridge.
//! Only the configured IdP is rendered. HttpOnly cookies remain in an isolated
//! native data store and finish/session validation happen in Rust.
use crate::Viewport;
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::io::Read;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use url::Url;
use wry::{
    cookie::Cookie,
    dpi::{LogicalPosition, LogicalSize},
    raw_window_handle::HasWindowHandle,
    Rect, WebView, WebViewBuilder,
};
use zeroize::Zeroize;

#[derive(Clone, Copy, Debug, thiserror::Error, PartialEq, Eq)]
pub enum AuthError {
    #[error("인증 서버·제공자 주소와 HTTPS 설정을 확인하세요")]
    Configuration,
    #[error("조직 로그인 서버에 연결하지 못했습니다")]
    Network,
    #[error("인증 요청·브라우저 쿠키·상태가 현재 로그인과 일치하지 않습니다")]
    InvalidState,
    #[error("조직 로그인이 취소되었거나 만료되었습니다")]
    Cancelled,
    #[error("조직 로그인을 완료하지 못했습니다. 제공자의 오류를 확인하세요")]
    Rejected,
    #[error("인증용 네이티브 WebView를 열 수 없습니다")]
    Unavailable,
}
pub type Result<T> = std::result::Result<T, AuthError>;

pub struct AuthConfig {
    pub endpoint: String,
    pub invitation: Option<String>,
    /// Explicit account linking only. Never sent to the WebView/IdP.
    pub link_token: Option<String>,
    pub expected_user: Option<String>,
}
impl Drop for AuthConfig {
    fn drop(&mut self) {
        if let Some(value) = self.invitation.as_mut() {
            value.zeroize();
        }
        if let Some(value) = self.link_token.as_mut() {
            value.zeroize();
        }
    }
}

#[derive(Clone, Debug)]
pub struct AuthInfo {
    pub server_origin: String,
    pub issuer: String,
    pub authorization_origin: String,
    pub callback_url: String,
}
struct Prepared {
    authority: Url,
    authorization: Url,
    issuer: Url,
    authorization_endpoint: Url,
    callback: Url,
    browser: String,
    state: String,
    oidc_nonce: String,
    expected_user: Option<String>,
    client: Client,
    cleanup: Client,
    cancelled: AtomicBool,
    created: Instant,
}
impl Drop for Prepared {
    fn drop(&mut self) {
        self.browser.zeroize();
        self.state.zeroize();
        self.oidc_nonce.zeroize();
    }
}
#[derive(Clone)]
pub struct AuthPrepared(Arc<Prepared>);

fn endpoint(value: &str) -> Result<Url> {
    let url = Url::parse(value).map_err(|_| AuthError::Configuration)?;
    let loopback = matches!(url.host(),Some(url::Host::Ipv4(ip))if ip.is_loopback())
        || matches!(url.host(),Some(url::Host::Ipv6(ip))if ip.is_loopback())
        || url.host_str() == Some("localhost");
    if value.len() > 16384
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || !(url.scheme() == "https" || url.scheme() == "http" && loopback)
        || url.fragment().is_some()
    {
        return Err(AuthError::Configuration);
    }
    Ok(url)
}
fn client(seconds: u64) -> Result<Client> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(seconds.min(5)))
        .timeout(Duration::from_secs(seconds))
        .build()
        .map_err(|_| AuthError::Network)
}
fn token(value: &str) -> bool {
    (32..=1024).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}
fn api(authority: &Url, path: &str) -> Result<Url> {
    authority.join(path).map_err(|_| AuthError::Configuration)
}
fn json_response(response: reqwest::blocking::Response) -> Result<Value> {
    let mut bytes = vec![];
    response
        .take(65537)
        .read_to_end(&mut bytes)
        .map_err(|_| AuthError::Network)?;
    if bytes.len() > 65536 {
        return Err(AuthError::InvalidState);
    }
    serde_json::from_slice(&bytes).map_err(|_| AuthError::InvalidState)
}

impl AuthPrepared {
    /// Blocking network work: call from a background worker only.
    pub fn prepare(config: AuthConfig) -> Result<Self> {
        let mut authority = endpoint(&config.endpoint)?;
        if authority.path() != "/"
            || authority.query().is_some()
            || config.invitation.as_ref().is_some_and(|v| v.len() > 1024)
        {
            return Err(AuthError::Configuration);
        }
        authority.set_path("/");
        let http = client(15)?;
        let mut request = http
            .post(api(&authority, "api/identity/oidc/start")?)
            .header("Origin", authority.origin().ascii_serialization())
            .json(&json!({"invitation":config.invitation,"link":config.link_token.is_some()}));
        if let Some(secret) = &config.link_token {
            request = request.bearer_auth(secret);
        }
        let response = request.send().map_err(|_| AuthError::Network)?;
        if !response.status().is_success() {
            return Err(AuthError::Rejected);
        }
        let browser = response
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|h| h.to_str().ok())
            .filter_map(|h| Cookie::parse(h.to_owned()).ok())
            .find(|cookie| cookie.name() == "wa_oidc_browser")
            .ok_or(AuthError::InvalidState)?;
        if !token(browser.value())
            || browser.http_only() != Some(true)
            || browser.path() != Some("/api/identity")
            || browser.secure().unwrap_or(false) != (authority.scheme() == "https")
        {
            return Err(AuthError::InvalidState);
        }
        let browser = browser.value().to_owned();
        let value = json_response(response)?;
        let authorization = endpoint(value["url"].as_str().ok_or(AuthError::InvalidState)?)?;
        let issuer = endpoint(value["issuer"].as_str().ok_or(AuthError::InvalidState)?)?;
        let authorization_endpoint = endpoint(
            value["authorizationEndpoint"]
                .as_str()
                .ok_or(AuthError::InvalidState)?,
        )?;
        let callback = endpoint(
            value["redirectUrl"]
                .as_str()
                .ok_or(AuthError::InvalidState)?,
        )?;
        let public = endpoint(value["publicUrl"].as_str().ok_or(AuthError::InvalidState)?)?;
        if public.origin() != authority.origin()
            || issuer.query().is_some()
            || callback.origin() != authority.origin()
            || callback.path() != "/api/identity/oidc/callback"
            || callback.query().is_some()
            || authorization.origin() != authorization_endpoint.origin()
            || authorization.path() != authorization_endpoint.path()
        {
            return Err(AuthError::InvalidState);
        }
        let query = authorization.query_pairs().collect::<Vec<_>>();
        let parameter = |name: &str| -> Result<String> {
            let values = query
                .iter()
                .filter(|(key, _)| key == name)
                .map(|(_, v)| v.to_string())
                .collect::<Vec<_>>();
            if values.len() != 1 || values[0].is_empty() {
                return Err(AuthError::InvalidState);
            }
            Ok(values[0].clone())
        };
        if parameter("redirect_uri")? != callback.as_str()
            || parameter("response_type")? != "code"
            || parameter("code_challenge_method")? != "S256"
            || parameter("code_challenge")?.len() < 32
        {
            return Err(AuthError::InvalidState);
        }
        let state = parameter("state")?;
        let oidc_nonce = parameter("nonce")?;
        Ok(Self(Arc::new(Prepared {
            authority,
            authorization,
            issuer,
            authorization_endpoint,
            callback,
            browser,
            state,
            oidc_nonce,
            expected_user: config.expected_user.clone(),
            client: http,
            cleanup: client(2)?,
            cancelled: AtomicBool::new(false),
            created: Instant::now(),
        })))
    }
    pub fn info(&self) -> AuthInfo {
        AuthInfo {
            server_origin: self.0.authority.origin().ascii_serialization(),
            issuer: self.0.issuer.as_str().into(),
            authorization_origin: self.0.authorization_endpoint.origin().ascii_serialization(),
            callback_url: self.0.callback.as_str().into(),
        }
    }
    pub fn mark_cancelled(&self) {
        self.0.cancelled.store(true, Ordering::Release);
    }
    pub fn is_cancelled(&self) -> bool {
        self.0.cancelled.load(Ordering::Acquire)
            || self.0.created.elapsed() > Duration::from_secs(600)
    }
    /// Blocking cleanup: call off the UI thread. It revokes only this browser
    /// flow/completion, never the user's already signed-in account/session.
    pub fn cancel(&self) {
        self.mark_cancelled();
        if let Ok(url) = api(&self.0.authority, "api/identity/oidc/cancel") {
            let _ = self
                .0
                .cleanup
                .post(url)
                .header("Origin", self.0.authority.origin().ascii_serialization())
                .header("Cookie", format!("wa_oidc_browser={}", self.0.browser))
                .send();
        }
    }
    pub fn finish(&self, cookies: AuthCookies) -> Result<VerifiedAuth> {
        if self.is_cancelled() {
            return Err(AuthError::Cancelled);
        }
        if cookies.browser != self.0.browser || !token(&cookies.ticket) {
            return Err(AuthError::InvalidState);
        }
        let response = self
            .0
            .client
            .post(api(&self.0.authority, "api/identity/oidc/finish")?)
            .header("Origin", self.0.authority.origin().ascii_serialization())
            .header(
                "Cookie",
                format!(
                    "wa_oidc_browser={}; wa_oidc_ticket={}",
                    cookies.browser, cookies.ticket
                ),
            )
            .send()
            .map_err(|_| AuthError::Network)?;
        if !response.status().is_success() {
            return Err(AuthError::Rejected);
        }
        let value = json_response(response)?;
        let secret = value["token"]
            .as_str()
            .filter(|v| !v.is_empty() && v.len() < 4096)
            .ok_or(AuthError::InvalidState)?
            .to_owned();
        let mut verified = VerifiedAuth {
            token: Some(secret),
            user: value["user"].clone(),
            authority: self.0.authority.clone(),
            cleanup: self.0.cleanup.clone(),
        };
        let me = self
            .0
            .client
            .get(api(&self.0.authority, "api/me")?)
            .bearer_auth(verified.token.as_deref().unwrap())
            .send()
            .map_err(|_| AuthError::Network)?;
        if !me.status().is_success() {
            return Err(AuthError::Rejected);
        }
        let me = json_response(me)?;
        if me["user"]["id"].as_str().is_none()
            || me["user"]["id"] != verified.user["id"]
            || self
                .0
                .expected_user
                .as_ref()
                .is_some_and(|id| me["user"]["id"] != *id)
        {
            return Err(AuthError::InvalidState);
        }
        verified.user = me["user"].clone();
        if self.is_cancelled() {
            return Err(AuthError::Cancelled);
        }
        Ok(verified)
    }
}

#[derive(Clone)]
pub struct AuthCookies {
    browser: String,
    ticket: String,
}
impl Drop for AuthCookies {
    fn drop(&mut self) {
        self.browser.zeroize();
        self.ticket.zeroize();
    }
}
/// A completed token is revoked on drop unless the caller explicitly transfers
/// it into Rust's signed-in account state. Cancelled/stale UI results cannot
/// silently leave a usable session behind.
pub struct VerifiedAuth {
    token: Option<String>,
    user: Value,
    authority: Url,
    cleanup: Client,
}
impl VerifiedAuth {
    pub fn user(&self) -> &Value {
        &self.user
    }
    pub fn take_token(mut self) -> String {
        self.token.take().unwrap_or_default()
    }
}
impl Drop for VerifiedAuth {
    fn drop(&mut self) {
        if let Some(mut secret) = self.token.take() {
            if let Ok(url) = api(&self.authority, "api/logout") {
                let _ = self.cleanup.post(url).bearer_auth(&secret).send();
            }
            secret.zeroize();
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Navigation {
    Allow,
    Complete,
    Reject,
    Blocked,
}
struct Policy {
    prepared: AuthPrepared,
    callback_seen: bool,
    finished: bool,
}
impl Policy {
    fn navigate(&mut self, value: &str) -> Navigation {
        if self.finished || self.prepared.is_cancelled() {
            return Navigation::Blocked;
        }
        if value == "about:blank" {
            return Navigation::Allow;
        }
        let Ok(url) = endpoint(value) else {
            return Navigation::Blocked;
        };
        let prepared = &self.prepared.0;
        if url.origin() == prepared.authority.origin() {
            if url.path() == prepared.callback.path() {
                if self.callback_seen {
                    return Navigation::Blocked;
                }
                let states = url
                    .query_pairs()
                    .filter(|(key, _)| key == "state")
                    .map(|(_, value)| value.to_string())
                    .collect::<Vec<_>>();
                if states != [prepared.state.clone()] {
                    return Navigation::Blocked;
                }
                self.callback_seen = true;
                return Navigation::Allow;
            }
            if url.path() == "/" && self.callback_seen {
                let values = url.query_pairs().collect::<Vec<_>>();
                if values.len() == 1 && values[0].0 == "oidc" {
                    self.finished = true;
                    return if values[0].1 == "complete" {
                        Navigation::Complete
                    } else {
                        Navigation::Reject
                    };
                }
            }
            return Navigation::Blocked;
        }
        if url.origin() == prepared.issuer.origin()
            || url.origin() == prepared.authorization_endpoint.origin()
        {
            Navigation::Allow
        } else {
            Navigation::Blocked
        }
    }
}

pub struct AuthHost {
    view: Option<WebView>,
    prepared: AuthPrepared,
    events: mpsc::Receiver<Navigation>,
    completion: bool,
    consumed: bool,
    failure: Option<AuthError>,
}
impl AuthHost {
    pub fn open<W: HasWindowHandle>(
        parent: &W,
        prepared: AuthPrepared,
        viewport: Viewport,
    ) -> Result<Self> {
        if prepared.is_cancelled() {
            return Err(AuthError::Cancelled);
        }
        #[cfg(target_os = "linux")]
        {
            if !matches!(
                parent
                    .window_handle()
                    .map_err(|_| AuthError::Unavailable)?
                    .as_raw(),
                wry::raw_window_handle::RawWindowHandle::Xlib(_)
                    | wry::raw_window_handle::RawWindowHandle::Xcb(_)
            ) {
                return Err(AuthError::Unavailable);
            }
            gtk::init().map_err(|_| AuthError::Unavailable)?;
        }
        let policy = Arc::new(Mutex::new(Policy {
            prepared: prepared.clone(),
            callback_seen: false,
            finished: false,
        }));
        let (tx, events) = mpsc::sync_channel(16);
        let popup = tx.clone();
        let download = tx.clone();
        let view = WebViewBuilder::new()
            .with_incognito(true)
            .with_devtools(false)
            .with_clipboard(false)
            .with_visible(false)
            .with_url("about:blank")
            .with_download_started_handler(move |_, _| {
                let _ = download.try_send(Navigation::Blocked);
                false
            })
            .with_new_window_req_handler(move |_, _| {
                let _ = popup.try_send(Navigation::Blocked);
                wry::NewWindowResponse::Deny
            })
            .with_navigation_handler(move |url| {
                let outcome = policy
                    .lock()
                    .map_or(Navigation::Blocked, |mut policy| policy.navigate(&url));
                if outcome != Navigation::Allow {
                    let _ = tx.try_send(outcome);
                }
                outcome == Navigation::Allow
            })
            .build_as_child(parent)
            .map_err(|_| AuthError::Unavailable)?;
        let domain = prepared
            .0
            .authority
            .host_str()
            .ok_or(AuthError::Configuration)?;
        let cookie = Cookie::build(("wa_oidc_browser", prepared.0.browser.clone()))
            .domain(domain)
            .path("/api/identity")
            .http_only(true)
            .secure(prepared.0.authority.scheme() == "https")
            .same_site(wry::cookie::SameSite::Lax)
            .max_age(wry::cookie::time::Duration::seconds(600))
            .build();
        view.set_cookie(&cookie)
            .map_err(|_| AuthError::Unavailable)?;
        view.load_url(prepared.0.authorization.as_str())
            .map_err(|_| AuthError::Unavailable)?;
        let mut host = Self {
            view: Some(view),
            prepared,
            events,
            completion: false,
            consumed: false,
            failure: None,
        };
        host.layout(viewport)?;
        Ok(host)
    }
    pub fn info(&self) -> AuthInfo {
        self.prepared.info()
    }
    pub fn layout(&mut self, viewport: Viewport) -> Result<()> {
        if !viewport.rect.valid() || !viewport.clip.valid() {
            return Err(AuthError::Configuration);
        }
        let view = self.view.as_ref().ok_or(AuthError::Cancelled)?;
        let rect = viewport.rect.intersection(viewport.clip);
        let visible =
            viewport.visible && !viewport.occluded && rect.width > 0.0 && rect.height > 0.0;
        if visible {
            view.set_bounds(Rect {
                position: LogicalPosition::new(rect.x, rect.y).into(),
                size: LogicalSize::new(rect.width, rect.height).into(),
            })
            .map_err(|_| AuthError::Unavailable)?;
        }
        view.set_visible(visible)
            .map_err(|_| AuthError::Unavailable)?;
        #[cfg(target_os = "linux")]
        while gtk::events_pending() {
            gtk::main_iteration_do(false);
        }
        Ok(())
    }
    pub fn poll(&mut self) -> Result<Option<AuthCookies>> {
        for event in self.events.try_iter() {
            match event {
                Navigation::Complete => self.completion = true,
                Navigation::Reject => self.failure = Some(AuthError::Rejected),
                Navigation::Blocked => self.failure = Some(AuthError::InvalidState),
                _ => {}
            }
        }
        if self.prepared.is_cancelled() {
            return Err(AuthError::Cancelled);
        }
        if let Some(error) = self.failure {
            return Err(error);
        }
        if !self.completion || self.consumed {
            return Ok(None);
        }
        let cookies = self
            .view
            .as_ref()
            .ok_or(AuthError::Cancelled)?
            .cookies_for_url(api(&self.prepared.0.authority, "api/identity/oidc/finish")?.as_str())
            .map_err(|_| AuthError::Unavailable)?;
        let valid = |cookie: &&Cookie<'_>| {
            cookie.path() == Some("/api/identity")
                && cookie.http_only() == Some(true)
                && cookie.domain().is_some_and(|domain| {
                    domain.trim_start_matches('.')
                        == self.prepared.0.authority.host_str().unwrap_or("")
                })
        };
        let browser = cookies
            .iter()
            .filter(valid)
            .find(|c| c.name() == "wa_oidc_browser");
        let ticket = cookies
            .iter()
            .filter(valid)
            .find(|c| c.name() == "wa_oidc_ticket");
        let (Some(browser), Some(ticket)) = (browser, ticket) else {
            return Ok(None);
        };
        if browser.value() != self.prepared.0.browser || !token(ticket.value()) {
            return Err(AuthError::InvalidState);
        }
        self.consumed = true;
        Ok(Some(AuthCookies {
            browser: browser.value().into(),
            ticket: ticket.value().into(),
        }))
    }
    #[cfg(feature = "verification")]
    pub fn verification_script(
        &self,
        script: &str,
        callback: impl Fn(String) + Send + 'static,
    ) -> Result<()> {
        self.view
            .as_ref()
            .ok_or(AuthError::Cancelled)?
            .evaluate_script_with_callback(script, callback)
            .map_err(|_| AuthError::Unavailable)
    }
    pub fn close(&mut self) {
        if let Some(view) = self.view.take() {
            let _ = view.focus_parent();
            let _ = view.set_visible(false);
            let _ = view.clear_all_browsing_data();
            drop(view);
        }
    }
}
impl Drop for AuthHost {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn auth_origin_and_secret_shape() {
        for value in [
            "http://external.invalid",
            "https://user:secret@example.invalid",
            "file:///private",
            "javascript:x",
            "https://server.invalid/#token",
        ] {
            assert!(endpoint(value).is_err());
        }
        assert!(endpoint("http://127.0.0.1:4800").is_ok());
        assert!(!token("secret; other=value"));
    }
    fn policy() -> Policy {
        Policy {
            prepared: AuthPrepared(Arc::new(Prepared {
                authority: endpoint("https://app.test/").unwrap(),
                authorization: endpoint("https://id.test/auth?state=expected").unwrap(),
                issuer: endpoint("https://id.test/realm").unwrap(),
                authorization_endpoint: endpoint("https://id.test/auth").unwrap(),
                callback: endpoint("https://app.test/api/identity/oidc/callback").unwrap(),
                browser: "a".repeat(64),
                state: "expected".into(),
                oidc_nonce: "nonce".into(),
                expected_user: None,
                client: client(1).unwrap(),
                cleanup: client(1).unwrap(),
                cancelled: AtomicBool::new(false),
                created: Instant::now(),
            })),
            callback_seen: false,
            finished: false,
        }
    }
    #[test]
    fn callback_source_state_replay_and_root_are_pinned() {
        let mut policy = policy();
        assert_eq!(
            policy.navigate("https://app.test/?oidc=complete"),
            Navigation::Blocked
        );
        assert_eq!(
            policy.navigate("https://else.test/auth"),
            Navigation::Blocked
        );
        assert_eq!(
            policy.navigate("https://app.test/api/identity/oidc/callback?state=wrong&code=x"),
            Navigation::Blocked
        );
        assert_eq!(
            policy.navigate(
                "https://app.test/api/identity/oidc/callback?state=expected&state=expected&code=x"
            ),
            Navigation::Blocked
        );
        assert_eq!(policy.navigate("https://id.test/auth"), Navigation::Allow);
        assert_eq!(
            policy.navigate("https://app.test/api/identity/oidc/callback?state=expected&code=x"),
            Navigation::Allow
        );
        assert_eq!(
            policy.navigate("https://app.test/?oidc=complete"),
            Navigation::Complete
        );
        assert_eq!(
            policy.navigate("https://app.test/?oidc=complete"),
            Navigation::Blocked
        );
    }
    #[test]
    fn cancelled_and_provider_error_never_open_product_root() {
        let mut cancelled = policy();
        cancelled.prepared.mark_cancelled();
        assert_eq!(
            cancelled.navigate("https://id.test/auth"),
            Navigation::Blocked
        );
        let mut failed = policy();
        assert_eq!(
            failed.navigate(
                "https://app.test/api/identity/oidc/callback?state=expected&error=denied"
            ),
            Navigation::Allow
        );
        assert_eq!(
            failed.navigate("https://app.test/?oidc=error"),
            Navigation::Reject
        );
    }
}
