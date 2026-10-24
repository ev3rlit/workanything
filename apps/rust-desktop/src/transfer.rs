use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use wa_canvas::{Asset, ImportedDocument};
use wa_client::ApiClient;
use wa_core::Object;

/// Explicit user-opened media is fetched on this desktop without account headers.
pub fn remote_media(source: &str, fallback_mime: &str) -> Result<(Vec<u8>, String), String> {
    fn valid(url: &url::Url) -> bool {
        matches!(url.scheme(), "http" | "https")
            && url.username().is_empty()
            && url.password().is_none()
            && url.host_str().is_some()
    }
    let url = url::Url::parse(source).map_err(|_| "미디어 주소를 확인하세요")?;
    if !valid(&url) {
        return Err("미디어는 자격증명을 포함하지 않은 HTTP(S) 주소로 여세요".into());
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || !valid(attempt.url()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| "미디어 연결을 준비하지 못했습니다")?;
    let response = client
        .get(url)
        .send()
        .map_err(|_| "내 기기에서 미디어를 가져오지 못했습니다")?;
    if !response.status().is_success() {
        return Err(format!("미디어 서버 응답: {}", response.status().as_u16()));
    }
    let max = 64 * 1024 * 1024;
    if response.content_length().is_some_and(|n| n > max) {
        return Err("미디어 첨부는 64MiB 이내여야 합니다".into());
    }
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .unwrap_or(fallback_mime)
        .split(';')
        .next()
        .unwrap_or(fallback_mime)
        .trim()
        .to_owned();
    let mut bytes = Vec::new();
    response
        .take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "미디어 수신을 완료하지 못했습니다")?;
    if bytes.len() as u64 > max {
        return Err("미디어 첨부는 64MiB 이내여야 합니다".into());
    }
    Ok((bytes, mime))
}

pub fn materialize(
    objects: &[Object],
    assets: &[Asset],
) -> Result<wa_material::MaterializedDocument, String> {
    materialize_cancel(objects, assets, Default::default())
}
pub fn materialize_cancel(
    objects: &[Object],
    assets: &[Asset],
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<wa_material::MaterializedDocument, String> {
    let binary = std::env::current_exe().map_err(|e| e.to_string())?;
    let script_worker = binary.with_file_name(if cfg!(windows) {
        "wa-script-worker.exe"
    } else {
        "wa-script-worker"
    });
    let mut previews = Vec::new();
    for script in objects
        .iter()
        .filter(|o| o.kind == "script" && o.data["hidden"] != true)
    {
        let nodes = wa_canvas::run_script_isolated(&script_worker, script, cancel.clone())
            .map_err(|e| format!("{}: {e}", script.title))?;
        if previews.len() + nodes.len() > 20_000 {
            return Err("파생 결과는 20000개 이내여야 합니다".into());
        }
        previews.extend(nodes);
    }
    let host = wa_material::Host::new(binary.with_file_name(if cfg!(windows) {
        "wa-material-worker.exe"
    } else {
        "wa-material-worker"
    }));
    let result = wa_material::render_export_with_previews(
        &host,
        objects,
        &previews,
        assets,
        wa_material::RenderInputs::default(),
        &cancel,
    );
    if cancel.load(std::sync::atomic::Ordering::Acquire) {
        return Err("내보내기를 취소했습니다".into());
    }
    let result = match result {
        Ok(result) => result,
        Err(error) => {
            let mut fallback = wa_material::render_saved_snapshots(objects, &previews, assets)
                .map_err(|e| e.to_string())?;
            fallback.warnings.insert(0,format!("새 GPU 렌더링을 완료하지 못했습니다: {error}. 사용자가 공유한 정적 snapshot과 원문을 사용했습니다."));
            fallback
        }
    };
    if cancel.load(std::sync::atomic::Ordering::Acquire) {
        return Err("내보내기를 취소했습니다".into());
    }
    Ok(result)
}

pub fn visual_document(
    document: &wa_material::MaterializedDocument,
) -> wa_render::VisualDocument<'_> {
    wa_render::VisualDocument {
        source: &document.source,
        objects: &document.objects,
        previews: &document.previews,
        visuals: &document.visuals,
    }
}

