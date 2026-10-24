//! Authorship policy for common review maps. Literal imported material is never verified.
use crate::*;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{BTreeSet, HashMap};
use wa_core::Object;

pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS review_authors(canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,object_id TEXT NOT NULL,comment_id TEXT NOT NULL,author_id TEXT NOT NULL,identity TEXT NOT NULL,PRIMARY KEY(canvas_id,object_id,comment_id)); CREATE TABLE IF NOT EXISTS review_restore_receipts(id INTEGER PRIMARY KEY,canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,actor TEXT NOT NULL,before_review TEXT NOT NULL,after_review TEXT NOT NULL,created INTEGER NOT NULL);")?;
    Ok(())
}
fn invalid(message: &str) -> ApiError {
    ApiError::bad("REVIEW_AUTHORSHIP", message)
}
fn comments(review: Option<&Value>) -> serde_json::Map<String, Value> {
    review
        .and_then(|r| r["comments"].as_object())
        .cloned()
        .unwrap_or_default()
}
fn votes(review: Option<&Value>) -> serde_json::Map<String, Value> {
    review
        .and_then(|r| r["votes"].as_object())
        .cloned()
        .unwrap_or_default()
}
fn identity(comment: &Value) -> Value {
    json!({"authorId":comment["authorId"],"authorName":comment["authorName"],"createdAt":comment["createdAt"]})
}
fn shape(review: &Value) -> ApiResult<()> {
    let Some(votes) = review["votes"].as_object() else {
        return Err(invalid("votes는 사용자 ID별 map이어야 합니다"));
    };
    let Some(comments) = review["comments"].as_object() else {
        return Err(invalid("comments는 의견 ID별 map이어야 합니다"));
    };
    if votes.len() > 5000 || comments.len() > 1000 {
        return Err(invalid("주석·투표 개수 제한 초과"));
    }
    for (user, value) in votes {
        if user.is_empty()
            || user.len() > 128
            || value.as_str().is_none_or(|v| v.is_empty() || v.len() > 128)
        {
            return Err(invalid("투표 ID 형식 오류"));
        }
    }
    for (id, c) in comments {
        if id.is_empty()
            || id.len() > 128
            || c["id"] != id.as_str()
            || c["authorId"]
                .as_str()
                .is_none_or(|v| v.is_empty() || v.len() > 128)
            || c["authorName"]
                .as_str()
                .is_none_or(|v| v.is_empty() || v.len() > 100)
            || c["text"]
                .as_str()
                .is_none_or(|v| v.trim().is_empty() || v.len() > 16_384)
            || c["createdAt"]
                .as_str()
                .is_none_or(|v| v.is_empty() || v.len() > 64)
            || c.as_object().is_none_or(|v| {
                v.keys().any(|k| {
                    ![
                        "id",
                        "authorId",
                        "authorName",
                        "text",
                        "createdAt",
                        "anchor",
                        "status",
                    ]
                    .contains(&k.as_str())
                })
            })
        {
            return Err(invalid("의견 형식·길이 또는 예약 필드 오류"));
        }
        if c.get("anchor")
            .is_some_and(|v| !v.is_object() || v.to_string().len() > 4096)
        {
            return Err(invalid("의견 위치 형식 오류"));
        }
    }
    Ok(())
}
fn review_map(objects: &[Object]) -> Value {
    Value::Object(
        objects
            .iter()
            .filter_map(|o| wa_core::official_review(&o.data).map(|r| (o.id.clone(), r.clone())))
            .collect(),
    )
}
fn historical_review(db: &Connection, canvas: &str, object: &Object) -> ApiResult<bool> {
    let mut stmt =
        db.prepare("SELECT state FROM history WHERE canvas_id=? ORDER BY id DESC LIMIT 100")?;
    let mut rows = stmt.query([canvas])?;
    while let Some(row) = rows.next()? {
        let bytes: Vec<u8> = row.get(0)?;
        if wa_core::objects(&wa_core::load(&bytes)?)?
            .iter()
            .any(|old| serde_json::to_value(old).ok() == serde_json::to_value(object).ok())
        {
            return Ok(true);
        }
    }
    Ok(false)
}
/// A prior confirmed restore author may undo only the same entry transitions.
fn receipt_transition(
    receipts: &[(Value, Value)],
    object: &str,
    section: &str,
    key: &str,
    old: Option<&Value>,
    new: Option<&Value>,
) -> bool {
    receipts.iter().any(|(before, after)| {
        let a = before
            .get(object)
            .and_then(|r| r.get(section))
            .and_then(|r| r.get(key));
        let b = after
            .get(object)
            .and_then(|r| r.get(section))
            .and_then(|r| r.get(key));
        (old == a && new == b || old == b && new == a) && a != b
    })
}
pub fn validate_change(
    db: &Connection,
    canvas: &str,
    actor: &str,
    before: &[Object],
    after: &[Object],
    restoring: bool,
) -> ApiResult<()> {
    let name: String = db.query_row("SELECT name FROM users WHERE id=?", [actor], |r| r.get(0))?;
    let old: HashMap<_, _> = before.iter().map(|o| (o.id.as_str(), o)).collect();
    let mut stmt=db.prepare("SELECT before_review,after_review FROM review_restore_receipts rr WHERE canvas_id=? AND actor=? AND EXISTS(SELECT 1 FROM canvases c JOIN members m ON m.project_id=c.project_id WHERE c.id=rr.canvas_id AND m.user_id=rr.actor AND m.role='admin') ORDER BY id DESC LIMIT 100")?;
    let receipts = stmt
        .query_map(params![canvas, actor], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .map(|row| {
            let (a, b) = row?;
            Ok((
                serde_json::from_str(&a).unwrap_or(Value::Null),
                serde_json::from_str(&b).unwrap_or(Value::Null),
            ))
        })
        .collect::<Result<Vec<(Value, Value)>, rusqlite::Error>>()?;
    for object in after {
        let previous = old.get(object.id.as_str()).copied();
        let previous_review = previous.and_then(|o| wa_core::official_review(&o.data));
        let review = wa_core::official_review(&object.data);
        if previous_review.is_some() && review.is_none() && !restoring {
            return Err(invalid("공통 주석 namespace를 제거할 수 없습니다"));
        }
        let Some(review) = review else {
            continue;
        };
        shape(review)?;
        if previous_review.and_then(|r| r.get("imported")) != review.get("imported")
            && previous.is_some()
            && !restoring
        {
            return Err(invalid("가져온 작성자 미검증 기록은 읽기 전용입니다"));
        }
        if restoring {
            continue;
        } // target was resolved from an immutable server revision.
          // Empty new reviews have no author-owned state to restore. Decoding up
          // to 100 complete historical documents for every blank object makes a
          // large import quadratic without changing any authorization decision.
        let restored = previous.is_none()
            && (!votes(Some(review)).is_empty() || !comments(Some(review)).is_empty())
            && historical_review(db, canvas, object)?;
        let old_votes = votes(previous_review);
        let new_votes = votes(Some(review));
        for key in old_votes
            .keys()
            .chain(new_votes.keys())
            .collect::<BTreeSet<_>>()
        {
            if old_votes.get(key) != new_votes.get(key)
                && key != actor
                && !restored
                && !receipt_transition(
                    &receipts,
                    &object.id,
                    "votes",
                    key,
                    old_votes.get(key),
                    new_votes.get(key),
                )
            {
                return Err(invalid("다른 참여자의 투표를 변경할 수 없습니다"));
            }
        }
        let old_comments = comments(previous_review);
        let new_comments = comments(Some(review));
        for key in old_comments
            .keys()
            .chain(new_comments.keys())
            .collect::<BTreeSet<_>>()
        {
            let old = old_comments.get(key);
            let new = new_comments.get(key);
            if old == new {
                continue;
            }
            if restored || receipt_transition(&receipts, &object.id, "comments", key, old, new) {
                continue;
            }
            if old.is_some_and(|v| v["authorId"] != actor)
                || new.is_some_and(|v| v["authorId"] != actor)
            {
                return Err(invalid("의견 작성자만 수정·삭제할 수 있습니다"));
            }
            if let Some(new) = new {
                if old.is_some_and(|old| identity(old) != identity(new)) {
                    return Err(invalid("의견 작성 정보는 변경할 수 없습니다"));
                }
                let known:Option<String>=db.query_row("SELECT identity FROM review_authors WHERE canvas_id=? AND object_id=? AND comment_id=?",params![canvas,object.id,key],|r|r.get(0)).optional()?;
                if known
                    .as_ref()
                    .is_some_and(|v| v != &identity(new).to_string())
                    || (known.is_none() && new["authorName"] != name)
                {
                    return Err(invalid("의견 작성자 정보가 로그인 사용자와 다릅니다"));
                }
            }
        }
    }
    Ok(())
}
/// Called inside the same SQLite transaction as the accepted CRDT/history commit.
pub fn record(
    db: &Connection,
    canvas: &str,
    actor: &str,
    before: &[Object],
    after: &[Object],
    restoring: bool,
) -> ApiResult<()> {
    for object in after {
        for (key, comment) in comments(wa_core::official_review(&object.data)) {
            if comment["authorId"] == actor {
                db.execute(
                    "INSERT OR IGNORE INTO review_authors VALUES(?,?,?,?,?)",
                    params![
                        canvas,
                        object.id,
                        key,
                        actor,
                        identity(&comment).to_string()
                    ],
                )?;
            }
        }
    }
    if restoring {
        db.execute("INSERT INTO review_restore_receipts(canvas_id,actor,before_review,after_review,created) VALUES(?,?,?,?,?)",params![canvas,actor,review_map(before).to_string(),review_map(after).to_string(),store::now()])?;
        db.execute("DELETE FROM review_restore_receipts WHERE canvas_id=? AND id NOT IN(SELECT id FROM review_restore_receipts WHERE canvas_id=? ORDER BY id DESC LIMIT 100)",params![canvas,canvas])?;
    }
    Ok(())
}
