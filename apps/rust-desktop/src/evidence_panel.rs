use egui::Context;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use wa_client::DocumentSession;
use wa_core::{Object, Operation};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    workspace_id: String,
    revision: Option<String>,
    fingerprint: Option<String>,
    algorithm: String,
    #[serde(default)]
    verified_by_server: bool,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    schema_version: u32,
    namespace: String,
    id: String,
    scenario: String,
    started_at: String,
    finished_at: String,
    command_name: String,
    exit_code: Option<u8>,
    signal: Option<String>,
    timed_out: bool,
    truncated: bool,
    source: Source,
    log: String,
    log_sha256: String,
    attestation: String,
}
fn hex(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn parse(text: &str) -> Result<Report, String> {
    if text.len() > 2 * 1024 * 1024 {
        return Err("실행 보고서는 최대 2MiB입니다".into());
    }
    let mut report: Report = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if report.schema_version != 1
        || report.namespace != "workanything.test-report.v1"
        || report.attestation != "client-reported-local-execution"
        || report.id.is_empty()
        || report.id.len() > 128
        || report.scenario.chars().count() > 200
        || report.command_name.len() > 1024
        || report.log.len() > 1024 * 1024
        || !hex(&report.log_sha256, 64, 64)
    {
        return Err("지원하는 실제 실행 보고서 형식이 아닙니다".into());
    }
    if report.source.workspace_id.is_empty()
        || report.source.workspace_id.len() > 120
        || !report
            .source
            .workspace_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
    {
        return Err("작업 폴더 논리 ID를 확인하세요".into());
    }
    for date in [&report.started_at, &report.finished_at] {
        chrono::DateTime::parse_from_rfc3339(date)
            .map_err(|_| "실행 시각 형식이 올바르지 않습니다")?;
    }
    if format!("{:x}", Sha256::digest(report.log.as_bytes())) != report.log_sha256 {
        return Err("원본 로그 SHA-256이 일치하지 않습니다".into());
    }
    report.source.revision = report.source.revision.filter(|v| hex(v, 40, 64));
    report.source.fingerprint = report.source.fingerprint.filter(|v| hex(v, 64, 64));
    report.source.algorithm = report.source.algorithm.chars().take(120).collect();
    report.source.verified_by_server = false;
    Ok(report)
}
fn report_object(
    report: &Report,
    start: usize,
    end: usize,
    revision: &str,
    targets: &BTreeSet<String>,
) -> Result<Object, String> {
    let lines: Vec<_> = report
        .log
        .split('\n')
        .map(|s| s.strip_suffix('\r').unwrap_or(s))
        .collect();
    if start == 0 || end < start || end > lines.len() || end - start >= 400 {
        return Err("공유 로그는 유효한 1~400행 구간이어야 합니다".into());
    }
    let selected = lines[start - 1..end].join("\n");
    if selected.len() > 64 * 1024 {
        return Err("공유할 로그는 최대 64KiB입니다".into());
    }
    let result = if report.timed_out {
        "시간 제한"
    } else if report.exit_code == Some(0) {
        "통과"
    } else {
        "실패"
    };
    Ok(Object{id:uuid::Uuid::new_v4().to_string(),kind:"markdown".into(),title:format!("{result} · {}",report.scenario),x:80.,y:80.,width:560.,height:400.,z:0.,color:"#ffffff".into(),parent_id:None,text:format!("## {}\n결과: {result} · exit {}\n실행: {} – {}\n소스: {} · {}\n로그 {start}–{end}행 (원본 {}행)\n\n```text\n{}\n```\n\n사용자 장치에서 실행·제공한 결과입니다. 서버가 테스트 실행이나 소스 최신성을 인증하지 않습니다.",report.scenario,report.exit_code.map_or("없음".into(),|n|n.to_string()),report.started_at,report.finished_at,report.source.workspace_id,report.source.revision.as_deref().unwrap_or("버전 미확인"),lines.len(),selected.replace("```","` ` `")),data:json!({"evidence":{"namespace":"workanything.evidence.v1","reportId":report.id,"scenario":report.scenario,"result":result,"exitCode":report.exit_code,"timedOut":report.timed_out,"truncated":report.truncated,"startedAt":report.started_at,"finishedAt":report.finished_at,"source":report.source,"canvasRevision":revision,"targetIds":targets,"log":{"start":start,"end":end,"total":lines.len(),"sha256":report.log_sha256},"attestation":report.attestation,"verifiedExecution":false}}),content_version:1})
}
#[derive(Default)]
pub struct EvidencePanel {
    pub open: bool,
    scope: String,
    input: String,
    report: Option<Report>,
    start: usize,
    end: usize,
    targets: BTreeSet<String>,
    error: String,
}
impl EvidencePanel {
    pub fn close(&mut self) {
        *self = Self::default();
    }
    pub fn show(
        &mut self,
        ctx: &Context,
        session: Option<&mut DocumentSession>,
        selected: &BTreeSet<String>,
    ) {
        if !self.open {
            return;
        }
        let Some(session) = session else {
            self.close();
            return;
        };
        if self.scope != session.canvas_id() {
            self.close();
            self.open = true;
            self.scope = session.canvas_id().into();
            self.targets = selected.clone();
        }
        let mut open = self.open;
        egui::Window::new("테스트·CI 근거 연결").open(&mut open).default_size([800.,680.]).show(ctx,|ui|{
            ui.label("실제 실행 보고서의 원본 로그 SHA를 확인하고, 검토한 행과 대상만 공유합니다. 이 창은 명령이나 CI 작업을 실행하지 않습니다.");
            if ui.button("실행 보고서 JSON 열기").clicked(){if let Some(path)=rfd::FileDialog::new().add_filter("실행 보고서",&["json"]).pick_file(){use std::io::Read;let result=(||{let mut text=String::new();std::fs::File::open(path).map_err(|e|e.to_string())?.take(2*1024*1024+1).read_to_string(&mut text).map_err(|e|e.to_string())?;parse(&text)})();match result{Ok(report)=>{self.end=report.log.split('\n').count().min(400);self.start=1;self.report=Some(report);self.error.clear();},Err(e)=>self.error=e}}}
            ui.collapsing("보고서 붙여넣기",|ui|{ui.add(egui::TextEdit::multiline(&mut self.input).code_editor().desired_rows(6));if ui.button("원본 로그 확인").clicked(){match parse(&self.input){Ok(report)=>{self.start=1;self.end=report.log.split('\n').count().min(400);self.report=Some(report);self.input.clear();self.error.clear();},Err(e)=>self.error=e}}});
            if let Some(report)=&self.report{
                ui.strong(&report.scenario);ui.label(format!("{} – {} · exit {:?} · timeout {}",report.started_at,report.finished_at,report.exit_code,report.timed_out));ui.small(format!("로그 SHA 확인: {}",report.log_sha256));
                ui.horizontal(|ui|{ui.add(egui::DragValue::new(&mut self.start).range(1..=report.log.split('\n').count()).prefix("시작 행 "));ui.add(egui::DragValue::new(&mut self.end).range(self.start..=report.log.split('\n').count()).prefix("끝 행 "));});
                egui::ScrollArea::vertical().max_height(220.).show(ui,|ui|{for(index,line)in report.log.split('\n').enumerate().filter(|(i,_)|*i+1>=self.start&&*i<self.end).take(400){ui.monospace(format!("{:>4}  {}",index+1,line));}});
                ui.collapsing("검토 대상",|ui|{for object in &session.status().objects{let mut picked=self.targets.contains(&object.id);if ui.checkbox(&mut picked,&object.title).changed(){if picked{self.targets.insert(object.id.clone());}else{self.targets.remove(&object.id);}}}});
                if ui.add_enabled(session.editable(),egui::Button::new("검토한 구간과 근거를 문서에 추가")).clicked(){let result=report_object(report,self.start,self.end,&session.status().revision,&self.targets).and_then(|mut object|{object.z=session.status().objects.iter().map(|o|o.z).fold(0.,f64::max)+1.;session.execute(vec![Operation::Create{object}]).map_err(|e|e.to_string())});match result{Ok(())=>self.error="근거를 문서에 추가했습니다. 서버 저장 확인 상태를 확인하세요.".into(),Err(e)=>self.error=e}}
            }
            ui.separator();ui.collapsing("문서에 연결된 실행 근거",|ui|{for object in &session.status().objects{if object.data["evidence"]["namespace"]=="workanything.evidence.v1"{egui::CollapsingHeader::new(&object.title).id_salt(&object.id).show(ui,|ui|{crate::content::json_tree(ui,"출처·대상·로그 범위",&object.data["evidence"]);ui.label(&object.text);});}}});
            if !self.error.is_empty(){ui.label(&self.error);}
        });
        if !open {
            self.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn report_checks_original_hash_and_shares_only_reviewed_lines_without_claiming_attestation() {
        let log = "안녕하세요\r\nprivate second line\n";
        let raw = json!({"schemaVersion":1,"namespace":"workanything.test-report.v1","id":"report","scenario":"검증","startedAt":"2026-10-22T00:00:00Z","finishedAt":"2026-10-22T00:00:01Z","commandName":"test","exitCode":0,"signal":null,"timedOut":false,"truncated":false,"source":{"workspaceId":"main","revision":null,"fingerprint":null,"algorithm":"git","verifiedByServer":true},"log":log,"logSha256":format!("{:x}",Sha256::digest(log)),"attestation":"client-reported-local-execution"});
        let report = parse(&raw.to_string()).unwrap();
        let object = report_object(
            &report,
            1,
            1,
            "revision",
            &BTreeSet::from(["target".into()]),
        )
        .unwrap();
        assert!(object.text.contains("안녕하세요"));
        assert!(!object.text.contains("private second line"));
        assert_eq!(object.data["evidence"]["source"]["verifiedByServer"], false);
        assert_eq!(object.data["evidence"]["verifiedExecution"], false);
        let mut bad = raw;
        bad["log"] = json!("modified");
        assert!(parse(&bad.to_string()).is_err());
        assert!(report_object(&report, 0, 1, "", &BTreeSet::new()).is_err());
    }
}
