//! Optional built-in image/code metadata; unknown namespaces and extension payloads stay literal.
use crate::{Error, Object, Result};
use serde_json::Value;
fn invalid() -> Error {
    Error("이미지 crop·좌표 의견 또는 코드 참조 형식이 유효하지 않습니다".into())
}
fn number(value: &Value) -> Result<f64> {
    value
        .as_f64()
        .filter(|number| number.is_finite())
        .ok_or_else(invalid)
}
pub fn validate(object: &Object) -> Result<()> {
    if object.kind.starts_with("plugin:") {
        return Ok(());
    }
    if object.kind == "image" {
        let view = &object.data["imageView"];
        if view["namespace"] == "workanything.image-view.v1" {
            let crop = &view["crop"];
            let x = number(&crop["x"])?;
            let y = number(&crop["y"])?;
            let width = number(&crop["width"])?;
            let height = number(&crop["height"])?;
            if x < 0.0
                || y < 0.0
                || width < 0.001
                || height < 0.001
                || x + width > 1.000000001
                || y + height > 1.000000001
                || view["sourceUrl"].as_str().is_none_or(|v| v.len() > 4096)
                || !(1.0..=100000.0).contains(&number(&view["sourceWidth"])?)
                || !(1.0..=100000.0).contains(&number(&view["sourceHeight"])?)
            {
                return Err(invalid());
            }
        }
    }
    if object.kind == "code"
        && object.data["codeReference"]["namespace"] == "workanything.code-reference.v1"
    {
        let reference = &object.data["codeReference"];
        let language = reference["language"].as_str().ok_or_else(invalid)?;
        if ![
            "plain",
            "javascript",
            "typescript",
            "json",
            "python",
            "rust",
            "php",
            "sql",
            "html",
            "css",
            "bash",
            "csharp",
        ]
        .contains(&language)
        {
            return Err(invalid());
        }
        let repository = reference["repository"].as_str().ok_or_else(invalid)?;
        let file = reference["file"].as_str().ok_or_else(invalid)?;
        let start = reference["startLine"].as_u64().ok_or_else(invalid)?;
        let end = reference["endLine"].as_u64().ok_or_else(invalid)?;
        if repository.encode_utf16().count() > 300
            || file.encode_utf16().count() > 500
            || start < 1
            || end < start
            || end > 1_000_000
            || repository.contains(['\n', '\r', '\0', '\\'])
            || repository.starts_with(['/', '~'])
            || file.contains(['\n', '\r', '\0', '\\', ':'])
            || file.starts_with(['/', '~'])
            || !file.is_empty()
                && file
                    .split('/')
                    .any(|s| s == ".." || s == "." || s.is_empty())
        {
            return Err(invalid());
        }
        // A shared repository identifier is either a logical slug or credential-free HTTPS URL.
        if repository.contains("://") {
            let url = url::Url::parse(repository).map_err(|_| invalid())?;
            if url.scheme() != "https"
                || url.host_str().is_none()
                || !url.username().is_empty()
                || url.password().is_some()
                || url.query().is_some()
                || url.fragment().is_some()
            {
                return Err(invalid());
            }
        } else if repository.contains(':') {
            return Err(invalid());
        }
    }
    if let Some(comments) =
        crate::official_review(&object.data).and_then(|review| review["comments"].as_object())
    {
        for comment in comments.values() {
            let anchor = &comment["anchor"];
            if anchor["kind"] == "image-point"
                && (object.kind != "image"
                    || !(0.0..=1.0).contains(&number(&anchor["x"])?)
                    || !(0.0..=1.0).contains(&number(&anchor["y"])?)
                    || anchor["sourceRef"].as_str().is_none_or(|v| v.len() > 4096)
                    || !(1.0..=100000.0).contains(&number(&anchor["sourceWidth"])?)
                    || !(1.0..=100000.0).contains(&number(&anchor["sourceHeight"])?))
            {
                return Err(invalid());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn object(kind: &str, data: Value) -> Object {
        Object {
            id: "contract".into(),
            kind: kind.into(),
            title: String::new(),
            text: String::new(),
            x: 0.0,
            y: 0.0,
            width: 200.0,
            height: 200.0,
            z: 0.0,
            color: "#fff".into(),
            parent_id: None,
            content_version: 1,
            data,
        }
    }
    #[test]
    fn crop_is_normalized_and_unknown_payload_is_preserved() {
        let mut item = object(
            "image",
            json!({"imageView":{"namespace":"workanything.image-view.v1","sourceUrl":"/api/assets/image","sourceWidth":512,"sourceHeight":512,"crop":{"x":0.2,"y":0.1,"width":0.5,"height":0.5}}}),
        );
        assert!(validate(&item).is_ok());
        item.data["imageView"]["crop"]["width"] = json!(0.9);
        assert!(validate(&item).is_err());
        item.kind = "plugin:opaque".into();
        assert!(validate(&item).is_ok());
    }
    #[test]
    fn code_references_do_not_share_device_paths_or_credentials() {
        let mut item = object(
            "code",
            json!({"codeReference":{"namespace":"workanything.code-reference.v1","language":"python","repository":"https://example.test/team/repo","file":"src/main.py","startLine":12,"endLine":20}}),
        );
        assert!(validate(&item).is_ok());
        for path in ["/private/file", "C:\\secret", "../secret"] {
            item.data["codeReference"]["file"] = json!(path);
            assert!(validate(&item).is_err())
        }
        item.data["codeReference"]["file"] = json!("src/main.py");
        item.data["codeReference"]["repository"] = json!("https://token@example.test/repo");
        assert!(validate(&item).is_err());
    }
}
