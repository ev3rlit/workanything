//! Private account/SSO state. No provider credentials or tokens enter shared canvas data.
use crate::*;
use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderValue},
    response::Redirect,
    routing::{get, post},
    Router,
};
use cookie::{Cookie, SameSite};
use openidconnect::url::Url;
use openidconnect::{
    core::{CoreAuthPrompt, CoreAuthenticationFlow, CoreClient, CoreProviderMetadata},
    AccessTokenHash, AuthorizationCode, ClientId, ClientSecret, CsrfToken, IssuerUrl, Nonce,
    OAuth2TokenResponse, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
    issuer: Option<String>,
    client_id: String,
    client_secret: Option<String>,
    public_url: String,
    redirect_url: String,
    public_signup: bool,
}
pub(crate) struct Identity {
    config: Config,
    http: reqwest::Client,
}
impl Identity {
    pub(crate) fn disabled() -> Self {
        Self::new(Config {
            issuer: None,
            client_id: String::new(),
            client_secret: None,
            public_url: "http://127.0.0.1:4780".into(),
            redirect_url: "http://127.0.0.1:4780/api/identity/oidc/callback".into(),
            public_signup: true,
        })
        .expect("constant identity configuration")
    }
    pub(crate) fn from_env() -> ApiResult<Self> {
        Self::from_env_with_private(None)
    }
    pub(crate) fn from_private(value: &Value) -> ApiResult<Self> {
        let config = serde_json::from_value(value.clone())
            .map_err(|_| invalid("저장된 인증 설정 형식이 올바르지 않습니다"))?;
        Self::new(config)
    }
    pub(crate) fn private_configuration(&self) -> Value {
        serde_json::to_value(&self.config)
            .expect("private identity configuration has string/bool fields")
    }
    pub(crate) fn from_env_with_private(value: Option<&Value>) -> ApiResult<Self> {
        Self::configured(value, |key| std::env::var(key).ok())
    }
    fn configured(
        value: Option<&Value>,
        environment: impl Fn(&str) -> Option<String>,
    ) -> ApiResult<Self> {
        let mut config: Config = if let Some(value) = value {
            serde_json::from_value(value.clone())
                .map_err(|_| invalid("저장된 인증 설정 형식이 올바르지 않습니다"))?
        } else {
            Config {
                issuer: None,
                client_id: String::new(),
                client_secret: None,
                public_url: "http://127.0.0.1:4780".into(),
                redirect_url: "http://127.0.0.1:4780/api/identity/oidc/callback".into(),
                public_signup: true,
            }
        };
        if let Some(issuer) = environment("WA_OIDC_ISSUER") {
            config.issuer = (!issuer.is_empty()).then_some(issuer);
        }
        if let Some(client) = environment("WA_OIDC_CLIENT_ID") {
            config.client_id = client;
        }
        if let Some(secret) = environment("WA_OIDC_CLIENT_SECRET") {
            config.client_secret = (!secret.is_empty()).then_some(secret);
        }
        let public_override = environment("WA_PUBLIC_URL");
        if let Some(public) = &public_override {
            config.public_url = if public.is_empty() {
                "http://127.0.0.1:4780".into()
            } else {
                public.clone()
            };
        }
        match environment("WA_OIDC_REDIRECT_URL") {
            Some(redirect) if !redirect.is_empty() => config.redirect_url = redirect,
            redirect if redirect.is_some() || public_override.is_some() => {
                config.redirect_url = format!(
                    "{}/api/identity/oidc/callback",
                    config.public_url.trim_end_matches('/')
                )
            }
            _ => {}
        }
        if let Some(signup) = environment("WA_PUBLIC_SIGNUP") {
            config.public_signup = match signup.as_str() {
                "true" | "1" => true,
                "false" | "0" => false,
                _ => return Err(invalid("WA_PUBLIC_SIGNUP은 true 또는 false여야 합니다")),
            };
        }
        Self::new(config)
    }
    fn new(mut config: Config) -> ApiResult<Self> {
        let public = validate_url(&config.public_url)?;
        if public.path() != "/" || public.query().is_some() || public.fragment().is_some() {
            return Err(invalid("WA_PUBLIC_URL은 앱 origin이어야 합니다"));
        }
        let redirect = validate_url(&config.redirect_url)?;
        if redirect.origin() != public.origin()
            || redirect.path() != "/api/identity/oidc/callback"
            || redirect.query().is_some()
            || redirect.fragment().is_some()
        {
            return Err(invalid(
                "OIDC redirect는 같은 앱 origin의 /api/identity/oidc/callback이어야 합니다",
            ));
        }
        if let Some(issuer) = &config.issuer {
            validate_url(issuer)?;
            if config.client_id.trim().is_empty() {
                return Err(invalid("OIDC client ID가 필요합니다"));
            }
        }
        config.public_url = config.public_url.trim_end_matches('/').to_owned();
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(std::time::Duration::from_secs(5))
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|_| invalid("OIDC HTTP client 설정 실패"))?;
        Ok(Self { config, http })
    }
    fn secure(&self) -> bool {
        self.config.public_url.starts_with("https://")
    }
}
fn invalid(message: &str) -> ApiError {
    ApiError::bad("IDENTITY_VALIDATION", message)
}
fn oidc_error() -> ApiError {
    ApiError::bad(
        "OIDC_FAILED",
        "조직 로그인을 완료하지 못했습니다. 다시 시도하세요",
    )
}
fn validate_url(value: &str) -> ApiResult<Url> {
    let url = Url::parse(value).map_err(|_| invalid("인증 URL 형식이 유효하지 않습니다"))?;
    let loopback = matches!(
        url.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    );
    if !url.username().is_empty()
        || url.password().is_some()
        || !(url.scheme() == "https" || (url.scheme() == "http" && loopback))
    {
        return Err(invalid(
            "인증 URL은 HTTPS가 필요합니다. loopback 테스트만 HTTP를 허용합니다",
        ));
    }
    Ok(url)
}
pub(crate) fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS identity_users(user_id TEXT PRIMARY KEY REFERENCES users(id),server_admin INTEGER NOT NULL DEFAULT 0,disabled INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS identity_links(issuer TEXT NOT NULL,subject TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),email TEXT,PRIMARY KEY(issuer,subject),UNIQUE(issuer,user_id));
    CREATE TABLE IF NOT EXISTS identity_flows(state_hash TEXT PRIMARY KEY,browser_hash TEXT NOT NULL,nonce TEXT NOT NULL,verifier TEXT NOT NULL,expires INTEGER NOT NULL,link_user TEXT,link_session TEXT,invite_hash TEXT);
    CREATE TABLE IF NOT EXISTS identity_completions(ticket_hash TEXT PRIMARY KEY,browser_hash TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS identity_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS identity_invites(id TEXT PRIMARY KEY,hash TEXT UNIQUE NOT NULL,email TEXT NOT NULL,project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,role TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER,created_by TEXT NOT NULL REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS identity_cli_tokens(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),session_hash TEXT UNIQUE NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,label TEXT NOT NULL,fingerprint TEXT NOT NULL,created INTEGER NOT NULL);")?;
    Ok(())
}
pub(crate) fn ensure_active(db: &Connection, user: &str) -> ApiResult<()> {
    let disabled = db
        .query_row(
            "SELECT disabled FROM identity_users WHERE user_id=?",
            [user],
            |row| row.get::<_, bool>(0),
        )
        .optional()?
        .unwrap_or(false);
    if disabled {
        return Err(ApiError {
            status: StatusCode::FORBIDDEN,
            code: "ACCOUNT_DISABLED".into(),
            message: "비활성화된 계정입니다".into(),
        });
    }
    Ok(())
}
pub(crate) fn decorate_user(db: &Connection, user: &mut Value) -> ApiResult<()> {
    let id = user["id"].as_str().unwrap_or_default();
    let flags = db
        .query_row(
            "SELECT server_admin,disabled FROM identity_users WHERE user_id=?",
            [id],
            |row| Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?)),
        )
        .optional()?
        .unwrap_or((false, false));
    user["serverAdmin"] = json!(flags.0);
    user["disabled"] = json!(flags.1);
    Ok(())
}
pub(crate) fn admin(db: &Connection, user: &str) -> ApiResult<()> {
    ensure_active(db, user)?;
    if !db
        .query_row(
            "SELECT server_admin FROM identity_users WHERE user_id=?",
            [user],
            |row| row.get::<_, bool>(0),
        )
        .optional()?
        .unwrap_or(false)
    {
        return Err(ApiError::forbidden());
    }
    Ok(())
}
pub(crate) fn grant_admin(db: &Connection, email: &str) -> ApiResult<Value> {
    let id: String = db
        .query_row(
            "SELECT id FROM users WHERE email=?",
            [email.trim().to_lowercase()],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(ApiError::not_found)?;
    db.execute("INSERT INTO identity_users VALUES(?,1,0) ON CONFLICT(user_id) DO UPDATE SET server_admin=1,disabled=0", [&id])?;
    Ok(json!({"ok":true,"userId":id,"serverAdmin":true}))
}
pub(crate) fn bootstrap_admin(store: &Store, email: &str, name: &str) -> ApiResult<Value> {
    let password = std::env::var("WA_BOOTSTRAP_PASSWORD")
        .map_err(|_| invalid("WA_BOOTSTRAP_PASSWORD 환경 변수로 초기 비밀번호를 지정하세요"))?;
    bootstrap_with_password(store, email, name, &password)
}
fn bootstrap_with_password(
    store: &Store,
    email: &str,
    name: &str,
    password: &str,
) -> ApiResult<Value> {
    store.db.execute_batch("SAVEPOINT identity_bootstrap")?;
    let result = (|| {
        let value = store.register(email, name, password)?;
        let user = value["user"]["id"].as_str().unwrap();
        store
            .db
            .execute("DELETE FROM sessions WHERE user_id=?", [user])?;
        grant_admin(&store.db, email)
    })();
    match result {
        Ok(value) => {
            store.db.execute_batch("RELEASE identity_bootstrap")?;
            Ok(value)
        }
        Err(error) => {
            store
                .db
                .execute_batch("ROLLBACK TO identity_bootstrap; RELEASE identity_bootstrap")?;
            Err(error)
        }
    }
}

#[cfg(test)]
#[path = "identity_tests.rs"]
mod tests;
fn signup_open(db: &Connection, identity: &Identity) -> ApiResult<bool> {
    let stored = db
        .query_row(
            "SELECT value FROM identity_settings WHERE key='public_signup'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    Ok(identity.config.public_signup && stored.as_deref() != Some("false"))
}
pub(crate) fn register(
    store: &Store,
    identity: &Identity,
    email: &str,
    name: &str,
    password: &str,
    invitation: Option<&str>,
) -> ApiResult<Value> {
    let invitation = invitation
        .filter(|value| !value.is_empty())
        .map(|value| store::digest(value.as_bytes()));
    if !signup_open(&store.db, identity)? && invitation.is_none() {
        return Err(ApiError::forbidden());
    }
    store.db.execute_batch("SAVEPOINT identity_signup")?;
    let result = (|| {
        if let Some(hash) = &invitation {
            valid_invite(&store.db, hash, Some(email))?;
        }
        let result = store.register(email, name, password)?;
        if let Some(hash) = &invitation {
            consume_invite(&store.db, hash, result["user"]["id"].as_str().unwrap())?;
        }
        Ok(result)
    })();
    match result {
        Ok(value) => {
            store.db.execute_batch("RELEASE identity_signup")?;
            Ok(value)
        }
        Err(error) => {
            store
                .db
                .execute_batch("ROLLBACK TO identity_signup; RELEASE identity_signup")?;
            Err(error)
        }
    }
}
fn valid_invite(db: &Connection, hash: &str, email: Option<&str>) -> ApiResult<()> {
    let stored = db
        .query_row(
            "SELECT email FROM identity_invites WHERE hash=? AND used IS NULL AND expires>?",
            params![hash, store::now()],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .ok_or_else(|| invalid("초대가 만료되었거나 유효하지 않습니다"))?;
    if email.is_some_and(|value| value.trim().to_lowercase() != stored) {
        return Err(invalid("초대된 이메일과 일치하지 않습니다"));
    }
    Ok(())
}
fn consume_invite(db: &Connection, hash: &str, user: &str) -> ApiResult<()> {
    let (project, role): (Option<String>, String) = db.query_row(
        "SELECT project_id,role FROM identity_invites WHERE hash=? AND used IS NULL AND expires>?",
        params![hash, store::now()],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if let Some(project) = project {
        // An invitation adds access; accepting it cannot silently downgrade an existing owner.
        db.execute("INSERT INTO members VALUES(?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET role=CASE WHEN members.role='admin' OR excluded.role='admin' THEN 'admin' WHEN members.role='editor' OR excluded.role='editor' THEN 'editor' ELSE 'viewer' END", params![project,user,role])?;
    }
    db.execute(
        "UPDATE identity_invites SET used=? WHERE hash=?",
        params![store::now(), hash],
    )?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Flags {
    disabled: Option<bool>,
    server_admin: Option<bool>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Membership {
    user_id: String,
    role: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Invitation {
    email: String,
    project_id: Option<String>,
    role: Option<String>,
    expires_hours: Option<i64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    public_signup: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CliTokenInput {
    label: String,
    ttl_hours: Option<i64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Start {
    link: Option<bool>,
    invitation: Option<String>,
}
#[derive(Deserialize)]
struct Callback {
    state: Option<String>,
    code: Option<String>,
    error: Option<String>,
}

pub(crate) fn router() -> Router<App> {
    Router::new()
        .route("/identity/config", get(config))
        .route("/identity/oidc/start", post(start))
        .route("/identity/oidc/callback", get(callback))
        .route("/identity/oidc/finish", post(finish))
        .route("/identity/oidc/cancel", post(cancel))
        .route("/identity/cli-tokens", get(cli_tokens).post(mint_cli_token))
        .route(
            "/identity/cli-tokens/{id}",
            axum::routing::delete(revoke_cli_token),
        )
        .route("/admin/users", get(users))
        .route("/admin/users/{id}", axum::routing::patch(flags))
        .route("/admin/projects", get(projects))
        .route("/admin/projects/{id}/members", post(member))
        .route("/admin/invites", get(invites).post(invite))
        .route("/admin/invites/{id}", axum::routing::delete(revoke_invite))
        .route("/admin/settings", get(settings).patch(set_settings))
}
async fn config(State(app): State<App>) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    Ok(Json(
        json!({"oidcEnabled":app.identity.config.issuer.is_some(),"publicSignup":signup_open(&store.db,&app.identity)?,"operatorAllowsPublicSignup":app.identity.config.public_signup}),
    ))
}
fn private_json(value: Value) -> Response {
    let mut response = Json(value).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
fn cli_token_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":row.get::<_,String>(0)?,"label":row.get::<_,String>(1)?,"fingerprint":row.get::<_,String>(2)?,"createdAt":row.get::<_,i64>(3)?,"expiresAt":row.get::<_,i64>(4)?}),
    )
}
async fn cli_tokens(State(app): State<App>, headers: HeaderMap) -> ApiResult<Response> {
    let store = app.store.lock().unwrap();
    let user = auth(&store, &headers)?;
    let mut statement = store.db.prepare("SELECT c.id,c.label,c.fingerprint,c.created,s.expires FROM identity_cli_tokens c JOIN sessions s ON s.hash=c.session_hash WHERE c.user_id=? ORDER BY c.created DESC,c.id")?;
    let tokens = statement
        .query_map([user], cli_token_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(private_json(json!({"tokens":tokens})))
}
async fn mint_cli_token(
    State(app): State<App>,
    headers: HeaderMap,
    Input(input): Input<CliTokenInput>,
) -> ApiResult<Response> {
    let store = app.store.lock().unwrap();
    let user = auth(&store, &headers)?;
    let label = input.label.trim();
    let hours = input.ttl_hours.unwrap_or(168);
    if label.is_empty()
        || label.chars().count() > 80
        || label.chars().any(char::is_control)
        || !(1..=720).contains(&hours)
    {
        return Err(invalid(
            "토큰 이름은 1~80자, 유효 기간은 1~720시간이어야 합니다",
        ));
    }
    store.db.execute_batch("SAVEPOINT identity_cli_token")?;
    let result = (|| -> ApiResult<Value> {
        // Reuse the same user/session/ACL contract as local and OIDC login.
        // Only the hash is persisted; this response is the sole plaintext disclosure.
        let session = store.session(&user)?;
        let token = session["token"].as_str().ok_or_else(ApiError::internal)?;
        let hash = store::digest(token.as_bytes());
        let id = store::id();
        let created = store::now();
        let expires = created + hours * 3600;
        store.db.execute(
            "UPDATE sessions SET expires=? WHERE hash=?",
            params![expires, hash],
        )?;
        let fingerprint = &hash[..12];
        store.db.execute(
            "INSERT INTO identity_cli_tokens VALUES(?,?,?,?,?,?)",
            params![id, user, hash, label, fingerprint, created],
        )?;
        Ok(
            json!({"token":token,"entry":{"id":id,"label":label,"fingerprint":fingerprint,"createdAt":created,"expiresAt":expires}}),
        )
    })();
    match result {
        Ok(value) => {
            store.db.execute_batch("RELEASE identity_cli_token")?;
            Ok(private_json(value))
        }
        Err(error) => {
            store
                .db
                .execute_batch("ROLLBACK TO identity_cli_token; RELEASE identity_cli_token")?;
            Err(error)
        }
    }
}
async fn revoke_cli_token(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let store = app.store.lock().unwrap();
    let user = auth(&store, &headers)?;
    let hash = store
        .db
        .query_row(
            "SELECT session_hash FROM identity_cli_tokens WHERE id=? AND user_id=?",
            params![id, user],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .ok_or_else(ApiError::not_found)?;
    store
        .db
        .execute("DELETE FROM sessions WHERE hash=?", [hash])?;
    // Store::open enables FK cascade; explicit cleanup also keeps a legacy connection coherent.
    store.db.execute(
        "DELETE FROM identity_cli_tokens WHERE id=? AND user_id=?",
        params![id, user],
    )?;
    let _ = app.events.send(json!({"type":"permissions"}));
    Ok(private_json(json!({"ok":true})))
}
async fn users(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    admin(&store.db, &auth(&store, &headers)?)?;
    let mut statement = store.db.prepare("SELECT u.id,u.name,u.email,coalesce(i.server_admin,0),coalesce(i.disabled,0) FROM users u LEFT JOIN identity_users i ON i.user_id=u.id ORDER BY u.name,u.id")?;
    let rows = statement.query_map([], |row| Ok(json!({"id":row.get::<_,String>(0)?,"name":row.get::<_,String>(1)?,"email":row.get::<_,String>(2)?,"serverAdmin":row.get::<_,bool>(3)?,"disabled":row.get::<_,bool>(4)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(json!({"users":rows})))
}
async fn flags(
    State(app): State<App>,
    headers: HeaderMap,
    Path(target): Path<String>,
    Input(input): Input<Flags>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    admin(&store.db, &auth(&store, &headers)?)?;
    store.user(&target)?;
    let old = store
        .db
        .query_row(
            "SELECT server_admin,disabled FROM identity_users WHERE user_id=?",
            [&target],
            |row| Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?)),
        )
        .optional()?
        .unwrap_or((false, false));
    let next = (
        input.server_admin.unwrap_or(old.0),
        input.disabled.unwrap_or(old.1),
    );
    if old.0 && !old.1 && (!next.0 || next.1) {
        let others:i64 = store.db.query_row("SELECT count(*) FROM identity_users WHERE user_id!=? AND server_admin=1 AND disabled=0", [&target], |row| row.get(0))?;
        if others == 0 {
            return Err(invalid(
                "마지막 활성 서버 관리자는 비활성화하거나 권한을 회수할 수 없습니다",
            ));
        }
    }
    store.db.execute("INSERT INTO identity_users VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET server_admin=excluded.server_admin,disabled=excluded.disabled", params![target,next.0,next.1])?;
    if next.1 {
        store
            .db
            .execute("DELETE FROM sessions WHERE user_id=?", [&target])?;
    }
    let _ = app.events.send(json!({"type":"permissions"}));
    Ok(Json(json!({"ok":true,"user":store.user(&target)?})))
}
async fn projects(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    admin(&store.db, &auth(&store, &headers)?)?;
    let mut statement = store.db.prepare("SELECT p.id,p.title,count(m.user_id) FROM projects p LEFT JOIN members m ON p.id=m.project_id GROUP BY p.id ORDER BY p.title")?;
    let rows = statement.query_map([],|row| Ok(json!({"id":row.get::<_,String>(0)?,"title":row.get::<_,String>(1)?,"memberCount":row.get::<_,i64>(2)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(json!({"projects":rows})))
}
async fn member(
    State(app): State<App>,
    headers: HeaderMap,
    Path(project): Path<String>,
    Input(input): Input<Membership>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    admin(&store.db, &auth(&store, &headers)?)?;
    if !["admin", "editor", "viewer", "none"].contains(&input.role.as_str()) {
        return Err(invalid("역할을 확인하세요"));
    }
    store.user(&input.user_id)?;
    if !store.db.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)",
        [&project],
        |row| row.get::<_, bool>(0),
    )? {
        return Err(ApiError::not_found());
    }
    let previous = store.role(&input.user_id, &project, false).ok();
    if previous.as_deref() == Some("admin") && input.role != "admin" {
        let count: i64 = store.db.query_row(
            "SELECT count(*) FROM members WHERE project_id=? AND role='admin'",
            [&project],
            |row| row.get(0),
        )?;
        if count <= 1 {
            return Err(invalid("마지막 프로젝트 관리자를 유지해야 합니다"));
        }
    }
    if input.role == "none" {
        store.db.execute(
            "DELETE FROM members WHERE project_id=? AND user_id=?",
            params![project, input.user_id],
        )?;
    } else {
        store.db.execute("INSERT INTO members VALUES(?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role",params![project,input.user_id,input.role])?;
    }
    let _ = app
        .events
        .send(json!({"type":"permissions","projectId":project}));
    Ok(Json(json!({"ok":true})))
}
async fn settings(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    admin(&store.db, &auth(&store, &headers)?)?;
    Ok(Json(
        json!({"publicSignup":signup_open(&store.db,&app.identity)?,"operatorAllowsPublicSignup":app.identity.config.public_signup}),
    ))
}
async fn set_settings(
    State(app): State<App>,
    headers: HeaderMap,
    Input(input): Input<Settings>,
) -> ApiResult<Json<Value>> {
    {
        let store = app.store.lock().unwrap();
        admin(&store.db, &auth(&store, &headers)?)?;
        if input.public_signup && !app.identity.config.public_signup {
            return Err(invalid("운영자 설정에서 공개 가입을 허용하지 않습니다"));
        }
        store.db.execute("INSERT INTO identity_settings VALUES('public_signup',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[if input.public_signup {"true"} else {"false"}])?;
    }
    settings(State(app), headers).await
}
async fn invite(
    State(app): State<App>,
    headers: HeaderMap,
    Input(input): Input<Invitation>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    let actor = auth(&store, &headers)?;
    admin(&store.db, &actor)?;
    let email = input.email.trim().to_lowercase();
    let role = input.role.unwrap_or_else(|| "editor".into());
    let hours = input.expires_hours.unwrap_or(48);
    if !email.contains('@')
        || email.len() > 254
        || !(1..=168).contains(&hours)
        || !["admin", "editor", "viewer"].contains(&role.as_str())
    {
        return Err(invalid("초대 이메일·역할·유효 기간을 확인하세요"));
    }
    if let Some(project) = &input.project_id {
        if !store.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)",
            [project],
            |row| row.get::<_, bool>(0),
        )? {
            return Err(ApiError::not_found());
        }
    }
    let token = random();
    let id = store::id();
    let expires = store::now() + hours * 3600;
    store.db.execute(
        "INSERT INTO identity_invites VALUES(?,?,?,?,?,?,NULL,?)",
        params![
            id,
            store::digest(token.as_bytes()),
            email,
            input.project_id,
            role,
            expires,
            actor
        ],
    )?;
    Ok(Json(
        json!({"ok":true,"invite":{"id":id,"email":email,"projectId":input.project_id,"role":role,"expiresAt":expires,"usedAt":null},"token":token}),
    ))
}
async fn invites(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    admin(&store.db, &auth(&store, &headers)?)?;
    let mut statement = store.db.prepare(
        "SELECT id,email,project_id,role,expires,used FROM identity_invites ORDER BY expires DESC",
    )?;
    let rows=statement.query_map([],|row|Ok(json!({"id":row.get::<_,String>(0)?,"email":row.get::<_,String>(1)?,"projectId":row.get::<_,Option<String>>(2)?,"role":row.get::<_,String>(3)?,"expiresAt":row.get::<_,i64>(4)?,"usedAt":row.get::<_,Option<i64>>(5)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(json!({"invites":rows})))
}
async fn revoke_invite(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    admin(&store.db, &auth(&store, &headers)?)?;
    store
        .db
        .execute("DELETE FROM identity_invites WHERE id=?", [id])?;
    Ok(Json(json!({"ok":true})))
}
fn random() -> String {
    format!(
        "{}{}",
        store::id().replace('-', ""),
        store::id().replace('-', "")
    )
}

fn browser_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()
        .and_then(|value| {
            Cookie::split_parse(value)
                .filter_map(Result::ok)
                .find(|cookie| cookie.name() == name)
                .map(|cookie| cookie.value().to_owned())
        })
}
fn attach_cookie(
    response: &mut Response,
    identity: &Identity,
    name: &str,
    value: &str,
    seconds: i64,
) -> ApiResult<()> {
    let cookie = Cookie::build((name.to_owned(), value.to_owned()))
        .path("/api/identity")
        .http_only(true)
        .secure(identity.secure())
        .same_site(SameSite::Lax)
        .max_age(cookie::time::Duration::seconds(seconds))
        .build();
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie.to_string()).map_err(|_| ApiError::internal())?,
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(())
}
fn same_origin(headers: &HeaderMap, identity: &Identity) -> ApiResult<()> {
    if let Some(origin) = headers.get(header::ORIGIN) {
        let expected = Url::parse(&identity.config.public_url).map_err(|_| oidc_error())?;
        let actual = origin
            .to_str()
            .ok()
            .and_then(|value| Url::parse(value).ok())
            .ok_or_else(ApiError::forbidden)?;
        if actual.origin() != expected.origin() {
            return Err(ApiError::forbidden());
        }
    }
    Ok(())
}
async fn discovery(identity: &Identity) -> ApiResult<CoreProviderMetadata> {
    let issuer = identity
        .config
        .issuer
        .as_ref()
        .ok_or_else(|| invalid("조직 로그인이 설정되지 않았습니다"))?;
    let metadata = CoreProviderMetadata::discover_async(
        IssuerUrl::new(issuer.clone()).map_err(|_| oidc_error())?,
        &identity.http,
    )
    .await
    .map_err(|_| oidc_error())?;
    validate_url(metadata.authorization_endpoint().url().as_str())?;
    validate_url(metadata.jwks_uri().url().as_str())?;
    let endpoint = metadata.token_endpoint().ok_or_else(oidc_error)?;
    validate_url(endpoint.url().as_str())?;
    Ok(metadata)
}
async fn start(
    State(app): State<App>,
    headers: HeaderMap,
    Input(input): Input<Start>,
) -> ApiResult<Response> {
    same_origin(&headers, &app.identity)?;
    let link_user = {
        let store = app.store.lock().unwrap();
        if input.link == Some(true) {
            Some(auth(&store, &headers)?)
        } else {
            None
        }
    };
    if input
        .invitation
        .as_ref()
        .is_some_and(|value| value.len() > 1024)
    {
        return Err(invalid("초대 토큰을 확인하세요"));
    }
    let invitation = input
        .invitation
        .filter(|value| !value.is_empty())
        .map(|value| store::digest(value.as_bytes()));
    if let Some(hash) = &invitation {
        valid_invite(&app.store.lock().unwrap().db, hash, None)?;
    }
    let metadata = discovery(&app.identity).await?;
    let issuer = metadata.issuer().url().as_str().to_owned();
    let authorization_endpoint = metadata.authorization_endpoint().url().as_str().to_owned();
    let client = CoreClient::from_provider_metadata(
        metadata,
        ClientId::new(app.identity.config.client_id.clone()),
        app.identity
            .config
            .client_secret
            .clone()
            .map(ClientSecret::new),
    )
    .set_redirect_uri(
        RedirectUrl::new(app.identity.config.redirect_url.clone()).map_err(|_| oidc_error())?,
    );
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let mut authorization = client
        .authorize_url(
            CoreAuthenticationFlow::AuthorizationCode,
            CsrfToken::new_random,
            Nonce::new_random,
        )
        .add_scope(Scope::new("profile".into()))
        .add_scope(Scope::new("email".into()))
        .set_pkce_challenge(challenge);
    if link_user.is_some() {
        authorization = authorization.add_prompt(CoreAuthPrompt::Login);
    }
    let (url, state, nonce) = authorization.url();
    let browser = random();
    {
        let store = app.store.lock().unwrap();
        store
            .db
            .execute("DELETE FROM identity_flows WHERE expires<?", [store::now()])?;
        store.db.execute(
            "DELETE FROM identity_completions WHERE expires<?",
            [store::now()],
        )?;
        let count: i64 = store
            .db
            .query_row("SELECT count(*) FROM identity_flows", [], |row| row.get(0))?;
        if count >= 10000 {
            return Err(invalid(
                "진행 중 인증 요청이 많습니다. 잠시 후 다시 시도하세요",
            ));
        }
        let session = if link_user.is_some() {
            Some(store::digest(bearer(&headers)?.as_bytes()))
        } else {
            None
        };
        store.db.execute(
            "INSERT INTO identity_flows VALUES(?,?,?,?,?,?,?,?)",
            params![
                store::digest(state.secret().as_bytes()),
                store::digest(browser.as_bytes()),
                nonce.secret(),
                verifier.secret(),
                store::now() + 600,
                link_user,
                session,
                invitation
            ],
        )?;
    }
    // Public discovery metadata lets a native client pin the provider and
    // callback without loading the product web UI or trusting an IPC token.
    let mut response = Json(json!({"url":url.as_str(),"issuer":issuer,"authorizationEndpoint":authorization_endpoint,"redirectUrl":app.identity.config.redirect_url,"publicUrl":app.identity.config.public_url})).into_response();
    attach_cookie(
        &mut response,
        &app.identity,
        "wa_oidc_browser",
        &browser,
        600,
    )?;
    Ok(response)
}
struct Flow {
    browser_hash: String,
    nonce: String,
    verifier: String,
    link_user: Option<String>,
    link_session: Option<String>,
    invite_hash: Option<String>,
}
async fn callback(
    State(app): State<App>,
    headers: HeaderMap,
    Query(input): Query<Callback>,
) -> Response {
    let result = complete_callback(&app, &headers, input).await;
    match result {
        Ok((ticket, browser)) => {
            let mut response = Redirect::to(&format!(
                "{}/?oidc=complete",
                app.identity.config.public_url
            ))
            .into_response();
            if attach_cookie(&mut response, &app.identity, "wa_oidc_ticket", &ticket, 120).is_err()
                || attach_cookie(
                    &mut response,
                    &app.identity,
                    "wa_oidc_browser",
                    &browser,
                    120,
                )
                .is_err()
            {
                return ApiError::internal().into_response();
            }
            response
        }
        Err(_) => {
            Redirect::to(&format!("{}/?oidc=error", app.identity.config.public_url)).into_response()
        }
    }
}
async fn complete_callback(
    app: &App,
    headers: &HeaderMap,
    input: Callback,
) -> ApiResult<(String, String)> {
    if input.error.is_some() {
        return Err(oidc_error());
    }
    let state = input
        .state
        .filter(|value| value.len() <= 1024)
        .ok_or_else(oidc_error)?;
    let code = input
        .code
        .filter(|value| value.len() <= 16384)
        .ok_or_else(oidc_error)?;
    let browser = browser_cookie(headers, "wa_oidc_browser").ok_or_else(oidc_error)?;
    let hash = store::digest(state.as_bytes());
    let flow = {
        let store = app.store.lock().unwrap();
        let flow=store.db.query_row("SELECT browser_hash,nonce,verifier,link_user,link_session,invite_hash FROM identity_flows WHERE state_hash=? AND expires>?",params![hash,store::now()],|row|Ok(Flow{browser_hash:row.get(0)?,nonce:row.get(1)?,verifier:row.get(2)?,link_user:row.get(3)?,link_session:row.get(4)?,invite_hash:row.get(5)?})).optional()?.ok_or_else(oidc_error)?;
        if store::digest(browser.as_bytes()) != flow.browser_hash {
            return Err(oidc_error());
        }
        store
            .db
            .execute("DELETE FROM identity_flows WHERE state_hash=?", [&hash])?;
        flow
    };
    let metadata = discovery(&app.identity).await?;
    let client = CoreClient::from_provider_metadata(
        metadata,
        ClientId::new(app.identity.config.client_id.clone()),
        app.identity
            .config
            .client_secret
            .clone()
            .map(ClientSecret::new),
    )
    .set_redirect_uri(
        RedirectUrl::new(app.identity.config.redirect_url.clone()).map_err(|_| oidc_error())?,
    );
    let tokens = client
        .exchange_code(AuthorizationCode::new(code))
        .map_err(|_| oidc_error())?
        .set_pkce_verifier(PkceCodeVerifier::new(flow.verifier))
        .request_async(&app.identity.http)
        .await
        .map_err(|_| oidc_error())?;
    let token = tokens.id_token().ok_or_else(oidc_error)?;
    let verifier = client.id_token_verifier();
    let claims = token
        .claims(&verifier, &Nonce::new(flow.nonce))
        .map_err(|_| oidc_error())?;
    if let Some(expected) = claims.access_token_hash() {
        let actual = AccessTokenHash::from_token(
            tokens.access_token(),
            token.signing_alg().map_err(|_| oidc_error())?,
            token.signing_key(&verifier).map_err(|_| oidc_error())?,
        )
        .map_err(|_| oidc_error())?;
        if actual != *expected {
            return Err(oidc_error());
        }
    }
    let issuer = claims.issuer().as_str();
    let subject = claims.subject().as_str();
    let email = claims
        .email()
        .filter(|_| claims.email_verified() == Some(true))
        .map(|value| value.as_str().to_lowercase());
    let name = profile_name(
        claims
            .name()
            .and_then(|value| value.get(None))
            .map(|value| value.as_str())
            .unwrap_or(subject),
    );
    let store = app.store.lock().unwrap();
    store.db.execute_batch("SAVEPOINT identity_callback")?;
    let invited = flow.invite_hash.is_some();
    let result = (|| {
        if let Some(invite) = &flow.invite_hash {
            valid_invite(
                &store.db,
                invite,
                Some(email.as_deref().ok_or_else(ApiError::forbidden)?),
            )?;
        }
        let linked: Option<String> = store
            .db
            .query_row(
                "SELECT user_id FROM identity_links WHERE issuer=? AND subject=?",
                params![issuer, subject],
                |row| row.get(0),
            )
            .optional()?;
        let user = if let Some(target) = flow.link_user {
            ensure_active(&store.db, &target)?;
            let live: bool = store.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND expires>?)",
                params![flow.link_session, target, store::now()],
                |row| row.get(0),
            )?;
            if !live || linked.as_ref().is_some_and(|existing| existing != &target) {
                return Err(ApiError::forbidden());
            }
            target
        } else if let Some(existing) = linked {
            existing
        } else {
            if !signup_open(&store.db, &app.identity)? && flow.invite_hash.is_none() {
                return Err(ApiError::forbidden());
            }
            let desired = email
                .clone()
                .filter(|value| value.len() <= 254 && value.contains('@'));
            let available = if let Some(value) = &desired {
                !store.db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM users WHERE email=?)",
                    [value],
                    |row| row.get::<_, bool>(0),
                )?
            } else {
                false
            };
            let account_email = if available {
                desired.unwrap()
            } else {
                format!("oidc-{}@identity.invalid", store::id())
            };
            let value = store.register(
                &account_email,
                if name.trim().is_empty() {
                    "조직 사용자"
                } else {
                    &name
                },
                &random(),
            )?;
            let id = value["user"]["id"].as_str().unwrap().to_owned();
            // register creates a bearer session for local signup. OIDC only issues one after
            // the browser-bound completion ticket is consumed, so discard this unused session.
            store.db.execute(
                "DELETE FROM sessions WHERE hash=?",
                [store::digest(value["token"].as_str().unwrap().as_bytes())],
            )?;
            id
        };
        ensure_active(&store.db, &user)?;
        if let Some(invite) = &flow.invite_hash {
            consume_invite(&store.db, invite, &user)?;
        }
        store.db.execute("INSERT INTO identity_links VALUES(?,?,?,?) ON CONFLICT(issuer,subject) DO UPDATE SET email=excluded.email",params![issuer,subject,user,email])?;
        let ticket = random();
        store.db.execute(
            "INSERT INTO identity_completions VALUES(?,?,?,?)",
            params![
                store::digest(ticket.as_bytes()),
                flow.browser_hash,
                user,
                store::now() + 120
            ],
        )?;
        Ok((ticket, browser))
    })();
    match result {
        Ok(value) => {
            store.db.execute_batch("RELEASE identity_callback")?;
            if invited {
                let _ = app.events.send(json!({"type":"permissions"}));
            }
            Ok(value)
        }
        Err(error) => {
            store
                .db
                .execute_batch("ROLLBACK TO identity_callback; RELEASE identity_callback")?;
            Err(error)
        }
    }
}
fn profile_name(value: &str) -> String {
    let end = value
        .char_indices()
        .map(|(offset, character)| offset + character.len_utf8())
        .take_while(|end| *end <= 100)
        .last()
        .unwrap_or(0);
    value[..end].to_owned()
}
async fn finish(State(app): State<App>, headers: HeaderMap) -> ApiResult<Response> {
    same_origin(&headers, &app.identity)?;
    let ticket = browser_cookie(&headers, "wa_oidc_ticket").ok_or_else(oidc_error)?;
    let browser = browser_cookie(&headers, "wa_oidc_browser").ok_or_else(oidc_error)?;
    let store = app.store.lock().unwrap();
    let hash = store::digest(ticket.as_bytes());
    let (user,browser_hash):(String,String)=store.db.query_row("SELECT user_id,browser_hash FROM identity_completions WHERE ticket_hash=? AND expires>?",params![hash,store::now()],|row|Ok((row.get(0)?,row.get(1)?))).optional()?.ok_or_else(oidc_error)?;
    if store::digest(browser.as_bytes()) != browser_hash {
        return Err(oidc_error());
    }
    ensure_active(&store.db, &user)?;
    store.db.execute(
        "DELETE FROM identity_completions WHERE ticket_hash=?",
        [hash],
    )?;
    let mut response = Json(store.session(&user)?).into_response();
    attach_cookie(&mut response, &app.identity, "wa_oidc_ticket", "", 0)?;
    attach_cookie(&mut response, &app.identity, "wa_oidc_browser", "", 0)?;
    Ok(response)
}

async fn cancel(State(app): State<App>, headers: HeaderMap) -> ApiResult<Response> {
    same_origin(&headers, &app.identity)?;
    if let Some(browser) = browser_cookie(&headers, "wa_oidc_browser") {
        let store = app.store.lock().unwrap();
        let transaction = store.db.unchecked_transaction()?;
        let hash = store::digest(browser.as_bytes());
        transaction.execute("DELETE FROM identity_flows WHERE browser_hash=?", [&hash])?;
        transaction.execute(
            "DELETE FROM identity_completions WHERE browser_hash=?",
            [&hash],
        )?;
        transaction.commit()?;
    }
    let mut response = private_json(json!({"ok":true,"cancelled":true}));
    attach_cookie(&mut response, &app.identity, "wa_oidc_ticket", "", 0)?;
    attach_cookie(&mut response, &app.identity, "wa_oidc_browser", "", 0)?;
    Ok(response)
}
