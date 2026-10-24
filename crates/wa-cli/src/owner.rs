use crate::api::{Api, Failure, Result};
use clap::Subcommand;
use fs2::FileExt;
use reqwest::{Method, Url};
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::Read,
    path::{Path, PathBuf},
};
#[derive(Subcommand)]
pub enum OwnerAction {
    /// 장치 데이터 폴더의 실제 잠금과 준비된 HTTP instance를 함께 확인합니다. DB를 열지 않습니다.
    Status {
        #[arg(long)]
        data_dir: PathBuf,
    },
}
fn unavailable(code: &str, message: &str) -> Failure {
    Failure {
        code: code.into(),
        message: message.into(),
        exit: 5,
        details: Some(
            json!({"offlineWrites":false,"databaseOpenedByCLI":false,"automaticStart":false}),
        ),
    }
}
fn read_record(directory: &Path) -> Result<Value> {
    let path = directory.join("owner.json");
    let metadata=fs::symlink_metadata(&path).map_err(|_|unavailable("OWNER_UNDISCOVERABLE","저장 owner가 잠겨 있지만 준비된 endpoint 기록이 없습니다. 데스크톱/서버 시작 상태를 확인하세요"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 16384 {
        return Err(Failure::local(
            "owner 기록은 16KiB 이하 일반 파일이어야 합니다",
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(Failure::local("owner 기록은 0600 권한이어야 합니다"));
        }
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(16385).read_to_end(&mut bytes))
        .map_err(|_| Failure::local("owner 기록 읽기 실패"))?;
    serde_json::from_slice(&bytes).map_err(|_| Failure::local("owner 기록 JSON 형식 오류"))
}
pub fn resolve(directory: &Path) -> Result<(String, Value)> {
    let root=directory.canonicalize().map_err(|_|unavailable("OWNER_NOT_RUNNING","로컬 저장 owner를 찾지 못했습니다. 데스크톱 또는 명시한 데이터 폴더의 서버를 시작하세요"))?;
    let lock_path = root.join("owner.lock");
    let metadata = fs::symlink_metadata(&lock_path).map_err(|_| {
        unavailable(
            "OWNER_NOT_RUNNING",
            "로컬 저장 owner 잠금이 없습니다. 닫힌 문서를 CLI가 직접 쓰지 않습니다",
        )
    })?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(Failure::local("owner 잠금은 일반 파일이어야 합니다"));
    }
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .open(lock_path)
        .map_err(|_| Failure::local("owner 잠금을 검사할 수 없습니다"))?;
    match lock.try_lock_exclusive(){Ok(())=>return Err(unavailable("OWNER_NOT_RUNNING","저장 owner가 실행 중이지 않습니다. 오래된 endpoint 기록을 사용하거나 직접 DB에 쓰지 않습니다")),Err(error) if error.raw_os_error()==fs2::lock_contended_error().raw_os_error()=>{},Err(_)=>return Err(Failure::local("이 파일시스템의 owner 잠금 상태를 확인하지 못했습니다"))}
    let record = read_record(&root)?;
    if record["schemaVersion"] != 1
        || record["instanceId"]
            .as_str()
            .and_then(|s| uuid::Uuid::parse_str(s).ok())
            .is_none()
    {
        return Err(Failure::local("지원하는 owner 기록 schema가 아닙니다"));
    }
    let endpoint = record["endpoint"].as_str().ok_or_else(|| {
        unavailable(
            "OWNER_ENDPOINT_UNSUPPORTED",
            "서버가 로컬 loopback endpoint를 제공하지 않습니다. 운영자 URL을 --server로 명시하세요",
        )
    })?;
    let url = Url::parse(endpoint).map_err(|_| Failure::local("owner endpoint URL 형식 오류"))?;
    let loopback = url
        .host_str()
        .and_then(|s| s.trim_matches(['[', ']']).parse::<std::net::IpAddr>().ok())
        .is_some_and(|ip| ip.is_loopback());
    if url.scheme() != "http"
        || !loopback
        || url.port().is_none()
        || !matches!(url.path(), "" | "/")
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(Failure::local(
            "owner discovery는 자격증명 없는 숫자 loopback HTTP endpoint만 허용합니다",
        ));
    }
    let api = Api::new(endpoint, None, 3)?;
    let live=api.request(Method::GET,&["api","owner"],None,false).map_err(|_|unavailable("OWNER_UNREACHABLE","잠긴 저장 owner의 endpoint에 연결하지 못했습니다. 계정 없이 DB를 열거나 다른 서버로 전환하지 않습니다"))?;
    if live["instanceId"] != record["instanceId"]
        || live["writerExclusive"] != true
        || live["lockScope"] != "data-directory"
    {
        return Err(Failure {
            code: "OWNER_INSTANCE_MISMATCH".into(),
            message:
                "준비된 owner instance와 endpoint 응답이 다릅니다. 인증정보를 전달하지 않았습니다"
                    .into(),
            exit: 4,
            details: None,
        });
    }
    Ok((
        api.server.clone(),
        json!({"running":true,"endpoint":api.server,"instanceId":record["instanceId"],"mode":record["mode"],"lockHeld":true,"lockScope":"data-directory","closedDocumentsOwned":true,"databaseOpenedByCLI":false,"authentication":"existing-bearer+project-acl","owner":live}),
    ))
}
pub fn run(action: OwnerAction) -> Result<Value> {
    match action {
        OwnerAction::Status { data_dir } => resolve(&data_dir).map(|(_, value)| value),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_owner_record_is_never_used_without_live_lock() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("owner.lock"), "").unwrap();
        fs::write(root.path().join("owner.json"), "private stale").unwrap();
        let error = resolve(root.path()).unwrap_err();
        assert_eq!(error.code, "OWNER_NOT_RUNNING");
        assert!(!error.message.contains("private stale"));
    }
    #[cfg(unix)]
    #[test]
    fn symlink_lock_is_not_followed() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("real");
        fs::write(&path, "").unwrap();
        symlink(&path, root.path().join("owner.lock")).unwrap();
        assert_eq!(resolve(root.path()).unwrap_err().code, "LOCAL_IO_FAILED");
    }
}
