//! Original attachments stay untouched. These bounded derived bytes are only
//! used by native font rasterizers that do not read WOFF containers themselves.
use crate::{invalid, Result};

const INPUT_LIMIT: usize = 16 * 1024 * 1024;
const OUTPUT_LIMIT: usize = 32 * 1024 * 1024;
fn u16_at(bytes: &[u8], at: usize) -> Result<usize> {
    let value: [u8; 2] = bytes
        .get(at..at + 2)
        .ok_or_else(|| invalid("폰트 헤더 길이 오류"))?
        .try_into()
        .unwrap();
    Ok(u16::from_be_bytes(value) as usize)
}
fn u32_at(bytes: &[u8], at: usize) -> Result<usize> {
    let value: [u8; 4] = bytes
        .get(at..at + 4)
        .ok_or_else(|| invalid("폰트 헤더 길이 오류"))?
        .try_into()
        .unwrap();
    Ok(u32::from_be_bytes(value) as usize)
}
fn base128(bytes: &[u8], cursor: &mut usize) -> Result<usize> {
    let mut value = 0u32;
    for index in 0..5 {
        let byte = *bytes
            .get(*cursor)
            .ok_or_else(|| invalid("WOFF2 테이블 길이 오류"))?;
        *cursor += 1;
        if (index == 0 && byte == 0x80) || value & 0xfe00_0000 != 0 {
            return Err(invalid("WOFF2 테이블 길이 오류"));
        }
        value = (value << 7) | u32::from(byte & 0x7f);
        if byte & 0x80 == 0 {
            return Ok(value as usize);
        }
    }
    Err(invalid("WOFF2 테이블 길이 오류"))
}
fn check_container(bytes: &[u8], woff2: bool) -> Result<()> {
    let header = if woff2 { 48 } else { 44 };
    let tables = u16_at(bytes, 12)?;
    if bytes.len() < header
        || u32_at(bytes, 8)? != bytes.len()
        || tables == 0
        || tables > 4096
        || u32_at(bytes, 16)? == 0
        || u32_at(bytes, 16)? > OUTPUT_LIMIT
        || bytes.get(4..8) == Some(b"ttcf")
    {
        return Err(invalid("WOFF 헤더·크기 제한 오류 (단일 폰트·전개32MiB)"));
    }
    let mut original_size = 12 + tables * 16;
    let mut expanded_size = 0usize;
    let mut cursor = header;
    for _ in 0..tables {
        let (original, transformed) = if woff2 {
            let flags = *bytes
                .get(cursor)
                .ok_or_else(|| invalid("WOFF2 테이블 누락"))?;
            cursor += 1;
            let tag = flags & 63;
            let glyf_or_loca = if tag == 63 {
                let name = bytes
                    .get(cursor..cursor + 4)
                    .ok_or_else(|| invalid("WOFF2 태그 누락"))?;
                cursor += 4;
                name == b"glyf" || name == b"loca"
            } else {
                matches!(tag, 10 | 11)
            };
            let original = base128(bytes, &mut cursor)?;
            let transformed =
                if (glyf_or_loca && flags >> 6 == 0) || (!glyf_or_loca && flags >> 6 != 0) {
                    base128(bytes, &mut cursor)?
                } else {
                    original
                };
            (original, transformed)
        } else {
            let offset = u32_at(bytes, cursor + 4)?;
            let compressed = u32_at(bytes, cursor + 8)?;
            let original = u32_at(bytes, cursor + 12)?;
            if compressed > original
                || offset
                    .checked_add(compressed)
                    .is_none_or(|end| end > bytes.len())
            {
                return Err(invalid("WOFF1 테이블 범위 오류"));
            }
            cursor += 20;
            (original, original)
        };
        original_size = original_size
            .checked_add(
                original
                    .checked_add(3)
                    .ok_or_else(|| invalid("폰트 크기 overflow"))?
                    & !3,
            )
            .ok_or_else(|| invalid("폰트 크기 overflow"))?;
        expanded_size = expanded_size
            .checked_add(transformed)
            .ok_or_else(|| invalid("폰트 크기 overflow"))?;
        if original_size > OUTPUT_LIMIT || expanded_size > OUTPUT_LIMIT {
            return Err(invalid("폰트 테이블 전개는 최대32MiB입니다"));
        }
    }
    if woff2
        && u32_at(bytes, 20)?
            .checked_add(cursor)
            .is_none_or(|end| end > bytes.len())
    {
        return Err(invalid("WOFF2 압축 블록 범위 오류"));
    }
    Ok(())
}

