use super::*;
use cssparser::{Parser, ParserInput, ToCss, Token};
use scraper::{Html, Node};
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ResourceKind {
    Image,
    Font,
    Css,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceRef {
    pub id: String,
    pub url: String,
    pub base: String,
    pub kind: ResourceKind,
    pub placeholder: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedHtml {
    pub html: String,
    pub resources: Vec<ResourceRef>,
    pub warnings: Vec<String>,
}
fn reference(
    raw: &str,
    base: &str,
    kind: ResourceKind,
    resources: &mut Vec<ResourceRef>,
) -> String {
    if raw.starts_with('#') {
        return raw.to_owned();
    }
    if let Some(old) = resources
        .iter()
        .find(|r| r.url == raw && r.base == base && r.kind == kind)
    {
        return old.placeholder.clone();
    }
    let id = uuid::Uuid::new_v4().to_string();
    let placeholder = if kind == ResourceKind::Css {
        format!("/*wa-import-css:{id}*/")
    } else {
        format!("wa-import://asset/{id}")
    };
    resources.push(ResourceRef {
        id,
        url: raw.to_owned(),
        base: base.to_owned(),
        kind,
        placeholder: placeholder.clone(),
    });
    placeholder
}
fn inferred(raw: &str, font: bool) -> ResourceKind {
    if font
        || raw.starts_with("data:font/")
        || ["woff", "woff2", "ttf", "otf"].iter().any(|e| {
            raw.split(['?', '#'])
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
                .ends_with(&format!(".{e}"))
        })
    {
        ResourceKind::Font
    } else {
        ResourceKind::Image
    }
}
fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
pub fn prepare_css(source: &str, base: &str) -> Result<PreparedHtml> {
    if source.len() > 5 * 1024 * 1024 {
        return Err(bad("CSS는 최대 5MiB입니다"));
    }
    let mut resources = Vec::new();
    let mut warnings = Vec::new();
    let mut input = ParserInput::new(source);
    let mut p = Parser::new(&mut input);
    let css = css_tokens(&mut p, base, &mut resources, &mut warnings, false, 0);
    Ok(PreparedHtml {
        html: css,
        resources,
        warnings,
    })
}
fn css_tokens(
    p: &mut Parser<'_, '_>,
    base: &str,
    refs: &mut Vec<ResourceRef>,
    warnings: &mut Vec<String>,
    font: bool,
    depth: usize,
) -> String {
    if depth > 32 {
        warnings.push("CSS 중첩 한도를 초과한 원문은 자동 측정하지 않습니다".into());
        return String::new();
    }
    let mut out = String::new();
    let mut font_block = font;
    while let Ok(token) = p.next_including_whitespace_and_comments().cloned() {
        match token {
            Token::AtKeyword(ref name) if name.eq_ignore_ascii_case("font-face") => {
                font_block = true;
                out.push_str("@font-face");
            }
            Token::AtKeyword(ref name) if name.eq_ignore_ascii_case("import") => {
                let raw = p.expect_url_or_string().map(|v| v.to_string());
                let mut condition = String::new();
                while let Ok(token) = p.next_including_whitespace_and_comments().cloned() {
                    if matches!(token, Token::Semicolon) {
                        break;
                    }
                    let _ = token.to_css(&mut condition);
                }
                if let Ok(raw) = raw {
                    if condition.trim().starts_with("layer")
                        || condition.trim().starts_with("supports")
                    {
                        warnings.push("CSS @import layer/supports 조건은 원문을 보존하고 자동 적용에서 제외했습니다".into());
                    } else {
                        let marker = reference(&raw, base, ResourceKind::Css, refs);
                        if condition.trim().is_empty() {
                            out.push_str(&marker);
                        } else {
                            out.push_str(&format!("@media {}{{{marker}}}", condition.trim()));
                        }
                    }
                } else {
                    warnings.push("CSS @import URL 구문을 확인하세요".into());
                }
            }
            Token::UnquotedUrl(raw) => {
                let marker = reference(&raw, base, inferred(&raw, font_block), refs);
                out.push_str("url(");
                let _ = cssparser::serialize_string(&marker, &mut out);
                out.push(')');
            }
            Token::Function(name) => {
                if name.eq_ignore_ascii_case("url") {
                    let raw = p.parse_nested_block(
                        |inner| -> std::result::Result<String, cssparser::ParseError<'_, ()>> {
                            Ok(inner.expect_string_cloned()?.to_string())
                        },
                    );
                    if let Ok(raw) = raw {
                        let marker = reference(&raw, base, inferred(&raw, font_block), refs);
                        out.push_str("url(");
                        let _ = cssparser::serialize_string(&marker, &mut out);
                        out.push(')');
                    } else {
                        warnings.push("CSS url 값을 해석하지 못했습니다".into());
                        out.push_str("url(\"\")");
                    }
                } else {
                    out.push_str(&name);
                    out.push('(');
                    let value = p
                        .parse_nested_block(
                            |inner| -> std::result::Result<String, cssparser::ParseError<'_, ()>> {
                                Ok(css_tokens(
                                    inner,
                                    base,
                                    refs,
                                    warnings,
                                    font_block,
                                    depth + 1,
                                ))
                            },
                        )
                        .unwrap_or_default();
                    out.push_str(&value);
                    out.push(')');
                }
            }
            Token::CurlyBracketBlock => {
                out.push('{');
                let value = p
                    .parse_nested_block(
                        |inner| -> std::result::Result<String, cssparser::ParseError<'_, ()>> {
                            Ok(css_tokens(
                                inner,
                                base,
                                refs,
                                warnings,
                                font_block,
                                depth + 1,
                            ))
                        },
                    )
                    .unwrap_or_default();
                out.push_str(&value);
                out.push('}');
                font_block = font;
            }
            Token::SquareBracketBlock => {
                out.push('[');
                let value = p
                    .parse_nested_block(
                        |inner| -> std::result::Result<String, cssparser::ParseError<'_, ()>> {
                            Ok(css_tokens(
                                inner,
                                base,
                                refs,
                                warnings,
                                font_block,
                                depth + 1,
                            ))
                        },
                    )
                    .unwrap_or_default();
                out.push_str(&value);
                out.push(']');
            }
            Token::ParenthesisBlock => {
                out.push('(');
                let value = p
                    .parse_nested_block(
                        |inner| -> std::result::Result<String, cssparser::ParseError<'_, ()>> {
                            Ok(css_tokens(
                                inner,
                                base,
                                refs,
                                warnings,
                                font_block,
                                depth + 1,
                            ))
                        },
                    )
                    .unwrap_or_default();
                out.push_str(&value);
                out.push(')');
            }
            _ => {
                let _ = token.to_css(&mut out);
            }
        }
    }
    out
}
pub fn prepare_html(source: &str, base: &str) -> Result<PreparedHtml> {
    if source.len() > 5 * 1024 * 1024 {
        return Err(bad("HTML은 최대 5MiB입니다"));
    }
    let parsed = Html::parse_document(source);
    let mut resources = Vec::new();
    let mut warnings = Vec::new();
    let mut out = String::new();
    let mut stats = (0usize, 0usize);
    fn walk(
        node: scraper::ElementRef<'_>,
        base: &str,
        out: &mut String,
        refs: &mut Vec<ResourceRef>,
        warnings: &mut Vec<String>,
        stats: &mut (usize, usize),
        depth: usize,
    ) -> Result<()> {
        if depth > 128 || stats.1 > 10000 {
            return Err(bad("HTML 구조 한도를 초과했습니다. 선택 범위를 줄이세요"));
        }
        stats.1 += 1;
        let element = node.value();
        let tag = element.name();
        if matches!(
            tag,
            "script" | "iframe" | "object" | "embed" | "base" | "meta"
        ) || (tag == "input"
            && element
                .attr("type")
                .is_some_and(|v| v.eq_ignore_ascii_case("password")))
        {
            stats.0 += 1;
            return Ok(());
        }
        if tag == "link"
            && element
                .attr("rel")
                .is_some_and(|v| v.eq_ignore_ascii_case("stylesheet"))
        {
            if let Some(raw) = element.attr("href") {
                out.push_str("<style>");
                out.push_str(&reference(raw, base, ResourceKind::Css, refs));
                out.push_str("</style>");
            }
            return Ok(());
        }
        out.push('<');
        out.push_str(tag);
        for (key, value) in element.attrs() {
            if key.starts_with("on")
                || matches!(
                    key,
                    "srcdoc" | "action" | "formaction" | "srcset" | "integrity" | "nonce"
                )
            {
                stats.0 += 1;
                continue;
            }
            if matches!(key, "href" | "src")
                && matches!(tag, "a" | "form" | "video" | "audio" | "source")
            {
                continue;
            }
            let value = if key == "style" {
                let mut input = ParserInput::new(value);
                css_tokens(&mut Parser::new(&mut input), base, refs, warnings, false, 0)
            } else if (tag == "img" && key == "src")
                || key == "poster"
                || (matches!(tag, "image" | "use") && key == "href" && !value.starts_with('#'))
            {
                reference(value, base, ResourceKind::Image, refs)
            } else {
                value.to_owned()
            };
            out.push(' ');
            out.push_str(key);
            out.push_str("=\"");
            out.push_str(&escape(&value));
            out.push('"');
        }
        out.push('>');
        if tag == "head" {
            out.push_str("<meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline' data:; font-src data:; script-src 'none'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'\">");
        }
        for child in node.children() {
            match child.value() {
                Node::Element(_) => {
                    if let Some(element) = scraper::ElementRef::wrap(child) {
                        walk(element, base, out, refs, warnings, stats, depth + 1)?;
                    }
                }
                Node::Text(text) => {
                    if tag == "style" {
                        let mut input = ParserInput::new(text);
                        out.push_str(
                            &css_tokens(
                                &mut Parser::new(&mut input),
                                base,
                                refs,
                                warnings,
                                false,
                                0,
                            )
                            .replace('<', "\\3c "),
                        );
                    } else {
                        out.push_str(&escape(text));
                    }
                }
                _ => {}
            }
        }
        if !matches!(
            tag,
            "img" | "input" | "br" | "hr" | "area" | "col" | "link" | "wbr" | "source" | "track"
        ) {
            out.push_str("</");
            out.push_str(tag);
            out.push('>');
        }
        Ok(())
    }
    walk(
        parsed.root_element(),
        base,
        &mut out,
        &mut resources,
        &mut warnings,
        &mut stats,
        0,
    )?;
    if stats.0 > 0 {
        warnings.push(format!(
            "{}개 실행·세션 요소/속성을 정적 측정에서 제외했습니다. 원본 HTML은 별도로 보존합니다",
            stats.0
        ));
    }
    Ok(PreparedHtml {
        html: out,
        resources,
        warnings,
    })
}
