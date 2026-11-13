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
pub fn run(
    options: &Options,
    timeout: u64,
    project_file: Option<&std::path::Path>,
) -> Result<Value> {
    let (server, _owner) = if project_file.is_some()
        || matches!(
            options.action.as_str(),
            "createProjectFile" | "openProjectFile" | "listProjectFiles"
        ) {
        ensure_file_owner(&options.data_dir, &options.secret_file)?
    } else {
        (crate::owner::resolve(&options.data_dir)?.0, None)
    };
    let token = read_token(&options.secret_file)?;
    let mut payload = if let Some(path) = &options.input {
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
    let mut api = Api::new(&server, Some(token), timeout)?;
    if let Some(file) = project_file {
        api = api.with_project_file(file)?;
    }
    if let Some(session) = api.project_session() {
        if payload.is_null() {
            payload = json!({});
        }
        payload["projectSession"] = json!(session);
    }
    api.request(
        Method::POST,
        &["api", "personal"],
        Some(&json!({"action":options.action,"payload":payload})),
        true,
    )
}
pub(crate) struct HeadlessOwner(std::process::Child);
impl Drop for HeadlessOwner {
    fn drop(&mut self) {
        self.0.stdin.take();
        for _ in 0..40 {
            if self.0.try_wait().ok().flatten().is_some() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
/// Only an explicit local-file request may start the installed sibling owner.
/// It uses the caller's selected private capability, never team credentials.
pub(crate) fn ensure_file_owner(
    directory: &std::path::Path,
    secret: &std::path::Path,
) -> Result<(String, Option<HeadlessOwner>)> {
    match crate::owner::resolve(directory) {
        Ok((endpoint, _)) => return Ok((endpoint, None)),
        Err(failure) if failure.code == "OWNER_NOT_RUNNING" => {}
        Err(failure) => return Err(failure),
    }
    read_token(secret)?;
    let executable =
        std::env::current_exe().map_err(|_| Failure::local("CLI 위치를 확인하지 못했습니다"))?;
    let binary = executable.with_file_name(if cfg!(windows) {
        "wa-server.exe"
    } else {
        "wa-server"
    });
    let child = std::process::Command::new(binary)
        .args(["--bind", "127.0.0.1:0", "--exit-on-stdin-close"])
        .arg("--data-dir")
        .arg(directory)
        .arg("--personal-secret-file")
        .arg(secret)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| {
            Failure::local(
                "로컬 파일 owner를 시작하지 못했습니다. wa-server를 CLI와 같은 폴더에 설치하세요",
            )
        })?;
    let mut child = HeadlessOwner(child);
    for _ in 0..80 {
        if let Ok((endpoint, _)) = crate::owner::resolve(directory) {
            return Ok((endpoint, Some(child)));
        }
        if child
            .0
            .try_wait()
            .map_err(|_| Failure::local("owner 상태 확인 실패"))?
            .is_some()
        {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Err(Failure::local(
        "프로젝트 owner가 준비되지 않았습니다. 기존 프로세스와 권한을 확인하세요",
    ))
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
