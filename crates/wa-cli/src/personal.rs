use crate::api::{Api, Failure, Result};
use clap::Args;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(Args)]
pub struct Options {
    /// 실행 중인 로컬 저장 owner의 데이터 폴더. DB는 열지 않습니다.
    #[arg(long)]
    data_dir: PathBuf,
    /// 앱의 0600 personal-owner.key. 비밀 값 자체를 인자로 전달하지 않습니다.
    #[arg(long)]
    secret_file: PathBuf,
    /// personalAuth, ensurePersonalWorkspace, readDocument, command 등 owner 동작.
    #[arg(long)]
    action: String,
    /// 동작 payload JSON 파일. command는 {id,command:wa-core Command}.
    #[arg(long)]
    input: Option<PathBuf>,
}
pub fn run(options: &Options, timeout: u64) -> Result<Value> {
    let (server, _) = crate::owner::resolve(&options.data_dir)?;
    let token = read_token(&options.secret_file)?;
    let payload = if let Some(path) = &options.input {
        let bytes =
            std::fs::read(path).map_err(|_| Failure::local("개인 저장 요청 파일 읽기 실패"))?;
        if bytes.len() > 40 * 1024 * 1024 {
            return Err(Failure::input("요청 크기 제한 초과"));
        }
        serde_json::from_slice::<Value>(&bytes)
            .map_err(|_| Failure::input("요청 JSON 형식 오류"))?
    } else {
        Value::Null
    };
    Api::new(&server, Some(token), timeout)?.request(
        Method::POST,
        &["api", "personal"],
        Some(&json!({"action":options.action,"payload":payload})),
        true,
    )
}
pub(crate) fn read_token(path: &std::path::Path) -> Result<String> {
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|_| Failure::local("개인 저장 인증 파일을 읽을 수 없습니다"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 1024 {
        return Err(Failure::input("개인 저장 인증 파일 형식을 확인하세요"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(Failure::input("개인 저장 인증 파일은 0600이어야 합니다"));
        }
    }
    let token = std::fs::read_to_string(path)
        .map_err(|_| Failure::local("개인 저장 인증 파일 읽기 실패"))?;
    if token.trim().len() != 64 || !token.trim().bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(Failure::input("개인 저장 인증 파일 형식을 확인하세요"));
    }
    Ok(token.trim().into())
}
