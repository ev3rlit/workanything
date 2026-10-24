//! Bounded media type classification, not a container/codec validator.
//! Decoders still validate complete PDF/audio/video payloads and report errors.
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MediaMimeError {
    Unsupported,
    SignatureMismatch,
}
impl fmt::Display for MediaMimeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Unsupported => "지원하지 않는 미디어 MIME 형식입니다",
            Self::SignatureMismatch => "미디어 MIME와 실제 파일 형식이 일치하지 않습니다",
        })
    }
}
impl std::error::Error for MediaMimeError {}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Family {
    Pdf,
    Wav,
    Mp3,
    Mp4,
    Quicktime,
    Ogg,
    Webm,
    Flac,
}
fn signature(bytes: &[u8]) -> Option<Family> {
    if bytes.starts_with(b"%PDF-") || bytes.starts_with(b"\xef\xbb\xbf%PDF-") {
        Some(Family::Pdf)
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        Some(Family::Wav)
    } else if bytes.starts_with(b"fLaC") {
        Some(Family::Flac)
    } else if bytes.starts_with(b"OggS\0") {
        Some(Family::Ogg)
    } else if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        Some(Family::Webm)
    } else if bytes.len() >= 12 && &bytes[4..12] == b"ftypqt  " {
        Some(Family::Quicktime)
    } else if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        Some(Family::Mp4)
    } else if bytes.len() >= 8
        && (&bytes[4..8] == b"moov" || &bytes[4..8] == b"mdat" || &bytes[4..8] == b"wide")
    {
        Some(Family::Quicktime)
    } else if bytes.starts_with(b"ID3")
        || (bytes.len() >= 4
            && bytes[0] == 0xff
            && bytes[1] & 0xe0 == 0xe0
            && bytes[1] & 0x18 != 0x08
            && bytes[1] & 0x06 != 0
            && bytes[2] & 0x0c != 0x0c
            && bytes[2] & 0xf0 != 0xf0)
    {
        Some(Family::Mp3)
    } else {
        None
    }
}

/// Normalize supported media aliases only after recognizing their file family.
/// Legacy binary responses can recover a recognized media family. HTML, SVG,
/// images and other declared types are never promoted to a media adapter.
/// `kind_hint` only disambiguates audio/video in shared MP4/Ogg/WebM containers.
pub fn canonical(
    bytes: &[u8],
    declared: &str,
    kind_hint: Option<&str>,
) -> Result<Option<&'static str>, MediaMimeError> {
    let mime = declared
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let family = match mime.as_str() {
        "application/pdf" | "application/x-pdf" => Some(Family::Pdf),
        "audio/wav" | "audio/x-wav" | "audio/wave" | "audio/vnd.wave" => Some(Family::Wav),
        "audio/mpeg" | "audio/mp3" | "audio/x-mp3" => Some(Family::Mp3),
        "video/mp4" | "audio/mp4" | "audio/x-m4a" | "audio/m4a" => Some(Family::Mp4),
        "video/quicktime" => Some(Family::Quicktime),
        "audio/ogg" | "video/ogg" | "application/ogg" => Some(Family::Ogg),
        "video/webm" | "audio/webm" => Some(Family::Webm),
        "audio/flac" | "audio/x-flac" => Some(Family::Flac),
        "application/octet-stream" | "binary/octet-stream" => None,
        _ if mime.starts_with("audio/") || mime.starts_with("video/") => {
            return Err(MediaMimeError::Unsupported)
        }
        _ => return Ok(None),
    };
    let detected = signature(bytes);
    if let Some(expected) = family {
        if detected != Some(expected) {
            return Err(MediaMimeError::SignatureMismatch);
        }
    }
    let Some(family) = detected else {
        return Ok(None);
    };
    let audio =
        mime.starts_with("audio/") || (!mime.starts_with("video/") && kind_hint == Some("audio"));
    Ok(Some(match family {
        Family::Pdf => "application/pdf",
        Family::Wav => "audio/wav",
        Family::Mp3 => "audio/mpeg",
        Family::Flac => "audio/flac",
        Family::Mp4 if audio => "audio/mp4",
        Family::Mp4 => "video/mp4",
        Family::Quicktime => "video/quicktime",
        Family::Webm if audio => "audio/webm",
        Family::Webm => "video/webm",
        Family::Ogg
            if mime.starts_with("video/")
                || (!mime.starts_with("audio/") && kind_hint == Some("video")) =>
        {
            "video/ogg"
        }
        Family::Ogg => "audio/ogg",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_signatures_aliases_and_legacy_binary_are_bounded() {
        let wav = b"RIFF\x10\0\0\0WAVEfmt ";
        for declared in [
            "audio/wav",
            "Audio/X-Wav; charset=binary",
            "application/octet-stream",
        ] {
            assert_eq!(
                canonical(wav, declared, Some("audio")),
                Ok(Some("audio/wav"))
            );
        }
        assert_eq!(
            canonical(
                b"\0\0\0\x18ftypM4A ",
                "application/octet-stream",
                Some("audio")
            ),
            Ok(Some("audio/mp4"))
        );
        assert_eq!(
            canonical(b"\0\0\0\x18ftypisom", "video/mp4", Some("audio")),
            Ok(Some("video/mp4"))
        );
        assert_eq!(
            canonical(b"OggS\0", "audio/ogg", Some("video")),
            Ok(Some("audio/ogg"))
        );
        assert_eq!(
            canonical(b"\0\0\0\x18ftypqt  ", "video/quicktime", None),
            Ok(Some("video/quicktime"))
        );
        assert_eq!(
            canonical(&[0x1a, 0x45, 0xdf, 0xa3], "audio/webm", None),
            Ok(Some("audio/webm"))
        );
        assert_eq!(
            canonical(b"fLaC", "audio/x-flac", None),
            Ok(Some("audio/flac"))
        );
        assert_eq!(
            canonical(b"ID3", "audio/mpeg", None),
            Ok(Some("audio/mpeg"))
        );
        assert_eq!(
            canonical(b"%PDF-1.4", "application/pdf", None),
            Ok(Some("application/pdf"))
        );
        for short in [b"".as_slice(), b"R", b"RIFF", b"\0\0\0\x18ftyp"] {
            assert_eq!(canonical(short, "application/octet-stream", None), Ok(None));
        }
    }
    #[test]
    fn html_svg_spoofs_and_wrong_mime_are_not_promoted() {
        let wav = b"RIFF\x10\0\0\0WAVEfmt ";
        assert_eq!(canonical(wav, "text/html", Some("audio")), Ok(None));
        assert_eq!(canonical(wav, "image/svg+xml", Some("audio")), Ok(None));
        assert_eq!(
            canonical(b"<html>secret</html>", "audio/wav", Some("audio")),
            Err(MediaMimeError::SignatureMismatch)
        );
        assert_eq!(
            canonical(wav, "video/mp4", None),
            Err(MediaMimeError::SignatureMismatch)
        );
        assert_eq!(
            canonical(wav, "video/unknown", None),
            Err(MediaMimeError::Unsupported)
        );
    }
}
