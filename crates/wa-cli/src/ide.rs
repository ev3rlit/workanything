//! Canonical managed-file tooling; proposals use the existing document writer.
use crate::api::{Api, Failure, Result};
use clap::Subcommand;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use wa_core::canvas_ide::{
    FileEncoding, ManagedFile, ManagedProject, FILE_NAMESPACE, PROJECT_NAMESPACE,
};
use wa_core::{Command, Object};

#[derive(Subcommand)]
pub enum Action {
    /// 관리형 프로젝트의 파일 ID·경로·digest·entry/profile을 조회합니다.
    Inspect {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        project: String,
    },
    /// 실제 file ID의 원문·SHA-256을 읽습니다. 독립 코드 블록을 파일로 간주하지 않습니다.
    Read {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        file: String,
    },
    /// 파일·본문을 정확한 대소문자로 검색합니다. 위치는 UTF-16이며 변경을 적용하지 않습니다.
    Search {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        project: String,
        #[arg(long)]
        query: String,
        #[arg(long,default_value_t=200,value_parser=clap::value_parser!(u32).range(1..=5000))]
        limit: u32,
    },
    /// 파일 변경 Command만 만듭니다. 검토 후 wa apply로 별도 적용하며 실행하지 않습니다.
    PlanEdit {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        file: String,
        /// 새 UTF-8 원문. - 는 stdin이며 파일당 1,000,000바이트 이내입니다.
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        expected_revision: String,
        #[arg(long)]
        expected_sha256: String,
        #[arg(long)]
        idempotency_key: Option<String>,
        /// 검토·재시도에 사용할 Command를 새 0600 파일에 보관합니다. 덮어쓰지 않습니다.
        #[arg(long)]
        output: Option<PathBuf>,
    },
}

fn sha(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}
fn file_metadata(object: &Object) -> Result<ManagedFile> {
    if object.kind != "ide-file" || object.data["ideFile"]["namespace"] != FILE_NAMESPACE {
        return Err(Failure::input(
            "관리형 ide-file ID를 지정하세요. 보기나 독립 코드 블록은 파일 정본이 아닙니다",
        ));
    }
    serde_json::from_value(object.data["ideFile"].clone())
        .map_err(|_| Failure::input("지원하지 않는 파일 metadata입니다. 원본을 보존하세요"))
}
fn project<'a>(objects: &'a [Object], id: &str) -> Result<(&'a Object, ManagedProject)> {
    let object = objects
        .iter()
        .find(|object| {
            object.id == id
                && object.kind == "ide-project"
                && object.data["ide"]["namespace"] == PROJECT_NAMESPACE
        })
        .ok_or_else(|| Failure::input("같은 문서의 관리형 프로젝트 ID를 확인하세요"))?;
    let metadata = serde_json::from_value(object.data["ide"].clone())
        .map_err(|_| Failure::input("지원하지 않는 프로젝트 version입니다"))?;
    Ok((object, metadata))
}
fn descriptor(object: &Object) -> Result<Value> {
    let metadata = file_metadata(object)?;
    Ok(
        json!({"id":object.id,"projectId":metadata.project_id,"path":metadata.path,"mediaType":metadata.media_type,"encoding":metadata.encoding,"deleted":metadata.deleted.unwrap_or(false),"bytes":if metadata.encoding==FileEncoding::Utf8{Some(object.text.len())}else{None},"sha256":if metadata.encoding==FileEncoding::Utf8{Some(sha(&object.text))}else{None},"assetRef":metadata.asset_ref}),
    )
}
fn revision_conflict(message: &str, details: Value) -> Failure {
    Failure {
        code: "IDE_SOURCE_CONFLICT".into(),
        message: message.into(),
        exit: 4,
        details: Some(details),
    }
}
fn plan(
    objects: &[Object],
    revision: &str,
    file: &str,
    expected_revision: &str,
    expected_sha256: &str,
    next: &str,
    key: String,
) -> Result<Command> {
    if expected_revision != revision {
        return Err(revision_conflict(
            "문서 revision이 변경되었습니다. 기존 제안을 보존하고 원문을 다시 확인하세요",
            json!({"expectedRevision":expected_revision,"currentRevision":revision}),
        ));
    }
    let object = objects
        .iter()
        .find(|object| object.id == file)
        .ok_or_else(|| Failure::input("파일 ID를 찾을 수 없습니다"))?;
    let metadata = file_metadata(object)?;
    project(objects, &metadata.project_id)?;
    if metadata.encoding != FileEncoding::Utf8 || metadata.deleted.unwrap_or(false) {
        return Err(Failure::input(
            "삭제되지 않은 UTF-8 파일만 편집 제안을 만들 수 있습니다",
        ));
    }
    if next.len() > 1_000_000 {
        return Err(Failure::input(
            "텍스트 파일은 최대 1,000,000 UTF-8 바이트입니다",
        ));
    }
    let actual = sha(&object.text);
    if expected_sha256 != actual {
        return Err(revision_conflict(
            "파일 원문 SHA-256이 다릅니다. 다른 원문에 변경을 적용하지 않았습니다",
            json!({"fileId":file,"expectedSha256":expected_sha256,"currentSha256":actual}),
        ));
    }
    Ok(Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: key,
        expected_revision: Some(expected_revision.into()),
        operations: wa_core::text_edit_operations(file, &object.text, next),
    })
}
fn source(path: &Path) -> Result<String> {
    let mut bytes = Vec::new();
    if path == Path::new("-") {
        std::io::stdin()
            .take(1_000_001)
            .read_to_end(&mut bytes)
            .map_err(|_| Failure::local("stdin 읽기 실패"))?;
    } else {
        std::fs::File::open(path)
            .map_err(|_| Failure::local("UTF-8 원문 파일 읽기 실패"))?
            .take(1_000_001)
            .read_to_end(&mut bytes)
            .map_err(|_| Failure::local("원문 파일 읽기 실패"))?;
    }
    if bytes.len() > 1_000_000 {
        return Err(Failure::input(
            "텍스트 파일은 최대 1,000,000 UTF-8 바이트입니다",
        ));
    }
    String::from_utf8(bytes)
        .map_err(|_| Failure::input("UTF-8 원문이 아닙니다. 인코딩을 임의로 바꾸지 않았습니다"))
}
fn save_command(path: &Path, command: &Command) -> Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|_| {
        Failure::local("새 제안 파일을 만들 수 없습니다. 기존 파일을 덮어쓰지 않았습니다")
    })?;
    let bytes =
        serde_json::to_vec_pretty(command).map_err(|_| Failure::input("Command 직렬화 실패"))?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| Failure::local("제안 파일 보존 실패"))
}