pub fn export(
    api: ApiClient,
    objects: Vec<Object>,
    title: String,
    state: Vec<u8>,
    options: wa_render::RenderOptions,
    path: PathBuf,
) -> Result<Value, String> {
    let mut assets = Vec::new();
    let mut total = 0usize;
    for reference in wa_canvas::asset_references(&objects) {
        let (bytes, mime) = api
            .bytes(&reference, 16 * 1024 * 1024)
            .map_err(|e| e.to_string())?;
        total += bytes.len();
        if total > 64 * 1024 * 1024 {
            return Err("첨부 총 크기가 64MiB를 초과합니다".into());
        }
        assets.push(Asset {
            reference,
            mime,
            bytes,
        });
    }
    let output = if matches!(
        options.format,
        wa_render::Format::Json | wa_render::Format::Bundle
    ) {
        wa_render::render(&objects, &title, &assets, Some(&state), &options)
            .map_err(|e| e.to_string())?
    } else {
        let visual = materialize(&objects, &assets)?;
        let mut output = wa_render::render_visual(
            visual_document(&visual),
            &title,
            &visual.assets,
            Some(&state),
            &options,
        )
        .map_err(|e| e.to_string())?;
        output.warnings.extend(visual.warnings);
        output
    };
    let parent = path.parent().ok_or("출력 경로를 확인하세요")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(&output.bytes)
        .and_then(|()| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist(&path).map_err(|e| e.to_string())?;
    Ok(
        json!({"path":path,"mime":output.mime,"bytes":output.bytes.len(),"warnings":output.warnings}),
    )
}
pub fn attachment_kind(path: &Path) -> Result<&'static str, String> {
    match path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" | "jpg" | "jpeg" | "webp" | "svg" => Ok("image"),
        "pdf" => Ok("pdf"),
        "mp3" | "wav" | "ogg" | "m4a" | "flac" => Ok("audio"),
        "mp4" | "webm" | "mov" => Ok("video"),
        _ => Err(
            "이미지·PDF·음성·동영상 파일을 선택하세요. 문서 Bundle은 가져오기를 사용하세요.".into(),
        ),
    }
}

