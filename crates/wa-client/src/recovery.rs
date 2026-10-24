use crate::{Error, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use wa_core::Object;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverySummary {
    pub id: String,
    pub created_at: u64,
    pub reason: String,
    pub revision: String,
    pub object_ids: Vec<String>,
}
pub struct RecoverySnapshot {
    pub summary: RecoverySummary,
    pub local_objects: Vec<Object>,
    pub server_objects: Vec<Object>,
    pub local_state: Vec<u8>,
    pub server_state: Vec<u8>,
}
/// An owned, read-only archive handle for background UI jobs. It retains the
/// same cache lock; it contains no document object or account credential.
pub struct RecoveryReader {
    pub(crate) cache: crate::cache::Cache,
}
impl RecoveryReader {
    pub fn summaries(&self) -> Result<Vec<RecoverySummary>> {
        self.cache.recovery_summaries()
    }
    pub fn snapshot(&self, id: &str) -> Result<RecoverySnapshot> {
        self.cache.read_recovery(id)?.snapshot()
    }
}
#[derive(Serialize, Deserialize)]
pub(crate) struct SavedRecovery {
    pub version: u32,
    pub summary: RecoverySummary,
    pub local: String,
    pub server: String,
}
impl SavedRecovery {
    pub fn snapshot(self) -> Result<RecoverySnapshot> {
        if self.version != 1 {
            return Err(Error::Message(
                "지원하지 않는 복구 원문 버전입니다. 파일을 보존하세요".into(),
            ));
        }
        let local_state = STANDARD
            .decode(self.local)
            .map_err(|_| Error::Message("복구 원문 해독 오류".into()))?;
        let server_state = STANDARD
            .decode(self.server)
            .map_err(|_| Error::Message("복구 서버 원문 해독 오류".into()))?;
        use sha2::{Digest, Sha256};
        let mut hash = Sha256::new();
        hash.update(&local_state);
        hash.update(&server_state);
        hash.update(self.summary.reason.as_bytes());
        if format!("{:x}", hash.finalize()) != self.summary.id {
            return Err(Error::Message(
                "복구 원문 해시가일치하지않습니다. 원본파일을보존했습니다".into(),
            ));
        }
        let local = wa_core::load(&local_state)?;
        wa_core::validate(&local)?;
        let server = wa_core::load(&server_state)?;
        wa_core::validate(&server)?;
        Ok(RecoverySnapshot {
            summary: self.summary,
            local_objects: wa_core::objects(&local)?,
            server_objects: wa_core::objects(&server)?,
            local_state,
            server_state,
        })
    }
}
