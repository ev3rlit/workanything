//! Local project documents. Only the capability-gated owner opens these files.
//! Connections retain an OS lease; a copied file gets a different local mount.
use crate::{personal_owner as owner, store, ApiError, ApiResult};
use fs2::FileExt;
use rusqlite::{params, Connection, OpenFlags};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    collections::HashMap,
    fs::{File, OpenOptions},
    path::{Path, PathBuf},
    time::Duration,
};

const RECENTS: &str = "projectFiles";

fn bad(message: &str) -> ApiError {
    ApiError::bad("PROJECT_FILE", message)
}
fn io(_: std::io::Error) -> ApiError {
    bad("프로젝트 파일에 접근하지 못했습니다. 위치와 쓰기 권한을 확인하세요")
}
fn field<'a>(p: &'a Value, key: &str) -> ApiResult<&'a str> {
    p[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| bad("프로젝트 파일 대상을 확인하세요"))
}
use wa_project_store::identity;

struct Mount {
    db: Connection,
    _lease: File,
    identity: String,
    path: PathBuf,
    read_only: bool,
    stamp: RefCell<(u64, Option<std::time::SystemTime>, u64)>,
}
impl Drop for Mount {
    fn drop(&mut self) {
        // A worker can briefly inherit the open file description between fork
        // and exec. Closing only our fd then leaves its flock alive in that
        // child; explicit unlock makes a user's Close immediately effective.
        let _ = FileExt::unlock(&self._lease);
    }
}
impl Mount {
    fn check(&self) -> ApiResult<()> {
        let metadata = std::fs::metadata(&self.path).map_err(io)?;
        if identity(&metadata, &self.path)? != self.identity {
            return Err(bad("프로젝트 파일이 이동되거나 교체되었습니다. 현재 편집을 보존하고 파일을 다시 여세요"));
        }
        let next = (
            metadata.len(),
            metadata.modified().ok(),
            self.db.total_changes(),
        );
        let previous = *self.stamp.borrow();
        if (next.0, next.1) != (previous.0, previous.1) && next.2 == previous.2 {
            return Err(bad(
                "프로젝트 파일이 외부에서 변경되었습니다. 현재 편집을 보존하고 다시 여세요",
            ));
        }
        *self.stamp.borrow_mut() = next;
        Ok(())
    }
    fn committed(&self) {
        if let Ok(m) = std::fs::metadata(&self.path) {
            *self.stamp.borrow_mut() = (m.len(), m.modified().ok(), self.db.total_changes());
        }
    }
}
pub struct Registry {
    private: PathBuf,
    mounts: HashMap<String, Mount>,
}
impl Registry {
    pub fn restore(&mut self, private: &Connection, session: Option<&str>) -> ApiResult<()> {
        if let Some(session) = session.filter(|s| !s.is_empty()) {
            if !self.mounts.contains_key(session) {
                let saved = owner::get(private, RECENTS, session)?
                    .ok_or_else(|| bad("프로젝트 파일을 다시 여세요"))?;
                self.open(private, Path::new(field(&saved, "path")?))?;
            }
        }
        Ok(())
    }
    pub fn committed(&self, session: Option<&str>) {
        if let Some(mount) = session.and_then(|s| self.mounts.get(s)) {
            mount.committed();
        }
    }
    pub fn new(private: &Path) -> Self {
        Self {
            private: private.to_owned(),
            mounts: HashMap::new(),
        }
    }
    pub fn connection(&self, session: Option<&str>) -> ApiResult<Option<&Connection>> {
        let Some(session) = session.filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        let mount = self
            .mounts
            .get(session)
            .ok_or_else(|| bad("열린 프로젝트를 찾지 못했습니다. 파일을 다시 여세요"))?;
        mount.check()?;
        Ok(Some(&mount.db))
    }
    pub fn header_connection(
        &self,
        headers: &axum::http::HeaderMap,
    ) -> ApiResult<Option<&Connection>> {
        self.connection(
            headers
                .get("x-wa-project-session")
                .and_then(|v| v.to_str().ok()),
        )
    }
    pub fn manage(&mut self, private: &Connection, action: &str, p: &Value) -> ApiResult<Value> {
        match action {
            "listProjectFiles" => {
                let mut records = owner::all(private, RECENTS)?;
                records.sort_by_key(|r| std::cmp::Reverse(r["openedAt"].as_i64().unwrap_or(0)));
                for r in &mut records {
                    r["missing"] = json!(!Path::new(r["path"].as_str().unwrap_or("")).is_file());
                }
                Ok(json!(records))
            }
            "openProjectFile" | "createProjectFile" => {
                let path = PathBuf::from(field(p, "path")?);
                if !path.is_absolute() {
                    return Err(bad("프로젝트 파일은 절대 경로로 선택하세요"));
                }
                let create = action == "createProjectFile";
                if create {
                    let parent = path.parent().ok_or_else(|| bad("저장 위치를 확인하세요"))?;
                    let temporary = parent.join(format!(".wa-{}.tmp", store::id()));
                    let reservation = OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(&temporary)
                        .map_err(io)?;
                    drop(reservation);
                    let result: ApiResult<()> = (|| {
                        create_document(&temporary, p["title"].as_str().unwrap_or("제목 없음"))?;
                        File::open(&temporary).map_err(io)?.sync_all().map_err(io)?;
                        std::fs::hard_link(&temporary, &path).map_err(io)?;
                        #[cfg(unix)]
                        File::open(parent).and_then(|f| f.sync_all()).map_err(io)?;
                        Ok(())
                    })();
                    let _ = std::fs::remove_file(&temporary);
                    result?;
                }
                self.open(private, &path).map(|mut value| {
                    value["created"] = json!(create);
                    value
                })
            }
            "closeProjectFile" => {
                self.mounts.remove(field(p, "session")?);
                Ok(Value::Null)
            }
            "forgetProjectFile" => {
                let session = field(p, "session")?;
                self.mounts.remove(session);
                private.execute(
                    "DELETE FROM personal_records WHERE bucket=? AND id=?",
                    params![RECENTS, session],
                )?;
                Ok(Value::Null)
            }
            "saveProjectCopy" | "exportPersonalProject" => {
                let path = PathBuf::from(field(p, "path")?);
                if !path.is_absolute() || path.exists() {
                    return Err(bad(
                        "사본은 새 파일 이름으로 저장하세요. 기존 파일은 보존합니다",
                    ));
                }
                let parent = path.parent().ok_or_else(|| bad("저장 위치를 확인하세요"))?;
                let temporary = parent.join(format!(".wa-{}.tmp", store::id()));
                let result: ApiResult<()> = (|| {
                    if action == "saveProjectCopy" {
                        let session = field(p, "session")?;
                        let source = if p["recover"] == true {
                            &self.mounts.get(session).ok_or_else(ApiError::not_found)?.db
                        } else {
                            self.connection(Some(session))?
                                .ok_or_else(ApiError::not_found)?
                        };
                        source.backup(rusqlite::DatabaseName::Main, &temporary, None)?;
                    } else {
                        export_project(private, &temporary, field(p, "projectId")?)?;
                    }
                    let copy = Connection::open(&temporary)?;
                    copy.pragma_update(None, "journal_mode", "DELETE")?;
                    validate(&copy)?;
                    if let Some(snapshots) = p["snapshots"]
                        .as_array()
                        .filter(|values| !values.is_empty())
                    {
                        copy.execute(
                            "ATTACH DATABASE ? AS wa_private",
                            [self.private.to_string_lossy().as_ref()],
                        )?;
                        copy.execute_batch("CREATE TEMP TABLE wa_project_context(session TEXT NOT NULL); INSERT INTO wa_project_context VALUES('recovery-copy');")?;
                        for snapshot in snapshots {
                            owner::execute(&copy, "saveDocument", snapshot)?;
                        }
                    }
                    drop(copy);
                    File::open(&temporary).map_err(io)?.sync_all().map_err(io)?;
                    // Hard-link publishes without replacing a file created concurrently.
                    std::fs::hard_link(&temporary, &path).map_err(io)?;
                    #[cfg(unix)]
                    File::open(parent).and_then(|f| f.sync_all()).map_err(io)?;
                    Ok(())
                })();
                let _ = std::fs::remove_file(&temporary);
                result?;
                self.open(private, &path)
            }
            _ => Err(bad("지원하지 않는 프로젝트 파일 동작입니다")),
        }
    }
    fn open(&mut self, private: &Connection, path: &Path) -> ApiResult<Value> {
        let path = std::fs::canonicalize(path).map_err(io)?;
        let metadata = std::fs::metadata(&path).map_err(io)?;
        if !metadata.is_file() {
            return Err(bad("일반 프로젝트 파일을 선택하세요"));
        }
        let id = identity(&metadata, &path)?;
        if let Some((session, mount)) = self.mounts.iter().find(|(_, m)| m.identity == id) {
            mount.check()?;
            let record = descriptor(&mount.db, session, &path, mount.read_only)?;
            owner::put(private, RECENTS, session, &record)?;
            return Ok(record);
        }
        let db = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .or_else(|_| Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY))?;
        let read_only = db.is_readonly(rusqlite::DatabaseName::Main)?;
        // A lease on the DB inode conflicts with SQLite on macOS; SQLite's
        // exclusive locking mode in turn retains a journal after a crash.
        // Keep the process lease outside the document, keyed by stable file ID.
        let lease = wa_project_store::lease(&path, read_only)?;
        db.busy_timeout(Duration::from_secs(5))?;
        validate(&db)?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")?;
        if !read_only {
            db.execute_batch("PRAGMA main.journal_mode=DELETE; PRAGMA main.synchronous=FULL;")?;
        }
        let previous = owner::all(private, RECENTS)?
            .into_iter()
            .find(|r| r["path"] == path.to_string_lossy().as_ref());
        let session = previous
            .as_ref()
            .and_then(|r| r["session"].as_str())
            .map(str::to_owned)
            .unwrap_or_else(store::id);
        // ATTACH is a connection setting; private paths/credentials never enter the project.
        db.execute(
            "ATTACH DATABASE ? AS wa_private",
            [self.private.to_string_lossy().as_ref()],
        )?;
        db.execute_batch("CREATE TEMP TABLE wa_project_context(session TEXT NOT NULL);")?;
        db.execute("INSERT INTO wa_project_context VALUES(?)", [&session])?;
        let record = descriptor(&db, &session, &path, read_only)?;
        owner::put(private, RECENTS, &session, &record)?;
        let stamp = std::fs::metadata(&path).map_err(io)?;
        let stamp = RefCell::new((stamp.len(), stamp.modified().ok(), db.total_changes()));
        self.mounts.insert(
            session,
            Mount {
                db,
                _lease: lease,
                identity: id,
                path,
                read_only,
                stamp,
            },
        );
        Ok(record)
    }
}

