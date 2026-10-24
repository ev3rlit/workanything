//! Finite GLSL materials rendered by an isolated native GPU process.
mod gpu;
mod host;
mod model;
mod render;
pub use render::{
    render_export, render_export_with_previews, render_object, render_object_private,
    render_preview, render_saved_snapshots, render_snapshot, MaterializedDocument, PreviewDocument,
    RenderInputs,
};
#[cfg(test)]
mod tests;
pub use host::{worker_main, Host};
pub use model::{effect_fingerprint, effect_fingerprint_with_previews, stage_for_shader};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
pub const DEFAULT_SHADER:&str="void mainImage(out vec4 color, in vec2 coord) {\n vec2 uv = coord / u_resolution;\n float wave = 0.5 + 0.5 * sin(uv.x * 9.0 + u_time);\n float mouse = 1.0 - clamp(distance(coord, u_pointer) / u_resolution.x, 0.0, 1.0);\n color = vec4(uv.x, wave * 0.65 + mouse * 0.2, 0.8, 1.0);\n}";
pub const CONTENT_SHADER:&str="void mainImage(out vec4 color, in vec2 coord) {\n vec2 uv = coord / u_resolution;\n vec4 original = texture(u_content, uv);\n float wave = 0.85 + 0.15 * sin(uv.x * 12.0 + u_time);\n color = vec4(original.rgb * vec3(wave, 1.0, 0.9), original.a);\n}";
pub const DEADLINE_MS: u64 = 3000;
/// Device-memory pixels for preview. This type deliberately has no serialization contract.
#[derive(Clone)]
pub struct WidgetRaster {
    pub id: String,
    pub png: Vec<u8>,
    pub source_fingerprint: String,
    pub binding_revision: String,
}
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct Error(pub String);
pub type Result<T> = std::result::Result<T, Error>;
fn bad(message: impl Into<String>) -> Error {
    Error(message.into())
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Stage {
    pub source: String,
    #[serde(default)]
    pub uniforms: BTreeMap<String, Value>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Raster {
    pub width: u32,
    pub height: u32,
    pub rgba: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenderRequest {
    pub width: f64,
    pub height: f64,
    pub stages: Vec<Stage>,
    #[serde(default)]
    pub time: f64,
    #[serde(default = "pointer")]
    pub pointer: [f64; 2],
    pub content: Option<Raster>,
}
fn pointer() -> [f64; 2] {
    [0.5, 0.5]
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRaster {
    pub width: u32,
    pub height: u32,
    pub png: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderOutput {
    pub width: u32,
    pub height: u32,
    pub png: String,
    pub adapter: String,
    pub frame_sha256: String,
    pub elapsed_ms: u128,
    #[serde(default)]
    pub bounds: Option<[f64; 4]>,
    #[serde(default)]
    pub covered_ids: Vec<String>,
    #[serde(default)]
    pub local_snapshot: Option<SnapshotRaster>,
}
pub fn dimensions(width: f64, height: f64) -> Result<(u32, u32)> {
    if !width.is_finite() || !height.is_finite() || width <= 0. || height <= 0. {
        return Err(bad("효과의 크기가 올바르지 않습니다"));
    }
    let scale = 1f64
        .min(1024. / width)
        .min(1024. / height)
        .min((1_048_576. / (width * height)).sqrt());
    Ok((
        (width * scale).round().max(1.) as u32,
        (height * scale).round().max(1.) as u32,
    ))
}
fn plain(source: &str) -> Result<String> {
    let mut output = String::new();
    let mut chars = source.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '/' && chars.peek() == Some(&'/') {
            chars.next();
            for c in chars.by_ref() {
                if c == '\n' {
                    output.push('\n');
                    break;
                }
            }
        } else if c == '/' && chars.peek() == Some(&'*') {
            chars.next();
            let mut closed = false;
            while let Some(c) = chars.next() {
                if c == '*' && chars.peek() == Some(&'/') {
                    chars.next();
                    closed = true;
                    break;
                }
            }
            if !closed {
                return Err(bad("Shader 주석이 닫히지 않았습니다"));
            }
            output.push(' ');
        } else {
            output.push(c);
        }
    }
    Ok(output)
}
pub fn validate(stage: &Stage) -> Result<()> {
    use std::sync::OnceLock;
    static FORBIDDEN: OnceLock<regex::Regex> = OnceLock::new();
    static FUNCTIONS: OnceLock<regex::Regex> = OnceLock::new();
    static MAIN: OnceLock<regex::Regex> = OnceLock::new();
    static NAME: OnceLock<regex::Regex> = OnceLock::new();
    let source = plain(&stage.source)?;
    if stage.source.len() > 8192
        || source.split_whitespace().count() > 2048
        || source.matches(';').count() > 128
    {
        return Err(bad("Shader는 8KiB·128문장 이내여야 합니다"));
    }
    if FORBIDDEN.get_or_init(||regex::Regex::new(r"#|\\|\[|\]|\b(for|while|do|switch|uniform|layout|buffer|shared|atomic\w*|discard)\b").unwrap()).is_match(&source){return Err(bad("반복문·배열·전처리·외부 리소스 선언은 허용하지 않습니다"));}
    let functions = FUNCTIONS.get_or_init(|| {
        regex::Regex::new(r"\b(?:void|float|vec[234]|mat[234]|int|bool)\s+(\w+)\s*\([^)]*\)\s*\{")
            .unwrap()
    });
    let names: Vec<_> = functions.captures_iter(&source).collect();
    if names.len() != 1
        || &names[0][1] != "mainImage"
        || !MAIN
            .get_or_init(|| {
                regex::Regex::new(
                    r"void\s+mainImage\s*\(\s*out\s+vec4\s+\w+\s*,\s*(?:in\s+)?vec2\s+\w+\s*\)",
                )
                .unwrap()
            })
            .is_match(&source)
    {
        return Err(bad(
            "void mainImage(out vec4 color, in vec2 coord) 함수 하나를 작성하세요",
        ));
    }
    if stage.uniforms.len() > 16 {
        return Err(bad("입력은 최대 16개입니다"));
    }
    let name = NAME.get_or_init(|| regex::Regex::new(r"^[a-zA-Z][a-zA-Z0-9_]{0,31}$").unwrap());
    for (key, value) in &stage.uniforms {
        if !name.is_match(key)
            || key.starts_with("u_")
            || key.starts_with("gl_")
            || key == "mainImage"
        {
            return Err(bad("예약 이름이 아닌 고유한 GLSL 입력 이름을 사용하세요"));
        }
        if !(value.is_boolean()
            || value
                .as_f64()
                .is_some_and(|v| v.is_finite() && (v as f32).is_finite())
            || value.as_array().is_some_and(|a| {
                a.len() == 4
                    && a.iter().all(|v| {
                        v.as_f64()
                            .is_some_and(|v| v.is_finite() && (v as f32).is_finite())
                    })
            }))
        {
            return Err(bad("입력은 유한한 숫자·boolean·RGBA4 값이어야 합니다"));
        }
    }
    Ok(())
}
fn validate_request(request: &RenderRequest) -> Result<(u32, u32)> {
    let size = dimensions(request.width, request.height)?;
    if request.stages.is_empty() || request.stages.len() > 4 {
        return Err(bad("효과 체인은 1~4개입니다"));
    }
    if !request.time.is_finite() || !request.pointer.iter().all(|v| v.is_finite()) {
        return Err(bad("시간·포인터 입력은 유한해야 합니다"));
    }
    for stage in &request.stages {
        validate(stage)?;
    }
    if request.content.as_ref().is_some_and(|r| {
        r.width == 0
            || r.height == 0
            || r.width > 1024
            || r.height > 1024
            || r.rgba.len() > 5_600_000
    }) {
        return Err(bad("콘텐츠 텍스처 한도를 초과했습니다"));
    }
    Ok(size)
}
