use crate::{bad, Result};
use fs2::FileExt;
use std::{
    fs::{File, OpenOptions},
    path::Path,
};
fn io(error: std::io::Error) -> crate::Error {
    bad(&error.to_string())
}
pub fn identity(meta: &std::fs::Metadata, _path: &Path) -> Result<String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!("{}:{}", meta.dev(), meta.ino()))
    }
    #[cfg(windows)]
    {
        use std::hash::{Hash, Hasher};
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        same_file::Handle::from_path(_path)
            .map_err(io)?
            .hash(&mut hash);
        Ok(format!("windows:{:016x}", hash.finish()))
    }
}

pub fn lease(path: &Path, read_only: bool) -> Result<File> {
    let id = identity(&std::fs::metadata(path).map_err(io)?, path)?;
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .unwrap_or_default();
    let namespace = crate::digest(home.to_string_lossy().as_bytes());
    let directory =
        std::env::temp_dir().join(format!("workanything-project-locks-{}", &namespace[..16]));
    if std::fs::symlink_metadata(&directory)
        .is_ok_and(|m| m.file_type().is_symlink() || !m.is_dir())
    {
        return Err(bad("기기 프로젝트 잠금 위치를 확인하세요"));
    }
    std::fs::create_dir_all(&directory).map_err(io)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o700)).map_err(io)?;
    }
    let lock_path = directory.join(crate::digest(id.as_bytes()));
    if std::fs::symlink_metadata(&lock_path)
        .is_ok_and(|m| m.file_type().is_symlink() || !m.is_file())
    {
        return Err(bad("기기 프로젝트 잠금 파일을 확인하세요"));
    }
    let mut options = OpenOptions::new();
    options.create(true).truncate(false).read(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let lease = options.open(lock_path).map_err(io)?;
    if read_only {
        FileExt::try_lock_shared(&lease)
    } else {
        FileExt::try_lock_exclusive(&lease)
    }
    .map_err(|_| bad("다른 앱이 이 프로젝트를 사용 중입니다. 해당 앱에서 닫고 다시 여세요"))?;

    Ok(lease)
}
