use crate::{
    api::{Api, Failure, Result},
    read_json,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use clap::{Args, Subcommand};
use reqwest::Method;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    path::{Path, PathBuf},
};
#[derive(Args)]
pub struct Session {
    pub id: String,
    #[arg(long)]
    pub canvas: String,
}
#[derive(Subcommand)]
pub enum Browser {
    /// 실제 host 연결·sandbox·제한을 조회합니다. 연결 설정은 운영자가 관리합니다.
    Capabilities,
    /// 기존 browser/preview 오브젝트에 개인 실행 세션을 만듭니다. 서버+프로젝트 관리자 필요.
    Create {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        object: String,
        #[arg(long)]
        url: String,
        #[arg(long,default_value="desktop",value_parser=["desktop","tablet","phone"])]
        device: String,
        #[arg(long)]
        width: Option<u32>,
        #[arg(long)]
        height: Option<u32>,
        #[arg(long)]
        zoom: Option<f64>,
        #[arg(long)]
        shared: bool,
        #[arg(long)]
        workspace: Option<String>,
    },
    List {
        #[arg(long)]
        canvas: String,
    },
    Show {
        #[command(flatten)]
        session: Session,
    },
    Close {
        #[command(flatten)]
        session: Session,
    },
    /// 현재 JPEG frame을 새 0600 파일로 저장합니다. 바이너리를 stdout에 출력하지 않습니다.
    Frame {
        #[command(flatten)]
        session: Session,
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        force: bool,
    },
    /// 페이지 또는 마지막으로 선택한 요소를 PNG 파일로 저장합니다. 문서·첨부에 자동 게시하지 않습니다.
    Capture {
        #[command(flatten)]
        session: Session,
        #[arg(long)]
        element: bool,
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        force: bool,
    },
    /// typed RPC JSON. navigate/back/forward/reload/viewport/zoom/tab/scroll/mouse/key/text/pick/source/share/control.
    /// 예: {"type":"scroll","deltaY":300} 또는 {"type":"pick","x":100,"y":100}. --input - 는 stdin.
    Action {
        #[command(flatten)]
        session: Session,
        #[arg(long)]
        input: PathBuf,
    },
    /// 연결한 논리 workspace의 현재 소스 revision/dirty fingerprint를 조회합니다.
    Source {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        workspace: String,
    },
}
fn path<'a>(session: &'a Session, operation: Option<&'a str>) -> Vec<&'a str> {
    let mut path = vec![
        "api",
        "canvases",
        &session.canvas,
        "runtime",
        "browsers",
        &session.id,
    ];
    if let Some(operation) = operation {
        path.push(operation);
    }
    path
}
pub(crate) fn save(output: &Path, bytes: &[u8], force: bool) -> Result<Value> {
    let parent = output
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    if let Ok(meta) = std::fs::symlink_metadata(output) {
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(Failure::local("출력은 일반 파일 경로여야 합니다"));
        }
        if !force {
            return Err(Failure::local(
                "기존 출력 파일은 보존했습니다. 명시적 덮어쓰기는 --force를 사용하세요",
            ));
        }
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|_| Failure::local("개인 출력 파일 생성 실패"))?;
    temp.write_all(bytes)
        .and_then(|()| temp.as_file().sync_all())
        .map_err(|_| Failure::local("출력 파일 저장 실패"))?;
    if force {
        temp.persist(output)
            .map_err(|_| Failure::local("출력 파일 확정 실패"))?;
    } else {
        temp.persist_noclobber(output)
            .map_err(|_| Failure::local("출력 파일이 이미 있거나 확정하지 못했습니다"))?;
    }
    Ok(
        json!({"path":output,"bytes":bytes.len(),"sha256":format!("{:x}",Sha256::digest(bytes)),"localOnly":true}),
    )
}
pub fn run(api: &Api, action: Browser) -> Result<Value> {
    match action{
    Browser::Capabilities=>api.request(Method::GET,&["api","runtime","browser"],None,true),
    Browser::Create{canvas,object,url,device,width,height,zoom,shared,workspace}=>api.request(Method::POST,&["api","canvases",&canvas,"runtime","browsers"],Some(&json!({"objectId":object,"url":url,"device":device,"width":width,"height":height,"zoom":zoom,"shared":shared,"workspaceId":workspace})),true),
    Browser::List{canvas}=>api.request(Method::GET,&["api","canvases",&canvas,"runtime","browsers"],None,true),
    Browser::Show{session}=>api.request(Method::GET,&path(&session,Some("state")),None,true),
    Browser::Close{session}=>api.request(Method::DELETE,&path(&session,None),None,true),
    Browser::Action{session,input}=>api.request(Method::POST,&path(&session,Some("actions")),Some(&read_json(&input)?),true),
    Browser::Source{canvas,workspace}=>api.request(Method::GET,&["api","canvases",&canvas,"runtime","browsers","source",&workspace],None,true),
    Browser::Frame{session,output,force}=>{
        let (bytes,headers)=api.binary(&path(&session,Some("frame")),3*1024*1024)?;
        if headers.get(reqwest::header::CONTENT_TYPE).is_none_or(|v|v!="image/jpeg") || !bytes.starts_with(&[0xff,0xd8,0xff]){return Err(Failure::input("host가 JPEG frame을 반환하지 않았습니다"));}
        let mut result=save(&output,&bytes,force)?;result["mime"]=json!("image/jpeg");
        for (field,key) in [("width","x-wa-frame-width"),("height","x-wa-frame-height"),("zoom","x-wa-frame-zoom"),("revision","x-wa-frame-revision")]{if let Some(value)=headers.get(key).and_then(|v|v.to_str().ok()){result[field]=json!(value);}}Ok(result)
    },
    Browser::Capture{session,element,output,force}=>{
        let mut result=api.request(Method::POST,&path(&session,Some("actions")),Some(&json!({"type":"capture","element":element})),true)?;
        if result["capture"]["mime"]!="image/png"{return Err(Failure::input("host가 PNG capture를 반환하지 않았습니다"));}
        let bytes=STANDARD.decode(result["capture"]["image"].as_str().ok_or_else(||Failure::input("capture source 누락"))?).map_err(|_|Failure::input("capture base64 형식 오류"))?;
        if bytes.len()>5*1024*1024 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n"){return Err(Failure::input("capture PNG 형식·크기 오류"));}
        let file=save(&output,&bytes,force)?;result["capture"].as_object_mut().unwrap().remove("image");result["file"]=file;Ok(result)
    }
}
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn output_is_private_atomic_and_never_clobbers_without_explicit_flag() {
        let root = tempfile::tempdir().unwrap();
        let output = root.path().join("frame.jpg");
        save(&output, b"original", false).unwrap();
        assert!(save(&output, b"replace", false).is_err());
        assert_eq!(std::fs::read(&output).unwrap(), b"original");
        save(&output, b"replace", true).unwrap();
        assert_eq!(std::fs::read(&output).unwrap(), b"replace");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&output).unwrap().permissions().mode() & 0o777,
                0o600
            );
            let link = root.path().join("link");
            std::os::unix::fs::symlink(&output, &link).unwrap();
            assert!(save(&link, b"bad", true).is_err());
            assert_eq!(std::fs::read(&output).unwrap(), b"replace");
        }
    }
}
