//! CSS custom properties to existing typed variable/theme objects. CSS is parsed
//! without applying a sheet or fetching any resource.
use crate::{invalid, Result};
use cssparser::{
    AtRuleParser, CowRcStr, DeclarationParser, Delimiter, ParseError, Parser, ParserInput,
    ParserState, QualifiedRuleParser, RuleBodyItemParser, RuleBodyParser, StyleSheetParser,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use wa_core::{Object, Operation};
type Declaration = (String, String, bool);
struct Declarations;
impl<'i> DeclarationParser<'i> for Declarations {
    type Declaration = Declaration;
    type Error = ();
    fn parse_value<'t>(
        &mut self,
        name: CowRcStr<'i>,
        input: &mut Parser<'i, 't>,
        _: &ParserState,
    ) -> std::result::Result<Declaration, ParseError<'i, ()>> {
        if !name.starts_with("--") {
            return Err(input.new_custom_error(()));
        }
        let start = input.position();
        let raw = input.parse_until_before(Delimiter::Bang, |value| {
            while value.next_including_whitespace_and_comments().is_ok() {}
            Ok::<_, ParseError<'i, ()>>(value.slice_from(start).trim().to_owned())
        })?;
        let important = input.try_parse(cssparser::parse_important).is_ok();
        Ok((name.to_string(), raw, important))
    }
}
impl<'i> AtRuleParser<'i> for Declarations {
    type Prelude = ();
    type AtRule = Declaration;
    type Error = ();
}
impl<'i> QualifiedRuleParser<'i> for Declarations {
    type Prelude = ();
    type QualifiedRule = Declaration;
    type Error = ();
}
impl<'i> RuleBodyItemParser<'i, Declaration, ()> for Declarations {
    fn parse_declarations(&self) -> bool {
        true
    }
    fn parse_qualified(&self) -> bool {
        false
    }
}
struct Sheet;
type Rule = (String, Vec<Declaration>);
impl<'i> AtRuleParser<'i> for Sheet {
    type Prelude = ();
    type AtRule = Rule;
    type Error = ();
}
impl<'i> QualifiedRuleParser<'i> for Sheet {
    type Prelude = String;
    type QualifiedRule = Rule;
    type Error = ();
    fn parse_prelude<'t>(
        &mut self,
        input: &mut Parser<'i, 't>,
    ) -> std::result::Result<String, ParseError<'i, ()>> {
        let start = input.position();
        while input.next_including_whitespace_and_comments().is_ok() {}
        Ok(input.slice_from(start).trim().to_owned())
    }
    fn parse_block<'t>(
        &mut self,
        prelude: String,
        _: &ParserState,
        input: &mut Parser<'i, 't>,
    ) -> std::result::Result<Rule, ParseError<'i, ()>> {
        let mut declarations = Declarations;
        Ok((
            prelude,
            RuleBodyParser::new(input, &mut declarations)
                .filter_map(std::result::Result::ok)
                .collect(),
        ))
    }
}
fn selector(source: &str) -> Option<Value> {
    if source.trim() == ":root" {
        return Some(json!({}));
    }
    if source.trim() == ".dark" {
        return Some(json!({"mode":"dark"}));
    }
    let mut input = ParserInput::new(source.trim());
    let mut parser = Parser::new(&mut input);
    let _ = parser.try_parse(|p| {
        p.expect_colon()?;
        p.expect_ident_matching("root")
    });
    let mut when = json!({});
    while !parser.is_exhausted() {
        parser.expect_square_bracket_block().ok()?;
        let (axis, value) = parser
            .parse_nested_block(|p| {
                let attribute = p.expect_ident_cloned()?.to_string();
                p.expect_delim('=')?;
                let value = p.expect_ident_or_string()?.to_string();
                p.expect_exhausted()?;
                let axis = if attribute == "data-theme" {
                    "mode".into()
                } else {
                    attribute
                        .strip_prefix("data-wa-theme-")
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| p.new_custom_error(()))?
                        .to_owned()
                };
                Ok::<_, ParseError<'_, ()>>((axis, value))
            })
            .ok()?;
        when[axis] = json!(value);
    }
    if when.as_object().is_some_and(|v| !v.is_empty()) {
        Some(when)
    } else {
        None
    }
}
struct Parsed {
    kind: String,
    value: Value,
    alias: Option<String>,
    raw: bool,
}
fn parse_value(source: &str) -> Parsed {
    let mut input = ParserInput::new(source);
    let mut parser = Parser::new(&mut input);
    let alias = parser
        .try_parse(|p| {
            p.expect_function_matching("var")?;
            let name = p.parse_nested_block(|p| {
                let id = p.expect_ident_cloned()?.to_string();
                p.expect_exhausted()?;
                Ok::<_, ParseError<'_, ()>>(id)
            })?;
            p.expect_exhausted()?;
            Ok::<_, ParseError<'_, ()>>(name)
        })
        .ok();
    if let Some(alias) = alias {
        return Parsed {
            kind: "string".into(),
            value: json!({"alias":alias}),
            alias: Some(alias),
            raw: false,
        };
    }
    if matches!(source, "true" | "false") {
        return Parsed {
            kind: "boolean".into(),
            value: json!(source == "true"),
            alias: None,
            raw: false,
        };
    }
    if let Ok(number) = source.parse::<f64>() {
        if number.is_finite() {
            return Parsed {
                kind: "number".into(),
                value: if number.fract() == 0. && number.abs() <= 9_007_199_254_740_991. {
                    json!(number as i64)
                } else {
                    json!(number)
                },
                alias: None,
                raw: false,
            };
        }
    }
    if csscolorparser::parse(source).is_ok() {
        return Parsed {
            kind: "color".into(),
            value: json!(source),
            alias: None,
            raw: false,
        };
    }
    if let Ok(text) = serde_json::from_str::<String>(source) {
        return Parsed {
            kind: "string".into(),
            value: json!(text),
            alias: None,
            raw: false,
        };
    }
    if source.starts_with('\'')
        && source.ends_with('\'')
        && source.len() >= 2
        && !source[1..source.len() - 1].contains('\\')
    {
        return Parsed {
            kind: "string".into(),
            value: json!(&source[1..source.len() - 1]),
            alias: None,
            raw: false,
        };
    }
    Parsed {
        kind: "string".into(),
        value: json!(source),
        alias: None,
        raw: true,
    }
}
fn token_name(object: &Object) -> String {
    let name = object.data["cssToken"]["name"]
        .as_str()
        .or_else(|| object.data["variable"]["name"].as_str())
        .unwrap_or(&object.title);
    if name.starts_with("--") {
        name.into()
    } else {
        format!(
            "--{}",
            name.chars()
                .map(|c| if c.is_alphanumeric() || matches!(c, '_' | '-') {
                    c
                } else {
                    '-'
                })
                .collect::<String>()
        )
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenChange {
    pub id: String,
    pub name: String,
    pub before: Option<Value>,
    pub before_meta: Option<Value>,
    pub after: Value,
    pub meta: Value,
    pub changed: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TokenPreview {
    pub changes: Vec<TokenChange>,
    pub missing: Vec<String>,
    pub warnings: Vec<String>,
}
pub fn preview_css_tokens(source: &str, objects: &[Object]) -> Result<TokenPreview> {
    if source.len() > 1_000_000 {
        return Err(invalid("CSS 입력은최대1MB입니다"));
    }
    let mut input = ParserInput::new(source);
    let mut parser = Parser::new(&mut input);
    let mut sheet = Sheet;
    let mut warnings = Vec::new();
    let mut entries: BTreeMap<String, Vec<(Value, String)>> = BTreeMap::new();
    for rule in StyleSheetParser::new(&mut parser, &mut sheet) {
        match rule {
            Ok((selectors, declarations)) => {
                for selector_text in selectors.split(',') {
                    let Some(when) = selector(selector_text) else {
                        warnings.push(format!(
                            "지원하지 않는 테마 선택자: {}",
                            selector_text.chars().take(80).collect::<String>()
                        ));
                        continue;
                    };
                    for (name, raw, important) in &declarations {
                        if *important {
                            warnings.push(format!("{name}: !important 우선순위는 옮기지 않습니다"));
                        }
                        let list = entries.entry(name.clone()).or_default();
                        list.retain(|(existing, _)| existing != &when);
                        list.push((when.clone(), raw.clone()));
                    }
                }
            }
            Err(_) => warnings.push(
                "@import·중첩규칙·지원하지 않는 CSS는 실행·다운로드하지 않고 건너뜁니다".into(),
            ),
        }
    }
    if entries.is_empty() {
        return Err(invalid(
            ":root 또는 지원하는 테마 선택자에서 custom property를 찾지 못했습니다",
        ));
    }
    let mut current = BTreeMap::new();
    for object in objects.iter().filter(|o| o.kind == "variable") {
        let name = token_name(object);
        if current.insert(name, object).is_some() {
            return Err(invalid("CSS 이름이 충돌합니다. 변수 이름을 구분하세요"));
        }
    }
    let mut ids: HashMap<String, String> = current
        .iter()
        .map(|(name, object)| (name.clone(), object.id.clone()))
        .collect();
    for name in entries.keys() {
        ids.entry(name.clone())
            .or_insert_with(|| uuid::Uuid::new_v4().to_string());
    }
    fn infer(
        name: &str,
        entries: &BTreeMap<String, Vec<(Value, String)>>,
        current: &BTreeMap<String, &Object>,
        trail: &mut HashSet<String>,
    ) -> Result<String> {
        if !trail.insert(name.into()) {
            return Err(invalid("CSS 변수 별칭 순환"));
        }
        if let Some(list) = entries.get(name) {
            let raw = &list
                .iter()
                .find(|(when, _)| when.as_object().is_some_and(|v| v.is_empty()))
                .unwrap_or(&list[0])
                .1;
            let parsed = parse_value(raw);
            if let Some(alias) = parsed.alias {
                return infer(&alias, entries, current, trail);
            }
            Ok(parsed.kind)
        } else {
            current
                .get(name)
                .and_then(|o| o.data["variable"]["type"].as_str())
                .map(str::to_owned)
                .ok_or_else(|| invalid("CSS 별칭 대상이 없습니다"))
        }
    }
    let mut changes = Vec::new();
    for (name, list) in &entries {
        let old = current.get(name);
        let before = old.map(|o| o.data["variable"].clone());
        let kind = infer(name, &entries, &current, &mut HashSet::new())?;
        let base = list
            .iter()
            .find(|(when, _)| when.as_object().is_some_and(|v| v.is_empty()));
        let default = base.unwrap_or(&list[0]);
        let parsed = parse_value(&default.1);
        let convert = |raw: &str| -> Result<Value> {
            let parsed = parse_value(raw);
            if let Some(alias) = parsed.alias {
                if infer(&alias, &entries, &current, &mut HashSet::new())? != kind {
                    return Err(invalid("CSS 별칭 타입이 다릅니다"));
                }
                return Ok(
                    json!({"alias":ids.get(&alias).ok_or_else(||invalid("CSS 별칭 누락"))?}),
                );
            }
            if parsed.kind != kind {
                return Err(invalid("CSS 기본값과 테마 값의 타입이 다릅니다"));
            }
            Ok(parsed.value)
        };
        let mut values = before
            .as_ref()
            .and_then(|v| v["values"].as_object())
            .cloned()
            .unwrap_or_default();
        for (when, raw) in list
            .iter()
            .filter(|(when, _)| when.as_object().is_some_and(|v| !v.is_empty()))
        {
            let matching = values.values().find(|v| &v["when"] == when).cloned();
            let id = matching
                .as_ref()
                .and_then(|v| v["id"].as_str())
                .map(str::to_owned)
                .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            let order = matching
                .as_ref()
                .and_then(|v| v["order"].as_f64())
                .unwrap_or(values.len() as f64);
            values.insert(
                id.clone(),
                json!({"id":id,"order":if order.fract()==0.&&order.abs()<=9_007_199_254_740_991.{json!(order as i64)}else{json!(order)},"when":when,"value":convert(raw)?}),
            );
        }
        let mut after = json!({"name":before.as_ref().and_then(|v|v["name"].as_str()).unwrap_or(name.trim_start_matches("--")),"type":kind,"value":if let Some(base)=base{convert(&base.1)?}else{before.as_ref().map(|v|v["value"].clone()).unwrap_or(convert(&default.1)?)} });
        if !values.is_empty() {
            after["values"] = Value::Object(values);
        }
        let mut meta = json!({"name":name});
        if parsed.raw {
            meta["rawString"] = json!(true);
            warnings.push(format!(
                "{name}: 단위·계산식은 String으로 보존하며 Number로 환산하지 않습니다"
            ));
        }
        let before_meta = old.and_then(|o| o.data.get("cssToken")).cloned();
        let changed = before.as_ref() != Some(&after) || before_meta.as_ref() != Some(&meta);
        changes.push(TokenChange {
            id: ids[name].clone(),
            name: name.clone(),
            before,
            before_meta,
            after,
            meta,
            changed,
        });
    }
    warnings.sort();
    warnings.dedup();
    Ok(TokenPreview {
        changes,
        missing: current
            .keys()
            .filter(|name| !entries.contains_key(*name))
            .cloned()
            .collect(),
        warnings,
    })
}
pub fn css_token_operations(
    objects: &[Object],
    preview: &TokenPreview,
    selected: &HashSet<String>,
) -> Result<Vec<Operation>> {
    let chosen: Vec<_> = preview
        .changes
        .iter()
        .filter(|change| selected.contains(&change.id) && change.changed)
        .collect();
    if chosen.len() > 999 {
        return Err(invalid("한 번에999개 이하의 토큰을 선택하세요"));
    }
    let available: HashSet<_> = objects
        .iter()
        .filter(|o| o.kind == "variable")
        .map(|o| o.id.as_str())
        .chain(chosen.iter().map(|c| c.id.as_str()))
        .collect();
    let mut operations = Vec::new();
    let mut axes = json!({});
    for change in chosen {
        let current = objects.iter().find(|o| o.id == change.id);
        if current.map(|o| &o.data["variable"]) != change.before.as_ref()
            || current.and_then(|o| o.data.get("cssToken")) != change.before_meta.as_ref()
        {
            return Err(invalid(
                "미리보기 후 토큰이 변경되었습니다. diff를 다시 확인하세요",
            ));
        }
        for value in std::iter::once(&change.after["value"]).chain(
            change.after["values"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.values())
                .map(|v| &v["value"]),
        ) {
            if let Some(alias) = value["alias"].as_str() {
                if !available.contains(alias) {
                    return Err(invalid("별칭 대상 토큰도 함께 선택하세요"));
                }
            }
        }
        let mut data = current.map(|o| o.data.clone()).unwrap_or_else(|| json!({}));
        data["variable"] = change.after.clone();
        data["cssToken"] = change.meta.clone();
        if current.is_some() {
            operations.push(Operation::Patch {
                id: change.id.clone(),
                changes: serde_json::Map::from_iter([("data".into(), data)]),
            });
        } else {
            operations.push(Operation::Create {
                object: Object {
                    id: change.id.clone(),
                    kind: "variable".into(),
                    title: change.after["name"].as_str().unwrap_or(&change.name).into(),
                    text: String::new(),
                    x: 0.,
                    y: 0.,
                    width: 200.,
                    height: 80.,
                    z: 0.,
                    color: "transparent".into(),
                    content_version: 1,
                    parent_id: None,
                    data,
                },
            });
        }
        for conditional in change.after["values"]
            .as_object()
            .into_iter()
            .flat_map(|v| v.values())
        {
            for (axis, value) in conditional["when"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.iter())
            {
                if axes[axis].is_null() {
                    axes[axis] = if axis == "mode" {
                        json!(["light", "dark"])
                    } else {
                        json!([])
                    };
                }
                if !axes[axis].as_array().unwrap().contains(value) {
                    axes[axis].as_array_mut().unwrap().push(value.clone());
                }
            }
        }
    }
    if axes.as_object().is_some_and(|v| !v.is_empty()) {
        let old = objects
            .iter()
            .find(|o| o.kind == "theme" && o.data["libraryMember"].is_null());
        let mut data = old
            .map(|o| o.data.clone())
            .unwrap_or_else(|| json!({"theme":{"axes":{},"selected":{}}}));
        for (axis, values) in axes.as_object().unwrap() {
            let mut existing = data["theme"]["axes"][axis]
                .as_array()
                .cloned()
                .unwrap_or_default();
            for value in values.as_array().unwrap() {
                if !existing.contains(value) {
                    existing.push(value.clone());
                }
            }
            data["theme"]["axes"][axis] = json!(existing);
            if data["theme"]["selected"][axis].is_null() {
                data["theme"]["selected"][axis] = existing[0].clone();
            }
        }
        if let Some(old) = old {
            operations.push(Operation::Patch {
                id: old.id.clone(),
                changes: serde_json::Map::from_iter([("data".into(), data)]),
            });
        } else {
            operations.push(Operation::Create {
                object: Object {
                    id: uuid::Uuid::new_v4().to_string(),
                    kind: "theme".into(),
                    title: "문서 테마".into(),
                    text: String::new(),
                    x: 0.,
                    y: 0.,
                    width: 200.,
                    height: 80.,
                    z: 0.,
                    color: "transparent".into(),
                    content_version: 1,
                    parent_id: None,
                    data,
                },
            });
        }
    }
    Ok(operations)
}
pub fn export_css_tokens(objects: &[Object]) -> Result<String> {
    let variables: BTreeMap<_, _> = objects
        .iter()
        .filter(|o| o.kind == "variable")
        .map(|o| (o.id.as_str(), (token_name(o), o)))
        .collect();
    let value = |value: &Value, object: &Object| -> Result<String> {
        if let Some(alias) = value["alias"].as_str() {
            return Ok(format!(
                "var({})",
                variables
                    .get(alias)
                    .ok_or_else(|| invalid("CSS 별칭 대상 누락"))?
                    .0
            ));
        }
        if value.is_string() {
            if object.data["variable"]["type"] == "color"
                || object.data["cssToken"]["rawString"] == true
            {
                Ok(value.as_str().unwrap().into())
            } else {
                Ok(serde_json::to_string(value.as_str().unwrap())?)
            }
        } else {
            Ok(value.to_string())
        }
    };
    let mut root = Vec::new();
    let mut themes: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (name, object) in variables.values() {
        let mut escaped = String::new();
        cssparser::serialize_identifier(name, &mut escaped)
            .map_err(|_| invalid("CSS 이름 직렬화 실패"))?;
        root.push(format!(
            "  {escaped}: {};",
            value(&object.data["variable"]["value"], object)?
        ));
        for conditional in object.data["variable"]["values"]
            .as_object()
            .into_iter()
            .flat_map(|v| v.values())
        {
            let selector = conditional["when"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.iter())
                .map(|(axis, value)| {
                    format!(
                        "[data-wa-theme-{axis}={}]",
                        serde_json::to_string(value.as_str().unwrap_or_default()).unwrap()
                    )
                })
                .collect::<String>();
            themes.entry(selector).or_default().push(format!(
                "  {escaped}: {};",
                value(&conditional["value"], object)?
            ));
        }
    }
    let mut output = format!(":root {{\n{}\n}}\n", root.join("\n"));
    for (selector, declarations) in themes {
        output.push_str(&format!("{selector} {{\n{}\n}}\n", declarations.join("\n")));
    }
    Ok(output)
}
