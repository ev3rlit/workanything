//! Single-owner native adapter. Paths are supplied by a trusted host, never web content.
use crate::{bad, digest, records, Connection, Result};
use fs2::FileExt;
use rusqlite::{params, OpenFlags};
use serde_json::{json, Value};
use std::{fs::File, path::Path};

pub struct Project {
    db: Connection,
    lease: File,
}
impl Drop for Project {
    fn drop(&mut self) {
        let _ = FileExt::unlock(&self.lease);
    }
}
impl Project {
    pub fn open(path: &Path) -> Result<Self> {
        let lease = crate::lease(path, false)?;
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.execute_batch("PRAGMA trusted_schema=OFF;")?;
        crate::validate(&db)?;
        db.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;")?;
        Ok(Self { db, lease })
    }
    /// No overwrite and no automatic conversion of an existing file.
    pub fn create(path: &Path, title: &str, canvas_title: &str) -> Result<Self> {
        if [title, canvas_title]
            .iter()
            .any(|value| value.trim().is_empty() || value.len() > 500)
        {
            return Err(bad("프로젝트 제목을 확인하세요"));
        }
        let pending =
            tempfile::NamedTempFile::new_in(path.parent().ok_or_else(|| bad("저장 위치 오류"))?)
                .map_err(|e| bad(&e.to_string()))?;
        let db = Connection::open_with_flags(pending.path(), OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        crate::initialize(&db)?;
        let tx = db.unchecked_transaction()?;
        let project = uuid::Uuid::new_v4().to_string();
        let canvas = uuid::Uuid::new_v4().to_string();
        for (bucket, id, value) in [
            (
                "projects",
                project.clone(),
                json!({"id":project,"title":title,"role":"admin"}),
            ),
            (
                "canvases",
                canvas.clone(),
                json!({"id":canvas,"projectId":project,"title":canvas_title.trim()}),
            ),
            ("meta", "lastCanvasId".into(), json!(canvas)),
        ] {
            db.execute(
                "INSERT INTO personal_records VALUES(?,?,?)",
                params![bucket, id, value.to_string()],
            )?;
        }
        tx.commit()?;
        drop(db);
        pending
            .as_file()
            .sync_all()
            .map_err(|e| bad(&e.to_string()))?;
        pending
            .persist_noclobber(path)
            .map_err(|e| bad(&e.to_string()))?;
        #[cfg(unix)]
        File::open(path.parent().unwrap())
            .and_then(|f| f.sync_all())
            .map_err(|e| bad(&e.to_string()))?;
        Self::open(path)
    }
    pub fn workspace(&self) -> Result<Value> {
        Ok(
            json!({"projects":records(&self.db,"projects")?,"canvases":records(&self.db,"canvases")?}),
        )
    }
    fn require_canvas(&self, id: &str) -> Result<()> {
        if !records(&self.db, "canvases")?.iter().any(|c| c["id"] == id) {
            return Err(bad("캔버스를 찾을 수 없습니다"));
        }
        Ok(())
    }
    pub fn read(&self, id: &str) -> Result<(Vec<u8>, String)> {
        self.require_canvas(id)?;
        crate::read_document(&self.db, id)
    }
    /// The caller supplies its capability checks inside the same transaction as commit.
    pub fn save(
        &self,
        id: &str,
        update: &[u8],
        check: impl FnOnce(&[wa_core::Object], &[wa_core::Object]) -> Result<()>,
    ) -> Result<(Vec<u8>, String)> {
        self.require_canvas(id)?;
        let tx = self.db.unchecked_transaction()?;
        let (before, revision) = self.read(id)?;
        let (merged, objects) = wa_core::merge(&before, update)?;
        check(&crate::persisted_objects(&before)?, &objects)?;
        let revision = if merged == before {
            revision
        } else {
            uuid::Uuid::new_v4().to_string()
        };
        crate::write_document(&self.db, id, &merged, &revision)?;
        tx.commit()?;
        Ok((merged, revision))
    }
    pub fn asset(&self, id: &str) -> Result<(String, Vec<u8>)> {
        let (mime,bytes,hash): (String,Vec<u8>,String) = self.db.query_row("SELECT a.mime,a.bytes,h.sha256 FROM personal_assets a JOIN project_asset_hashes h ON a.id=h.id WHERE a.id=?",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        if digest(&bytes) != hash {
            return Err(bad("첨부 해시가 일치하지 않습니다"));
        }
        Ok((mime, bytes))
    }
    pub fn put_asset(&self, canvas: &str, name: &str, mime: &str, bytes: &[u8]) -> Result<String> {
        self.require_canvas(canvas)?;
        if bytes.len() > 16 * 1024 * 1024 {
            return Err(bad("첨부파일은 최대 16MiB입니다"));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let tx = self.db.unchecked_transaction()?;
        self.db.execute(
            "INSERT INTO personal_assets VALUES(?,?,?,?,?)",
            params![id, canvas, name, mime, bytes],
        )?;
        self.db.execute(
            "INSERT INTO project_asset_hashes VALUES(?,?)",
            params![id, digest(bytes)],
        )?;
        tx.commit()?;
        Ok(id)
    }
}
