use crate::{
    api::{Api, Failure, Result},
    apply, read_json,
};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};
use std::{fs::OpenOptions, io::Write, path::PathBuf};

#[derive(Subcommand)]
pub enum PluginAction {
    List,
    /// versioned manifest와 포함 assets를 자체 서버에 설치합니다.
    Install {
        #[arg(long)]
        input: PathBuf,
    },
    Info {
        id: String,
        #[arg(long)]
        version: String,
    },
    Enable {
        id: String,
        #[arg(long)]
        version: String,
    },
    Disable {
        id: String,
        #[arg(long)]
        version: String,
    },
    /// 문서 원본과 archived package는 보존하고 실행·삽입을 중지합니다.
    Uninstall {
        id: String,
        #[arg(long)]
        version: String,
    },
    /// source assets를 포함한 portable JSON package를 내보냅니다.
    Export {
        id: String,
        #[arg(long)]
        version: String,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// 실제 문서의 변환 diff와 expectedRevision command를 생성합니다. 문서는 바꾸지 않습니다.
    MigrationPreview {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        plugin: String,
        #[arg(long)]
        target_version: String,
        #[arg(long, value_delimiter = ',')]
        objects: Vec<String>,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// 검토한 preview command를 같은 문서 mutation·권한·저장 경로에 적용합니다.
    MigrationApply {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
}
pub(crate) fn write(path: &PathBuf, value: &Value) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|_| Failure::local("JSON 직렬화 실패"))?;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|_| Failure::local("기존 파일을 보존하기 위해 output을 덮어쓰지 않습니다"))?;
    file.write_all(&bytes)
        .and_then(|()| file.sync_all())
        .map_err(|_| Failure::local("JSON output 저장 실패"))
}
pub fn run(api: &Api, action: PluginAction) -> Result<Value> {
    match action {
        PluginAction::List => api.request(Method::GET, &["api", "plugins"], None, true),
        PluginAction::Install { input } => api.request(
            Method::POST,
            &["api", "plugins"],
            Some(&read_json(&input)?),
            true,
        ),
        PluginAction::Info { id, version } => api.request(
            Method::GET,
            &["api", "plugins", &id, "versions", &version],
            None,
            true,
        ),
        PluginAction::Enable { id, version } => api.request(
            Method::POST,
            &["api", "plugins", &id, "versions", &version],
            Some(&json!({"enabled":true})),
            true,
        ),
        PluginAction::Disable { id, version } => api.request(
            Method::POST,
            &["api", "plugins", &id, "versions", &version],
            Some(&json!({"enabled":false})),
            true,
        ),
        PluginAction::Uninstall { id, version } => api.request(
            Method::DELETE,
            &["api", "plugins", &id, "versions", &version],
            None,
            true,
        ),
        PluginAction::Export {
            id,
            version,
            output,
        } => {
            let value = api.request(
                Method::GET,
                &["api", "plugins", &id, "versions", &version, "export"],
                None,
                true,
            )?;
            if let Some(path) = output {
                write(&path, &value)?;
                Ok(json!({"id":id,"packageVersion":version,"output":path,"assetsIncluded":true}))
            } else {
                Ok(value)
            }
        }
        PluginAction::MigrationPreview {
            canvas,
            plugin,
            target_version,
            objects,
            output,
        } => {
            let value=api.request(Method::POST,&["api","canvases",&canvas,"plugins","migrations","preview"],Some(&json!({"pluginId":plugin,"targetPackageVersion":target_version,"objectIds":if objects.is_empty(){None}else{Some(objects)}})),true)?;
            if let Some(path) = output {
                write(&path, &value)?;
            }
            Ok(value)
        }
        PluginAction::MigrationApply { canvas, input } => {
            let value = read_json(&input)?;
            let value = value.get("command").cloned().unwrap_or(value);
            let command: wa_core::Command = serde_json::from_value(value)
                .map_err(|_| Failure::input("검토한 migration command JSON이 필요합니다"))?;
            if command.operations.is_empty()
                || !command
                    .operations
                    .iter()
                    .all(|op| matches!(op, wa_core::Operation::Migrate { .. }))
            {
                return Err(Failure::input(
                    "migration-apply는 migrate operation만 허용합니다",
                ));
            }
            apply(api, &canvas, command)
        }
    }
}
