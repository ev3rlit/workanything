//! Reviewed RFC6902 changes. This module never writes a document; callers send
//! resulting UTF-16 text operations through the common revision-checked command.
use crate::{invalid, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;

pub fn json_source_digest(source: &str) -> String {
    format!("{:x}", Sha256::digest(source.as_bytes()))
}
fn parsed(source: &str) -> Result<Value> {
    if source.len() > 1_000_000 {
        return Err(invalid("JSON 원문은최대1MB입니다"));
    }
    let mut value: Value = serde_json::from_str(source)?;
    let mut pending = vec![&mut value];
    let mut count = 0;
    while let Some(node) = pending.pop() {
        count += 1;
        if count > 10000 {
            return Err(invalid("JSON 비교는최대10000개값입니다"));
        }
        match node {
            Value::Object(map) => pending.extend(map.values_mut()),
            Value::Array(values) => pending.extend(values.iter_mut()),
            Value::Number(number) if number.is_f64() => {
                // RFC6902 compares numerical values, rather than `1`/`1.0`
                // spelling. Normalize only exactly representable safe integers;
                // retain serde's precise i64/u64 values above the JS-safe range.
                if let Some(value) = number
                    .as_f64()
                    .filter(|value| value.fract() == 0. && value.abs() <= 9_007_199_254_740_991.)
                {
                    *number = serde_json::Number::from(value as i64);
                }
            }
            _ => {}
        }
    }
    Ok(value)
}
#[derive(Clone, Debug)]
pub struct JsonChange {
    pub id: String,
    pub operation: json_patch::PatchOperation,
    pub path: String,
    pub op: String,
    pub before: Option<Value>,
    pub after: Option<Value>,
    expected_before: Option<Value>,
    array_parent: Option<(String, String)>,
}
#[derive(Clone, Debug)]
pub struct JsonComparison {
    pub source_id: String,
    pub source_digest: String,
    pub target_id: String,
    pub target_title: String,
    pub target_digest: String,
    pub source_revision: String,
    pub changes: Vec<JsonChange>,
}
impl JsonComparison {
    pub fn new(
        source_id: &str,
        source: &str,
        target_id: &str,
        target_title: &str,
        target: &str,
        revision: &str,
    ) -> Result<Self> {
        let before = parsed(source)?;
        let after = parsed(target)?;
        let patch = json_patch::diff(&before, &after);
        if patch.0.len() > 1000 {
            return Err(invalid(
                "JSON 비교는최대1000개변경입니다. 원문을나누어검토하세요",
            ));
        }
        let source_digest = json_source_digest(source);
        let target_digest = json_source_digest(target);
        let mut cursor = before.clone();
        let mut changes = Vec::new();
        for (index, operation) in patch.0.into_iter().enumerate() {
            let path = operation.path().as_str().to_owned();
            let encoded = serde_json::to_value(&operation)?;
            let op = encoded["op"].as_str().unwrap_or("").to_owned();
            if !matches!(op.as_str(), "add" | "remove" | "replace") {
                return Err(invalid("비교기가지원하지않는JSON변경입니다"));
            }
            let old = cursor.pointer(&path).cloned();
            let array_parent = path.rsplit_once('/').and_then(|(parent, _)| {
                cursor
                    .pointer(parent)
                    .filter(|value| value.is_array())
                    .map(|value| (parent.to_owned(), json_source_digest(&value.to_string())))
            });
            json_patch::patch(&mut cursor, std::slice::from_ref(&operation))
                .map_err(|error| invalid(&format!("JSON 비교 변경 오류: {error}")))?;
            let id = json_source_digest(&format!(
                "{source_digest}|{target_digest}|{index}|{encoded}"
            ));
            let before_value = before.pointer(&path).cloned();
            let after_value = after.pointer(&path).cloned();
            changes.push(JsonChange {
                id,
                operation,
                path,
                op,
                before: before_value,
                after: after_value,
                expected_before: old,
                array_parent,
            });
        }
        Ok(Self {
            source_id: source_id.into(),
            source_digest,
            target_id: target_id.into(),
            target_title: target_title.into(),
            target_digest,
            source_revision: revision.into(),
            changes,
        })
    }
    /// Preserve unrelated edits in the latest source value. Selected array
    /// indices require their exact reviewed predecessor state to avoid shifts.
    pub fn apply_selected(
        &self,
        current_source: &str,
        current_target: &str,
        selected: &HashSet<String>,
    ) -> Result<String> {
        if json_source_digest(current_target) != self.target_digest {
            return Err(invalid("비교 대상 원문이바뀌었습니다. 다시비교하세요"));
        }
        if selected.is_empty() {
            return Ok(current_source.into());
        }
        if selected
            .iter()
            .any(|id| !self.changes.iter().any(|change| &change.id == id))
        {
            return Err(invalid("선택한JSON변경이현재비교에없습니다"));
        }
        let mut value = parsed(current_source)?;
        for change in self
            .changes
            .iter()
            .filter(|change| selected.contains(&change.id))
        {
            if let Some((parent, digest)) = &change.array_parent {
                if value
                    .pointer(parent)
                    .map(|value| json_source_digest(&value.to_string()))
                    .as_ref()
                    != Some(digest)
                {
                    return Err(invalid(
                        "배열의선행변경·인덱스가다릅니다. 필요한변경을함께선택하거나다시비교하세요",
                    ));
                }
            }
            if value.pointer(&change.path) != change.expected_before.as_ref() {
                return Err(invalid(&format!(
                    "선택 경로 {}의원문이바뀌었습니다. 다시검토하세요",
                    change.path
                )));
            }
            json_patch::patch(&mut value, std::slice::from_ref(&change.operation))
                .map_err(|error| invalid(&format!("선택JSON변경의전제조건불일치: {error}")))?;
        }
        let output = serde_json::to_string_pretty(&value)?;
        if output.len() > 1_000_000 {
            return Err(invalid("적용결과JSON은최대1MB입니다"));
        }
        Ok(output)
    }
    pub fn anchor(&self, change_id: &str, source_title: &str) -> Result<Value> {
        let change = self
            .changes
            .iter()
            .find(|change| change.id == change_id)
            .ok_or_else(|| invalid("선택한JSON변경이없습니다"))?;
        if change.path.len() > 512 {
            return Err(invalid("의견 위치 경로는최대512바이트입니다"));
        }
        let clean = |value: &str| {
            excerpt(
                &value
                    .chars()
                    .map(|character| {
                        if character.is_control() {
                            ' '
                        } else {
                            character
                        }
                    })
                    .collect::<String>(),
                100,
            )
        };
        let anchor = json!({"kind":"json-change","sourceRevision":self.source_revision,"sourceTitle":clean(source_title),"sourceRef":format!("sha256:{}",self.source_digest),"sourceHash":self.source_digest,"targetHash":self.target_digest,"patch":{"op":change.op,"path":change.path,"before":excerpt(&change.before.as_ref().map(Value::to_string).unwrap_or_else(||"(없음)".into()),420),"after":excerpt(&change.after.as_ref().map(Value::to_string).unwrap_or_else(||"(없음)".into()),420),"targetId":self.target_id,"targetTitle":clean(&self.target_title)}});
        if anchor.to_string().len() > 4096 {
            return Err(invalid(
                "변경위치기록이4KiB를넘습니다. 짧은경로에서검토하세요",
            ));
        }
        Ok(anchor)
    }
}
pub fn excerpt(source: &str, limit: usize) -> String {
    if source.len() <= limit {
        return source.into();
    }
    let mut end = limit;
    while !source.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &source[..end])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rfc6901_paths_roots_unicode_and_unrelated_peer_values_are_preserved() {
        let comparison = JsonComparison::new(
            "a",
            r#"{"a/b":{"~key":"기준🙂"},"peer":1}"#,
            "b",
            "대상",
            r#"{"a/b":{"~key":"검토🙂"},"peer":1}"#,
            "r1",
        )
        .unwrap();
        assert_eq!(comparison.changes[0].path, "/a~1b/~0key");
        let selected = HashSet::from([comparison.changes[0].id.clone()]);
        let output = comparison
            .apply_selected(
                r#"{"a/b":{"~key":"기준🙂"},"peer":2}"#,
                r#"{"a/b":{"~key":"검토🙂"},"peer":1}"#,
                &selected,
            )
            .unwrap();
        let value: Value = serde_json::from_str(&output).unwrap();
        assert_eq!(value["peer"], 2);
        assert_eq!(value["a/b"]["~key"], "검토🙂");
        assert!(comparison
            .apply_selected(
                r#"{"a/b":{"~key":"동료수정"},"peer":2}"#,
                r#"{"a/b":{"~key":"검토🙂"},"peer":1}"#,
                &selected
            )
            .is_err());
        let scalar = JsonComparison::new("a", "null", "b", "대상", "[1,2]", "r").unwrap();
        assert_eq!(scalar.changes[0].path, "");
        assert_eq!(
            serde_json::from_str::<Value>(
                &scalar
                    .apply_selected(
                        "null",
                        "[1,2]",
                        &HashSet::from([scalar.changes[0].id.clone()])
                    )
                    .unwrap()
            )
            .unwrap(),
            json!([1, 2])
        );
    }
    #[test]
    fn arrays_refuse_unreviewed_index_dependencies_and_source_anchors_remain_fixed() {
        let comparison =
            JsonComparison::new("a", "[1,2,3]", "b", "대상", "[4]", "old-revision").unwrap();
        assert!(comparison.changes.len() > 1);
        let last = comparison.changes.last().unwrap();
        assert!(comparison
            .apply_selected("[1,2,3]", "[4]", &HashSet::from([last.id.clone()]))
            .is_err());
        let selected = comparison
            .changes
            .iter()
            .map(|change| change.id.clone())
            .collect();
        assert_eq!(
            serde_json::from_str::<Value>(
                &comparison
                    .apply_selected("[1,2,3]", "[4]", &selected)
                    .unwrap()
            )
            .unwrap(),
            json!([4])
        );
        let anchor = comparison.anchor(&last.id, "원문🙂").unwrap();
        assert_eq!(anchor["sourceRevision"], "old-revision");
        assert_eq!(anchor["sourceHash"], comparison.source_digest);
        assert_eq!(anchor["kind"], "json-change");
        assert!(comparison
            .apply_selected("[1,2,3]", "[5]", &selected)
            .is_err());
    }
    #[test]
    fn json_number_spellings_compare_semantically_without_rounding_large_integer_ids() {
        assert!(
            JsonComparison::new("a", "[1,1e3,-0.0]", "b", "대상", "[1.0,1000,0]", "r")
                .unwrap()
                .changes
                .is_empty()
        );
        assert_eq!(
            JsonComparison::new(
                "a",
                "9007199254740992",
                "b",
                "대상",
                "9007199254740993",
                "r"
            )
            .unwrap()
            .changes
            .len(),
            1
        );
    }
}
