use super::*;
use axum::{
    body::{to_bytes, Body},
    http::Request,
};
use tower::ServiceExt;

struct Fixture {
    root: PathBuf,
    app: App,
    alice: Value,
    bob: Value,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("wa-identity-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let store = Store::open(&root.join("identity.db")).unwrap();
        let alice = store
            .register("alice@example.test", "Alice", "fixture-password-12")
            .unwrap();
        let bob = store
            .register("bob@example.test", "Bob", "fixture-password-12")
            .unwrap();
        let (events, _) = broadcast::channel(16);
        Self {
            root,
            app: App {
                device: None,
                assets: crate::assets::Storage::sqlite(),
                store: Arc::new(Mutex::new(store)),
                events,
                connections: Arc::new(AtomicUsize::new(0)),
                runtime: crate::runtime::Runtime::new(None).unwrap(),
                identity: Arc::new(Identity::disabled()),
            },
            alice,
            bob,
        }
    }
    async fn request(
        &self,
        method: &str,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut builder = Request::builder().method(method).uri(path);
        if let Some(token) = token {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        if body.is_some() {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
        }
        let response = router()
            .with_state(self.app.clone())
            .oneshot(
                builder
                    .body(body.map_or_else(Body::empty, |value| Body::from(value.to_string())))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }
    fn token(&self, alice: bool) -> &str {
        (if alice { &self.alice } else { &self.bob })["token"]
            .as_str()
            .unwrap()
    }
    fn user(&self, alice: bool) -> &str {
        (if alice { &self.alice } else { &self.bob })["user"]["id"]
            .as_str()
            .unwrap()
    }
    fn promote(&self) {
        grant_admin(&self.app.store.lock().unwrap().db, "alice@example.test").unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn bootstrap_is_operator_only_and_never_emits_auth_credentials() {
    let root = std::env::temp_dir().join(format!("wa-bootstrap-{}", store::id()));
    std::fs::create_dir_all(&root).unwrap();
    let store = Store::open(&root.join("accounts.db")).unwrap();
    let result = bootstrap_with_password(
        &store,
        "operator@example.test",
        "Operator",
        "operator-password-12",
    )
    .unwrap();
    assert_eq!(result["serverAdmin"], true);
    assert!(result.get("token").is_none());
    assert!(!result.to_string().contains("operator-password-12"));
    assert_eq!(
        store
            .db
            .query_row("SELECT count(*) FROM sessions", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
    let auth = store
        .login("operator@example.test", "operator-password-12")
        .unwrap();
    assert_eq!(auth["user"]["serverAdmin"], true);
    assert!(bootstrap_with_password(
        &store,
        "operator@example.test",
        "Other",
        "replacement-password"
    )
    .is_err());
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn admin_boundaries_disable_revocation_and_last_admin_protection() {
    let fixture = Fixture::new();
    assert_eq!(fixture.alice["user"]["serverAdmin"], false);
    assert_eq!(
        fixture
            .request("GET", "/admin/users", Some(fixture.token(true)), None)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    fixture.promote();
    let (_, users) = fixture
        .request("GET", "/admin/users", Some(fixture.token(true)), None)
        .await;
    assert_eq!(users["users"].as_array().unwrap().len(), 2);
    assert!(!users.to_string().contains("password"));
    let path = format!("/admin/users/{}", fixture.user(true));
    assert_eq!(
        fixture
            .request(
                "PATCH",
                &path,
                Some(fixture.token(true)),
                Some(json!({"disabled":true}))
            )
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let path = format!("/admin/users/{}", fixture.user(false));
    assert_eq!(
        fixture
            .request(
                "PATCH",
                &path,
                Some(fixture.token(false)),
                Some(json!({"serverAdmin":true}))
            )
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        fixture
            .request(
                "PATCH",
                &path,
                Some(fixture.token(true)),
                Some(json!({"disabled":true}))
            )
            .await
            .0,
        StatusCode::OK
    );
    let store = fixture.app.store.lock().unwrap();
    assert!(store.authenticate(fixture.token(false)).is_err());
    assert!(store
        .login("bob@example.test", "fixture-password-12")
        .is_err());
    assert_eq!(
        store
            .db
            .query_row(
                "SELECT count(*) FROM sessions WHERE user_id=?",
                [fixture.user(false)],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
        0
    );
}

#[tokio::test]
async fn closed_signup_invites_are_email_bound_single_use_and_atomic() {
    let fixture = Fixture::new();
    fixture.promote();
    fixture
        .request(
            "PATCH",
            "/admin/settings",
            Some(fixture.token(true)),
            Some(json!({"publicSignup":false})),
        )
        .await;
    assert_eq!(
        fixture
            .request("GET", "/identity/config", None, None)
            .await
            .1["publicSignup"],
        false
    );
    let project = fixture
        .app
        .store
        .lock()
        .unwrap()
        .create_project(fixture.user(true), "Invite project")
        .unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (_,invitation)=fixture.request("POST","/admin/invites",Some(fixture.token(true)),Some(json!({"email":"new@example.test","projectId":project,"role":"editor","expiresHours":1}))).await;
    let token = invitation["token"].as_str().unwrap();
    {
        let store = fixture.app.store.lock().unwrap();
        assert!(register(
            &store,
            &fixture.app.identity,
            "new@example.test",
            "New",
            "new-password-12",
            None
        )
        .is_err());
        assert!(register(
            &store,
            &fixture.app.identity,
            "wrong@example.test",
            "Wrong",
            "new-password-12",
            Some(token)
        )
        .is_err());
        assert!(!store
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM users WHERE email='wrong@example.test')",
                [],
                |row| row.get::<_, bool>(0)
            )
            .unwrap());
        let user = register(
            &store,
            &fixture.app.identity,
            "new@example.test",
            "New",
            "new-password-12",
            Some(token),
        )
        .unwrap();
        assert_eq!(
            store
                .role(user["user"]["id"].as_str().unwrap(), &project, true)
                .unwrap(),
            "editor"
        );
        assert!(register(
            &store,
            &fixture.app.identity,
            "new@example.test",
            "New",
            "new-password-12",
            Some(token)
        )
        .is_err());
    }
    let (_, list) = fixture
        .request("GET", "/admin/invites", Some(fixture.token(true)), None)
        .await;
    assert!(list["invites"][0]["usedAt"].is_number());
    assert!(!list.to_string().contains(token));
    assert!(list["invites"][0].get("hash").is_none());
}

#[tokio::test]
async fn completion_requires_origin_browser_cookie_and_one_time_ticket() {
    let fixture = Fixture::new();
    let ticket = random();
    let browser = random();
    fixture
        .app
        .store
        .lock()
        .unwrap()
        .db
        .execute(
            "INSERT INTO identity_completions VALUES(?,?,?,?)",
            params![
                store::digest(ticket.as_bytes()),
                store::digest(browser.as_bytes()),
                fixture.user(true),
                store::now() + 60
            ],
        )
        .unwrap();
    let mut headers = HeaderMap::new();
    headers.insert(
        header::COOKIE,
        HeaderValue::from_str(&format!(
            "wa_oidc_ticket={ticket}; wa_oidc_browser={browser}"
        ))
        .unwrap(),
    );
    headers.insert(
        header::ORIGIN,
        HeaderValue::from_static("https://evil.example"),
    );
    assert_eq!(
        finish(State(fixture.app.clone()), headers.clone())
            .await
            .err()
            .unwrap()
            .status,
        StatusCode::FORBIDDEN
    );
    headers.insert(
        header::ORIGIN,
        HeaderValue::from_static("http://127.0.0.1:4780"),
    );
    let response = finish(State(fixture.app.clone()), headers.clone())
        .await
        .unwrap();
    assert!(response
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .all(|cookie| cookie.to_str().unwrap().contains("HttpOnly")));
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
            .unwrap();
    assert_eq!(body["user"]["id"], fixture.user(true));
    assert!(body["token"].is_string());
    assert!(finish(State(fixture.app.clone()), headers).await.is_err());
}

#[test]
fn organization_profile_name_preserves_utf8_within_store_limit() {
    let name = profile_name(&"한글😀".repeat(40));
    assert!(name.len() <= 100);
    assert!(!name.is_empty());
    assert!(!name.contains('\u{fffd}'));
    assert_eq!(profile_name(&"a".repeat(101)).len(), 100);
}

#[tokio::test]
async fn accepting_additional_invite_does_not_downgrade_existing_project_admin() {
    let fixture = Fixture::new();
    fixture.promote();
    let project = fixture
        .app
        .store
        .lock()
        .unwrap()
        .create_project(fixture.user(true), "Existing owner")
        .unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (_, invitation) = fixture
        .request(
            "POST",
            "/admin/invites",
            Some(fixture.token(true)),
            Some(json!({"email":"alice@example.test", "projectId":project, "role":"viewer"})),
        )
        .await;
    let hash = store::digest(invitation["token"].as_str().unwrap().as_bytes());
    let store = fixture.app.store.lock().unwrap();
    valid_invite(&store.db, &hash, Some("alice@example.test")).unwrap();
    consume_invite(&store.db, &hash, fixture.user(true)).unwrap();
    assert_eq!(
        store.role(fixture.user(true), &project, false).unwrap(),
        "admin"
    );
    assert!(valid_invite(&store.db, &hash, Some("alice@example.test")).is_err());
}

#[test]
fn operator_urls_reject_untrusted_http_and_wrong_redirect_origin() {
    assert!(validate_url("http://id.example/realm").is_err());
    assert!(validate_url("https://user:password@id.example/realm").is_err());
    assert!(validate_url("http://127.0.0.1:4880/realms/test").is_ok());
    let mut config = Identity::disabled().config;
    config.redirect_url = "https://other.example/api/identity/oidc/callback".into();
    assert!(Identity::new(config).is_err());
}

#[test]
fn restored_private_settings_survive_absent_env_and_explicit_overrides_rebind_redirect() {
    let saved = json!({"issuer":"https://id.example.test/realm","clientId":"own-client","clientSecret":"private-fixture-secret","publicUrl":"https://old.example.test","redirectUrl":"https://old.example.test/api/identity/oidc/callback","publicSignup":false});
    let restored = Identity::configured(Some(&saved), |_| None).unwrap();
    assert_eq!(
        restored.config.client_secret.as_deref(),
        Some("private-fixture-secret")
    );
    assert!(!restored.config.public_signup);
    let rebound = Identity::configured(Some(&saved), |key| {
        (key == "WA_PUBLIC_URL").then(|| "https://new.example.test".into())
    })
    .unwrap();
    assert_eq!(
        rebound.config.redirect_url,
        "https://new.example.test/api/identity/oidc/callback"
    );
    assert_eq!(rebound.config.client_secret, restored.config.client_secret);
    let disabled = Identity::configured(Some(&saved), |key| {
        ["WA_OIDC_ISSUER", "WA_OIDC_CLIENT_SECRET"]
            .contains(&key)
            .then(String::new)
    })
    .unwrap();
    assert!(disabled.config.issuer.is_none());
    assert!(disabled.config.client_secret.is_none());
    assert!(
        Identity::configured(Some(&saved), |key| (key == "WA_PUBLIC_SIGNUP")
            .then(|| "typo".into()))
        .is_err()
    );
}

#[tokio::test]
async fn cli_token_lifecycle_is_owner_scoped_and_reuses_session_authorization() {
    let fixture = Fixture::new();
    assert_eq!(
        fixture
            .request(
                "POST",
                "/identity/cli-tokens",
                None,
                Some(json!({"label":"agent"}))
            )
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    let (status, minted) = fixture
        .request(
            "POST",
            "/identity/cli-tokens",
            Some(fixture.token(true)),
            Some(json!({"label":"내 CLI", "ttlHours":1})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let token = minted["token"].as_str().unwrap();
    let id = minted["entry"]["id"].as_str().unwrap();
    assert_eq!(
        minted["entry"]["expiresAt"].as_i64().unwrap()
            - minted["entry"]["createdAt"].as_i64().unwrap(),
        3600
    );
    assert_eq!(minted["entry"]["fingerprint"].as_str().unwrap().len(), 12);
    assert_eq!(
        fixture
            .app
            .store
            .lock()
            .unwrap()
            .authenticate(token)
            .unwrap(),
        fixture.user(true)
    );
    let (_, own) = fixture
        .request("GET", "/identity/cli-tokens", Some(token), None)
        .await;
    assert_eq!(own["tokens"].as_array().unwrap().len(), 1);
    assert!(!own.to_string().contains(token));
    assert!(own["tokens"][0].get("sessionHash").is_none());
    assert!(fixture
        .request(
            "GET",
            "/identity/cli-tokens",
            Some(fixture.token(false)),
            None
        )
        .await
        .1["tokens"]
        .as_array()
        .unwrap()
        .is_empty());
    let path = format!("/identity/cli-tokens/{id}");
    assert_eq!(
        fixture
            .request("DELETE", &path, Some(fixture.token(false)), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let mut events = fixture.app.events.subscribe();
    assert_eq!(
        fixture
            .request("DELETE", &path, Some(fixture.token(true)), None)
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(events.try_recv().unwrap()["type"], "permissions");
    assert!(fixture
        .app
        .store
        .lock()
        .unwrap()
        .authenticate(token)
        .is_err());
    assert!(fixture
        .app
        .store
        .lock()
        .unwrap()
        .authenticate(fixture.token(true))
        .is_ok());
    assert!(fixture
        .request(
            "GET",
            "/identity/cli-tokens",
            Some(fixture.token(true)),
            None
        )
        .await
        .1["tokens"]
        .as_array()
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn cli_tokens_validate_lifetime_expire_and_follow_normal_logout_cascade() {
    let fixture = Fixture::new();
    for (body, expected) in [
        (
            json!({"label":"agent","ttlHours":0}),
            StatusCode::BAD_REQUEST,
        ),
        (
            json!({"label":"agent","ttlHours":721}),
            StatusCode::BAD_REQUEST,
        ),
        (json!({"label":"  "}), StatusCode::BAD_REQUEST),
        (
            json!({"label":"agent", "userId":fixture.user(false)}),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
    ] {
        assert_eq!(
            fixture
                .request(
                    "POST",
                    "/identity/cli-tokens",
                    Some(fixture.token(true)),
                    Some(body)
                )
                .await
                .0,
            expected
        );
    }
    assert_eq!(
        fixture
            .app
            .store
            .lock()
            .unwrap()
            .db
            .query_row("SELECT count(*) FROM sessions", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        2
    );
    let (_, minted) = fixture
        .request(
            "POST",
            "/identity/cli-tokens",
            Some(fixture.token(true)),
            Some(json!({"label":"logout test","ttlHours":720})),
        )
        .await;
    let token = minted["token"].as_str().unwrap();
    let response = crate::routes::router(fixture.app.clone(), &fixture.root)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logout")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        fixture
            .app
            .store
            .lock()
            .unwrap()
            .db
            .query_row("SELECT count(*) FROM identity_cli_tokens", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
    let (_, expired) = fixture
        .request(
            "POST",
            "/identity/cli-tokens",
            Some(fixture.token(true)),
            Some(json!({"label":"expiry"})),
        )
        .await;
    let token = expired["token"].as_str().unwrap();
    let store = fixture.app.store.lock().unwrap();
    store
        .db
        .execute(
            "UPDATE sessions SET expires=? WHERE hash=?",
            params![store::now() - 1, store::digest(token.as_bytes())],
        )
        .unwrap();
    assert!(store.authenticate(token).is_err());
}

#[tokio::test]
async fn sqlite_backup_preserves_cli_metadata_and_hash_without_plaintext_token() {
    let fixture = Fixture::new();
    let (_, minted) = fixture
        .request(
            "POST",
            "/identity/cli-tokens",
            Some(fixture.token(true)),
            Some(json!({"label":"backup agent","ttlHours":24})),
        )
        .await;
    let token = minted["token"].as_str().unwrap();
    let backup = fixture.root.join("portable-backup.db");
    crate::backup_database(&fixture.app.store.lock().unwrap().db, &backup).unwrap();
    let bytes = std::fs::read(&backup).unwrap();
    assert!(!bytes
        .windows(token.len())
        .any(|part| part == token.as_bytes()));
    let restored = Store::open(&backup).unwrap();
    assert_eq!(restored.authenticate(token).unwrap(), fixture.user(true));
    assert_eq!(
        restored
            .db
            .query_row(
                "SELECT label FROM identity_cli_tokens WHERE id=?",
                [minted["entry"]["id"].as_str().unwrap()],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
        "backup agent"
    );
}

#[test]
fn sdk_rejects_invalid_signature_issuer_audience_nonce_and_expiry() {
    use chrono::{Duration, Utc};
    use openidconnect::core::{
        CoreHmacKey, CoreIdToken, CoreIdTokenClaims, CoreIdTokenVerifier, CoreJsonWebKeySet,
        CoreJwsSigningAlgorithm,
    };
    use openidconnect::{Audience, EmptyAdditionalClaims, StandardClaims, SubjectIdentifier};
    let key = "fixture-client-secret-for-signature-validation";
    let mint = |issuer: &str, audience: &str, nonce: &str, secret: &str, expired: bool| {
        let claims = CoreIdTokenClaims::new(
            IssuerUrl::new(issuer.into()).unwrap(),
            vec![Audience::new(audience.into())],
            Utc::now() + Duration::seconds(if expired { -60 } else { 120 }),
            Utc::now() - Duration::seconds(120),
            StandardClaims::new(SubjectIdentifier::new("subject-1".into())),
            EmptyAdditionalClaims {},
        )
        .set_nonce(Some(Nonce::new(nonce.into())));
        CoreIdToken::new(
            claims,
            &CoreHmacKey::new(secret),
            CoreJwsSigningAlgorithm::HmacSha256,
            None,
            None,
        )
        .unwrap()
    };
    let verifier = CoreIdTokenVerifier::new_confidential_client(
        ClientId::new("workanything".into()),
        ClientSecret::new(key.into()),
        IssuerUrl::new("https://issuer.example".into()).unwrap(),
        CoreJsonWebKeySet::new(vec![]),
    )
    .set_allowed_algs(vec![CoreJwsSigningAlgorithm::HmacSha256]);
    let expected = Nonce::new("bound-nonce".into());
    assert!(mint(
        "https://issuer.example",
        "workanything",
        "bound-nonce",
        key,
        false
    )
    .claims(&verifier, &expected)
    .is_ok());
    for invalid in [
        mint(
            "https://issuer.example",
            "workanything",
            "bound-nonce",
            "different-signing-secret",
            false,
        ),
        mint(
            "https://other.example",
            "workanything",
            "bound-nonce",
            key,
            false,
        ),
        mint(
            "https://issuer.example",
            "other-client",
            "bound-nonce",
            key,
            false,
        ),
        mint(
            "https://issuer.example",
            "workanything",
            "different-nonce",
            key,
            false,
        ),
        mint(
            "https://issuer.example",
            "workanything",
            "bound-nonce",
            key,
            true,
        ),
    ] {
        assert!(invalid.claims(&verifier, &expected).is_err());
    }
}

#[tokio::test]
async fn native_cancel_is_origin_and_browser_scoped_and_preserves_sessions() {
    let fixture = Fixture::new();
    let browser = random();
    let other = random();
    {
        let store = fixture.app.store.lock().unwrap();
        for value in [&browser, &other] {
            store
                .db
                .execute(
                    "INSERT INTO identity_flows VALUES(?,?,?,?,?,NULL,NULL,NULL)",
                    params![
                        random(),
                        store::digest(value.as_bytes()),
                        "nonce",
                        "verifier",
                        store::now() + 60
                    ],
                )
                .unwrap();
            store
                .db
                .execute(
                    "INSERT INTO identity_completions VALUES(?,?,?,?)",
                    params![
                        random(),
                        store::digest(value.as_bytes()),
                        fixture.user(true),
                        store::now() + 60
                    ],
                )
                .unwrap();
        }
    }
    let mut headers = HeaderMap::new();
    headers.insert(
        header::COOKIE,
        HeaderValue::from_str(&format!("wa_oidc_browser={browser}")).unwrap(),
    );
    headers.insert(
        header::ORIGIN,
        HeaderValue::from_static("https://wrong.invalid"),
    );
    assert_eq!(
        cancel(State(fixture.app.clone()), headers.clone())
            .await
            .err()
            .unwrap()
            .status,
        StatusCode::FORBIDDEN
    );
    headers.insert(
        header::ORIGIN,
        HeaderValue::from_static("http://127.0.0.1:4780"),
    );
    let response = cancel(State(fixture.app.clone()), headers.clone())
        .await
        .unwrap();
    assert_eq!(
        response.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    assert_eq!(
        response
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .count(),
        2
    );
    {
        let store = fixture.app.store.lock().unwrap();
        for table in ["identity_flows", "identity_completions"] {
            assert_eq!(
                store
                    .db
                    .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                        .get::<_, u32>(0))
                    .unwrap(),
                1
            );
            assert_eq!(
                store
                    .db
                    .query_row(&format!("SELECT browser_hash FROM {table}"), [], |r| r
                        .get::<_, String>(
                        0
                    ))
                    .unwrap(),
                store::digest(other.as_bytes())
            );
        }
        assert!(store.authenticate(fixture.token(true)).is_ok());
    }
    assert!(cancel(State(fixture.app.clone()), headers).await.is_ok());
}