/// Decode one TTF/OTF/WOFF/WOFF2 attachment into a validated SFNT. Call on a
/// background job; no URLs, paths, font installation or shared writes occur.
pub fn decode_font(bytes: &[u8]) -> Result<Vec<u8>> {
    if bytes.len() < 12 || bytes.len() > INPUT_LIMIT {
        return Err(invalid("폰트 원문은12바이트~16MiB입니다"));
    }
    let decoded = match &bytes[..4] {
        b"wOFF" => {
            check_container(bytes, false)?;
            wuff::decompress_woff1(bytes).map_err(|_| invalid("WOFF1 디코딩 오류"))?
        }
        b"wOF2" => {
            check_container(bytes, true)?;
            wuff::decompress_woff2(bytes).map_err(|_| invalid("WOFF2 디코딩 오류"))?
        }
        b"\0\x01\0\0" | b"OTTO" | b"true" => bytes.to_vec(),
        _ => return Err(invalid("지원하지 않는 단일 폰트 형식입니다")),
    };
    if decoded.len() > OUTPUT_LIMIT {
        return Err(invalid("변환 폰트는최대32MiB입니다"));
    }
    let face = ttf_parser::Face::parse(&decoded, 0)
        .map_err(|_| invalid("변환된 TTF/OTF 폰트가 유효하지 않습니다"))?;
    if face.number_of_glyphs() == 0 || !(16..=16384).contains(&face.units_per_em()) {
        return Err(invalid("폰트 glyph·단위 정보 오류"));
    }
    Ok(decoded)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_ttf_woff1_and_woff2_decode_to_matching_real_font_metrics() {
        let source = include_bytes!("../third_party/fonts/demo.ttf");
        let baseline = ttf_parser::Face::parse(source, 0).unwrap();
        assert!(baseline.number_of_glyphs() > 0);
        for encoded in [
            source.as_slice(),
            include_bytes!("../third_party/fonts/demo.woff").as_slice(),
            include_bytes!("../third_party/fonts/demo.woff2").as_slice(),
        ] {
            let decoded = decode_font(encoded).unwrap();
            let face = ttf_parser::Face::parse(&decoded, 0).unwrap();
            assert_eq!(face.number_of_glyphs(), baseline.number_of_glyphs());
            assert_eq!(face.units_per_em(), baseline.units_per_em());
            assert_eq!(face.global_bounding_box(), baseline.global_bounding_box());
            for character in ['A', 'B', ' '] {
                assert_eq!(face.glyph_index(character), baseline.glyph_index(character));
            }
        }
        let lock: serde_json::Value =
            serde_json::from_str(include_str!("../third_party/fonts/source-lock.json")).unwrap();
        use sha2::{Digest, Sha256};
        for (name, bytes) in [
            ("demo.ttf", source.as_slice()),
            (
                "demo.woff",
                include_bytes!("../third_party/fonts/demo.woff").as_slice(),
            ),
            (
                "demo.woff2",
                include_bytes!("../third_party/fonts/demo.woff2").as_slice(),
            ),
        ] {
            assert_eq!(
                lock["files"][name]["sha256"],
                format!("{:x}", Sha256::digest(bytes))
            );
        }
    }
    #[test]
    fn malformed_or_explosive_font_headers_are_rejected_before_decoding() {
        assert!(decode_font(b"not a font file").is_err());
        for signature in [b"wOFF", b"wOF2"] {
            let mut input = vec![0; 64];
            input[..4].copy_from_slice(signature);
            input[4..8].copy_from_slice(&[0, 1, 0, 0]);
            input[8..12].copy_from_slice(&64u32.to_be_bytes());
            input[12..14].copy_from_slice(&1u16.to_be_bytes());
            input[16..20].copy_from_slice(&u32::MAX.to_be_bytes());
            assert!(decode_font(&input)
                .unwrap_err()
                .to_string()
                .contains("32MiB"));
            input[16..20].copy_from_slice(&64u32.to_be_bytes());
            assert!(decode_font(&input).is_err());
        }
    }
}