pub fn run(api: &Api, action: Action) -> Result<Value> {
    let canvas = match &action {
        Action::Inspect { canvas, .. }
        | Action::Read { canvas, .. }
        | Action::Search { canvas, .. }
        | Action::PlanEdit { canvas, .. } => canvas,
    };
    let state = crate::show(api, canvas)?;
    let objects: Vec<Object> = serde_json::from_value(state["objects"].clone())
        .map_err(|_| Failure::input("문서 오브젝트 형식을 읽지 못했습니다"))?;
    let revision = state["revision"]
        .as_str()
        .ok_or_else(|| Failure::input("문서 revision이 없습니다"))?;
    let result = match action {
        Action::Inspect {
            project: project_id,
            ..
        } => {
            let (object, metadata) = project(&objects, &project_id)?;
            let files: Vec<Value> = objects
                .iter()
                .filter(|object| {
                    file_metadata(object).is_ok_and(|file| file.project_id == project_id)
                })
                .map(descriptor)
                .collect::<Result<_>>()?;
            json!({"projectId":project_id,"title":object.title,"source":"managed","entries":metadata.entries,"profiles":metadata.profiles,"files":files})
        }
        Action::Read { file, .. } => {
            let object = objects
                .iter()
                .find(|object| object.id == file)
                .ok_or_else(|| Failure::input("파일 ID를 찾을 수 없습니다"))?;
            let mut result = descriptor(object)?;
            result["text"] = if file_metadata(object)?.encoding == FileEncoding::Utf8 {
                json!(object.text)
            } else {
                Value::Null
            };
            result
        }
        Action::Search {
            project: project_id,
            query,
            limit,
            ..
        } => {
            project(&objects, &project_id)?;
            if query.is_empty() || query.len() > 4096 {
                return Err(Failure::input("검색어는 1~4096 UTF-8 바이트입니다"));
            }
            let mut hits = Vec::new();
            for object in &objects {
                let Ok(file) = file_metadata(object) else {
                    continue;
                };
                if file.project_id != project_id
                    || file.deleted.unwrap_or(false)
                    || file.encoding != FileEncoding::Utf8
                {
                    continue;
                }
                let mut offset = 0;
                for (row, line) in object.text.split('\n').enumerate() {
                    if let Some(index) = line.find(&query) {
                        hits.push(json!({"fileId":object.id,"path":file.path,"line":row+1,"column":line[..index].encode_utf16().count()+1,"offsetUtf16":offset+line[..index].encode_utf16().count(),"excerpt":line.chars().take(240).collect::<String>(),"sourceSha256":sha(&object.text)}));
                        if hits.len() >= limit as usize {
                            break;
                        }
                    }
                    offset += line.encode_utf16().count() + 1;
                }
                if hits.len() >= limit as usize {
                    break;
                }
            }
            json!({"projectId":project_id,"query":query,"caseSensitive":true,"hits":hits,"limit":limit})
        }
        Action::PlanEdit {
            file,
            input,
            expected_revision,
            expected_sha256,
            idempotency_key,
            output,
            ..
        } => {
            let next = source(&input)?;
            let command = plan(
                &objects,
                revision,
                &file,
                &expected_revision,
                &expected_sha256,
                &next,
                idempotency_key.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            )?;
            if let Some(path) = &output {
                save_command(path, &command)?;
            }
            json!({"fileId":file,"expectedRevision":expected_revision,"sourceSha256":expected_sha256,"proposedSha256":sha(&next),"applied":false,"executionStarted":false,"command":command,"commandOutput":output})
        }
    };
    Ok(json!({"canvasId":state["id"],"revision":revision,"sourceMode":"managed","data":result}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Vec<Object> {
        serde_json::from_value(json!([
          {"id":"p","kind":"ide-project","x":0,"y":0,"width":100,"height":100,"data":{"ide":{"namespace":PROJECT_NAMESPACE,"version":1,"source":"managed","entries":{},"profiles":{}}}},
          {"id":"f","kind":"ide-file","x":0,"y":0,"width":100,"height":100,"text":"const 값='😀';\r\n","data":{"ideFile":{"namespace":FILE_NAMESPACE,"projectId":"p","path":"한글.js","mediaType":"text/javascript","encoding":"utf-8"}}}
        ])).unwrap()
    }
    #[test]
    fn planned_unicode_file_edit_is_a_common_command_and_never_changes_input() {
        let objects = fixture();
        let before = objects[1].text.clone();
        let after = "const 값='😁';\r\n";
        let command = plan(
            &objects,
            "revision",
            "f",
            "revision",
            &sha(&before),
            after,
            "key".into(),
        )
        .unwrap();
        let (initial, _, _) =
            wa_core::restore(&wa_core::state(&wa_core::new_doc()), &objects).unwrap();
        let (_, _, changed) = wa_core::command(&initial, &command).unwrap();
        assert_eq!(
            changed.iter().find(|object| object.id == "f").unwrap().text,
            after
        );
        assert_eq!(objects[1].text, before);
        assert_eq!(command.operations.len(), 2);
    }
    #[test]
    fn revision_digest_wrong_kind_and_deleted_sources_are_not_rebased() {
        let mut objects = fixture();
        let digest = sha(&objects[1].text);
        assert_eq!(
            plan(&objects, "new", "f", "old", &digest, "x", "k".into())
                .unwrap_err()
                .code,
            "IDE_SOURCE_CONFLICT"
        );
        assert!(plan(&objects, "r", "f", "r", "wrong", "x", "k".into()).is_err());
        assert!(plan(&objects, "r", "p", "r", &digest, "x", "k".into()).is_err());
        objects[1].data["ideFile"]["deleted"] = json!(true);
        assert!(plan(&objects, "r", "f", "r", &digest, "x", "k".into()).is_err());
    }
    #[test]
    fn saved_proposal_is_private_immutable_and_retryable_as_exact_command() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("command.json");
        let objects = fixture();
        let command = plan(
            &objects,
            "r",
            "f",
            "r",
            &sha(&objects[1].text),
            "new",
            "stable-key".into(),
        )
        .unwrap();
        save_command(&path, &command).unwrap();
        assert!(save_command(&path, &command).is_err());
        let restored: Command = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(restored.idempotency_key, "stable-key");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }
}
