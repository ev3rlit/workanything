use crate::*;
#[test]
fn wal_backup_is_readable_without_writable_sidecars() {
    let root = std::env::temp_dir().join(format!("wa-backup-{}", store::id()));
    std::fs::create_dir_all(root.join("media")).unwrap();
    let source = rusqlite::Connection::open(root.join("source.db")).unwrap();
    source.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE example(value TEXT); INSERT INTO example VALUES('공동 편집');").unwrap();
    let output = root.join("media/backup.db");
    backup_database(&source, &output).unwrap();
    let header = std::fs::read(&output).unwrap();
    assert_eq!(&header[18..20], &[1, 1]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(root.join("media"), std::fs::Permissions::from_mode(0o500))
            .unwrap();
    }
    let backup =
        rusqlite::Connection::open_with_flags(&output, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .unwrap();
    let value: String = backup
        .query_row("SELECT value FROM example", [], |r| r.get(0))
        .unwrap();
    assert_eq!(value, "공동 편집");
    backup
        .backup(rusqlite::DatabaseName::Main, root.join("restored.db"), None)
        .unwrap();
    drop(backup);
    drop(source);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(root.join("media"), std::fs::Permissions::from_mode(0o700))
            .unwrap();
    }
    std::fs::remove_dir_all(root).unwrap();
}
