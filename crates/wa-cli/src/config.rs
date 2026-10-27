use crate::api::{Failure, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    #[serde(default)]
    pub credentials: BTreeMap<String, String>,
    #[serde(default)]
    pub workspaces: BTreeMap<String, Binding>,
    #[serde(default)]
    pub skills: BTreeMap<String, PathBuf>,
    #[serde(default)]
    pub adapters: BTreeMap<String, crate::agent::Profile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_design: Option<BrowserDesignLink>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrowserDesignLink {
    pub id: String,
    pub server: String,
    pub token: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Binding {
    pub server: String,
    pub canvas_id: String,
    pub workspace_id: String,
    pub path: PathBuf,
}

pub fn location(explicit: Option<&Path>) -> Result<PathBuf> {
    location_with(explicit, |key| std::env::var_os(key), cfg!(windows))
}

fn location_with(
    explicit: Option<&Path>,
    environment: impl Fn(&str) -> Option<OsString>,
    windows: bool,
) -> Result<PathBuf> {
    if let Some(path) = explicit {
        return Ok(path.to_path_buf());
    }
    if let Some(root) = environment("WA_CONFIG_HOME") {
        return Ok(PathBuf::from(root).join("config.json"));
    }
    let root = environment("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| environment("HOME").map(|p| PathBuf::from(p).join(".config")))
        // Preserve existing explicit/XDG/Git Bash HOME locations. A normal Windows
        // session often has no HOME; keep its private credentials outside roaming.
        .or_else(|| {
            windows
                .then(|| environment("LOCALAPPDATA"))
                .flatten()
                .filter(|path| !path.is_empty())
                .map(PathBuf::from)
        })
        .ok_or_else(|| Failure::input("--config 또는 WA_CONFIG_HOME 경로가 필요합니다"))?;
    Ok(root.join("workanything/config.json"))
}

pub fn load(path: &Path) -> Result<Config> {
    if !path.exists() {
        return Ok(Config::default());
    }
    let metadata = fs::symlink_metadata(path)
        .map_err(|_| Failure::local("로컬 설정 메타데이터를 읽지 못했습니다"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(Failure::local("설정은 일반 파일이어야 합니다"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(Failure::local("설정 파일 권한을 0600으로 제한하세요"));
        }
    }
    let bytes = fs::read(path).map_err(|_| Failure::local("로컬 설정 읽기 실패"))?;
    serde_json::from_slice(&bytes).map_err(|_| Failure::local("로컬 설정 JSON 형식 오류"))
}

pub fn save(path: &Path, config: &Config) -> Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent).map_err(|_| Failure::local("로컬 설정 폴더 생성 실패"))?;
    let temporary = parent.join(format!(".wa-config-{}.tmp", uuid::Uuid::new_v4()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let result = (|| {
        let mut file = options
            .open(&temporary)
            .map_err(|_| Failure::local("로컬 설정 생성 실패"))?;
        let bytes =
            serde_json::to_vec_pretty(config).map_err(|_| Failure::local("설정 직렬화 실패"))?;
        file.write_all(&bytes)
            .and_then(|()| file.sync_all())
            .map_err(|_| Failure::local("로컬 설정 저장 실패"))?;
        fs::rename(&temporary, path).map_err(|_| Failure::local("로컬 설정 확정 실패"))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

pub fn key(server: &str, canvas: &str, workspace: &str) -> String {
    serde_json::to_string(&(server, canvas, workspace)).expect("string tuple serializes")
}

#[cfg(test)]
mod location_tests {
    use super::*;

    fn choose(explicit: Option<&Path>, values: &[(&str, &str)], windows: bool) -> Result<PathBuf> {
        location_with(
            explicit,
            |key| {
                values
                    .iter()
                    .find(|(name, _)| *name == key)
                    .map(|(_, value)| OsString::from(value))
            },
            windows,
        )
    }

    #[test]
    fn windows_without_home_uses_local_not_roaming_app_data() {
        let values = [
            ("LOCALAPPDATA", "local-profile"),
            ("APPDATA", "roaming-profile"),
        ];
        assert_eq!(
            choose(None, &values, true).unwrap(),
            Path::new("local-profile").join("workanything/config.json")
        );
        assert!(choose(None, &values, false).is_err());
        assert!(choose(None, &[("LOCALAPPDATA", "")], true).is_err());
    }

    #[test]
    fn established_locations_keep_precedence_on_both_platforms() {
        let values = [
            ("WA_CONFIG_HOME", "explicit-root"),
            ("XDG_CONFIG_HOME", "xdg-root"),
            ("HOME", "home-root"),
            ("LOCALAPPDATA", "local-root"),
        ];
        for windows in [false, true] {
            assert_eq!(
                choose(Some(Path::new("chosen.json")), &values, windows).unwrap(),
                Path::new("chosen.json")
            );
            assert_eq!(
                choose(None, &values, windows).unwrap(),
                Path::new("explicit-root/config.json")
            );
            assert_eq!(
                choose(None, &values[1..], windows).unwrap(),
                Path::new("xdg-root/workanything/config.json")
            );
            assert_eq!(
                choose(None, &values[2..], windows).unwrap(),
                Path::new("home-root/.config/workanything/config.json")
            );
        }
    }
}
