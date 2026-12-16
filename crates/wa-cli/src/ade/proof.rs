//! An explicit, local Lean invocation. The worksheet supplies a bounded
//! arithmetic proposition and a closed tactic choice, never process options,
//! imports, run commands, arbitrary tactics, filesystem paths or environment.
use super::*;
use std::process::{Output, Stdio};
use tokio::{io::AsyncWriteExt, process::Command as Process};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Claim {
    namespace: String,
    id: String,
    domain: String,
    claim: String,
    tactic: String,
}

fn source(input: &Claim) -> Result<String> {
    if input.namespace != "workanything.lean.v1"
        || uuid::Uuid::parse_str(&input.id).is_err()
        || !matches!(input.domain.as_str(), "Int" | "Nat")
        || !matches!(
            input.tactic.as_str(),
            "grind" | "omega" | "simp" | "rfl" | "sorry"
        )
        || input.claim.is_empty()
        || input.claim.len() > 500
        || input.claim.contains("--")
        || !input
            .claim
            .chars()
            .all(|c| c.is_ascii_digit() || "x +-*^()=<>≤≥≠∧∨".contains(c))
        || !input.claim.contains(['=', '<', '>', '≤', '≥', '≠'])
        || input
            .claim
            .split(|c: char| !c.is_ascii_digit())
            .any(|n| n.len() > 18)
    {
        return Err(Failure::input(
            "정수·자연수 x의 산술 명제와 제공된 증명 방법을 선택하세요.",
        ));
    }
    Ok(format!(
        "theorem wa_claim (x : {}) : {} := by\n  {}\n#print axioms wa_claim\n",
        input.domain, input.claim, input.tactic
    ))
}

fn classify(success: bool, messages: &[Value]) -> &'static str {
    if !success || messages.iter().any(|m| m["severity"] == "error") {
        return "failed";
    }
    if messages.iter().any(|m| {
        m["kind"] == "hasSorry" || m["data"].as_str().is_some_and(|s| s.contains("sorryAx"))
    }) {
        return "incomplete";
    }
    if messages.iter().any(|m| {
        m["severity"] == "information"
            && m["data"].as_str().is_some_and(|s| {
                s.starts_with("'wa_claim' depends on axioms:")
                    || s.starts_with("'wa_claim' does not depend on any axioms")
            })
    }) {
        "proved"
    } else {
        "incomplete"
    }
}

async fn call(exe: &Path, cwd: &Path, args: &[&str], body: Option<&str>) -> Result<Output> {
    let mut cmd = Process::new(exe);
    cmd.args(args)
        .current_dir(cwd)
        .env_clear()
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    if let Some(root) = std::env::var_os("SYSTEMROOT") {
        cmd.env("SYSTEMROOT", root);
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| Failure::local("선택한 Lean 실행 파일을 시작할 수 없습니다."))?;
    if let Some(text) = body {
        let mut pipe = child
            .stdin
            .take()
            .ok_or_else(|| Failure::local("Lean stdin"))?;
        pipe.write_all(text.as_bytes())
            .await
            .map_err(|_| Failure::local("Lean에 식을 전달하지 못했습니다."))?;
    }
    child
        .wait_with_output()
        .await
        .map_err(|_| Failure::local("Lean 진단을 받지 못했습니다."))
}
pub(super) fn prove(path: &Path, lean: &Path, timeout: u64) -> Result<Value> {
    let raw = crate::read_json(path)?;
    let input: Claim = serde_json::from_value(raw.clone())
        .map_err(|_| Failure::input("증명 요청의 필드를 확인하세요."))?;
    let text = source(&input)?;
    if !lean.is_absolute() || !lean.is_file() {
        return Err(Failure::input(
            "이 기기의 Lean 4 실행 파일 절대 경로를 지정하세요.",
        ));
    }
    let cwd = tempfile::tempdir()
        .map_err(|_| Failure::local("Lean 임시 작업 공간을 만들 수 없습니다."))?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| Failure::local("Lean 실행기 초기화 실패"))?;
    let start = std::time::Instant::now();
    runtime.block_on(async{
        tokio::time::timeout(Duration::from_secs(timeout.clamp(1,60)),async{
            let version=call(lean,cwd.path(),&["--version"],None).await?;
            let release=String::from_utf8_lossy(&version.stdout);
            if !version.status.success() || !release.starts_with("Lean (version 4.") || release.len()>600{return Err(Failure::local("Lean 4 버전을 확인하세요."))}
            let flags=["--stdin","--json","-j1","-M512","-T500000"];
            let out=call(lean,cwd.path(),&flags,Some(&text)).await?;
            if out.stdout.len()>500_000 || out.stderr.len()>500_000{return Err(Failure::local("Lean 진단 용량 초과"))}
            let messages:Vec<Value>=String::from_utf8_lossy(&out.stdout).lines().filter(|s|!s.is_empty()).map(|line|{
                let v:Value=serde_json::from_str(line).map_err(|_|Failure::local("지원되지 않는 Lean 메시지"))?;
                Ok(json!({"severity":v["severity"],"kind":v["kind"],"data":v["data"],"pos":v["pos"]}))
            }).collect::<Result<Vec<_>>>()?;
            if messages.is_empty(){return Err(Failure::local("Lean 진단이 없습니다. 시간·메모리 한도와 설치 상태를 확인하세요."))}
            let status=classify(out.status.success(),&messages);
            let digest=format!("{:x}",Sha256::digest(text.as_bytes()));
            Ok(json!({"namespace":"workanything.lean.result.v1","input":raw,"version":release.trim(),"flags":flags,"source":text,
               "sourceHash":digest,"duration":start.elapsed().as_millis(),"status":status,"messages":messages}))
        }).await.map_err(|_|Failure::local("Lean 시간 한도를 초과해 중단했습니다."))?
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_input_to_the_generated_theorem() {
        let mut c = Claim {
            namespace: "workanything.lean.v1".into(),
            id: uuid::Uuid::new_v4().to_string(),
            domain: "Int".into(),
            claim: "x ^ 2 = x * x".into(),
            tactic: "grind".into(),
        };
        assert!(source(&c)
            .unwrap()
            .starts_with("theorem wa_claim (x : Int)"));
        for claim in [
            "x=1\n#check Int",
            "x=x --",
            "x/-a-/=x",
            "x=999999999999999999999",
        ] {
            c.claim = claim.into();
            assert!(source(&c).is_err());
        }
        c.claim = "x=x".into();
        c.tactic = "run_tac".into();
        assert!(source(&c).is_err());
    }
    #[test]
    fn distinguishes_sorry_diagnostics_errors_and_missing_attestation() {
        let sorry =
            json!({"severity":"information","data":"'wa_claim' depends on axioms: [sorryAx]"});
        assert_eq!(classify(true, std::slice::from_ref(&sorry)), "incomplete");
        assert_eq!(classify(false, &[sorry]), "failed");
        assert_eq!(classify(true, &[]), "incomplete");
        assert_eq!(
            classify(
                true,
                &[
                    json!({"severity":"information","data":"'wa_claim' does not depend on any axioms"})
                ]
            ),
            "proved"
        );
    }
}
