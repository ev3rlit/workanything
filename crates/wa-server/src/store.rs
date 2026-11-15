use crate::{ApiError, ApiResult};
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rand_core::OsRng;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn id() -> String {
    Uuid::new_v4().to_string()
}
pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub struct Store {
    pub db: Connection,
    pub project_files: crate::project_files::Registry,
}
pub struct ApplyRequest<'a> {
    pub key: &'a str,
    pub payload: &'a Value,
    pub expected: Option<&'a str>,
    pub command: Option<&'a wa_core::Command>,
    pub update: Option<&'a [u8]>,
}
impl Store {
    pub fn open(path: &Path) -> ApiResult<Self> {
        let probe = crate::operations::inspect(path)?;
        if !probe.compatible {
            return Err(ApiError::bad(
                "SCHEMA_VERSION",
                "새 버전의 데이터베이스입니다. 원본을 보존하고 서버를 업그레이드하세요",
            ));
        }
        if probe.upgrade_required {
            let source =
                Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            crate::operations::before_upgrade(&source, path)?;
        }
        let db = Connection::open(path)?;
        db.busy_timeout(std::time::Duration::from_secs(5))?;
        db.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY;",
        )?;
        db.execute_batch("BEGIN IMMEDIATE;")?;
        let initialized = (|| -> ApiResult<()> {
            db.execute_batch("
        CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,title TEXT NOT NULL,created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS members(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id),role TEXT NOT NULL CHECK(role IN ('viewer','editor','admin')),PRIMARY KEY(project_id,user_id));
        CREATE TABLE IF NOT EXISTS canvases(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,title TEXT NOT NULL,state BLOB NOT NULL,revision TEXT NOT NULL,updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS requests(canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,user_id TEXT NOT NULL,key TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(canvas_id,user_id,key));
        CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY AUTOINCREMENT,canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,user_id TEXT NOT NULL,revision TEXT NOT NULL,reason TEXT NOT NULL,state BLOB NOT NULL,created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS review_initializations(id TEXT PRIMARY KEY,canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,before_revision TEXT NOT NULL,after_revision TEXT NOT NULL,before_state BLOB NOT NULL,delta BLOB NOT NULL,object_ids TEXT NOT NULL,source_sha256 TEXT NOT NULL,created INTEGER NOT NULL,UNIQUE(canvas_id,user_id,request_key));
        CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,bytes BLOB NOT NULL,created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS plugins(id TEXT PRIMARY KEY,manifest TEXT NOT NULL,created_by TEXT NOT NULL REFERENCES users(id));
        ")?;
            crate::plugins::initialize(&db)?;
            crate::identity::initialize(&db)?;
            crate::review::initialize(&db)?;
            crate::snapshots::initialize(&db)?;
            crate::agents::initialize(&db)?;
            crate::media::initialize(&db)?;
            crate::dashboard::initialize(&db)?;
            crate::operations::initialize(&db)?;
            crate::personal_copy::initialize(&db)?;
            crate::personal_owner::initialize(&db)?;
            crate::personal_agents::initialize(&db)?;
            db.execute(
                "INSERT OR IGNORE INTO schema_migrations VALUES(?,?,?)",
                params![
                    crate::operations::DATABASE_SCHEMA,
                    probe.database_schema_version,
                    now()
                ],
            )?;
            db.pragma_update(None, "application_id", crate::operations::APPLICATION_ID)?;
            db.pragma_update(None, "user_version", crate::operations::DATABASE_SCHEMA)?;
            Ok(())
        })();
        if let Err(error) = initialized {
            db.execute_batch("ROLLBACK;")?;
            return Err(error);
        }
        db.execute_batch("COMMIT;")?;
        crate::operations::private_permissions(path, false)?;
        Ok(Self {
            db,
            project_files: crate::project_files::Registry::new(path),
        })
    }
    pub fn register(&self, email: &str, name: &str, password: &str) -> ApiResult<Value> {
        let email = email.trim().to_lowercase();
        if email.len() > 254
            || !email.contains('@')
            || name.trim().is_empty()
            || name.len() > 100
            || password.len() < 12
            || password.len() > 1024
        {
            return Err(ApiError::bad(
                "VALIDATION_FAILED",
                "이름·이메일과 12자 이상의 비밀번호가 필요합니다",
            ));
        }
        if self
            .db
            .query_row("SELECT id FROM users WHERE email=?", [&email], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
            .is_some()
        {
            return Err(ApiError::bad("ACCOUNT_EXISTS", "이미 등록된 이메일입니다"));
        }
        let hash = Argon2::default()
            .hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng))
            .map_err(|_| ApiError::internal())?
            .to_string();
        let user = id();
        self.db.execute(
            "INSERT INTO users VALUES(?,?,?,?)",
            params![user, email, name.trim(), hash],
        )?;
        self.session(&user)
    }
    pub fn login(&self, email: &str, password: &str) -> ApiResult<Value> {
        let found = self
            .db
            .query_row(
                "SELECT id,password FROM users WHERE email=?",
                [email.trim().to_lowercase()],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?;
        let Some((user, hash)) = found else {
            return Err(ApiError::unauthorized());
        };
        let parsed = PasswordHash::new(&hash).map_err(|_| ApiError::internal())?;
        if Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_err()
        {
            return Err(ApiError::unauthorized());
        }
        self.session(&user)
    }
    pub(crate) fn session(&self, user: &str) -> ApiResult<Value> {
        crate::identity::ensure_active(&self.db, user)?;
        let token = format!("{}{}", id().replace('-', ""), id().replace('-', ""));
        self.db.execute(
            "INSERT INTO sessions VALUES(?,?,?)",
            params![digest(token.as_bytes()), user, now() + 86400 * 30],
        )?;
        Ok(json!({"token":token,"user":self.user(user)?}))
    }
    pub fn user(&self, user: &str) -> ApiResult<Value> {
        let mut result=self.db.query_row("SELECT id,name,email FROM users WHERE id=?",[user],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"email":r.get::<_,String>(2)?})))?;
        crate::identity::decorate_user(&self.db, &mut result)?;
        Ok(result)
    }
    pub fn authenticate(&self, token: &str) -> ApiResult<String> {
        let user: String = self
            .db
            .query_row(
                "SELECT user_id FROM sessions WHERE hash=? AND expires>?",
                params![digest(token.as_bytes()), now()],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(ApiError::unauthorized)?;
        crate::identity::ensure_active(&self.db, &user)?;
        Ok(user)
    }
    pub fn role(&self, user: &str, project: &str, write: bool) -> ApiResult<String> {
        let role: Option<String> = self
            .db
            .query_row(
                "SELECT role FROM members WHERE project_id=? AND user_id=?",
                params![project, user],
                |r| r.get(0),
            )
            .optional()?;
        match role {
            Some(role) if !write || role != "viewer" => Ok(role),
            _ => Err(ApiError::forbidden()),
        }
    }
    pub fn admin(&self, user: &str, project: &str) -> ApiResult<()> {
        if self.role(user, project, true)? != "admin" {
            return Err(ApiError::forbidden());
        }
        Ok(())
    }
    pub fn canvas_project(&self, canvas: &str) -> ApiResult<String> {
        self.db
            .query_row(
                "SELECT project_id FROM canvases WHERE id=?",
                [canvas],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(ApiError::not_found)
    }
    pub fn projects(&self, user: &str) -> ApiResult<Value> {
        let mut stmt=self.db.prepare("SELECT p.id,p.title,m.role FROM projects p JOIN members m ON p.id=m.project_id WHERE m.user_id=? ORDER BY p.created,p.id")?;
        let rows=stmt.query_map([user],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"role":r.get::<_,String>(2)?})))?.collect::<Result<Vec<_>,_>>()?;
        Ok(json!({"projects":rows}))
    }
    pub fn create_project(&mut self, user: &str, title: &str) -> ApiResult<Value> {
        valid_title(title)?;
        let project = id();
        let tx = self.db.transaction()?;
        tx.execute(
            "INSERT INTO projects VALUES(?,?,?)",
            params![project, title.trim(), now()],
        )?;
        tx.execute(
            "INSERT INTO members VALUES(?,?,'admin')",
            params![project, user],
        )?;
        tx.commit()?;
        Ok(json!({"project":{"id":project,"title":title.trim(),"role":"admin"}}))
    }
    pub fn canvases(&self, user: &str, project: &str) -> ApiResult<Value> {
        self.role(user, project, false)?;
        let mut stmt = self
            .db
            .prepare("SELECT id,title FROM canvases WHERE project_id=? ORDER BY updated DESC,id")?;
        let rows=stmt.query_map([project],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"projectId":project})))?.collect::<Result<Vec<_>,_>>()?;
        Ok(json!({"canvases":rows}))
    }
    pub fn create_canvas(&self, user: &str, project: &str, title: &str) -> ApiResult<Value> {
        self.create_canvas_seeded(user, project, title, Vec::new())
    }
    pub fn create_canvas_seeded(
        &self,
        user: &str,
        project: &str,
        title: &str,
        initial_objects: Vec<wa_core::Object>,
    ) -> ApiResult<Value> {
        self.role(user, project, true)?;
        valid_title(title)?;
        let canvas = id();
        let revision = id();
        let empty = wa_core::state(&wa_core::new_doc());
        let tx = rusqlite::Transaction::new_unchecked(
            &self.db,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let state = if initial_objects.is_empty() {
            empty
        } else {
            let command = wa_core::Command {
                protocol_version: wa_core::PROTOCOL_VERSION,
                schema_version: wa_core::SCHEMA_VERSION,
                idempotency_key: format!("canvas-seed:{canvas}"),
                expected_revision: None,
                operations: initial_objects
                    .into_iter()
                    .map(|object| wa_core::Operation::Create { object })
                    .collect(),
            };
            let command = crate::image_input::normalize(&command, &[], |bytes, mime| {
                crate::image_input::team(&self.db, project, bytes, mime)
            })?;
            let (state, _, objects) = wa_core::command(&empty, &command)?;
            // Templates are untrusted input and use the same extension boundary
            // as an ordinary command. No package is installed or run here.
            crate::plugins::validate_change(&self.db, &canvas, &empty, &objects, Some(&command))?;
            crate::review::validate_change(&self.db, &canvas, user, &[], &objects, false)?;
            state
        };
        // Validate the whole seed before the only write: an invalid template
        // cannot leave a partially created team canvas behind.
        self.db.execute(
            "INSERT INTO canvases VALUES(?,?,?,?,?,?)",
            params![canvas, project, title.trim(), state, revision, now()],
        )?;
        tx.commit()?;
        Ok(
            json!({"canvas":{"id":canvas,"title":title.trim(),"projectId":project,"revision":revision}}),
        )
    }
    pub fn canvas(&self, user: &str, canvas: &str) -> ApiResult<Value> {
        let project = self.canvas_project(canvas)?;
        let role = self.role(user, &project, false)?;
        let (title, bytes, revision): (String, Vec<u8>, String) = self.db.query_row(
            "SELECT title,state,revision FROM canvases WHERE id=?",
            [canvas],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        Ok(
            json!({"id":canvas,"projectId":project,"title":title,"role":role,"revision":revision,"state":STANDARD.encode(&bytes),"objects":crate::integrity::persisted_objects(&bytes)?,"schemaVersion":1}),
        )
    }
    pub fn members(&self, user: &str, project: &str) -> ApiResult<Value> {
        self.role(user, project, false)?;
        let mut stmt=self.db.prepare("SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.project_id=?")?;
        let rows=stmt.query_map([project],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"email":r.get::<_,String>(2)?,"role":r.get::<_,String>(3)?})))?.collect::<Result<Vec<_>,_>>()?;
        Ok(json!({"members":rows}))
    }
    pub fn member(&self, user: &str, project: &str, email: &str, role: &str) -> ApiResult<Value> {
        self.admin(user, project)?;
        if !["admin", "editor", "viewer", "none"].contains(&role) {
            return Err(ApiError::bad("VALIDATION_FAILED", "지원하지 않는 역할"));
        }
        let target: String = self
            .db
            .query_row(
                "SELECT id FROM users WHERE email=?",
                [email.trim().to_lowercase()],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| ApiError::bad("USER_NOT_FOUND", "먼저 이 서버에 계정을 등록하세요"))?;
        let previous = self.role(&target, project, false).ok();
        if previous.as_deref() == Some("admin") && role != "admin" {
            let count: i64 = self.db.query_row(
                "SELECT count(*) FROM members WHERE project_id=? AND role='admin'",
                [project],
                |r| r.get(0),
            )?;
            if count <= 1 {
                return Err(ApiError::bad(
                    "LAST_ADMIN",
                    "마지막 관리자는 먼저 다른 관리자를 지정해야 합니다",
                ));
            }
        }
        if role == "none" {
            self.db.execute(
                "DELETE FROM members WHERE project_id=? AND user_id=?",
                params![project, target],
            )?;
        } else {
            self.db.execute("INSERT INTO members VALUES(?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role",params![project,target,role])?;
        }
        Ok(json!({"ok":true}))
    }
    pub fn rename(&self, user: &str, kind: &str, target: &str, title: &str) -> ApiResult<Value> {
        valid_title(title)?;
        if kind == "project" {
            self.admin(user, target)?;
            self.db.execute(
                "UPDATE projects SET title=? WHERE id=?",
                params![title.trim(), target],
            )?;
        } else {
            self.role(user, &self.canvas_project(target)?, true)?;
            self.db.execute(
                "UPDATE canvases SET title=?,updated=? WHERE id=?",
                params![title.trim(), now(), target],
            )?;
        }
        Ok(json!({"ok":true}))
    }
    pub fn delete(&self, user: &str, kind: &str, target: &str) -> ApiResult<Value> {
        let project = if kind == "project" {
            target.to_owned()
        } else {
            self.canvas_project(target)?
        };
        self.admin(user, &project)?;
        let query = if kind == "project" {
            "DELETE FROM projects WHERE id=?"
        } else {
            "DELETE FROM canvases WHERE id=?"
        };
        self.db.execute(query, [target])?;
        Ok(json!({"ok":true}))
    }
    pub fn apply(
        &mut self,
        user: &str,
        canvas: &str,
        request: ApplyRequest<'_>,
    ) -> ApiResult<(Value, Option<Value>)> {
        self.apply_internal(user, canvas, request, None, None)
    }
    pub fn apply_agent(
        &mut self,
        user: &str,
        canvas: &str,
        request: ApplyRequest<'_>,
        receipt: &crate::agents::Receipt,
    ) -> ApiResult<(Value, Option<Value>)> {
        self.apply_internal(user, canvas, request, Some(receipt), None)
    }
    pub fn apply_media(
        &mut self,
        user: &str,
        canvas: &str,
        request: ApplyRequest<'_>,
        receipt: &crate::media::Receipt,
    ) -> ApiResult<(Value, Option<Value>)> {
        self.apply_internal(user, canvas, request, None, Some(receipt))
    }
    fn apply_internal(
        &mut self,
        user: &str,
        canvas: &str,
        request: ApplyRequest<'_>,
        receipt: Option<&crate::agents::Receipt>,
        media_receipt: Option<&crate::media::Receipt>,
    ) -> ApiResult<(Value, Option<Value>)> {
        let ApplyRequest {
            key,
            payload,
            expected,
            command,
            update,
        } = request;
        let path = if command.is_some_and(|command| {
            command
                .operations
                .iter()
                .any(|operation| matches!(operation, wa_core::Operation::Restore { .. }))
        }) {
            "restore"
        } else if command.is_some() {
            "command"
        } else {
            "crdt"
        };
        let _timer = crate::metrics::get()
            .duration
            .with_label_values(&[path])
            .start_timer();
        let project = self.canvas_project(canvas)?;
        self.role(user, &project, true)?;
        if key.is_empty() || key.len() > 256 {
            return Err(ApiError::bad(
                "VALIDATION_FAILED",
                "idempotencyKey는 1~256자여야 합니다",
            ));
        }
        let hash = digest(payload.to_string().as_bytes());
        // The revision/idempotency read and the durable source/audit write use
        // one SQLite write lock, as well as the application Store mutex.
        let tx = rusqlite::Transaction::new_unchecked(
            &self.db,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let old: Option<(String, String)> = self
            .db
            .query_row(
                "SELECT digest,result FROM requests WHERE canvas_id=? AND user_id=? AND key=?",
                params![canvas, user, key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((oldhash, result)) = old {
            if hash != oldhash {
                return Err(ApiError::conflict(
                    "IDEMPOTENCY_CONFLICT",
                    "같은 키에 다른 요청이 저장되어 있습니다",
                ));
            }
            let mut result: Value =
                serde_json::from_str(&result).map_err(|_| ApiError::internal())?;
            if result.get("storage").is_none() {
                result["storage"] =
                    commit_status(result["revision"].as_str().ok_or_else(ApiError::internal)?);
            }
            result["replayed"] = json!(true);
            return Ok((result, None));
        }
        let (bytes, revision): (Vec<u8>, String) = self.db.query_row(
            "SELECT state,revision FROM canvases WHERE id=?",
            [canvas],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if expected.is_some_and(|s| s != revision) {
            return Err(ApiError::conflict(
                "REVISION_CONFLICT",
                "문서가 변경되었습니다. 다시 조회하고 변경 의도를 확인하세요",
            ));
        }
        let initialization = command.is_some_and(|command| {
            !command.operations.is_empty()
                && command.operations.iter().all(|operation| {
                    matches!(operation, wa_core::Operation::InitializeReview { .. })
                })
        });
        let before_objects = if initialization {
            let doc = wa_core::load(&bytes)?;
            let objects = wa_core::review_initialization_objects(&doc)?;
            wa_core::validate_objects(&objects)?;
            objects
        } else {
            crate::integrity::persisted_objects(&bytes)?
        };
        if initialization && expected.is_none() {
            return Err(ApiError::bad(
                "REVISION_REQUIRED",
                "공동 의견 초기화는 현재 expectedRevision이 필요합니다",
            ));
        }
        if initialization
            && command.is_some_and(|command| {
                command.operations.iter().all(|operation| {
                    if let wa_core::Operation::InitializeReview { id } = operation {
                        before_objects
                            .iter()
                            .find(|object| object.id == *id)
                            .and_then(|object| wa_core::official_review(&object.data))
                            .is_some_and(|review| {
                                review["comments"].is_object() && review["votes"].is_object()
                            })
                    } else {
                        false
                    }
                })
            })
        {
            return Err(ApiError::bad(
                "ALREADY_INITIALIZED",
                "공동 의견 기본 맵이 이미 준비되어 있습니다",
            ));
        }
        let restoration = command
            .map(|cmd| crate::snapshots::restore_target(self, user, canvas, cmd))
            .transpose()?
            .flatten();
        let normalized = command
            .map(|cmd| {
                crate::image_input::normalize(cmd, &before_objects, |bytes, mime| {
                    crate::image_input::team(&self.db, &project, bytes, mime)
                })
            })
            .transpose()?;
        let command = normalized.as_ref();
        let (new, delta, objects) = if let Some((target, _)) = &restoration {
            wa_core::restore(&bytes, target)?
        } else if let Some(command) = command {
            wa_core::command(&bytes, command)?
        } else {
            let update = update.ok_or_else(|| ApiError::bad("VALIDATION_FAILED", "변경 누락"))?;
            let (new, objects) = wa_core::merge(&bytes, update)?;
            (new, update.to_vec(), objects)
        };
        crate::image_input::check_change(
            &self.db,
            "team",
            canvas,
            &before_objects,
            &objects,
            restoration.is_some(),
        )?;
        if initialization && delta.len() <= 2 {
            return Err(ApiError::bad(
                "ALREADY_INITIALIZED",
                "공동 의견 기본 맵이 이미 준비되어 있습니다",
            ));
        }
        if !initialization
            && restoration.is_none()
            && objects.iter().any(|object| {
                before_objects
                    .iter()
                    .find(|before| before.id == object.id)
                    .is_some_and(|before| {
                        wa_core::official_review(&before.data).is_none()
                            && wa_core::official_review(&object.data).is_some()
                    })
            })
        {
            return Err(ApiError::bad("REVIEW_INITIALIZATION_REQUIRED","이전 문서의 공동 의견은 InitializeReview 명령으로 먼저 준비하세요. 외래 원문은 자동 변환하지 않습니다"));
        }
        if restoration.is_none() {
            let before = wa_core::review_type_ids(&bytes)?;
            let after = wa_core::review_type_ids(&new)?;
            if before.iter().any(|(id, before)| {
                after.get(id).is_some_and(|after| {
                    before.iter().zip(after).any(|(before, after)| {
                        before
                            .as_ref()
                            .is_some_and(|before| Some(before) != after.as_ref())
                    })
                })
            }) {
                return Err(ApiError::bad("REVIEW_MAP_REPLACEMENT","공동 의견의 기존 shared map ID를 교체할 수 없습니다. 기존 댓글·투표와 원문을 보존했습니다"));
            }
        }
        crate::plugins::validate_change(&self.db, canvas, &bytes, &objects, command)?;
        crate::review::validate_change(
            &self.db,
            canvas,
            user,
            &before_objects,
            &objects,
            restoration.is_some(),
        )?;
        let before_revision = revision;
        let revision = id();
        let initialization_receipt = initialization.then(id);
        let ids: Vec<_> = command
            .into_iter()
            .flat_map(|command| command.operations.iter())
            .filter_map(|operation| {
                if let wa_core::Operation::InitializeReview { id } = operation {
                    Some(id.clone())
                } else {
                    None
                }
            })
            .collect();
        let mut result = json!({"ok":true,"protocolVersion":1,"documentId":canvas,"revision":revision,"objects":objects,"replayed":false,"storage":commit_status(&revision)});
        if let Some(receipt) = &initialization_receipt {
            result["initialization"] = json!({"id":receipt,"kind":"review-defaults-v1","sourceRevision":before_revision,"sourceSha256":digest(&bytes),"objectIds":ids});
        }
        if let Some(receipt) = &initialization_receipt {
            tx.execute(
                "INSERT INTO review_initializations VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                params![
                    receipt,
                    canvas,
                    user,
                    key,
                    before_revision,
                    revision,
                    bytes,
                    delta,
                    serde_json::to_string(&ids).map_err(|_| ApiError::internal())?,
                    digest(&bytes),
                    now()
                ],
            )?;
        }
        crate::review::record(
            &tx,
            canvas,
            user,
            &before_objects,
            &objects,
            restoration.is_some(),
        )?;
        tx.execute(
            "UPDATE canvases SET state=?,revision=?,updated=? WHERE id=?",
            params![new, revision, now(), canvas],
        )?;
        tx.execute(
            "INSERT INTO requests VALUES(?,?,?,?,?)",
            params![canvas, user, key, hash, result.to_string()],
        )?;
        let reason = restoration
            .as_ref()
            .map(|(_, reason)| reason.as_str())
            .unwrap_or(if initialization {
                "explicit review-defaults-v1; original in immutable review_initializations"
            } else if command.is_some() {
                "command"
            } else {
                "collaborative edit"
            });
        tx.execute("INSERT INTO history(canvas_id,user_id,revision,reason,state,created) VALUES(?,?,?,?,?,?)",params![canvas,user,revision,reason,new,now()])?;
        // Prune only historical SQL snapshots; the full current CRDT and deduplication stay durable.
        crate::operations::prune_history(&tx, canvas)?;
        crate::dashboard::record(&tx, canvas, &revision, &objects)?;
        if let Some(receipt) = receipt {
            crate::agents::commit_receipt(&tx, receipt, &revision)?;
        }
        if let Some(receipt) = media_receipt {
            crate::media::commit_receipt(&tx, receipt, &revision)?;
        }
        tx.commit()?;
        crate::metrics::get().persisted.inc();
        crate::metrics::get()
            .update_bytes
            .inc_by(delta.len() as u64);
        let event = json!({"type":"update","canvasId":canvas,"projectId":project,"update":STANDARD.encode(delta),"revision":revision,"actor":user,"requestId":key,"command":command.is_some()&&!initialization,"initialization":initialization,"storage":result["storage"]});
        Ok((result, Some(event)))
    }
    pub fn history(&self, user: &str, canvas: &str) -> ApiResult<Value> {
        self.role(user, &self.canvas_project(canvas)?, false)?;
        let retention = crate::operations::history_limit(&self.db)?;
        let mut stmt=self.db.prepare("SELECT h.revision,h.user_id,u.name,h.reason,h.created FROM history h JOIN users u ON h.user_id=u.id WHERE canvas_id=? ORDER BY h.id DESC LIMIT ?")?;
        let items=stmt.query_map(params![canvas,retention],|r|Ok(json!({"revision":r.get::<_,String>(0)?,"actor":r.get::<_,String>(1)?,"name":r.get::<_,String>(2)?,"reason":r.get::<_,String>(3)?,"createdAt":r.get::<_,i64>(4)?})))?.collect::<Result<Vec<_>,_>>()?;
        Ok(json!({"history":items,"retention":retention}))
    }
    pub fn review_initializations(&self, user: &str, canvas: &str) -> ApiResult<Value> {
        self.role(user, &self.canvas_project(canvas)?, false)?;
        let mut query=self.db.prepare("SELECT id,user_id,before_revision,after_revision,object_ids,source_sha256,created FROM review_initializations WHERE canvas_id=? ORDER BY created DESC,rowid DESC LIMIT 100")?;
        let records=query.query_map([canvas],|row|{let objects:String=row.get(4)?;Ok(json!({"id":row.get::<_,String>(0)?,"requestedBy":row.get::<_,String>(1)?,"sourceRevision":row.get::<_,String>(2)?,"revision":row.get::<_,String>(3)?,"objectIds":serde_json::from_str::<Value>(&objects).unwrap_or(Value::Null),"sourceSha256":row.get::<_,String>(5)?,"createdAt":row.get::<_,i64>(6)?,"kind":"explicit-review-defaults-v1"}))})?.collect::<Result<Vec<_>,_>>()?;
        Ok(json!({"records":records}))
    }
    pub fn review_initialization_source(
        &self,
        user: &str,
        canvas: &str,
        record: &str,
    ) -> ApiResult<Value> {
        self.role(user, &self.canvas_project(canvas)?, false)?;
        let source:Option<(Vec<u8>,String,String)>=self.db.query_row("SELECT before_state,before_revision,source_sha256 FROM review_initializations WHERE canvas_id=? AND id=?",params![canvas,record],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?))).optional()?;
        let Some((bytes, revision, hash)) = source else {
            return Err(ApiError::not_found());
        };
        if bytes.len() > wa_core::MAX_STATE_BYTES || digest(&bytes) != hash {
            return Err(ApiError::bad(
                "INITIALIZATION_SOURCE_CORRUPT",
                "보존한 초기화 전 원본의 해시가 일치하지 않습니다. 원본을 변경하지 않았습니다",
            ));
        }
        Ok(
            json!({"id":record,"sourceRevision":revision,"sourceSha256":hash,"state":STANDARD.encode(bytes),"kind":"explicit-review-defaults-v1"}),
        )
    }
    pub fn plugins(&self) -> ApiResult<Value> {
        crate::plugins::list(&self.db)
    }
    pub fn install_plugin(&self, user: &str, manifest: &Value) -> ApiResult<Value> {
        crate::plugins::install(&self.db, user, manifest)
    }
}
/// Immutable commit receipt. Live peer/application/device observations are separate.
pub fn commit_status(revision: &str) -> Value {
    json!({"server":{"status":"committed","revision":revision,"policy":"sqlite-transaction+synchronous-FULL"},"device":{"status":"not-observed","scope":"caller-owned-local-storage"},"peerDisplay":{"status":"not-observed","waited":false,"scope":"participant-application-and-display"}})
}
pub fn valid_title(title: &str) -> ApiResult<()> {
    if title.trim().is_empty() || title.len() > 500 {
        Err(ApiError::bad(
            "VALIDATION_FAILED",
            "제목은 1~500자여야 합니다",
        ))
    } else {
        Ok(())
    }
}
