//! Optional S3 delivery with a canonical SQLite copy for portable backups and snapshots.
use crate::*;
use object_store::{
    aws::AmazonS3Builder, path::Path as ObjectPath, ClientOptions, ObjectStore, ObjectStoreExt,
    RetryConfig,
};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "backend", rename_all = "lowercase", deny_unknown_fields)]
pub enum Configuration {
    Sqlite,
    S3(S3Configuration),
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct S3Configuration {
    endpoint: String,
    region: String,
    bucket: String,
    prefix: String,
    access_key_id: String,
    secret_access_key: String,
    allow_http: bool,
}
fn configuration_error() -> ApiError {
    ApiError::bad(
        "ASSET_CONFIGURATION",
        "첨부 저장 설정의 backend·endpoint·bucket·region·key·prefix·HTTP 허용을 확인하세요",
    )
}
pub fn configuration(db: &Connection) -> ApiResult<Option<Configuration>> {
    let exists:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='server_private_config')",[],|row|row.get(0))?;
    if !exists {
        return Ok(None);
    }
    let value: Option<String> = db
        .query_row(
            "SELECT value FROM server_private_config WHERE key='asset-storage'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    value
        .map(|raw| {
            let config: Configuration =
                serde_json::from_str(&raw).map_err(|_| configuration_error())?;
            config.validate()?;
            Ok(config)
        })
        .transpose()
}
impl Configuration {
    fn validate(&self) -> ApiResult<()> {
        let Self::S3(config) = self else {
            return Ok(());
        };
        let url = reqwest::Url::parse(&config.endpoint).map_err(|_| configuration_error())?;
        if !matches!(url.scheme(), "http" | "https")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || (url.scheme() == "http" && !config.allow_http)
            || !(3..=63).contains(&config.bucket.len())
            || !config.bucket.bytes().all(|value| {
                value.is_ascii_lowercase() || value.is_ascii_digit() || b".-".contains(&value)
            })
            || config.region.is_empty()
            || config.region.len() > 64
            || !config
                .region
                .bytes()
                .all(|value| value.is_ascii_alphanumeric() || b"-_".contains(&value))
            || config.access_key_id.is_empty()
            || config.secret_access_key.is_empty()
            || config.access_key_id.len() > 512
            || config.secret_access_key.len() > 4096
            || config.prefix.is_empty()
            || config.prefix.len() > 128
            || !config.prefix.split('/').all(|part| {
                !part.is_empty()
                    && part != "."
                    && part != ".."
                    && part
                        .bytes()
                        .all(|value| value.is_ascii_alphanumeric() || b"._-".contains(&value))
            })
        {
            return Err(configuration_error());
        }
        Ok(())
    }
    fn configured(previous: Option<Self>, env: impl Fn(&str) -> Option<String>) -> ApiResult<Self> {
        let mode = env("WA_ASSET_STORAGE").unwrap_or_else(|| {
            if matches!(previous, Some(Self::S3(_))) {
                "s3".into()
            } else {
                "sqlite".into()
            }
        });
        if mode == "sqlite" {
            return Ok(Self::Sqlite);
        }
        if mode != "s3" {
            return Err(configuration_error());
        }
        let mut config = match previous {
            Some(Self::S3(config)) => config,
            _ => S3Configuration {
                endpoint: String::new(),
                region: "us-east-1".into(),
                bucket: String::new(),
                prefix: "workanything".into(),
                access_key_id: String::new(),
                secret_access_key: String::new(),
                allow_http: false,
            },
        };
        for (name, target) in [
            ("WA_S3_ENDPOINT", &mut config.endpoint),
            ("WA_S3_REGION", &mut config.region),
            ("WA_S3_BUCKET", &mut config.bucket),
            ("WA_S3_PREFIX", &mut config.prefix),
            ("WA_S3_ACCESS_KEY_ID", &mut config.access_key_id),
            ("WA_S3_SECRET_ACCESS_KEY", &mut config.secret_access_key),
        ] {
            if let Some(value) = env(name) {
                *target = value;
            }
        }
        if let Some(value) = env("WA_S3_ALLOW_HTTP") {
            config.allow_http = match value.as_str() {
                "true" | "1" => true,
                "false" | "0" => false,
                _ => return Err(configuration_error()),
            };
        }
        let result = Self::S3(config);
        result.validate()?;
        Ok(result)
    }
}

pub struct Storage {
    config: Configuration,
    remote: Option<Arc<dyn ObjectStore>>,
}
impl Storage {
    pub fn sqlite() -> Arc<Self> {
        Arc::new(Self {
            config: Configuration::Sqlite,
            remote: None,
        })
    }
    pub fn from_env(db: &Connection) -> ApiResult<Arc<Self>> {
        Self::new(Configuration::configured(configuration(db)?, |key| {
            std::env::var(key).ok()
        })?)
    }
    fn new(config: Configuration) -> ApiResult<Arc<Self>> {
        config.validate()?;
        if matches!(config, Configuration::Sqlite) {
            return Ok(Self::sqlite());
        }
        let remote = match &config {
            Configuration::Sqlite => None,
            Configuration::S3(settings) => {
                let _ = rustls::crypto::ring::default_provider().install_default();
                let store = AmazonS3Builder::new()
                    .with_endpoint(&settings.endpoint)
                    .with_region(&settings.region)
                    .with_bucket_name(&settings.bucket)
                    .with_access_key_id(&settings.access_key_id)
                    .with_secret_access_key(&settings.secret_access_key)
                    .with_virtual_hosted_style_request(false)
                    .with_client_options(
                        ClientOptions::default()
                            .with_allow_http(settings.allow_http)
                            .with_connect_timeout(Duration::from_secs(2))
                            .with_timeout(Duration::from_secs(5)),
                    )
                    .with_retry(RetryConfig {
                        max_retries: 1,
                        retry_timeout: Duration::from_secs(5),
                        ..Default::default()
                    })
                    .build()
                    .map_err(|_| configuration_error())?;
                Some(Arc::new(store) as Arc<dyn ObjectStore>)
            }
        };
        Ok(Arc::new(Self { config, remote }))
    }
    pub fn persist(&self, db: &Connection) -> ApiResult<()> {
        db.execute("INSERT INTO server_private_config VALUES('asset-storage',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[serde_json::to_string(&self.config).map_err(|_|configuration_error())?])?;
        Ok(())
    }
    pub fn name(&self) -> &'static str {
        if self.remote.is_some() {
            "s3-hybrid"
        } else {
            "sqlite"
        }
    }
    fn key(&self, project: &str, id: &str, bytes: &[u8]) -> ObjectPath {
        let prefix = match &self.config {
            Configuration::S3(value) => value.prefix.as_str(),
            _ => "workanything",
        };
        ObjectPath::from(format!("{prefix}/{project}/{id}/{}", store::digest(bytes)))
    }
    pub async fn put(&self, project: &str, id: &str, bytes: &[u8]) -> ApiResult<()> {
        let Some(remote) = &self.remote else {
            return Ok(());
        };
        let result = tokio::time::timeout(
            Duration::from_secs(8),
            remote.put(&self.key(project, id, bytes), bytes.to_vec().into()),
        )
        .await;
        if !matches!(result, Ok(Ok(_))) {
            let reason = match &result {
                Err(_) => "timeout",
                Ok(Err(error)) => failure_reason(error),
                _ => "unknown",
            };
            tracing::error!(
                operation = "put",
                reason,
                "Configured asset storage request failed"
            );
            metrics::get().storage_errors.inc();
            metrics::get()
                .asset_storage
                .with_label_values(&["put", "error"])
                .inc();
            return Err(ApiError {
                status: StatusCode::SERVICE_UNAVAILABLE,
                code: "ASSET_STORAGE_UNAVAILABLE".into(),
                message:
                    "선택한 첨부 저장소에 저장하지 못했습니다. 운영 설정을 확인하고 다시 시도하세요"
                        .into(),
            });
        }
        metrics::get()
            .asset_storage
            .with_label_values(&["put", "s3"])
            .inc();
        Ok(())
    }
    pub async fn remove_uncommitted(&self, project: &str, id: &str, bytes: &[u8]) {
        if let Some(remote) = &self.remote {
            let _ = tokio::time::timeout(
                Duration::from_secs(8),
                remote.delete(&self.key(project, id, bytes)),
            )
            .await;
        }
    }
    pub async fn read(
        &self,
        project: &str,
        id: &str,
        canonical: Vec<u8>,
    ) -> (Vec<u8>, &'static str) {
        let Some(remote) = &self.remote else {
            return (canonical, "sqlite");
        };
        let key = self.key(project, id, &canonical);
        let fetch = || async {
            let result = remote.get(&key).await?;
            if result.meta.size != canonical.len() as u64 {
                return Ok::<_, object_store::Error>(None);
            }
            result.bytes().await.map(Some)
        };
        match tokio::time::timeout(Duration::from_secs(8), fetch()).await {
            Ok(Ok(Some(bytes))) if store::digest(&bytes) == store::digest(&canonical) => {
                metrics::get()
                    .asset_storage
                    .with_label_values(&["get", "s3"])
                    .inc();
                (bytes.to_vec(), "s3")
            }
            Ok(Err(object_store::Error::NotFound { .. })) => {
                // Older SQLite attachments and restored archives can lazily repopulate
                // a new operator bucket without losing the canonical archive copy.
                if self.put(project, id, &canonical).await.is_ok() {
                    if let Ok(Ok(Some(bytes))) =
                        tokio::time::timeout(Duration::from_secs(8), fetch()).await
                    {
                        if store::digest(&bytes) == store::digest(&canonical) {
                            metrics::get()
                                .asset_storage
                                .with_label_values(&["get", "s3-backfill"])
                                .inc();
                            return (bytes.to_vec(), "s3");
                        }
                    }
                }
                self.fallback(canonical, "missing")
            }
            Ok(Ok(_)) => self.fallback(canonical, "integrity"),
            _ => self.fallback(canonical, "unavailable"),
        }
    }
    fn fallback(&self, bytes: Vec<u8>, reason: &'static str) -> (Vec<u8>, &'static str) {
        metrics::get().storage_errors.inc();
        metrics::get()
            .asset_storage
            .with_label_values(&["get", reason])
            .inc();
        (bytes, "sqlite-fallback")
    }
}

fn failure_reason(error: &object_store::Error) -> &'static str {
    // Only fixed categories leave this function. SDK Display can contain URLs,
    // signed request details or provider response bodies, so never log it.
    let detail = error.to_string();
    for code in [
        "SignatureDoesNotMatch",
        "InvalidAccessKeyId",
        "InvalidToken",
        "AccessDenied",
        "NoSuchBucket",
        "InvalidRequest",
        "NotImplemented",
    ] {
        if detail.contains(code) {
            return code;
        }
    }
    match error {
        object_store::Error::PermissionDenied { .. } => "permission-denied",
        object_store::Error::Unauthenticated { .. } => "unauthenticated",
        object_store::Error::NotFound { .. } => "not-found",
        _ => "transport-or-provider-error",
    }
}

#[cfg(test)]
#[path = "assets_tests.rs"]
mod tests;
