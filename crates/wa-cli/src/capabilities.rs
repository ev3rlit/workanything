use crate::{
    api::{Api, Failure, Result},
    browser::save,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use clap::Args;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;
#[derive(Args)]
pub struct Options {
    /// 조회 대상. GUI를 선택해도 CLI에 GUI renderer가 생기거나 활성 앱이 확인되지는 않습니다.
    #[arg(long,default_value="headless",value_parser=["headless","server","gui"])]
    pub environment: String,
    /// 실제 문서 권한과 현재 revision을 확인합니다.
    #[arg(long)]
    pub canvas: Option<String>,
    /// 서버에 접속하지 않고 이 CLI 실행파일의 조건만 반환합니다.
    #[arg(long,conflicts_with_all=["canvas","verify_output"])]
    pub local_only: bool,
    /// 새 0700 폴더에 실제 문서 JSON과 재파싱·해시를 포함한 capability 보고서를 저장합니다. --canvas 필요.
    #[arg(long, requires = "canvas")]
    pub verify_output: Option<PathBuf>,
    #[arg(long)]
    pub output: Option<PathBuf>,
    #[arg(long, requires = "output")]
    pub force: bool,
}
pub fn run(api: &Api, options: Options, delivery: Option<Value>) -> Result<Value> {
    let mut value = if options.local_only {
        json!({"protocolVersion":1,"schemaVersion":1,"serverObserved":false})
    } else {
        let mut catalog = api.request(Method::GET, &["api", "capabilities"], None, false)?;
        catalog["serverObserved"] = json!(true);
        catalog
    };
    let mut files = Vec::new();
    let mut document = None;
    if let Some(id) = &options.canvas {
        let current = api.request(Method::GET, &["api", "canvases", id], None, true)?;
        value["documentAccess"] = json!({"canvasId":id,"role":current["role"],"revision":current["revision"],"read":true,"mutate":matches!(current["role"].as_str(),Some("admin"|"editor")),"authority":"server bearer+project ACL"});
        document = Some(current);
    }
    let authenticated = api.has_token() && !options.local_only;
    if authenticated {
        let summarize = |result: Result<Value>| match result {
            Ok(data) => json!({"observed":true,"configuration":data,"executionVerified":false}),
            Err(error) => json!({"observed":false,"code":error.code,"executionVerified":false}),
        };
        value["runtimeConditions"] = json!({"executionHost":summarize(api.request(Method::GET,&["api","runtime"],None,true)),"browserHost":summarize(api.request(Method::GET,&["api","runtime","browser"],None,true)),"nativeWindowHost":summarize(api.request(Method::GET,&["api","runtime","native-window"],None,true)),"note":"설정 관찰은 실제 실행/입력/캡처 검증과 다릅니다. 각 작업은 현재 참여 권한·기기 소유·명시적 공유·입력 담당자를 확인합니다."});
        let plugins = api.request(Method::GET, &["api", "plugins"], None, true)?;
        let packages = plugins["packages"]
            .as_array()
            .or_else(|| plugins["plugins"].as_array())
            .cloned()
            .unwrap_or_default();
        value["extensions"] = json!({"observed":true,"hostApiVersion":plugins["hostApiVersion"],"packages":packages.iter().map(|p|json!({"id":p["id"],"version":p.get("packageVersion").unwrap_or(&p["version"]),"installed":p["installed"],"enabled":p["enabled"],"hostApiVersion":p["hostApiVersion"]})).collect::<Vec<_>>(),"headless":"공통 schema/명령/원문 보존; HTML renderer 실행 없음","gui":"설치한 renderer는 browser sandbox와 host bridge 조건 필요","server":"임의 확장 JS·로컬 process를 자동 실행하지 않음"});
    } else {
        value["extensions"] = json!({"observed":false,"reason":if options.local_only{"local-only 조회"}else{"개인 token이 필요합니다"}});
    }
    value["client"] = json!({"version":env!("CARGO_PKG_VERSION"),"os":std::env::consts::OS,"requestedEnvironment":options.environment,"delivery":delivery.unwrap_or_else(||json!({"mode":"configured-server-http","endpoint":api.server,"databaseOpenedByCLI":false})),"offlineWrites":false,"automaticOwnerLaunch":false,"automaticRetry":false});
    value["outputs"] = json!({"documentJSON":{"cli":true,"command":"wa export --canvas <id> --output <new-file>"},"fixedSnapshotJSON":{"cli":true,"command":"wa snapshot download <id> --generation <n> --output <new-file>"},"browserCapturePNG":{"cli":"conditional","conditions":"명시적 BrowserHost 설정·기존 세션·관찰/제어 ACL","command":"wa runtime browser capture <session> --canvas <id> --output <new-file.png>"},"nativeWindowCapturePNG":{"cli":"conditional","conditions":"내 기기의 Linux X11·명시적 정확 창 등록·관찰/입력 권한","command":"wa runtime native-window snapshot <session> --canvas <id> --output <new-file.png>"},"guiExports":{"formats":["json","html","tailwind-html","png","jpeg","webp","pdf","portable-zip"],"requires":"실제 브라우저/Electron GUI에서 사용자가 내보내기를 실행","guiPresenceVerifiedByCLI":false},"svgDocument":{"supported":false,"reason":"현재 GUI 전체문서 SVG export는 제공하지 않습니다. 편집 path와 SVG import를 결과파일 export로 간주하지 않습니다."},"cliRender":{"supported":false,"reason":"이 CLI 실행파일은 DOM/Canvas renderer가 없습니다. --environment gui도 GUI에 붙거나 렌더 기능을 활성화하지 않습니다."},"serverRender":{"supported":false,"reason":"서버는 원본·첨부·고정 JSON을 제공합니다. GUI 없이 HTML/PNG/PDF 렌더를 성공했다고 주장하지 않습니다."}});
    if let Some(directory) = &options.verify_output {
        let current =
            document.ok_or_else(|| Failure::input("실제 출력 검증에는 --canvas가 필요합니다"))?;
        std::fs::create_dir(directory)
            .map_err(|_| Failure::local("출력 검증 폴더는 존재하지 않는 새 경로여야 합니다"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(directory, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| Failure::local("출력 폴더 권한 설정 실패"))?;
        }
        let export = json!({"schemaVersion":1,"canvasId":current["id"],"title":current["title"],"revision":current["revision"],"state":current["state"],"objects":current["objects"]});
        let state = export["state"]
            .as_str()
            .and_then(|s| STANDARD.decode(s).ok())
            .ok_or_else(|| Failure::local("서버 문서의 CRDT state 형식을 확인할 수 없습니다"))?;
        let doc = wa_core::load(&state)
            .map_err(|_| Failure::local("출력 문서의 CRDT를 읽을 수 없습니다"))?;
        let mut crdt = wa_core::objects(&doc)
            .map_err(|_| Failure::local("출력 문서의 CRDT 오브젝트를 읽을 수 없습니다"))?;
        let mut objects: Vec<wa_core::Object> =
            serde_json::from_value(export["objects"].clone())
                .map_err(|_| Failure::local("출력 objects의 공통 schema가 올바르지 않습니다"))?;
        crdt.sort_by(|a, b| a.id.cmp(&b.id));
        objects.sort_by(|a, b| a.id.cmp(&b.id));
        if serde_json::to_value(crdt).ok() != serde_json::to_value(objects).ok() {
            return Err(Failure::local(
                "출력 objects와 원본 CRDT가 일치하지 않습니다",
            ));
        }
        let bytes = serde_json::to_vec_pretty(&export)
            .map_err(|_| Failure::local("문서 출력 직렬화 실패"))?;
        let reparsed: Value =
            serde_json::from_slice(&bytes).map_err(|_| Failure::local("문서 결과 재파싱 실패"))?;
        if reparsed["objects"].as_array().is_none() || reparsed["revision"] != current["revision"] {
            return Err(Failure::local("서버의 문서 출력 계약이 올바르지 않습니다"));
        }
        let mut file = save(&directory.join("document.wa.json"), &bytes, false)?;
        file["reparsed"] = json!(true);
        file["crdtStateVerified"] = json!(true);
        file["objects"] = json!(reparsed["objects"].as_array().unwrap().len());
        files.push(file);
        value["verifiedOutputs"] = json!(files);
        let report =
            serde_json::to_vec_pretty(&value).map_err(|_| Failure::local("보고서 직렬화 실패"))?;
        let file = save(&directory.join("capabilities.json"), &report, false)?;
        value["reportFile"] = file;
    }
    if let Some(path) = options.output {
        let bytes = serde_json::to_vec_pretty(&value)
            .map_err(|_| Failure::local("capability 직렬화 실패"))?;
        let file = save(&path, &bytes, options.force)?;
        value["outputFile"] = file;
    }
    Ok(value)
}
