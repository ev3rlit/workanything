//! Private stdin lease for the preserved Electron client. Execution and relay
//! stay in wa-device; the JavaScript host never implements a second runtime.
use crate::api::{Failure, Result};
use clap::Subcommand;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, Read, Write},
    path::PathBuf,
    sync::mpsc,
    time::Duration,
};
#[derive(Subcommand)]
pub enum Action {
    /// stdin의 첫 JSON 줄로 현재 token과 승인 폴더를 받고, EOF에 종료합니다.
    Serve {
        #[arg(long)]
        profile: PathBuf,
    },
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    token: String,
    #[serde(default)]
    workspace_root: Option<PathBuf>,
    #[serde(default)]
    label: String,
}
pub fn run(authority: &str, action: &Action) -> Result<Value> {
    let Action::Serve { profile } = action;
    let mut reader = io::stdin().lock();
    let mut bytes = Vec::new();
    (&mut reader)
        .take(16385)
        .read_until(b'\n', &mut bytes)
        .map_err(|_| Failure::input("기기 시작 입력을 읽을 수 없습니다"))?;
    drop(reader);
    if bytes.len() > 16384 || bytes.last() != Some(&b'\n') {
        return Err(Failure::input("기기 시작은16KiB이하JSON한줄입니다"));
    }
    let input: Input =
        serde_json::from_slice(&bytes).map_err(|_| Failure::input("기기 시작 입력 형식 오류"))?;
    drop(bytes);
    let binary = std::env::current_exe()
        .map_err(|_| Failure::input("CLI 실행 경로를 확인할 수 없습니다"))?
        .with_file_name(if cfg!(windows) {
            "wa-server.exe"
        } else {
            "wa-server"
        });
    let mut service = wa_device::DeviceService::start(wa_device::DeviceConfig {
        authority: authority.into(),
        token: input.token,
        profile_dir: profile.clone(),
        workspace_root: input.workspace_root,
        server_binary: binary,
        label: if input.label.is_empty() {
            "기존 Electron 데스크톱".into()
        } else {
            input.label
        },
    })
    .map_err(|e| Failure::input(e.to_string()))?;
    println!(
        "{}",
        json!({"protocolVersion":1,"requestId":uuid::Uuid::new_v4(),"ok":true,"event":"device-ready","result":{"device":{"descriptorPath":service.descriptor_path(),"deviceId":service.descriptor().device_id,"ownerId":service.descriptor().owner_id,"endpoint":service.descriptor().endpoint,"authority":service.descriptor().authority}}})
    );
    io::stdout()
        .flush()
        .map_err(|_| Failure::input("기기 시작 응답 연결이 끊겼습니다"))?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut input = io::stdin().lock();
        let mut byte = [0];
        let _ = input.read(&mut byte);
        let _ = tx.send(());
    });
    loop {
        if rx.recv_timeout(Duration::from_millis(200)).is_ok() {
            break;
        }
        if !service.is_running() {
            service.shutdown();
            return Err(Failure::input(
                "기기 실행 연결이 종료되었습니다. 다시 명시적으로 연결하세요",
            ));
        }
    }
    service.shutdown();
    Ok(json!({"stopped":true,"runtimeOnly":true}))
}
