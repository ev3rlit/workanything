use crate::{Error, Result};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Saved {
    pub version: u32,
    pub state: String,
    pub role: String,
    pub revision: String,
    #[serde(default)]
    pub pending: usize,
    #[serde(default)]
    pub commands: Vec<wa_core::Command>,
    #[serde(default)]
    pub server_state: String,
}
pub(crate) struct Cache {
    path: PathBuf,
    _lock: File,
}
impl Cache {
    /// Last-resort private preservation, never an active/shared document. A
    /// rejected live update can be at most one 16MiB delta beyond its last safe
    /// 16MiB state. The ordinary cache remains untouched and readable.
    pub fn save_overflow(&self, bytes: &[u8]) -> Result<PathBuf> {
        if bytes.len() > wa_core::MAX_STATE_BYTES * 2 + 4096 {
            return Err(Error::Message(
                "복구 원문 상한 초과; 기존 저장과 메모리 변경을 보존했습니다".into(),
            ));
        }
        let directory = self.recovery_dir();
        fs::create_dir_all(&directory)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))?;
        }
        let path = directory.join(format!("{:x}.retained.ydoc", Sha256::digest(bytes)));
        if path.exists() {
            use std::io::Read;
            let mut stored = Vec::new();
            File::open(&path)?
                .take((wa_core::MAX_STATE_BYTES * 2 + 4097) as u64)
                .read_to_end(&mut stored)?;
            if stored != bytes {
                return Err(Error::Message(
                    "기존 보존 원문의 해시가 일치하지 않습니다. 파일을 덮어쓰지 않았습니다".into(),
                ));
            }
        }
        if !path.exists() {
            let mut file = tempfile::NamedTempFile::new_in(&directory)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                file.as_file()
                    .set_permissions(fs::Permissions::from_mode(0o600))?;
            }
            file.write_all(bytes)?;
            file.as_file().sync_all()?;
            file.persist_noclobber(&path).map_err(|error| error.error)?;
            #[cfg(unix)]
            File::open(&directory)?.sync_all()?;
        }
        Ok(path)
    }
    pub fn reader(&self) -> Result<Self> {
        Ok(Self {
            path: self.path.clone(),
            _lock: self._lock.try_clone()?,
        })
    }
    pub fn open(
        root: &Path,
        endpoint: &str,
        user: &str,
        canvas: &str,
    ) -> Result<(Self, Option<Saved>)> {
        fs::create_dir_all(root)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(root, fs::Permissions::from_mode(0o700))?;
        }
        let mut hash = Sha256::new();
        for value in [endpoint, user, canvas] {
            hash.update((value.len() as u64).to_le_bytes());
            hash.update(value.as_bytes());
        }
        let key = format!("{:x}", hash.finalize());
        let path = root.join(format!("{key}.json"));
        let mut options = OpenOptions::new();
        options.create(true).read(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let lock = options.open(root.join(format!("{key}.lock")))?;
        lock.try_lock_exclusive().map_err(|_| {
            Error::Message(
                "이 기기 프로필의 문서가 이미 열려 있습니다. 별도 프로필을 사용하세요".into(),
            )
        })?;
        let saved = match fs::read(&path) {
            Ok(bytes) => {
                if bytes.len() > wa_core::MAX_STATE_BYTES * 4 {
                    return Err(Error::Message(
                        "기기 저장 크기 제한 초과; 원본을 보존했습니다".into(),
                    ));
                }
                let saved: Saved = serde_json::from_slice(&bytes).map_err(|_| {
                    Error::Message("기기 저장 파일이 손상되었습니다. 원본을 보존했습니다".into())
                })?;
                if saved.version != 1 {
                    return Err(Error::Message(
                        "지원하지 않는 기기 저장 버전; 원본을 보존했습니다".into(),
                    ));
                }
                Some(saved)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        Ok((Self { path, _lock: lock }, saved))
    }
    /// Atomic replacement, file sync, then directory sync before claiming saved.
    /// This cache contains document CRDT and role hints, never auth/device secrets.
    pub fn save(&self, saved: &Saved) -> Result<()> {
        let parent = self.path.parent().unwrap();
        let mut file = tempfile::NamedTempFile::new_in(parent)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.as_file()
                .set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        file.write_all(&serde_json::to_vec(saved)?)?;
        file.as_file().sync_all()?;
        file.persist(&self.path).map_err(|e| e.error)?;
        #[cfg(unix)]
        File::open(parent)?.sync_all()?;
        Ok(())
    }
    fn recovery_dir(&self) -> PathBuf {
        self.path.with_extension("recovery")
    }
    pub fn save_recovery(
        &self,
        local: &[u8],
        server: &[u8],
        revision: &str,
        reason: &str,
        object_ids: Vec<String>,
    ) -> Result<crate::RecoverySummary> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let mut hash = Sha256::new();
        hash.update(local);
        hash.update(server);
        hash.update(reason.as_bytes());
        let id = format!("{:x}", hash.finalize());
        let directory = self.recovery_dir();
        fs::create_dir_all(&directory)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))?;
        }
        let path = directory.join(format!("{id}.json"));
        if path.exists() {
            return Ok(self.read_recovery(&id)?.summary);
        }
        let summary = crate::RecoverySummary {
            id,
            created_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
                .min(u128::from(u64::MAX)) as u64,
            reason: reason.into(),
            revision: revision.into(),
            object_ids,
        };
        let saved = crate::recovery::SavedRecovery {
            version: 1,
            summary: summary.clone(),
            local: STANDARD.encode(local),
            server: STANDARD.encode(server),
        };
        let mut file = tempfile::NamedTempFile::new_in(&directory)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.as_file()
                .set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        file.write_all(&serde_json::to_vec(&saved)?)?;
        file.as_file().sync_all()?;
        file.persist_noclobber(path).map_err(|error| error.error)?;
        #[cfg(unix)]
        File::open(directory)?.sync_all()?;
        Ok(summary)
    }
    pub fn read_recovery(&self, id: &str) -> Result<crate::recovery::SavedRecovery> {
        if id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(Error::Message("복구 ID 형식 오류".into()));
        }
        use std::io::Read;
        let mut bytes = Vec::new();
        File::open(self.recovery_dir().join(format!("{id}.json")))?
            .take((wa_core::MAX_STATE_BYTES * 4 + 1) as u64)
            .read_to_end(&mut bytes)?;
        if bytes.len() > wa_core::MAX_STATE_BYTES * 4 {
            return Err(Error::Message(
                "복구 파일 크기 제한 초과; 원본을 보존했습니다".into(),
            ));
        }
        let saved: crate::recovery::SavedRecovery = serde_json::from_slice(&bytes)?;
        if saved.summary.id != id || saved.version != 1 {
            return Err(Error::Message(
                "복구 파일 ID·버전 오류; 원본을 보존했습니다".into(),
            ));
        }
        Ok(saved)
    }
    pub fn recovery_summaries(&self) -> Result<Vec<crate::RecoverySummary>> {
        let entries = match fs::read_dir(self.recovery_dir()) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.into()),
        };
        let mut summaries = Vec::new();
        for entry in entries {
            let path = entry?.path();
            if path.extension().is_none_or(|extension| extension != "json") {
                continue;
            }
            if summaries.len() >= 1000 {
                return Err(Error::Message(
                    "복구 기록이1000개를초과했습니다. 원본파일을보존하고관리하세요".into(),
                ));
            }
            if let Some(id) = path.file_stem().and_then(|value| value.to_str()) {
                summaries.push(self.read_recovery(id)?.summary);
            }
        }
        summaries.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(a.id.cmp(&b.id)));
        Ok(summaries)
    }
}
