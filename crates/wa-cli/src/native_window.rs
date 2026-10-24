use crate::{
    api::{Api, Failure, Result},
    browser::{save, Session},
    read_json,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(Subcommand)]
pub enum NativeWindow {
    /// 내 기기의 Rust 창 실행 기능과 플랫폼을 조회합니다.
    Capabilities,
    /// Linux X11 창 ID·PID·제목을 검토하고 내 기기에 명시 등록합니다.
    Register {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        window_id: u32,
        #[arg(long)]
        pid: u32,
        #[arg(long)]
        title: String,
        #[arg(long)]
        label: Option<String>,
        #[arg(long)]
        confirm: bool,
    },
    /// 내 기기에서 명시 등록한 창의 논리 등록 목록.
    Registrations {
        #[arg(long)]
        canvas: String,
    },
    /// 기존 native-window 오브젝트에 개인 세션을 만듭니다. viewer도 자기 창을 연결합니다.
    Create {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        object: String,
        #[arg(long)]
        registration: String,
    },
    List {
        #[arg(long)]
        canvas: String,
    },
    Show {
        #[command(flatten)]
        session: Session,
    },
    /// 세션만 닫습니다. 연결한 외부 앱을 종료하지 않습니다. 관리자 필요.
    Close {
        #[command(flatten)]
        session: Session,
    },
    /// 현재 JPEG frame을 새 0600 파일로 저장합니다. 문서·첨부에 자동 게시하지 않습니다.
    Frame {
        #[command(flatten)]
        session: Session,
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        force: bool,
    },
    /// 현재 창의 PNG를 새 0600 파일로 저장합니다. 문서·첨부에 자동 게시하지 않습니다.
    Snapshot {
        #[command(flatten)]
        session: Session,
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        force: bool,
    },
    /// typed JSON: share/control/click/text/key/scroll/snapshot. --input - 는 stdin.
    /// 예: {"type":"click","x":100,"y":80} 또는 {"type":"share","shared":true}.
    Action {
        #[command(flatten)]
        session: Session,
        #[arg(long)]
        input: PathBuf,
    },
}

fn path<'a>(session: &'a Session, operation: Option<&'a str>) -> Vec<&'a str> {
    let mut path = vec![
        "api",
        "canvases",
        &session.canvas,
        "runtime",
        "native-windows",
        &session.id,
    ];
    if let Some(operation) = operation {
        path.push(operation);
    }
    path
}

pub fn run(api: &Api, action: NativeWindow) -> Result<Value> {
    match action {
        NativeWindow::Register {
            canvas,
            window_id,
            pid,
            title,
            label,
            confirm,
        } => {
            if !confirm {
                return Err(Failure::input(
                    "정확한 창 ID·PID·제목을 검토한 뒤 --confirm으로 등록하세요",
                ));
            }
            api.request(Method::POST,&["api","canvases",&canvas,"runtime","native-windows","registrations"],Some(&json!({"windowId":window_id,"pid":pid,"title":title,"label":label.unwrap_or_else(||title.clone()),"confirmation":"register-exact-window"})),true)
        }
        NativeWindow::Capabilities => api.request(
            Method::GET,
            &["api", "runtime", "native-window"],
            None,
            true,
        ),
        NativeWindow::Registrations { canvas } => api.request(
            Method::GET,
            &[
                "api",
                "canvases",
                &canvas,
                "runtime",
                "native-windows",
                "registrations",
            ],
            None,
            true,
        ),
        NativeWindow::Create {
            canvas,
            object,
            registration,
        } => api.request(
            Method::POST,
            &["api", "canvases", &canvas, "runtime", "native-windows"],
            Some(&json!({"objectId":object,"registrationId":registration})),
            true,
        ),
        NativeWindow::List { canvas } => api.request(
            Method::GET,
            &["api", "canvases", &canvas, "runtime", "native-windows"],
            None,
            true,
        ),
        NativeWindow::Show { session } => {
            api.request(Method::GET, &path(&session, Some("state")), None, true)
        }
        NativeWindow::Close { session } => {
            api.request(Method::DELETE, &path(&session, None), None, true)
        }
        NativeWindow::Action { session, input } => {
            let input = read_json(&input)?;
            if input["type"] == "snapshot" {
                return Err(Failure::input("snapshot은 --output으로 개인 파일을 저장하는 native-window snapshot 명령을 사용하세요"));
            }
            api.request(
                Method::POST,
                &path(&session, Some("actions")),
                Some(&input),
                true,
            )
        }
        NativeWindow::Frame {
            session,
            output,
            force,
        } => {
            let (bytes, headers) = api.binary(&path(&session, Some("frame")), 3 * 1024 * 1024)?;
            if headers
                .get(reqwest::header::CONTENT_TYPE)
                .is_none_or(|value| value != "image/jpeg")
                || !bytes.starts_with(&[0xff, 0xd8, 0xff])
            {
                return Err(Failure::input("host가 JPEG frame을 반환하지 않았습니다"));
            }
            let mut result = save(&output, &bytes, force)?;
            result["mime"] = json!("image/jpeg");
            for (field, header) in [
                ("width", "x-wa-frame-width"),
                ("height", "x-wa-frame-height"),
                ("revision", "x-wa-frame-revision"),
            ] {
                if let Some(value) = headers.get(header).and_then(|value| value.to_str().ok()) {
                    result[field] = json!(value);
                }
            }
            Ok(result)
        }
        NativeWindow::Snapshot {
            session,
            output,
            force,
        } => {
            let mut result = api.request(
                Method::POST,
                &path(&session, Some("actions")),
                Some(&json!({"type":"snapshot"})),
                true,
            )?;
            if result["capture"]["mime"] != "image/png" {
                return Err(Failure::input("host가 PNG snapshot을 반환하지 않았습니다"));
            }
            let bytes = STANDARD
                .decode(
                    result["capture"]["image"]
                        .as_str()
                        .ok_or_else(|| Failure::input("snapshot source 누락"))?,
                )
                .map_err(|_| Failure::input("snapshot base64 형식 오류"))?;
            if bytes.len() > 5 * 1024 * 1024 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                return Err(Failure::input("snapshot PNG 형식·크기 오류"));
            }
            let file = save(&output, &bytes, force)?;
            result["capture"].as_object_mut().unwrap().remove("image");
            result["file"] = file;
            Ok(result)
        }
    }
}
