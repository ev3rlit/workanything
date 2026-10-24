use crate::{DbError, Result};
use serde::{Deserialize, Serialize};
use sqlx::{mysql::MySqlConnectOptions, postgres::PgConnectOptions, ConnectOptions};
use std::{fmt, path::PathBuf, str::FromStr};
use zeroize::Zeroize;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Sqlite,
    Mysql,
    Postgres,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TlsMode {
    Disabled,
    Required,
    VerifyCa,
    #[default]
    VerifyFull,
}

/// Device-private input. Deliberately not Serialize: never write to documents/logs.
/// Secrets live in memory until disconnect, account/device change, or app exit.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConnectionConfig {
    pub engine: Engine,
    pub dsn: Option<String>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub sqlite_path: Option<PathBuf>,
    #[serde(default)]
    pub tls: TlsMode,
    pub tls_ca: Option<PathBuf>,
    #[serde(default = "connect_timeout")]
    pub connect_timeout_ms: u64,
}

fn connect_timeout() -> u64 {
    5000
}

impl fmt::Debug for ConnectionConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectionConfig")
            .field("engine", &self.engine)
            .field("tls", &self.tls)
            .field("private_connection", &"[redacted]")
            .finish()
    }
}

impl Drop for ConnectionConfig {
    fn drop(&mut self) {
        if let Some(secret) = self.password.as_mut() {
            secret.zeroize();
        }
        if let Some(secret) = self.dsn.as_mut() {
            secret.zeroize();
        }
    }
}

impl ConnectionConfig {
    pub fn sqlite(path: impl Into<PathBuf>) -> Self {
        Self {
            engine: Engine::Sqlite,
            dsn: None,
            host: None,
            port: None,
            database: None,
            username: None,
            password: None,
            sqlite_path: Some(path.into()),
            tls: TlsMode::Disabled,
            tls_ca: None,
            connect_timeout_ms: connect_timeout(),
        }
    }

    pub fn remote(engine: Engine, dsn: String) -> Self {
        let mut value = Self::sqlite(PathBuf::new());
        value.engine = engine;
        value.dsn = Some(dsn);
        value.sqlite_path = None;
        value.tls = TlsMode::VerifyFull;
        value
    }

    pub(crate) fn validate(&self) -> Result<()> {
        if !(1..=30000).contains(&self.connect_timeout_ms) {
            return Err(DbError::InvalidInput);
        }
        if self.port == Some(0)
            || [&self.host, &self.username, &self.database]
                .iter()
                .any(|value| {
                    value
                        .as_ref()
                        .is_some_and(|v| v.is_empty() || v.len() > 255 || v.contains('\0'))
                })
            || self
                .password
                .as_ref()
                .is_some_and(|v| v.len() > 8192 || v.contains('\0'))
        {
            return Err(DbError::InvalidInput);
        }
        if self.engine == Engine::Sqlite {
            if self.dsn.is_some() || self.sqlite_path.as_ref().is_none_or(|p| !p.is_file()) {
                return Err(DbError::InvalidInput);
            }
            return Ok(());
        }
        if let Some(dsn) = &self.dsn {
            if dsn.len() > 8192 {
                return Err(DbError::InvalidInput);
            }
            let parsed = url::Url::parse(dsn).map_err(|_| DbError::InvalidInput)?;
            let scheme_ok = match self.engine {
                Engine::Mysql => parsed.scheme() == "mysql",
                Engine::Postgres => ["postgres", "postgresql"].contains(&parsed.scheme()),
                Engine::Sqlite => false,
            };
            // Reject startup `options`, sockets, arbitrary session settings, and
            // implicit DSN TLS overrides. TLS has explicit UI fields instead.
            if !scheme_ok || parsed.query().is_some() || parsed.fragment().is_some() {
                return Err(DbError::InvalidInput);
            }
        } else if self
            .host
            .as_ref()
            .is_none_or(|v| v.is_empty() || v.len() > 255)
            || self
                .username
                .as_ref()
                .is_none_or(|v| v.is_empty() || v.len() > 255)
        {
            return Err(DbError::InvalidInput);
        }
        Ok(())
    }

    pub(crate) fn pg_options(&self) -> Result<PgConnectOptions> {
        use sqlx::postgres::PgSslMode;
        let mut options = if let Some(dsn) = &self.dsn {
            PgConnectOptions::from_str(dsn).map_err(|_| DbError::InvalidInput)?
        } else {
            PgConnectOptions::new()
                .host(self.host.as_deref().ok_or(DbError::InvalidInput)?)
                .port(self.port.unwrap_or(5432))
                .username(self.username.as_deref().ok_or(DbError::InvalidInput)?)
        };
        if let Some(database) = &self.database {
            options = options.database(database);
        }
        if let Some(host) = &self.host {
            options = options.host(host);
        }
        if let Some(port) = self.port {
            options = options.port(port);
        }
        if let Some(username) = &self.username {
            options = options.username(username);
        }
        if let Some(password) = &self.password {
            options = options.password(password);
        }
        options = options.ssl_mode(match self.tls {
            TlsMode::Disabled => PgSslMode::Disable,
            TlsMode::Required => PgSslMode::Require,
            TlsMode::VerifyCa => PgSslMode::VerifyCa,
            TlsMode::VerifyFull => PgSslMode::VerifyFull,
        });
        if let Some(ca) = &self.tls_ca {
            options = options.ssl_root_cert(ca);
        }
        Ok(options
            .application_name("workanything-device-db")
            .disable_statement_logging())
    }

    pub(crate) fn mysql_options(&self) -> Result<MySqlConnectOptions> {
        use sqlx::mysql::MySqlSslMode;
        let mut options = if let Some(dsn) = &self.dsn {
            MySqlConnectOptions::from_str(dsn).map_err(|_| DbError::InvalidInput)?
        } else {
            MySqlConnectOptions::new()
                .host(self.host.as_deref().ok_or(DbError::InvalidInput)?)
                .port(self.port.unwrap_or(3306))
                .username(self.username.as_deref().ok_or(DbError::InvalidInput)?)
        };
        if let Some(database) = &self.database {
            options = options.database(database);
        }
        if let Some(host) = &self.host {
            options = options.host(host);
        }
        if let Some(port) = self.port {
            options = options.port(port);
        }
        if let Some(username) = &self.username {
            options = options.username(username);
        }
        if let Some(password) = &self.password {
            options = options.password(password);
        }
        options = options.ssl_mode(match self.tls {
            TlsMode::Disabled => MySqlSslMode::Disabled,
            TlsMode::Required => MySqlSslMode::Required,
            TlsMode::VerifyCa => MySqlSslMode::VerifyCa,
            TlsMode::VerifyFull => MySqlSslMode::VerifyIdentity,
        });
        if let Some(ca) = &self.tls_ca {
            options = options.ssl_ca(ca);
        }
        Ok(options.disable_statement_logging())
    }
}
