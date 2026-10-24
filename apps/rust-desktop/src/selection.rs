use std::collections::{BTreeSet, HashMap};

use serde_json::json;
use wa_core::{Object, Operation};

/// Stored child coordinates are absolute. Every descendant moves once with its root.
pub fn subtree(objects: &[Object], selected: &BTreeSet<String>) -> BTreeSet<String> {
    let parents: HashMap<_, _> = objects
        .iter()
        .map(|o| (o.id.as_str(), o.parent_id.as_deref()))
        .collect();
    objects
        .iter()
        .filter(|o| {
            let mut id = Some(o.id.as_str());
            let mut visited = BTreeSet::new();
            while let Some(current) = id {
                if !visited.insert(current) {
                    break;
                }
                if selected.contains(current) {
                    return true;
                }
                id = parents.get(current).copied().flatten();
            }
            false
        })
        .map(|o| o.id.clone())
        .collect()
}

pub fn roots<'a>(objects: &'a [Object], selected: &BTreeSet<String>) -> Vec<&'a Object> {
    let ids = subtree(objects, selected);
    objects
        .iter()
        .filter(|o| {
            selected.contains(&o.id) && o.parent_id.as_ref().is_none_or(|id| !ids.contains(id))
        })
        .collect()
}

pub fn translate(
    objects: &[Object],
    selected: &BTreeSet<String>,
    dx: f64,
    dy: f64,
) -> Vec<Operation> {
    let selected: BTreeSet<_> = objects
        .iter()
        .filter(|o| selected.contains(&o.id) && o.data["locked"] != true)
        .map(|o| o.id.clone())
        .collect();
    let ids = subtree(objects, &selected);
    objects
        .iter()
        .filter(|o| ids.contains(&o.id))
        .map(|o| Operation::Patch {
            id: o.id.clone(),
            changes: serde_json::from_value(json!({"x":o.x+dx,"y":o.y+dy})).unwrap(),
        })
        .collect()
}

pub fn delete(objects: &[Object], selected: &BTreeSet<String>) -> Vec<Operation> {
    let selected: BTreeSet<_> = objects
        .iter()
        .filter(|o| selected.contains(&o.id) && o.data["locked"] != true)
        .map(|o| o.id.clone())
        .collect();
    subtree(objects, &selected)
        .into_iter()
        .map(|id| Operation::Delete { id })
        .collect()
}

pub fn duplicate(objects: &[Object], selected: &BTreeSet<String>) -> Result<Vec<Object>, String> {
    let ids = subtree(objects, selected);
    let source: Vec<_> = objects
        .iter()
        .filter(|o| ids.contains(&o.id))
        .cloned()
        .collect();
    let mut copies = wa_canvas::remap_objects(&source, 24.0).map_err(|e| e.to_string())?;
    let max_z = objects.iter().map(|o| o.z).fold(0.0, f64::max);
    copies.sort_by(|a, b| a.z.total_cmp(&b.z));
    for (index, copy) in copies.iter_mut().enumerate() {
        copy.z = max_z + index as f64 + 1.0;
    }
    Ok(copies)
}

pub fn group(
    objects: &[Object],
    selected: &BTreeSet<String>,
) -> Result<(String, Vec<Operation>), String> {
    let roots = roots(objects, selected);
    if roots.len() < 2 {
        return Err("같은 부모 아래의 오브젝트를 두 개 이상 선택하세요".into());
    }
    let parent = roots[0].parent_id.clone();
    if roots
        .iter()
        .any(|o| o.parent_id != parent || o.data["locked"] == true)
    {
        return Err("잠기지 않은 같은 부모의 오브젝트를 선택하세요".into());
    }
    let x = roots.iter().map(|o| o.x).fold(f64::INFINITY, f64::min);
    let y = roots.iter().map(|o| o.y).fold(f64::INFINITY, f64::min);
    let right = roots
        .iter()
        .map(|o| o.x + o.width)
        .fold(f64::NEG_INFINITY, f64::max);
    let bottom = roots
        .iter()
        .map(|o| o.y + o.height)
        .fold(f64::NEG_INFINITY, f64::max);
    let id = uuid::Uuid::new_v4().to_string();
    let object = Object {
        id: id.clone(),
        kind: "group".into(),
        title: "그룹".into(),
        x,
        y,
        width: (right - x).max(1.0),
        height: (bottom - y).max(1.0),
        z: roots.iter().map(|o| o.z).fold(f64::INFINITY, f64::min) - 0.5,
        color: "#00000000".into(),
        parent_id: parent,
        text: String::new(),
        data: json!({}),
        content_version: 1,
    };
    let mut ops = vec![Operation::Create { object }];
    ops.extend(
        roots
            .into_iter()
            .map(|o| crate::canvas::patch(&o.id, "parentId", json!(id))),
    );
    Ok((id, ops))
}

