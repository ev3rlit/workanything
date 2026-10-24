//! Narrow, read-only media transport. No document or device operation is exposed.
use crate::{HostError, MemoryAsset};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

include!(concat!(env!("OUT_DIR"), "/pdf_assets.rs"));

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MediaState {
    pub kind: String,
    pub page: u32,
    pub pages: u32,
    pub time: f64,
    pub duration: f64,
    pub paused: bool,
    pub ready: bool,
    #[serde(default)]
    pub ready_state: u8,
    pub error: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum MediaCommand {
    Page { page: u32 },
    Seek { time: f64 },
    Play,
    Pause,
    State,
}
impl MediaCommand {
    pub(crate) fn validate(&self) -> Result<(), HostError> {
        match self {
            Self::Page { page } if !(1..=10000).contains(page) => Err(HostError::InvalidContent),
            Self::Seek { time } if !time.is_finite() || !(0.0..=604800.).contains(time) => {
                Err(HostError::InvalidContent)
            }
            _ => Ok(()),
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    nonce: String,
    state: MediaState,
}
pub(crate) fn accept(text: &str, nonce: &str) -> Option<MediaState> {
    if text.len() > 4096 {
        return None;
    }
    let packet: Packet = serde_json::from_str(text).ok()?;
    let s = packet.state;
    (packet.nonce == nonce
        && ["pdf", "video", "audio"].contains(&s.kind.as_str())
        && s.pages <= 10000
        && s.ready_state <= 4
        && s.page <= s.pages.max(1)
        && s.time.is_finite()
        && (0.0..=604800.).contains(&s.time)
        && s.duration.is_finite()
        && (0.0..=604800.).contains(&s.duration)
        && [
            "",
            "PDF_PASSWORD_REQUIRED",
            "PDF_LOAD_ERROR",
            "PDF_RENDER_ERROR",
            "MEDIA_ERROR",
            "PLAY_BLOCKED",
        ]
        .contains(&s.error.as_str()))
    .then_some(s)
}
pub(crate) fn supported(mime: &str) -> bool {
    mime == "application/pdf" || mime.starts_with("video/") || mime.starts_with("audio/")
}
pub(crate) fn html(mime: &str, nonce: &str) -> String {
    let kind = if mime == "application/pdf" {
        "pdf"
    } else if mime.starts_with("video/") {
        "video"
    } else {
        "audio"
    };
    let packet = serde_json::to_string(&serde_json::json!({"kind":kind,"nonce":nonce}))
        .unwrap()
        .replace('<', "\\u003c");
    format!(
        r#"<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{{margin:0;width:100%;height:100%;background:#20242a;overflow:auto}}#stage{{position:absolute;left:var(--wa-x,0px);top:var(--wa-y,0px);width:var(--wa-width,100%);height:var(--wa-height,100%);display:grid;place-items:center}}canvas{{display:block;max-width:100%;max-height:100%;object-fit:contain}}video,audio{{width:100%;height:100%;object-fit:contain}}</style><div id="stage"></div><script type="module">const config={packet};{}</script></html>"#,
        include_str!("media_viewer.mjs")
    )
}

fn range(value: &str, len: usize) -> Option<(usize, usize)> {
    let value = value.strip_prefix("bytes=")?;
    if value.contains(',') || len == 0 {
        return None;
    }
    let (start, end) = value.split_once('-')?;
    if start.is_empty() {
        let n = end.parse::<usize>().ok()?;
        return (n > 0).then_some((len.saturating_sub(n), len - 1));
    }
    let start = start.parse::<usize>().ok()?;
    let end = if end.is_empty() {
        len - 1
    } else {
        end.parse::<usize>().ok()?.min(len - 1)
    };
    (start <= end && start < len).then_some((start, end))
}
pub(crate) fn response(
    asset: &MemoryAsset,
    nonce: &str,
    request: wry::http::Request<Vec<u8>>,
) -> wry::http::Response<Cow<'static, [u8]>> {
    let path = request.uri().path();
    let (mime, bytes): (&str, Cow<'static, [u8]>) = if path == "/viewer" {
        (
            "text/html",
            Cow::Owned(html(&asset.mime, nonce).into_bytes()),
        )
    } else if path == "/media" {
        (&asset.mime, Cow::Owned(asset.bytes.clone()))
    } else if let Some((mime, bytes)) = path.strip_prefix("/engine/").and_then(bundled_pdf) {
        (mime, Cow::Borrowed(bytes))
    } else {
        return wry::http::Response::builder()
            .status(404)
            .body(Cow::Borrowed(&b""[..]))
            .unwrap();
    };
    let mut result=wry::http::Response::builder().header("Content-Type",mime).header("X-Content-Type-Options","nosniff").header("Cache-Control","no-store").header("Access-Control-Allow-Origin","*").header("Content-Security-Policy","default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src 'self' blob:; font-src data: blob:; connect-src 'self'; worker-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'");
    if path == "/media" {
        result = result.header("Accept-Ranges", "bytes");
        if let Some(value) = request.headers().get("Range") {
            if let Some((start, end)) = value.to_str().ok().and_then(|v| range(v, bytes.len())) {
                let length = end - start + 1;
                result = result
                    .status(206)
                    .header(
                        "Content-Range",
                        format!("bytes {start}-{end}/{}", bytes.len()),
                    )
                    .header("Content-Length", length);
                return result
                    .body(if request.method() == "HEAD" {
                        Cow::Borrowed(&b""[..])
                    } else {
                        Cow::Owned(bytes[start..=end].to_vec())
                    })
                    .unwrap();
            }
            return result
                .status(416)
                .header("Content-Range", format!("bytes */{}", bytes.len()))
                .body(Cow::Borrowed(&b""[..]))
                .unwrap();
        }
    }
    result
        .header("Content-Length", bytes.len())
        .body(if request.method() == "HEAD" {
            Cow::Borrowed(&b""[..])
        } else {
            bytes
        })
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn playback_range_is_bounded_and_media_messages_have_no_write_contract() {
        assert_eq!(range("bytes=2-4", 10), Some((2, 4)));
        assert_eq!(range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(range("bytes=2-", 10), Some((2, 9)));
        for bad in ["bytes=10-", "bytes=3-2", "bytes=1-2,4-5", "bytes=-0"] {
            assert!(range(bad, 10).is_none());
        }
        let mut packet = serde_json::json!({"nonce":"private","state":MediaState{kind:"pdf".into(),page:1,pages:2,ready:true,..Default::default()}});
        assert!(accept(&packet.to_string(), "private").is_some());
        assert!(accept(&packet.to_string(), "other").is_none());
        packet["state"]["operations"] = serde_json::json!([]);
        assert!(accept(&packet.to_string(), "private").is_none());
        assert!(MediaCommand::Seek { time: f64::NAN }.validate().is_err());
        assert!(bundled_pdf("../../Cargo.toml").is_none());
        assert!(bundled_pdf("wasm/quickjs-eval.js").is_none());
    }
}