fn descriptor(db: &Connection, session: &str, path: &Path, read_only: bool) -> ApiResult<Value> {
    let projects = owner::all(db, "projects")?;
    Ok(
        json!({"session":session,"path":path.to_string_lossy(),"title":projects[0]["title"],"projectId":projects[0]["id"],"readOnly":read_only,"openedAt":store::now()}),
    )
}
fn initialize(db: &Connection) -> ApiResult<()> {
    Ok(wa_project_store::initialize(db)?)
}
fn create_document(path: &Path, title: &str) -> ApiResult<()> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    initialize(&db)?;
    let project = owner::execute(&db, "createPersonalProject", &json!({"title":title}))?;
    owner::execute(
        &db,
        "createPersonalCanvas",
        &json!({"projectId":project["id"],"title":"새 캔버스"}),
    )?;
    Ok(())
}
fn validate(db: &Connection) -> ApiResult<()> {
    Ok(wa_project_store::validate(db)?)
}
fn export_project(source: &Connection, target: &Path, project: &str) -> ApiResult<()> {
    let output = Connection::open(target)?;
    initialize(&output)?;
    let tx = output.unchecked_transaction()?;
    let project_value = owner::get(source, "projects", project)?.ok_or_else(ApiError::not_found)?;
    owner::put(&output, "projects", project, &project_value)?;
    for canvas in owner::all(source, "canvases")?
        .iter()
        .filter(|c| c["projectId"] == project)
    {
        let id = canvas["id"].as_str().ok_or_else(ApiError::internal)?;
        let mut portable = canvas.clone();
        portable.as_object_mut().unwrap().remove("view");
        owner::put(&output, "canvases", id, &portable)?;
        let prefix = format!("{id}:");
        let mut history=source.prepare("SELECT id,value FROM personal_records WHERE bucket='pluginHistory' AND substr(id,1,length(?))=?")?;
        for entry in history.query_map(params![prefix, prefix], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })? {
            let (key, value) = entry?;
            owner::put(
                &output,
                "pluginHistory",
                &key,
                &serde_json::from_str(&value).map_err(|_| ApiError::internal())?,
            )?;
        }
        for (table, columns, key) in [
            ("personal_documents", "id,state,revision", "id"),
            (
                "personal_assets",
                "id,canvas_id,name,mime,bytes",
                "canvas_id",
            ),
            (
                "personal_commands",
                "canvas_id,key,digest,result",
                "canvas_id",
            ),
            ("personal_events", "seq,canvas_id,delta,actor", "canvas_id"),
        ] {
            let mut query =
                source.prepare(&format!("SELECT {columns} FROM {table} WHERE {key}=?"))?;
            let count = query.column_count();
            let placeholders = vec!["?"; count].join(",");
            let mut rows = query.query([id])?;
            while let Some(row) = rows.next()? {
                let values = (0..count)
                    .map(|i| row.get::<_, rusqlite::types::Value>(i))
                    .collect::<Result<Vec<_>, _>>()?;
                output.execute(
                    &format!("INSERT INTO {table}({columns}) VALUES({placeholders})"),
                    rusqlite::params_from_iter(values),
                )?;
            }
        }
    }
    let mut assets = output.prepare("SELECT id,bytes FROM personal_assets")?;
    for entry in assets.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
    })? {
        let (id, bytes) = entry?;
        output.execute(
            "INSERT INTO project_asset_hashes VALUES(?,?)",
            params![id, store::digest(&bytes)],
        )?;
    }
    drop(assets);
    tx.commit()?;
    Ok(())
}

