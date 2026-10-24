//! Process-wide storage ownership, plus a private discovery record. Never a second DB writer.
use axum::{routing::get, Json, Router};
use fs2::FileExt;
use serde_json::{json, Value};
use std::{
    fs::{File, OpenOptions},
    io::Write,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::OnceLock,
};
static PUBLIC: OnceLock<Value> = OnceLock::new();
pub struct Lease {
    _lock: File,
    directory: PathBuf,
    instance: String,
}
impl Lease {
    pub fn acquire(directory: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        let directory = directory.canonicalize()?;
        let path = directory.join("owner.lock");
        if std::fs::symlink_metadata(&path)
            .is_ok_and(|m| m.file_type().is_symlink() || !m.is_file())
        {
            return Err("OWNER_PATH: owner.lock는 일반 파일이어야 합니다".into());
        }
        let mut options = OpenOptions::new();
        options.create(true).truncate(false).read(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let lock = options.open(path)?;
        lock.try_lock_exclusive()
            .map_err(|_| "DOCUMENT_BUSY: 데이터 디렉터리를 다른 서버가 사용 중입니다")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            lock.set_permissions(std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(Self {
            _lock: lock,
            directory,
            instance: uuid::Uuid::new_v4().to_string(),
        })
    }
    pub fn publish(
        &self,
        address: SocketAddr,
        parent_managed: bool,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let endpoint = if address.ip().is_loopback() {
            Some(format!("http://{address}"))
        } else if address.ip().is_unspecified() {
            Some(if address.is_ipv4() {
                format!("http://127.0.0.1:{}", address.port())
            } else {
                format!("http://[::1]:{}", address.port())
            })
        } else {
            None
        };
        let mode = if parent_managed {
            "parent-managed"
        } else {
            "standalone"
        };
        let public = json!({"protocolVersion":1,"instanceId":self.instance,"mode":mode,"storage":"single-server-owner","writerExclusive":true,"lockScope":"data-directory","canvases":"open-and-closed","documentAccess":"bearer+project-acl","cliOfflineWrites":false});
        let value = json!({"schemaVersion":1,"instanceId":self.instance,"endpoint":endpoint,"mode":mode,"pid":std::process::id(),"startedAt":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_secs()});
        let temporary = self.directory.join(format!(".owner-{}.tmp", self.instance));
        let result = (|| {
            let mut options = OpenOptions::new();
            options.create_new(true).write(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&temporary)?;
            file.write_all(serde_json::to_string(&value)?.as_bytes())?;
            file.sync_all()?;
            std::fs::rename(&temporary, self.directory.join("owner.json"))?;
            Ok::<_, Box<dyn std::error::Error>>(())
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(temporary);
        }
        result?;
        PUBLIC.set(public).map_err(|_| "OWNER_ALREADY_PUBLISHED")?;
        Ok(())
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        let path = self.directory.join("owner.json");
        if std::fs::symlink_metadata(&path)
            .is_ok_and(|m| m.is_file() && !m.file_type().is_symlink())
            && std::fs::read(&path)
                .ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                .is_some_and(|v| v["instanceId"] == self.instance)
        {
            let _ = std::fs::remove_file(path);
        }
    }
}
pub fn status() -> Value {
    PUBLIC.get().cloned().unwrap_or_else(||json!({"available":false,"storage":"unverified-process-fixture","writerExclusive":false}))
}
pub fn router() -> Router<crate::App> {
    Router::new().route(
        "/owner",
        get(
            |axum::extract::State(app): axum::extract::State<crate::App>| async move {
                let mut value = status();
                value["websocketConnections"] =
                    json!(app.connections.load(std::sync::atomic::Ordering::SeqCst));
                Json(value)
            },
        ),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn whole_directory_lock_excludes_second_owner_without_opening_sqlite() {
        let path = std::env::temp_dir().join(format!("wa-owner-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&path).unwrap();
        let first = Lease::acquire(&path).unwrap();
        assert!(Lease::acquire(&path).is_err());
        assert!(!path.join("workanything.db").exists());
        drop(first);
        assert!(Lease::acquire(&path).is_ok());
        std::fs::remove_dir_all(path).unwrap();
    }
}
