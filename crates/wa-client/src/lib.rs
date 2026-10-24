//! Native, UI-independent client for the existing WorkAnything Yjs v1 protocol.
//! Local edits are validated with `wa-core`, saved before transmission, and applied
//! with a user-only undo origin. The server remains the permission/storage authority.
mod api;
mod async_cache;
mod cache;
mod recovery;
mod session;
#[cfg(test)]
mod tests;
mod transport;

pub use api::{ApiClient, Auth, User};
pub use recovery::{RecoveryReader, RecoverySnapshot, RecoverySummary};
pub use session::{
    text_edit_operations, Connection, DocumentSession, RemoteTextSelection, SessionStatus,
};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Message(String),
    #[error("{code}: {message}")]
    Api {
        code: String,
        message: String,
        status: u16,
    },
    #[error("기기 저장 오류: {0}")]
    Storage(#[from] std::io::Error),
    #[error("문서 데이터 오류: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Core(#[from] wa_core::Error),
}
pub type Result<T> = std::result::Result<T, Error>;
