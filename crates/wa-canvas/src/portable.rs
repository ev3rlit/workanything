use crate::{
    geometry::{Affine, Point},
    invalid, validate_objects, Result,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::{Cursor, Read, Write},
};
use wa_core::{Command, Object, Operation};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const LIMIT: usize = 64 * 1024 * 1024;
const COMPONENT_ESCAPE: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');
fn same_objects(left: &[Object], right: &[Object]) -> Result<bool> {
    fn normalized(objects: &[Object]) -> Result<Vec<Value>> {
        let mut objects = objects.to_vec();
        objects.sort_by(|a, b| a.id.cmp(&b.id));
        objects
            .into_iter()
            .map(|mut object| {
                object.data = wa_core::canonical_shared_data(&object.data);
                Ok(serde_json::to_value(object)?)
            })
            .collect()
    }
    Ok(normalized(left)? == normalized(right)?)
}
#[derive(Clone, Debug)]
pub struct Asset {
    pub reference: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}
#[derive(Clone, Debug)]
pub struct ImportedDocument {
    pub title: String,
    pub objects: Vec<Object>,
    pub assets: Vec<Asset>,
    pub state: Vec<u8>,
    pub warnings: Vec<String>,
}
fn state_for(objects: &[Object]) -> Result<Vec<u8>> {
    let mut state = Vec::new();
    for chunk in objects.chunks(1000) {
        let command = Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: uuid::Uuid::new_v4().to_string(),
            expected_revision: None,
            operations: chunk
                .iter()
                .cloned()
                .map(|object| Operation::Create { object })
                .collect(),
        };
        state = wa_core::command(&state, &command)?.0;
    }
    if state.is_empty() {
        state = wa_core::state(&wa_core::load(&[])?);
    }
    Ok(state)
}
pub fn export_document_json(objects: &[Object], title: &str) -> Result<String> {
    validate_objects(objects)?;
    Ok(serde_json::to_string_pretty(
        &json!({"format":"workanything.canvas","schemaVersion":1,"title":title,"objects":objects}),
    )?)
}
pub fn import_document_json(source: &str) -> Result<ImportedDocument> {
    if source.len() > LIMIT {
        return Err(invalid("가져오기 크기는 최대 64MiB입니다"));
    }
    let value: Value = serde_json::from_str(source)?;
    if !value.is_array() && value.get("schemaVersion").is_some_and(|v| v != 1) {
        return Err(invalid(
            "지원하지 않는 문서 스키마입니다. 원본을 보존하세요",
        ));
    }
    let objects: Vec<Object> = serde_json::from_value(if value.is_array() {
        value.clone()
    } else {
        value["objects"].clone()
    })?;
    validate_objects(&objects)?;
    Ok(ImportedDocument {
        title: value["title"].as_str().unwrap_or("가져온 문서").into(),
        state: state_for(&objects)?,
        objects,
        assets: Vec::new(),
        warnings: Vec::new(),
    })
}
fn map_strings(value: &mut Value, replace: &impl Fn(&str) -> Option<String>) {
    match value {
        Value::String(text) => {
            if let Some(next) = replace(text) {
                *text = next;
            }
        }
        Value::Array(items) => {
            for item in items {
                map_strings(item, replace)
            }
        }
        Value::Object(items) => {
            for value in items.values_mut() {
                map_strings(value, replace)
            }
        }
        _ => {}
    }
}
pub fn rebind_assets(objects: &mut [Object], mapping: &BTreeMap<String, String>) {
    for object in objects {
        if object.kind == "ui-design" {
            wa_core::ui_design::remap_assets(object, |reference| {
                mapping
                    .get(reference)
                    .cloned()
                    .unwrap_or_else(|| reference.to_owned())
            });
            if let Some(data) = object.data.as_object_mut() {
                for (key, value) in data {
                    if key != "uiDesign" {
                        map_strings(value, &|text| mapping.get(text).cloned());
                    }
                }
            }
            continue;
        }
        map_strings(&mut object.data, &|text| mapping.get(text).cloned());
        for text in [&mut object.text, &mut object.title] {
            if let Some(next) = mapping.get(text) {
                *text = next.clone();
            }
        }
        if !object.kind.starts_with("plugin:") {
            if let Some(style) = object.data["importStyle"].as_object_mut() {
                for value in style.values_mut() {
                    if let Some(source) = value.as_str() {
                        *value = json!(replace_css_assets(source, mapping));
                    }
                }
            }
            for key in ["importSource", "svg", "html", "renderedSvg"] {
                if let Some(value) = object.data.get_mut(key) {
                    map_strings(value, &|text| Some(replace_xml_assets(text, mapping)));
                }
            }
            if matches!(object.kind.as_str(), "markdown" | "html" | "svg") {
                object.text = replace_embedded_assets(&object.text, mapping);
            }
        }
    }
}
fn css_asset_ranges(source: &str) -> Vec<(usize, usize, String)> {
    fn scan(
        parser: &mut cssparser::Parser<'_, '_>,
        out: &mut Vec<(usize, usize, String)>,
        strings: bool,
    ) {
        while !parser.is_exhausted() {
            let start = parser.position().byte_index();
            let Ok(token) = parser.next_including_whitespace_and_comments().cloned() else {
                break;
            };
            match token {
                cssparser::Token::UnquotedUrl(url) => {
                    out.push((start, parser.position().byte_index(), url.to_string()))
                }
                cssparser::Token::QuotedString(url) if strings => {
                    out.push((start, parser.position().byte_index(), url.to_string()))
                }
                cssparser::Token::Function(name) if name.eq_ignore_ascii_case("url") => {
                    let url = parser.parse_nested_block(|input| {
                        let url = input.expect_url_or_string()?.to_string();
                        input.expect_exhausted()?;
                        Ok::<_, cssparser::ParseError<'_, ()>>(url)
                    });
                    if let Ok(url) = url {
                        out.push((start, parser.position().byte_index(), url));
                    }
                }
                cssparser::Token::Function(name) => {
                    let _ = parser.parse_nested_block(|input| {
                        scan(
                            input,
                            out,
                            name.eq_ignore_ascii_case("image-set")
                                || name.eq_ignore_ascii_case("-webkit-image-set"),
                        );
                        Ok::<_, cssparser::ParseError<'_, ()>>(())
                    });
                }
                cssparser::Token::ParenthesisBlock
                | cssparser::Token::SquareBracketBlock
                | cssparser::Token::CurlyBracketBlock => {
                    let _ = parser.parse_nested_block(|input| {
                        scan(input, out, strings);
                        Ok::<_, cssparser::ParseError<'_, ()>>(())
                    });
                }
                _ => {}
            }
        }
    }
    let mut input = cssparser::ParserInput::new(source);
    let mut parser = cssparser::Parser::new(&mut input);
    let mut ranges = Vec::new();
    scan(&mut parser, &mut ranges, false);
    ranges
}
fn replace_css_assets(source: &str, mapping: &BTreeMap<String, String>) -> String {
    let mut output = String::new();
    let mut cursor = 0;
    for (start, end, url) in css_asset_ranges(source) {
        if let Some(next) = mapping.get(&url) {
            if start < cursor {
                continue;
            }
            output.push_str(&source[cursor..start]);
            output.push_str("url(");
            let _ = cssparser::serialize_string(next, &mut output);
            output.push(')');
            cursor = end;
        }
    }
    output.push_str(&source[cursor..]);
    output
}
fn replace_xml_assets(source: &str, mapping: &BTreeMap<String, String>) -> String {
    let Ok(document) = roxmltree::Document::parse(source) else {
        return replace_embedded_assets(source, mapping);
    };
    let mut changes = Vec::new();
    for node in document.descendants().filter(|node| node.is_element()) {
        for attribute in node.attributes() {
            let replacement = if let Some(next) = mapping.get(attribute.value()) {
                Some(next.clone())
            } else if attribute.name() == "style" {
                let next = replace_css_assets(attribute.value(), mapping);
                (next != attribute.value()).then_some(next)
            } else {
                let next = replace_embedded_assets(attribute.value(), mapping);
                (next != attribute.value()).then_some(next)
            };
            if let Some(replacement) = replacement {
                let range = attribute.range_value();
                if range.start > 0
                    && range.end < source.len()
                    && matches!(source.as_bytes()[range.start - 1], b'\'' | b'"')
                    && source.as_bytes()[range.start - 1] == source.as_bytes()[range.end]
                {
                    changes.push((range.start, range.end, crate::export::escape(&replacement)));
                }
            }
        }
    }
    changes.sort_by_key(|v| v.0);
    let mut output = String::new();
    let mut cursor = 0;
    for (start, end, value) in changes {
        if start < cursor {
            continue;
        }
        output.push_str(&source[cursor..start]);
        output.push_str(&value);
        cursor = end;
    }
    output.push_str(&source[cursor..]);
    output
}
fn asset_ref(value: &str) -> bool {
    let id = |value: &str| {
        !value.is_empty()
            && value.len() <= 128
            && value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    };
    if let Some(value) = value.strip_prefix("/api/assets/") {
        return id(value);
    }
    let pieces: Vec<_> = value.split('/').collect();
    pieces.len() == 8
        && pieces[0].is_empty()
        && pieces[1] == "api"
        && pieces[2] == "snapshots"
        && id(pieces[3])
        && pieces[4] == "versions"
        && pieces[5].parse::<u64>().is_ok()
        && pieces[6] == "assets"
        && id(pieces[7])
}
fn embedded_asset_spans(value: &str) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    for (start, _) in value.match_indices("/api/") {
        if start > 0
            && value[..start]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | ':' | '_' | '-'))
        {
            continue;
        }
        let end = start
            + value[start..]
                .bytes()
                .take_while(|b| {
                    b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.' | b'%')
                })
                .count();
        if value.as_bytes().get(end) == Some(&b'?') {
            continue;
        }
        if asset_ref(&value[start..end]) {
            spans.push((start, end));
        }
    }
    spans
}
fn replace_embedded_assets(value: &str, mapping: &BTreeMap<String, String>) -> String {
    let mut spans = Vec::new();
    for key in mapping.keys().filter(|key| !key.is_empty()) {
        for (start, _) in value.match_indices(key) {
            let end = start + key.len();
            let before = value[..start].chars().next_back();
            let after = value[end..].chars().next();
            let part = |c: char| {
                c.is_ascii_alphanumeric() || matches!(c, '/' | ':' | '_' | '-' | '.' | '%')
            };
            if before.is_none_or(|c| !part(c)) && after.is_none_or(|c| !part(c)) {
                spans.push((start, end));
            }
        }
    }
    spans.sort();
    let mut output = String::new();
    let mut cursor = 0;
    for (start, end) in spans {
        if start < cursor {
            continue;
        }
        output.push_str(&value[cursor..start]);
        output.push_str(
            mapping
                .get(&value[start..end])
                .map(String::as_str)
                .unwrap_or(&value[start..end]),
        );
        cursor = end;
    }
    output.push_str(&value[cursor..]);
    output
}
pub fn asset_references(objects: &[Object]) -> HashSet<String> {
    fn embedded(value: &Value, out: &mut HashSet<String>) {
        match value {
            Value::String(text) => {
                if let Ok(document) = roxmltree::Document::parse(text) {
                    for node in document.descendants().filter(|node| node.is_element()) {
                        for attribute in node.attributes() {
                            if asset_ref(attribute.value()) {
                                out.insert(attribute.value().into());
                            }
                            if attribute.name() == "style" {
                                for (_, _, url) in css_asset_ranges(attribute.value()) {
                                    if asset_ref(&url) {
                                        out.insert(url);
                                    }
                                }
                            }
                        }
                    }
                }
                for (start, end) in embedded_asset_spans(text) {
                    out.insert(text[start..end].to_owned());
                }
            }
            Value::Array(items) => {
                for value in items {
                    embedded(value, out)
                }
            }
            Value::Object(items) => {
                for value in items.values() {
                    embedded(value, out)
                }
            }
            _ => {}
        }
    }
    fn collect(value: &Value, out: &mut HashSet<String>) {
        match value {
            Value::String(text) if asset_ref(text) => {
                out.insert(text.clone());
            }
            Value::Array(items) => {
                for value in items {
                    collect(value, out)
                }
            }
            Value::Object(items) => {
                for value in items.values() {
                    collect(value, out)
                }
            }
            _ => {}
        }
    }
    let mut out = HashSet::new();
    for object in objects {
        if object.kind == "ui-design" {
            out.extend(wa_core::ui_design::asset_references(object));
            if let Some(data) = object.data.as_object() {
                for (key, value) in data {
                    if key != "uiDesign" {
                        collect(value, &mut out);
                    }
                }
            }
            continue;
        }
        collect(&object.data, &mut out);
        for text in [&object.text, &object.title] {
            if asset_ref(text) {
                out.insert(text.clone());
            }
        }
        if !object.kind.starts_with("plugin:") {
            for value in object.data["importStyle"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.values())
                .filter_map(Value::as_str)
            {
                for (_, _, url) in css_asset_ranges(value) {
                    if asset_ref(&url) {
                        out.insert(url);
                    }
                }
            }
            for key in ["importSource", "svg", "html", "renderedSvg"] {
                if let Some(value) = object.data.get(key) {
                    embedded(value, &mut out);
                }
            }
            if matches!(object.kind.as_str(), "markdown" | "html" | "svg") {
                for (start, end) in embedded_asset_spans(&object.text) {
                    out.insert(object.text[start..end].to_owned());
                }
            }
        }
    }
    out
}
pub fn export_bundle(
    objects: &[Object],
    title: &str,
    assets: &[Asset],
    state: Option<&[u8]>,
) -> Result<Vec<u8>> {
    validate_objects(objects)?;
    let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut mapping = BTreeMap::new();
    let mut descriptions = Vec::new();
    let mut total = 0usize;
    for asset in assets {
        total = total
            .checked_add(asset.bytes.len())
            .ok_or_else(|| invalid("Bundle 크기 오류"))?;
        if total > LIMIT {
            return Err(invalid("Bundle은 최대 64MiB입니다"));
        }
        let hash = format!("{:x}", Sha256::digest(&asset.bytes));
        let path = format!("assets/{hash}");
        files.insert(path.clone(), asset.bytes.clone());
        mapping.insert(asset.reference.clone(), format!("bundle:{path}"));
        descriptions.push(json!({"path":path,"mime":asset.mime,"hash":hash}));
    }
    for reference in asset_references(objects) {
        if !mapping.contains_key(&reference) {
            return Err(invalid(
                "Bundle에 필요한 첨부 바이트가 없습니다. 인증된 자산을 먼저 수집하세요",
            ));
        }
    }
    let mut portable = objects.to_vec();
    rebind_assets(&mut portable, &mapping);
    let state = if let Some(state) = state {
        let doc = wa_core::load(state)?;
        wa_core::validate(&doc)?;
        let originals = wa_core::objects(&doc)?;
        if originals.len() == objects.len()
            && objects
                .iter()
                .all(|object| originals.iter().any(|o| o.id == object.id))
        {
            if !same_objects(&originals, objects)? {
                return Err(invalid("Bundle의 현재 오브젝트와 제공한 CRDT 상태가 다릅니다. 같은 저장 시점의 문서를 사용하세요"));
            }
            state.to_vec()
        } else {
            state_for(objects)?
        }
    } else {
        state_for(objects)?
    };
    files.insert("document.json".into(),serde_json::to_vec_pretty(&json!({"format":"workanything.bundle","schemaVersion":1,"title":title,"objects":portable,"selectedIds":objects.iter().map(|o|o.id.clone()).collect::<Vec<_>>(),"dependencyIds":[],"assetReferences":mapping,"assets":descriptions}))?);
    files.insert("state.ydoc".into(), state);
    let manifest:Vec<_>=files.iter().map(|(path,bytes)|json!({"path":path,"bytes":bytes.len(),"sha256":format!("{:x}",Sha256::digest(bytes))})).collect();
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec_pretty(
            &json!({"format":"workanything.bundle","version":1,"files":manifest}),
        )?,
    );
    if files.values().map(Vec::len).sum::<usize>() > LIMIT {
        return Err(invalid("Bundle 전개 크기는 최대 64MiB입니다"));
    }
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o600);
    for (path, bytes) in files {
        archive.start_file(path, options)?;
        archive.write_all(&bytes)?;
    }
    let bytes = archive.finish()?.into_inner();
    if bytes.len() > LIMIT {
        return Err(invalid("Bundle 크기는 최대 64MiB입니다"));
    }
    Ok(bytes)
}
pub fn import_bundle(bytes: &[u8]) -> Result<ImportedDocument> {
    if bytes.len() > LIMIT {
        return Err(invalid("Bundle은 최대 64MiB입니다"));
    }
    let mut archive = ZipArchive::new(Cursor::new(bytes))?;
    if archive.len() > 4096 {
        return Err(invalid("Bundle 파일 수 제한 초과"));
    }
    let mut files = BTreeMap::new();
    let mut expanded = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let path = entry.name().to_owned();
        if path.starts_with('/')
            || path.contains(['\\', '\0', ':'])
            || path
                .split('/')
                .any(|p| p == ".." || p == "." || p.is_empty())
            || entry.is_dir()
        {
            return Err(invalid("Bundle 내부 경로 오류"));
        }
        expanded = expanded
            .checked_add(entry.size())
            .ok_or_else(|| invalid("Bundle 크기 오류"))?;
        if expanded > LIMIT as u64 {
            return Err(invalid("Bundle 전개 크기는 최대 64MiB입니다"));
        }
        let mut content = Vec::new();
        entry
            .by_ref()
            .take(LIMIT as u64 + 1)
            .read_to_end(&mut content)?;
        if content.len() as u64 != entry.size() {
            return Err(invalid("Bundle 파일 크기 불일치"));
        }
        if files.insert(path, content).is_some() {
            return Err(invalid("중복 Bundle 파일 경로"));
        }
    }
    let manifest: Value = serde_json::from_slice(
        files
            .get("manifest.json")
            .ok_or_else(|| invalid("Bundle manifest 누락"))?,
    )?;
    if manifest["format"] != "workanything.bundle" || manifest["version"] != 1 {
        return Err(invalid("지원하지 않는 Bundle 버전"));
    }
    let entries = manifest["files"]
        .as_array()
        .ok_or_else(|| invalid("Bundle manifest 파일 목록 누락"))?;
    let mut checked = HashSet::new();
    for entry in entries {
        let path = entry["path"]
            .as_str()
            .ok_or_else(|| invalid("manifest 경로 오류"))?;
        if !checked.insert(path) {
            return Err(invalid("manifest 중복 경로"));
        }
        let file = files.get(path).ok_or_else(|| invalid("Bundle 파일 누락"))?;
        if entry["sha256"].as_str() != Some(format!("{:x}", Sha256::digest(file)).as_str())
            || entry["bytes"].as_u64() != Some(file.len() as u64)
        {
            return Err(invalid("Bundle 무결성 오류"));
        }
    }
    if files.len() != checked.len() + 1 {
        return Err(invalid("manifest에 없는 Bundle 파일"));
    }
    let value: Value = serde_json::from_slice(
        files
            .get("document.json")
            .ok_or_else(|| invalid("Bundle document 누락"))?,
    )?;
    if value["format"] != "workanything.bundle" || value["schemaVersion"] != 1 {
        return Err(invalid("지원하지 않는 문서 스키마"));
    }
    let objects: Vec<Object> = serde_json::from_value(value["objects"].clone())?;
    validate_objects(&objects)?;
    let state = files
        .get("state.ydoc")
        .ok_or_else(|| invalid("Bundle CRDT 원본 누락"))?
        .clone();
    let doc = wa_core::load(&state)?;
    wa_core::validate(&doc)?;
    let mut stored = wa_core::objects(&doc)?;
    let forward = value["assetReferences"]
        .as_object()
        .map(|mapping| {
            mapping
                .iter()
                .filter_map(|(original, portable)| {
                    portable
                        .as_str()
                        .map(|portable| (original.clone(), portable.to_owned()))
                })
                .collect::<BTreeMap<_, _>>()
        })
        .unwrap_or_default();
    rebind_assets(&mut stored, &forward);
    if !same_objects(&objects, &stored)? {
        return Err(invalid(
            "Bundle JSON과 원본 CRDT 내용이 일치하지 않습니다. 원본을 보존했습니다",
        ));
    }
    let mut assets = Vec::new();
    for asset in value["assets"].as_array().into_iter().flatten() {
        let path = asset["path"]
            .as_str()
            .ok_or_else(|| invalid("Bundle 첨부 경로 오류"))?;
        let content = files.get(path).ok_or_else(|| invalid("Bundle 첨부 누락"))?;
        if asset["hash"].as_str() != Some(format!("{:x}", Sha256::digest(content)).as_str()) {
            return Err(invalid("Bundle 첨부 무결성 오류"));
        }
        assets.push(Asset {
            reference: format!("bundle:{path}"),
            mime: asset["mime"]
                .as_str()
                .unwrap_or("application/octet-stream")
                .into(),
            bytes: content.clone(),
        });
    }
    Ok(ImportedDocument{title:value["title"].as_str().unwrap_or("가져온 Bundle").into(),objects,assets,state,warnings:vec!["첨부는 인증 API로 업로드한 새 URL로 rebind_assets한 뒤 게시하세요. 가져오기는 remap_objects를 통한 독립 사본이며 원본 CRDT는 별도 보존합니다".into()]})
}
pub fn remap_objects(objects: &[Object], offset: f64) -> Result<Vec<Object>> {
    let ids: HashMap<String, String> = objects
        .iter()
        .map(|o| (o.id.clone(), uuid::Uuid::new_v4().to_string()))
        .collect();
    remap_objects_with_mapping(objects, offset, &ids)
}
pub fn remap_objects_with_mapping(
    objects: &[Object],
    offset: f64,
    mapping: &HashMap<String, String>,
) -> Result<Vec<Object>> {
    validate_objects(objects)?;
    if !offset.is_finite() {
        return Err(invalid("가져오기 좌표 오류"));
    }
    let mut ids = mapping.clone();
    for object in objects {
        ids.entry(object.id.clone())
            .or_insert_with(|| uuid::Uuid::new_v4().to_string());
    }
    fn rewrite(value: &mut Value, key: &str, ids: &HashMap<String, String>) {
        if key == "uiDesign" && value["format"] == wa_core::ui_design::FORMAT {
            wa_core::ui_design::remap_references(value, |id| {
                ids.get(id).cloned().unwrap_or_else(|| id.to_owned())
            });
            return;
        }
        if matches!(key, "script" | "scriptArchive") {
            return;
        }
        if key == "review" {
            if value["namespace"] == "workanything.review.v1" {
                if let Some(related) = value["relatedIds"].as_object_mut() {
                    let next = related
                        .iter()
                        .map(|(id, v)| (ids.get(id).unwrap_or(id).clone(), v.clone()))
                        .collect();
                    *related = next;
                }
            }
            return;
        }
        if matches!(key, "overrides" | "overrideFields") {
            if let Some(fields) = value.as_object() {
                let mut result = serde_json::Map::new();
                for (path, fields) in fields {
                    let (path, field) = if key == "overrideFields" {
                        let Some((path, field)) = path.split_once('|') else {
                            result.insert(path.clone(), fields.clone());
                            continue;
                        };
                        (
                            percent_encoding::percent_decode_str(path)
                                .decode_utf8_lossy()
                                .into_owned(),
                            Some(field),
                        )
                    } else {
                        (path.clone(), None)
                    };
                    let mapped = path
                        .split('/')
                        .map(|segment| ids.get(segment).map(String::as_str).unwrap_or(segment))
                        .collect::<Vec<_>>()
                        .join("/");
                    let key = if let Some(field) = field {
                        format!(
                            "{}|{field}",
                            percent_encoding::utf8_percent_encode(&mapped, COMPONENT_ESCAPE)
                        )
                    } else {
                        mapped
                    };
                    let mut fields = fields.clone();
                    rewrite(&mut fields, "", ids);
                    result.insert(key, fields);
                }
                *value = Value::Object(result);
            }
            return;
        }
        match value {
            Value::String(text)
                if [
                    "sourceId",
                    "fromId",
                    "toId",
                    "from",
                    "to",
                    "frameId",
                    "objectId",
                    "targetId",
                    "variableId",
                    "shaderId",
                    "componentId",
                    "alias",
                    "libraryId",
                    "scopeId",
                ]
                .contains(&key) =>
            {
                if let Some(next) = ids.get(text) {
                    *text = next.clone();
                }
            }
            Value::Array(values) => {
                for value in values {
                    rewrite(value, key, ids)
                }
            }
            Value::Object(values) => {
                for (key, value) in values {
                    if key == "bindings" {
                        map_strings(value, &|text| ids.get(text).cloned());
                    } else {
                        rewrite(value, key, ids)
                    }
                }
            }
            _ => {}
        }
    }
    let mut result = objects.to_vec();
    for object in &mut result {
        object.id = ids[&object.id].clone();
        if let Some(parent) = &mut object.parent_id {
            if let Some(next) = ids.get(parent) {
                *parent = next.clone();
            }
        }
        if !object.kind.starts_with("plugin:") {
            rewrite(&mut object.data, "", &ids);
        }
        if object.data["libraryMember"]["namespace"] != "workanything.library-member.v1" {
            object.x += offset;
            object.y += offset;
        }
        if let Some(review) = object
            .data
            .get_mut("review")
            .filter(|v| v["namespace"] == "workanything.review.v1")
        {
            let comments = review["comments"].clone();
            let votes = review["votes"].clone();
            if comments.as_object().is_some_and(|v| !v.is_empty())
                || votes.as_object().is_some_and(|v| !v.is_empty())
            {
                review["imported"] = json!({"source":"imported-document","verified":false,"comments":comments,"votes":votes,"previous":review.get("imported").cloned()});
            }
            review["comments"] = json!({});
            review["votes"] = json!({});
        }
    }
    validate_objects(&result)?;
    Ok(result)
}