/// Only whitelisted document buckets go into the portable file. Device records
/// live in the attached private DB, with per-file job/transfer namespaces.
pub(crate) fn record_location(db: &Connection, bucket: &str, id: &str) -> (String, String) {
    let session: Option<String> = db
        .query_row("SELECT session FROM temp.wa_project_context", [], |r| {
            r.get(0)
        })
        .ok();
    let Some(session) = session else {
        return ("personal_records".into(), bucket.into());
    };
    let portable = matches!(
        bucket,
        "projects" | "canvases" | "pluginHistory" | "projectBindings" | "projectDefinitions"
    ) || (bucket == "meta" && id != "workerId");
    if portable {
        return ("main.personal_records".into(), bucket.into());
    }
    let scoped = matches!(
        bucket,
        "transfers" | "agents.runs" | "agents.receipts" | "projectViews" | "image-input-history"
    );
    (
        "wa_private.personal_records".into(),
        if scoped {
            format!("{bucket}:{session}")
        } else {
            bucket.into()
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use wa_project_store::VERSION;
    #[test]
    fn native_store_and_desktop_owner_exchange_the_same_project() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mobile.wa");
        let native = wa_project_store::Project::create(&path, "모바일 원본", "iPad 실험").unwrap();
        let workspace = native.workspace().unwrap();
        let canvas = workspace["canvases"][0]["id"].as_str().unwrap().to_owned();
        let asset = native
            .put_asset(&canvas, "첨부.txt", "text/plain", "첨부 원문".as_bytes())
            .unwrap();
        let command = serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"native","operations":[{"type":"create","object":{"id":"note","kind":"sticky","title":"메모","text":"iPad 한글","x":10,"y":20,"width":200,"height":100,"z":0,"color":"#fff3a3","data":{"opaque":{"keep":true}},"contentVersion":1}}]})).unwrap();
        let state = wa_core::command(&native.read(&canvas).unwrap().0, &command)
            .unwrap()
            .0;
        native.save(&canvas, &state, |_, _| Ok(())).unwrap();
        let s = crate::Store::open(&dir.path().join("private.db")).unwrap();
        let mut files = Registry::new(&dir.path().join("private.db"));
        assert!(files
            .manage(&s.db, "openProjectFile", &json!({"path":path}))
            .is_err());
        drop(native);
        let opened = files
            .manage(&s.db, "openProjectFile", &json!({"path":path}))
            .unwrap();
        let session = opened["session"].as_str().unwrap();
        let db = files.connection(Some(session)).unwrap().unwrap();
        let read = owner::execute(db, "readDocument", &json!({"id":canvas})).unwrap();
        assert_eq!(read["objects"][0]["text"], "iPad 한글");
        let command = json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"desktop","operations":[{"type":"textDelete","id":"note","index":0,"length":7},{"type":"textInsert","id":"note","index":0,"text":"데스크톱 왕복"}]});
        owner::execute(db, "command", &json!({"id":canvas,"command":command})).unwrap();
        files
            .manage(&s.db, "closeProjectFile", &json!({"session":session}))
            .unwrap();
        let native = wa_project_store::Project::open(&path).unwrap();
        let objects =
            wa_project_store::persisted_objects(&native.read(&canvas).unwrap().0).unwrap();
        assert_eq!(objects[0].text, "데스크톱 왕복");
        assert_eq!(objects[0].data["opaque"]["keep"], true);
        assert_eq!(native.asset(&asset).unwrap().1, "첨부 원문".as_bytes());
    }
    #[test]
    fn file_roundtrip_copies_isolation_and_private_records() {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::Store::open(&dir.path().join("private.db")).unwrap();
        let mut files = Registry::new(&dir.path().join("private.db"));
        let path = dir.path().join("한글.wa");
        let opened = files
            .manage(
                &s.db,
                "createProjectFile",
                &json!({"path":path,"title":"한글"}),
            )
            .unwrap();
        let session = opened["session"].as_str().unwrap();
        let db = files.connection(Some(session)).unwrap().unwrap();
        let workspace = owner::execute(db, "ensurePersonalWorkspace", &Value::Null).unwrap();
        owner::execute(db, "personalAuth", &Value::Null).unwrap();
        owner::put(
            db,
            "agents.adapters",
            "secret",
            &json!({"endpoint":"private-only"}),
        )
        .unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM main.personal_records WHERE bucket='agents.adapters' OR id='workerId'",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        owner::execute(
            db,
            "createPersonalCanvas",
            &json!({"projectId":opened["projectId"],"title":"둘"}),
        )
        .unwrap();
        let copy = files
            .manage(
                &s.db,
                "saveProjectCopy",
                &json!({"session":session,"path":dir.path().join("사본.wa")}),
            )
            .unwrap();
        assert_ne!(copy["session"], opened["session"]);
        let copy_db = files.connection(copy["session"].as_str()).unwrap().unwrap();
        owner::execute(
            copy_db,
            "renamePersonalCanvas",
            &json!({"id":workspace["canvases"][0]["id"],"title":"copy only"}),
        )
        .unwrap();
        let original = files.connection(Some(session)).unwrap().unwrap();
        assert_ne!(
            owner::all(original, "canvases").unwrap()[0]["title"],
            "copy only"
        );
        let inherited_lease = files
            .mounts
            .get(session)
            .unwrap()
            ._lease
            .try_clone()
            .unwrap();
        files
            .manage(&s.db, "closeProjectFile", &json!({"session":session}))
            .unwrap();
        std::fs::rename(&path, dir.path().join("moved.wa")).unwrap();
        let moved = files
            .manage(
                &s.db,
                "openProjectFile",
                &json!({"path":dir.path().join("moved.wa")}),
            )
            .unwrap();
        drop(inherited_lease);
        assert_eq!(
            owner::all(
                files
                    .connection(moved["session"].as_str())
                    .unwrap()
                    .unwrap(),
                "canvases"
            )
            .unwrap()
            .len(),
            2
        );
    }
    #[test]
    fn collision_lock_and_replaced_file_never_recreated() {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::Store::open(&dir.path().join("private.db")).unwrap();
        let mut files = Registry::new(&dir.path().join("private.db"));
        let path = dir.path().join("file.wa");
        let opened = files
            .manage(
                &s.db,
                "createProjectFile",
                &json!({"path":path,"title":"one"}),
            )
            .unwrap();
        let before = std::fs::read(&path).unwrap();
        assert!(files
            .manage(
                &s.db,
                "createProjectFile",
                &json!({"path":path,"title":"two"})
            )
            .is_err());
        assert_eq!(before, std::fs::read(&path).unwrap());
        let mut other = Registry::new(&dir.path().join("private.db"));
        assert!(other
            .manage(&s.db, "openProjectFile", &json!({"path":path}))
            .is_err());
        std::fs::rename(&path, dir.path().join("old.wa")).unwrap();
        assert!(files.connection(opened["session"].as_str()).is_err());
        assert!(!path.exists());
    }
    #[test]
    fn attachment_corruption_and_future_version_preserve_source() {
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join("private.db");
        let s = crate::Store::open(&private).unwrap();
        let mut files = Registry::new(&private);
        let path = dir.path().join("file.wa");
        let record = files
            .manage(
                &s.db,
                "createProjectFile",
                &json!({"path":path,"title":"asset"}),
            )
            .unwrap();
        let session = record["session"].as_str().unwrap();
        let db = files.connection(Some(session)).unwrap().unwrap();
        let canvas = owner::all(db, "canvases").unwrap()[0]["id"].clone();
        let asset = owner::execute(
            db,
            "putPersonalAsset",
            &json!({"canvasId":canvas,"name":"one","mime":"text/plain","base64":"aGVsbG8="}),
        )
        .unwrap();
        files
            .manage(&s.db, "closeProjectFile", &json!({"session":session}))
            .unwrap();
        {
            let db = Connection::open(&path).unwrap();
            db.execute(
                "UPDATE personal_assets SET bytes=? WHERE id=?",
                params![b"wrong".as_slice(), asset["id"].as_str().unwrap()],
            )
            .unwrap();
        }
        let before = std::fs::read(&path).unwrap();
        assert!(files
            .manage(&s.db, "openProjectFile", &json!({"path":path}))
            .is_err());
        assert_eq!(before, std::fs::read(&path).unwrap());
        {
            let db = Connection::open(&path).unwrap();
            db.pragma_update(None, "user_version", VERSION + 1).unwrap();
        }
        assert!(files
            .manage(&s.db, "openProjectFile", &json!({"path":path}))
            .is_err());
    }
    #[test]
    fn failed_source_save_recovers_live_crdt_in_a_new_file() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join("private.db");
        let path = dir.path().join("file.wa");
        let s = crate::Store::open(&private).unwrap();
        let mut files = Registry::new(&private);
        let record = files
            .manage(
                &s.db,
                "createProjectFile",
                &json!({"path":path,"title":"one"}),
            )
            .unwrap();
        let db = files
            .connection(record["session"].as_str())
            .unwrap()
            .unwrap();
        let canvas = owner::all(db, "canvases").unwrap()[0]["id"].clone();
        let doc = wa_core::new_doc();
        let cmd:wa_core::Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"pending","operations":[{"type":"create","object":{"id":"pending","kind":"sticky","x":0,"y":0,"width":200,"height":100,"text":"미저장 원문"}}]})).unwrap();
        let state = wa_core::command(&wa_core::state(&doc), &cmd).unwrap().0;
        std::fs::rename(&path, dir.path().join("old.wa")).unwrap();
        assert!(files.connection(record["session"].as_str()).is_err());
        let copy=files.manage(&s.db,"saveProjectCopy",&json!({"session":record["session"],"path":dir.path().join("recovered.wa"),"recover":true,"snapshots":[{"id":canvas,"state":base64::engine::general_purpose::STANDARD.encode(state)}]})).unwrap();
        let context = owner::execute(
            files.connection(copy["session"].as_str()).unwrap().unwrap(),
            "documentContext",
            &json!({"id":canvas}),
        )
        .unwrap();
        assert_eq!(context["objects"][0]["text"], "미저장 원문");
        assert!(!path.exists());
    }
    #[cfg(unix)]
    #[test]
    fn readonly_file_can_open_workspace_and_bindings_without_mutation() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join("private.db");
        let path = dir.path().join("readonly.wa");
        let s = crate::Store::open(&private).unwrap();
        let mut files = Registry::new(&private);
        let created = files
            .manage(
                &s.db,
                "createProjectFile",
                &json!({"path":path,"title":"read only"}),
            )
            .unwrap();
        files
            .manage(
                &s.db,
                "closeProjectFile",
                &json!({"session":created["session"]}),
            )
            .unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o444)).unwrap();
        let before = std::fs::read(&path).unwrap();
        let opened = files
            .manage(&s.db, "openProjectFile", &json!({"path":path}))
            .unwrap();
        assert_eq!(opened["readOnly"], true);
        let db = files
            .connection(opened["session"].as_str())
            .unwrap()
            .unwrap();
        assert_eq!(
            owner::execute(db, "readPersonalWorkspace", &Value::Null).unwrap()["canvases"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        owner::execute(db, "getProjectBindings", &Value::Null).unwrap();
        assert!(owner::execute(
            db,
            "createPersonalCanvas",
            &json!({"projectId":opened["projectId"],"title":"forbidden"})
        )
        .is_err());
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }
    #[test]
    fn crash_writer() {
        let Ok(file) = std::env::var("WA_PROJECT_CRASH_PATH") else {
            return;
        };
        let private = std::env::var("WA_PROJECT_PRIVATE_PATH").unwrap();
        let s = crate::Store::open(Path::new(&private)).unwrap();
        let mut files = Registry::new(Path::new(&private));
        let record = files
            .manage(&s.db, "openProjectFile", &json!({"path":file}))
            .unwrap();
        let db = files
            .connection(record["session"].as_str())
            .unwrap()
            .unwrap();
        db.execute_batch("BEGIN IMMEDIATE").unwrap();
        owner::execute_uncommitted(
            db,
            "renamePersonalProject",
            &json!({"id":record["projectId"],"title":"committed child"}),
        )
        .unwrap();
        if std::env::var_os("WA_PROJECT_COMMIT").is_some() {
            db.execute_batch("COMMIT").unwrap();
        }
        std::process::exit(77);
    }
    #[test]
    fn process_crash_recovers_last_committed_project() {
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join("private.db");
        let path = dir.path().join("file.wa");
        {
            let s = crate::Store::open(&private).unwrap();
            let mut files = Registry::new(&private);
            files
                .manage(
                    &s.db,
                    "createProjectFile",
                    &json!({"path":path,"title":"before"}),
                )
                .unwrap();
        }
        for committed in [false, true] {
            let mut child = std::process::Command::new(std::env::current_exe().unwrap());
            child
                .args(["--exact", "project_files::tests::crash_writer"])
                .env("WA_PROJECT_CRASH_PATH", &path)
                .env("WA_PROJECT_PRIVATE_PATH", &private);
            if committed {
                child.env("WA_PROJECT_COMMIT", "1");
            }
            assert_eq!(child.status().unwrap().code(), Some(77));
            let s = crate::Store::open(&private).unwrap();
            let mut files = Registry::new(&private);
            let opened = files
                .manage(&s.db, "openProjectFile", &json!({"path":path}))
                .unwrap();
            assert_eq!(
                opened["title"],
                if committed {
                    "committed child"
                } else {
                    "before"
                }
            );
        }
        assert!(!path.with_file_name("file.wa-journal").exists());
    }
}