pub fn ungroup(
    objects: &[Object],
    selected: &BTreeSet<String>,
) -> (BTreeSet<String>, Vec<Operation>) {
    let groups: HashMap<_, _> = objects
        .iter()
        .filter(|o| selected.contains(&o.id) && o.kind == "group" && o.data["locked"] != true)
        .map(|o| (o.id.clone(), o))
        .collect();
    let mut next = BTreeSet::new();
    let mut ops = Vec::new();
    for o in objects {
        if let Some(parent) = o.parent_id.as_ref().and_then(|id| groups.get(id)) {
            let mut target = parent.parent_id.clone();
            while let Some(group) = target.as_ref().and_then(|id| groups.get(id)) {
                target = group.parent_id.clone();
            }
            if !groups.contains_key(&o.id) {
                next.insert(o.id.clone());
                ops.push(crate::canvas::patch(&o.id, "parentId", json!(target)));
            }
        }
    }
    ops.extend(groups.keys().map(|id| Operation::Delete { id: id.clone() }));
    (next, ops)
}

pub fn order(objects: &[Object], selected: &BTreeSet<String>, front: bool) -> Vec<Operation> {
    let ids = subtree(objects, selected);
    let mut objects: Vec<_> = objects.iter().collect();
    objects.sort_by(|a, b| a.z.total_cmp(&b.z).then_with(|| a.id.cmp(&b.id)));
    objects.sort_by_key(|o| ids.contains(&o.id) == front);
    objects
        .into_iter()
        .enumerate()
        .filter(|(i, o)| o.z != *i as f64)
        .map(|(i, o)| crate::canvas::patch(&o.id, "z", json!(i)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn object(id: &str, parent: Option<&str>, x: f64) -> Object {
        serde_json::from_value(json!({"id":id,"kind":"group","title":id,"x":x,"y":20,"width":40,"height":40,"z":1,"color":"#fff","text":"","data":{},"parentId":parent,"contentVersion":1})).unwrap()
    }
    #[test]
    fn nested_selection_moves_descendants_once_and_groups_preserve_absolute_positions() {
        let source = vec![
            object("a", None, 100.),
            object("b", Some("a"), 120.),
            object("c", Some("b"), 130.),
            object("d", None, 200.),
        ];
        let selected = BTreeSet::from(["a".into(), "b".into()]);
        let ops = translate(&source, &selected, 10., -5.);
        assert_eq!(ops.len(), 3);
        let cmd = |operations| wa_core::Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: uuid::Uuid::new_v4().to_string(),
            expected_revision: None,
            operations,
        };
        let (state, _, _) = wa_core::command(
            &wa_core::state(&wa_core::new_doc()),
            &cmd(source
                .iter()
                .cloned()
                .map(|object| Operation::Create { object })
                .collect()),
        )
        .unwrap();
        let (_, _, moved) = wa_core::command(&state, &cmd(ops)).unwrap();
        assert_eq!(moved.iter().find(|o| o.id == "c").unwrap().x, 140.);
        let (group_id, ops) = group(&source, &BTreeSet::from(["a".into(), "d".into()])).unwrap();
        assert_eq!(ops.len(), 3);
        let (state, _, grouped) = wa_core::command(&state, &cmd(ops)).unwrap();
        assert_eq!(grouped.iter().find(|o| o.id == "a").unwrap().x, 100.);
        let (_, ops) = ungroup(&grouped, &BTreeSet::from([group_id]));
        let (_, _, ungrouped) = wa_core::command(&state, &cmd(ops)).unwrap();
        assert_eq!(
            ungrouped.iter().find(|o| o.id == "a").unwrap().parent_id,
            None
        );
        assert_eq!(
            ungrouped
                .iter()
                .find(|o| o.id == "c")
                .unwrap()
                .parent_id
                .as_deref(),
            Some("b")
        );
    }
}