pub fn import_svg(source: &str) -> Result<ImportedDocument> {
    if source.len() > 900_000 {
        return Err(invalid("편집 가능한 SVG 가져오기는 최대 900KB입니다"));
    }
    let xml = roxmltree::Document::parse(source).map_err(|_| invalid("SVG XML 오류"))?;
    let root = xml.root_element();
    if root.tag_name().name() != "svg" {
        return Err(invalid("SVG 루트가 필요합니다"));
    }
    let view: Vec<f64> = root
        .attribute("viewBox")
        .unwrap_or_default()
        .split(|c: char| c.is_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .map(str::parse)
        .collect::<std::result::Result<_, _>>()
        .map_err(|_| invalid("SVG viewBox 오류"))?;
    let attr = |node: roxmltree::Node<'_, '_>, key: &str, default: f64| {
        node.attribute(key)
            .and_then(|v| v.trim_end_matches("px").parse::<f64>().ok())
            .filter(|n| n.is_finite())
            .unwrap_or(default)
    };
    let w = attr(root, "width", view.get(2).copied().unwrap_or(300.)).max(1.);
    let h = attr(root, "height", view.get(3).copied().unwrap_or(150.)).max(1.);
    let root_id = uuid::Uuid::new_v4().to_string();
    let mut objects = vec![Object {
        id: root_id.clone(),
        kind: "frame".into(),
        title: "가져온 SVG".into(),
        x: 0.,
        y: 0.,
        width: w,
        height: h,
        z: 0.,
        color: "#ffffff".into(),
        parent_id: None,
        text: String::new(),
        content_version: 1,
        data: json!({"importSource":{"format":"svg","source":source},"design":{"layout":{"clip":true}}}),
    }];
    let base = if view.len() == 4 && view[2] > 0. && view[3] > 0. {
        Affine::translate(-view[0], -view[1]).then(Affine::scale(w / view[2], h / view[3]))
    } else {
        Affine::default()
    };
    let mut warnings = Vec::new();
    for node in root
        .descendants()
        .filter(|node| node.is_element() && node.id() != root.id())
    {
        if node.ancestors().any(|ancestor| {
            matches!(
                ancestor.tag_name().name(),
                "defs" | "clipPath" | "mask" | "symbol"
            )
        }) {
            continue;
        }
        let tag = node.tag_name().name();
        let source_path = match tag {
            "path" => node.attribute("d").unwrap_or_default().to_owned(),
            "rect" => {
                let x = attr(node, "x", 0.);
                let y = attr(node, "y", 0.);
                let w = attr(node, "width", 1.).max(1.);
                let h = attr(node, "height", 1.).max(1.);
                format!("M {x} {y} h {w} v {h} h {} Z", -w)
            }
            "line" => format!(
                "M {} {} L {} {}",
                attr(node, "x1", 0.),
                attr(node, "y1", 0.),
                attr(node, "x2", 0.),
                attr(node, "y2", 0.)
            ),
            "circle" | "ellipse" => {
                let rx = attr(node, if tag == "circle" { "r" } else { "rx" }, 1.);
                let ry = attr(node, if tag == "circle" { "r" } else { "ry" }, 1.);
                let cx = attr(node, "cx", 0.);
                let cy = attr(node, "cy", 0.);
                format!(
                    "M {} {cy} A {rx} {ry} 0 1 0 {} {cy} A {rx} {ry} 0 1 0 {} {cy} Z",
                    cx - rx,
                    cx + rx,
                    cx - rx
                )
            }
            "polygon" | "polyline" => {
                let points: Vec<f64> = node
                    .attribute("points")
                    .unwrap_or_default()
                    .split(|c: char| c.is_whitespace() || c == ',')
                    .filter(|s| !s.is_empty())
                    .map(str::parse)
                    .collect::<std::result::Result<_, _>>()
                    .map_err(|_| invalid("SVG 다각형 점 오류"))?;
                if points.len() % 2 != 0 {
                    return Err(invalid("SVG 점 좌표 쌍 오류"));
                }
                let mut path = String::new();
                for (i, pair) in points.chunks(2).enumerate() {
                    path.push_str(&format!(
                        "{} {} {} ",
                        if i == 0 { "M" } else { "L" },
                        pair[0],
                        pair[1]
                    ));
                }
                if tag == "polygon" {
                    path.push('Z');
                }
                path
            }
            "g" | "title" | "desc" => continue,
            _ => {
                warnings.push(format!("SVG {tag}는 편집 경로로 변환하지 않았습니다. 원본 SVG는 frame의 importSource에 보존했습니다"));
                continue;
            }
        };
        let mut transform = Affine::default();
        let mut ancestors: Vec<_> = node.ancestors().filter(|v| v.is_element()).collect();
        ancestors.reverse();
        for ancestor in ancestors {
            if let Some(raw) = ancestor.attribute("transform") {
                let mut local = Affine::default();
                for token in svgtypes::TransformListParser::from(raw) {
                    use svgtypes::TransformListToken as T;
                    let matrix = match token.map_err(|_| invalid("SVG transform 오류"))? {
                        T::Matrix { a, b, c, d, e, f } => Affine([a, b, c, d, e, f]),
                        T::Translate { tx, ty } => Affine::translate(tx, ty),
                        T::Scale { sx, sy } => Affine::scale(sx, sy),
                        T::Rotate { angle } => Affine::rotate(angle),
                        T::SkewX { angle } => {
                            Affine([1., 0., angle.to_radians().tan(), 1., 0., 0.])
                        }
                        T::SkewY { angle } => {
                            Affine([1., angle.to_radians().tan(), 0., 1., 0., 0.])
                        }
                    };
                    local = matrix.then(local);
                }
                transform = local.then(transform);
            }
        }
        transform = transform.then(base);
        let transformed = transform_path(&source_path, transform)?;
        let color = node
            .ancestors()
            .find_map(|n| n.attribute("fill"))
            .unwrap_or("#000000");
        let stroke = node
            .ancestors()
            .find_map(|n| n.attribute("stroke"))
            .unwrap_or("none");
        objects.push(Object{id:uuid::Uuid::new_v4().to_string(),kind:"path".into(),title:node.attribute("id").unwrap_or(tag).into(),x:0.,y:0.,width:w,height:h,z:objects.len()as f64,color:color.into(),parent_id:Some(root_id.clone()),text:String::new(),content_version:1,data:json!({"importSource":{"format":"svg-subpath","element":tag},"design":{"path":{"pathD":transformed,"closed":source_path.contains(['Z','z'])},"fills":if color=="none"{json!({})}else{json!({"fill":{"id":"fill","order":0,"type":"solid","color":color}})},"stroke":{"color":stroke,"width":attr(node,"stroke-width",if stroke=="none"{0.}else{1.}),"align":"center"}}})});
        if objects.len() > 5000 {
            return Err(invalid("SVG 오브젝트 수 제한 초과"));
        }
    }
    validate_objects(&objects)?;
    Ok(ImportedDocument {
        title: "가져온 SVG".into(),
        state: state_for(&objects)?,
        objects,
        assets: Vec::new(),
        warnings,
    })
}
fn transform_path(source: &str, transform: Affine) -> Result<String> {
    let mut out = String::new();
    for segment in svgtypes::SimplifyingPathParser::from(source) {
        use svgtypes::SimplePathSegment as S;
        let segment = segment.map_err(|_| invalid("SVG 경로 오류"))?;
        match segment {
            S::MoveTo { x, y } | S::LineTo { x, y } => {
                let p = transform.point(Point { x, y });
                out.push_str(&format!(
                    "{} {} {} ",
                    if matches!(segment, S::MoveTo { .. }) {
                        "M"
                    } else {
                        "L"
                    },
                    p.x,
                    p.y
                ));
            }
            S::CurveTo {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => {
                let a = transform.point(Point { x: x1, y: y1 });
                let b = transform.point(Point { x: x2, y: y2 });
                let p = transform.point(Point { x, y });
                out.push_str(&format!(
                    "C {} {} {} {} {} {} ",
                    a.x, a.y, b.x, b.y, p.x, p.y
                ));
            }
            S::Quadratic { x1, y1, x, y } => {
                let a = transform.point(Point { x: x1, y: y1 });
                let p = transform.point(Point { x, y });
                out.push_str(&format!("Q {} {} {} {} ", a.x, a.y, p.x, p.y));
            }
            S::ClosePath => out.push_str("Z "),
        }
    }
    if out.len() > 1_000_000 {
        return Err(invalid("변환된 SVG 경로 크기 제한 초과"));
    }
    Ok(out)
}