pub fn read(path: &Path) -> Result<ImportedDocument, String> {
    if std::fs::metadata(path).map_err(|e| e.to_string())?.len() > 64 * 1024 * 1024 {
        return Err("가져올 파일은 최대 64MiB입니다".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "zip" => wa_canvas::import_bundle(&bytes).map_err(|e| e.to_string()),
        "svg" => wa_canvas::import_svg(std::str::from_utf8(&bytes).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string()),
        _ => {
            wa_canvas::import_document_json(std::str::from_utf8(&bytes).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())
        }
    }
}

pub fn clipboard(api: &ApiClient, text: &str) -> Result<ImportedDocument, String> {
    if text.len() > 4 * 1024 * 1024 {
        return Err("클립보드 문서는 4MiB 이내여야 합니다".into());
    }
    let value: Value =
        serde_json::from_str(text).map_err(|_| "WorkAnything 오브젝트 클립보드가 아닙니다")?;
    if value["namespace"] != "workanything.clipboard.v1"
        || value["endpoint"].as_str() != Some(api.endpoint())
    {
        return Err("같은 서버에서 복사한 WorkAnything 오브젝트를 붙여넣으세요. 다른 서버는 Bundle 가져오기를 사용하세요.".into());
    }
    let objects: Vec<Object> =
        serde_json::from_value(value["objects"].clone()).map_err(|e| e.to_string())?;
    // Validate through the same document importer before fetching any authenticated asset.
    let mut document = wa_canvas::import_document_json(
        &wa_canvas::export_document_json(&objects, "클립보드").map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let mut total = 0usize;
    for reference in wa_canvas::asset_references(&objects) {
        let (bytes, mime) = api
            .bytes(&reference, 16 * 1024 * 1024)
            .map_err(|e| e.to_string())?;
        total += bytes.len();
        if total > 64 * 1024 * 1024 {
            return Err("클립보드 첨부가 64MiB를 초과합니다".into());
        }
        document.assets.push(Asset {
            reference,
            mime,
            bytes,
        });
    }
    Ok(document)
}

pub fn slides(
    api: ApiClient,
    objects: Vec<Object>,
    title: String,
    frames: Vec<String>,
    path: PathBuf,
) -> Result<Value, String> {
    let mut assets = Vec::new();
    let mut total = 0;
    for reference in wa_canvas::asset_references(&objects) {
        let (bytes, mime) = api
            .bytes(&reference, 16 * 1024 * 1024)
            .map_err(|e| e.to_string())?;
        total += bytes.len();
        if total > 64 * 1024 * 1024 {
            return Err("첨부는 64MiB까지 출력할 수 있습니다".into());
        }
        assets.push(Asset {
            reference,
            mime,
            bytes,
        });
    }
    let visual = materialize(&objects, &assets)?;
    let mut result =
        wa_render::slides_pdf_visual(visual_document(&visual), &frames, &visual.assets, &title)
            .map_err(|e| e.to_string())?;
    result.warnings.extend(visual.warnings);
    let parent = path.parent().ok_or("출력 경로를 확인하세요")?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    file.write_all(&result.bytes)
        .and_then(|()| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    file.persist(&path).map_err(|e| e.to_string())?;
    Ok(
        json!({"path":path,"mime":result.mime,"bytes":result.bytes.len(),"warnings":result.warnings}),
    )
}
pub fn publish_assets(
    api: ApiClient,
    project: String,
    document: ImportedDocument,
) -> Result<(Vec<Object>, Vec<String>), String> {
    let mut mapping = BTreeMap::new();
    for (index, asset) in document.assets.into_iter().enumerate() {
        let extension = match asset.mime.as_str() {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/webp" => "webp",
            "image/svg+xml" => "svg",
            "font/ttf" => "ttf",
            "font/otf" => "otf",
            "font/woff2" => "woff2",
            "application/pdf" => "pdf",
            "video/mp4" => "mp4",
            "audio/wav" => "wav",
            _ => "bin",
        };
        let result = api
            .upload_bytes(
                &project,
                &format!("import-{index}.{extension}"),
                &asset.mime,
                asset.bytes,
            )
            .map_err(|e| e.to_string())?;
        let url = result["asset"]["url"]
            .as_str()
            .ok_or("첨부 응답 형식이 유효하지 않습니다")?;
        mapping.insert(asset.reference, url.into());
    }
    let mut objects =
        wa_canvas::remap_objects(&document.objects, 24.0).map_err(|e| e.to_string())?;
    wa_canvas::rebind_assets(&mut objects, &mapping);
    Ok((objects, document.warnings))
}

#[cfg(test)]
mod remote_asset_tests {
    use super::*;
    use std::net::TcpListener;
    #[test]
    fn explicit_remote_fetch_follows_safe_redirect_without_credentials_and_checks_size() {
        fn fixture(
            response: impl FnOnce(String) -> String + Send + 'static,
        ) -> (String, std::thread::JoinHandle<String>) {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = format!("http://{}", listener.local_addr().unwrap());
            let handle = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(std::time::Duration::from_secs(3)))
                    .unwrap();
                let mut request = Vec::new();
                let mut byte = [0];
                while !request.ends_with(b"\r\n\r\n") && request.len() < 8192 {
                    if socket.read(&mut byte).unwrap() == 0 {
                        break;
                    }
                    request.push(byte[0]);
                }
                let request = String::from_utf8(request).unwrap();
                socket
                    .write_all(response(request.clone()).as_bytes())
                    .unwrap();
                request
            });
            (address, handle)
        }
        let (target, target_thread) = fixture(|_| {
            "HTTP/1.1 200 OK\r\nContent-Type: image/png; fixture=yes\r\nContent-Length: 3\r\nConnection: close\r\n\r\nPNG".into()
        });
        let (source, source_thread) = fixture(move |_| {
            format!("HTTP/1.1 302 Found\r\nLocation: {target}/image\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        });
        let (bytes, mime) = remote_media(&source, "application/octet-stream").unwrap();
        assert_eq!(bytes, b"PNG");
        assert_eq!(mime, "image/png");
        for request in [source_thread.join().unwrap(), target_thread.join().unwrap()] {
            let request = request.to_ascii_lowercase();
            assert!(!request.contains("authorization:"));
            assert!(!request.contains("cookie:"));
        }
        assert!(remote_media("http://user:secret@127.0.0.1/image", "image/png").is_err());
        assert!(remote_media("file:///private/image.png", "image/png").is_err());
        let (source, thread) = fixture(|_| {
            "HTTP/1.1 200 OK\r\nContent-Length: 67108865\r\nConnection: close\r\n\r\n".into()
        });
        assert!(remote_media(&source, "image/png")
            .unwrap_err()
            .contains("64MiB"));
        thread.join().unwrap();
        assert_eq!(attachment_kind(Path::new("한글.PDF")).unwrap(), "pdf");
        assert_eq!(attachment_kind(Path::new("sound.wav")).unwrap(), "audio");
        assert_eq!(attachment_kind(Path::new("clip.mp4")).unwrap(), "video");
        assert!(attachment_kind(Path::new("source.zip")).is_err());
    }
}
