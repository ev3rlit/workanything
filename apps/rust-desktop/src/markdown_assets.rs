//! Markdown display uses the authenticated asset cache; it never loads a URL.
//! Only a private display copy is rewritten. Shared Markdown stays byte-for-byte intact.
use egui::{Context, Ui};
use egui_commonmark::{CommonMarkCache, CommonMarkViewer};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    collections::{BTreeSet, HashMap, HashSet},
};
use wa_core::Object;

#[derive(Default)]
pub(super) struct MarkdownAssets {
    cache: CommonMarkCache,
    context: Option<Context>,
    endpoint: Option<url::Url>,
    subject: String,
    instance: String,
    allowed: bool,
    generation: u64,
    revision: Option<u64>,
    images: HashMap<String, String>,
    prepared: HashMap<String, Prepared>,
    sources: RefCell<HashMap<String, (String, HashSet<String>)>>,
}
struct Prepared {
    key: String,
    display: String,
    notices: Vec<String>,
    uris: Vec<String>,
}
struct Image {
    range: std::ops::Range<usize>,
    source: String,
    alt: String,
}
fn options() -> Options {
    Options::ENABLE_TABLES
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_DEFINITION_LIST
}
fn images(source: &str) -> Vec<Image> {
    let mut output = Vec::new();
    let mut current: Option<Image> = None;
    for (event, range) in Parser::new_ext(source, options()).into_offset_iter() {
        match event {
            Event::Start(Tag::Image { dest_url, .. }) => {
                current = Some(Image {
                    range,
                    source: dest_url.into_string(),
                    alt: String::new(),
                });
            }
            Event::End(TagEnd::Image) => {
                if let Some(mut image) = current.take() {
                    image.range.end = image.range.end.max(range.end);
                    output.push(image);
                }
            }
            Event::Text(text) | Event::Code(text) => {
                if let Some(image) = &mut current {
                    image.alt.push_str(&text);
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if let Some(image) = &mut current {
                    image.alt.push(' ');
                }
            }
            _ => {}
        }
    }
    output
}
fn asset_id(source: &str, endpoint: Option<&url::Url>) -> Option<String> {
    let path = if source.starts_with("/api/assets/") && !source.contains(['?', '#']) {
        source.to_owned()
    } else {
        let endpoint = endpoint?;
        let source = url::Url::parse(source).ok()?;
        if source.origin() != endpoint.origin()
            || !source.username().is_empty()
            || source.password().is_some()
            || source.query().is_some()
            || source.fragment().is_some()
        {
            return None;
        }
        let prefix = endpoint.path().trim_end_matches('/');
        source.path().strip_prefix(prefix)?.to_owned()
    };
    let id = path.strip_prefix("/api/assets/")?;
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return None;
    }
    Some(id.to_owned())
}
fn alt(source: &str) -> String {
    source
        .replace('\\', "\\\\")
        .replace('[', "\\[")
        .replace(']', "\\]")
        .replace(['\n', '\r'], " ")
}
impl MarkdownAssets {
    /// A validated portable/public snapshot already supplied attachment bytes.
    /// This permits only that memory cache and never grants an endpoint or fetch.
    pub fn ensure_embedded_scope(&mut self, context: &Context) {
        if self.context.is_none() {
            self.instance = uuid::Uuid::new_v4().to_string();
            self.subject = "embedded-attachments".into();
            self.allowed = true;
            self.context = Some(context.clone());
        }
    }
    fn forget(&mut self) {
        if let Some(context) = &self.context {
            for uri in self.images.values() {
                context.forget_image(uri);
            }
        }
        self.images.clear();
        self.prepared.clear();
        self.sources.borrow_mut().clear();
        self.cache = CommonMarkCache::default();
    }
    /// Returns true when an existing private authorization scope was invalidated.
    pub fn set_scope(
        &mut self,
        context: &Context,
        endpoint: &str,
        subject: &str,
        allowed: bool,
    ) -> bool {
        let endpoint = url::Url::parse(endpoint).ok().filter(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
        });
        let allowed = allowed && endpoint.is_some() && !subject.is_empty();
        if self.context.is_none() {
            self.instance = uuid::Uuid::new_v4().to_string();
        }
        let changed =
            self.endpoint != endpoint || self.subject != subject || self.allowed != allowed;
        let invalidated = changed && self.context.is_some();
        if changed {
            self.forget();
            self.generation = self.generation.wrapping_add(1);
            self.endpoint = endpoint;
            self.subject = subject.into();
            self.allowed = allowed;
            self.revision = None;
        }
        self.context = Some(context.clone());
        invalidated
    }
    pub fn references(&self, object: &Object) -> HashSet<String> {
        if !self.allowed || object.kind != "markdown" {
            return HashSet::new();
        }
        let key = format!("{:x}", Sha256::digest(object.text.as_bytes()));
        if let Some((_, references)) = self
            .sources
            .borrow()
            .get(&object.id)
            .filter(|(previous, _)| *previous == key)
        {
            return references.clone();
        }
        let references: HashSet<String> = images(&object.text)
            .iter()
            .filter_map(|image| asset_id(&image.source, self.endpoint.as_ref()))
            .map(|id| format!("/api/assets/{id}"))
            .collect();
        let mut sources = self.sources.borrow_mut();
        if sources.len() >= 4096 {
            sources.clear();
        }
        sources.insert(object.id.clone(), (key, references.clone()));
        references
    }
    pub fn accepts_assets(&self) -> bool {
        self.context.is_none() || self.allowed
    }
    pub fn retain_document(&mut self, objects: &[Object]) {
        let ids: HashSet<_> = objects
            .iter()
            .filter(|o| o.kind == "markdown")
            .map(|o| o.id.as_str())
            .collect();
        self.prepared.retain(|id, _| ids.contains(id.as_str()));
        self.sources
            .borrow_mut()
            .retain(|id, _| ids.contains(id.as_str()));
        let assets: HashSet<_> = objects.iter().flat_map(|o| self.references(o)).collect();
        self.images.retain(|id, uri| {
            let keep = assets.contains(&format!("/api/assets/{id}"));
            if !keep {
                if let Some(context) = &self.context {
                    context.forget_image(uri);
                }
            }
            keep
        });
    }
    fn prepare(
        &mut self,
        object: &Object,
        assets: &HashMap<String, Result<Vec<u8>, String>>,
        revision: u64,
    ) {
        if self.revision != Some(revision) {
            self.forget();
            self.revision = Some(revision);
        }
        let key = format!("{:x}", Sha256::digest(object.text.as_bytes()));
        if self.prepared.get(&object.id).is_some_and(|p| p.key == key) {
            return;
        }
        let mut display = object.text.clone();
        let mut notices = BTreeSet::new();
        let mut uris = Vec::new();
        for image in images(&object.text).into_iter().rev() {
            let image_alt = if image.alt.is_empty() {
                "이미지"
            } else {
                &image.alt
            };
            let result = (|| -> Result<String, &'static str> {
                if !self.allowed {
                    return Err("문서 접근 권한을 확인한 뒤 이미지를 다시 불러오세요.");
                }
                let id = asset_id(&image.source, self.endpoint.as_ref()).ok_or("첨부 이미지 주소만 표시합니다. 외부·다른 서버·로컬 파일은 이미지 오브젝트에서 직접 불러오세요.")?;
                if let Some(uri) = self.images.get(&id) {
                    return Ok(uri.clone());
                }
                let bytes = match assets.get(&id) {
                    Some(Ok(bytes)) => bytes,
                    Some(Err(_)) => return Err("첨부 이미지가 없거나 읽을 수 없습니다. 자산 상태를 확인하고 다시 불러오세요."),
                    None => return Err("첨부 이미지를 불러오는 중입니다."),
                };
                if bytes.len() > 20 * 1024 * 1024 {
                    return Err("첨부 이미지는 20MiB 이내여야 합니다.");
                }
                let bytes = if let Ok(format) = image::guess_format(bytes) {
                    let (w, h) =
                        image::ImageReader::with_format(std::io::Cursor::new(bytes), format)
                            .into_dimensions()
                            .map_err(|_| "첨부 이미지 형식을 확인하세요.")?;
                    if u64::from(w) * u64::from(h) > 32_000_000 {
                        return Err("첨부 이미지는 3200만 픽셀 이내여야 합니다.");
                    }
                    bytes.clone()
                } else {
                    let svg = std::str::from_utf8(bytes)
                        .map_err(|_| "지원하지 않는 첨부 이미지 형식입니다.")?;
                    wa_render::Rasterizer::default()
                        .svg(svg, 1.)
                        .map_err(|_| "지원하지 않는 첨부 이미지 형식입니다.")?
                };
                let digest = Sha256::digest(&bytes);
                let scope = Sha256::digest(
                    format!(
                        "{}\0{}\0{}\0{}\0{id}",
                        self.endpoint.as_ref().map_or("", |u| u.as_str()),
                        self.subject,
                        self.generation,
                        self.instance,
                    )
                    .as_bytes(),
                );
                let uri = format!("bytes://wa-markdown-{scope:x}-{digest:x}.png");
                self.context
                    .as_ref()
                    .ok_or("문서 접근 권한을 확인하세요.")?
                    .include_bytes(uri.clone(), bytes);
                self.images.insert(id, uri.clone());
                Ok(uri)
            })();
            let replacement = match result {
                Ok(uri) => {
                    uris.push(uri.clone());
                    format!("![{}](<{uri}>)", alt(image_alt))
                }
                Err(message) => {
                    notices.insert(message.to_owned());
                    format!("[{} · 이미지 미리보기]", alt(image_alt))
                }
            };
            display.replace_range(image.range, &replacement);
        }
        if self.prepared.len() >= 512
            || self
                .prepared
                .values()
                .map(|p| p.display.len())
                .sum::<usize>()
                + display.len()
                > 8 * 1024 * 1024
        {
            self.prepared.clear();
        }
        self.prepared.insert(
            object.id.clone(),
            Prepared {
                key,
                display,
                notices: notices.into_iter().collect(),
                uris,
            },
        );
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        object: &Object,
        assets: &HashMap<String, Result<Vec<u8>, String>>,
        revision: u64,
    ) {
        self.prepare(object, assets, revision);
        let prepared = &self.prepared[&object.id];
        CommonMarkViewer::new()
            .explicit_image_uri_scheme(true)
            .show(ui, &mut self.cache, &prepared.display);
        for notice in &prepared.notices {
            ui.small(notice);
        }
        if prepared
            .uris
            .iter()
            .any(|uri| ui.ctx().try_load_image(uri, Default::default()).is_err())
        {
            ui.small("첨부 이미지 디코딩에 실패했습니다. 자산 상태를 확인하고 다시 불러오세요.");
        }
    }
    pub fn pending(&self, object: &str) -> bool {
        self.context.as_ref().is_some_and(|context| {
            self.prepared.get(object).is_some_and(|prepared| {
                prepared.uris.iter().any(|uri| {
                    matches!(
                        context.try_load_image(uri, Default::default()),
                        Ok(egui::load::ImagePoll::Pending { .. })
                    )
                })
            })
        })
    }
    fn register_texture(
        context: &Context,
        uri: &str,
        pixels: &mut HashMap<egui::TextureId, egui::ColorImage>,
    ) -> Option<egui::TextureId> {
        let Ok(egui::load::ImagePoll::Ready { image }) =
            context.try_load_image(uri, Default::default())
        else {
            return None;
        };
        let Ok(egui::load::TexturePoll::Ready { texture }) =
            context.try_load_texture(uri, egui::TextureOptions::LINEAR, Default::default())
        else {
            return None;
        };
        pixels.entry(texture.id).or_insert_with(|| (*image).clone());
        Some(texture.id)
    }
    pub fn update_texture_pixels(
        &self,
        pixels: &mut HashMap<egui::TextureId, egui::ColorImage>,
    ) -> HashSet<egui::TextureId> {
        let Some(context) = &self.context else {
            return HashSet::new();
        };
        self.images
            .values()
            .filter_map(|uri| Self::register_texture(context, uri, pixels))
            .collect()
    }
    pub fn update_object_pixels(
        &self,
        object: &str,
        pixels: &mut HashMap<egui::TextureId, egui::ColorImage>,
    ) {
        if let (Some(context), Some(prepared)) = (&self.context, self.prepared.get(object)) {
            for uri in &prepared.uris {
                Self::register_texture(context, uri, pixels);
            }
        }
    }
}
impl Drop for MarkdownAssets {
    fn drop(&mut self) {
        self.forget();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    type AssetCache = HashMap<String, Result<Vec<u8>, String>>;
    fn object(text: &str) -> Object {
        serde_json::from_value(json!({"id":"markdown","kind":"markdown","title":"문서","x":0,"y":0,"width":300,"height":200,"z":0,"color":"#fff","parentId":null,"text":text,"data":{},"contentVersion":1})).unwrap()
    }
    fn png(color: [u8; 4]) -> Vec<u8> {
        let image = image::RgbaImage::from_pixel(8, 8, image::Rgba(color));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        bytes.into_inner()
    }
    fn fixture() -> (Context, MarkdownAssets, AssetCache) {
        let context = Context::default();
        egui_extras::install_image_loaders(&context);
        let mut markdown = MarkdownAssets::default();
        markdown.set_scope(&context, "https://canvas.example/team/", "alice", true);
        (
            context,
            markdown,
            HashMap::from([("picture".into(), Ok(png([14, 180, 82, 255])))]),
        )
    }
    #[test]
    fn markdown_original_uri_loader_reproduces_missing_authenticated_cache_binding() {
        let context = Context::default();
        egui_extras::install_image_loaders(&context);
        let mut cache = CommonMarkCache::default();
        let _ = context.run(egui::RawInput::default(), |context| {
            egui::CentralPanel::default().show(context, |ui| {
                CommonMarkViewer::new().show(ui, &mut cache, "![첨부](/api/assets/picture)");
            });
        });
        assert!(context
            .try_load_bytes("file:///api/assets/picture")
            .is_err());
    }
    #[test]
    fn markdown_asset_references_match_endpoint_prefix_and_reject_other_authorities_or_secrets() {
        let (_, markdown, _) = fixture();
        let source = "![상대](/api/assets/picture)\n![같은 서버](https://canvas.example/team/api/assets/same)\n![다른 설치](https://canvas.example/other/api/assets/other)\n![다른 서버](https://evil.example/team/api/assets/external)\n![인증정보](https://user:secret@canvas.example/team/api/assets/credential)\n![query](https://canvas.example/team/api/assets/query?token=secret)\n![file](file:///tmp/private.png)\n![경로](/api/assets/nested/path)\n![escaped](/api/assets/%70icture)";
        assert_eq!(
            markdown.references(&object(source)),
            HashSet::from(["/api/assets/picture".into(), "/api/assets/same".into()])
        );
    }
    #[test]
    fn markdown_reference_images_and_code_are_parsed_without_changing_shared_source() {
        let (_, mut markdown, assets) = fixture();
        let source = "# 기획서\n\n![한글 **원본**][asset]\n\n[asset]: /api/assets/picture \"첨부\"\n\n`![코드](/api/assets/not-an-image)`\n\n![외부](https://evil.example/private.png)";
        let object = object(source);
        markdown.prepare(&object, &assets, 1);
        let prepared = &markdown.prepared[&object.id];
        assert_eq!(object.text, source);
        assert!(prepared
            .display
            .contains("`![코드](/api/assets/not-an-image)`"));
        assert!(prepared.display.contains("bytes://wa-markdown-"));
        assert!(prepared.display.contains("한글 원본"));
        assert_eq!(images(&prepared.display).len(), 1);
        assert!(images(&prepared.display)
            .iter()
            .all(|image| image.source.starts_with("bytes://wa-markdown-")));
        assert_eq!(prepared.notices.len(), 1);
        assert!(!prepared.notices[0].contains("evil.example"));
    }
    #[test]
    fn markdown_asset_generation_replaces_bytes_and_permission_revoke_forgets_loader_cache() {
        let (context, mut markdown, mut assets) = fixture();
        let object = object("![첨부](/api/assets/picture)");
        markdown.prepare(&object, &assets, 1);
        let first = markdown.images["picture"].clone();
        assert!(context.try_load_bytes(&first).is_ok());
        assets.insert("picture".into(), Ok(png([224, 32, 50, 255])));
        markdown.prepare(&object, &assets, 2);
        let second = markdown.images["picture"].clone();
        assert_ne!(first, second);
        assert!(context.try_load_bytes(&first).is_err());
        assert!(context.try_load_bytes(&second).is_ok());
        assert!(markdown.set_scope(&context, "https://canvas.example/team/", "alice", false));
        assert!(context.try_load_bytes(&second).is_err());
        assert!(markdown.references(&object).is_empty());
        markdown.prepare(&object, &assets, 2);
        assert!(markdown.images.is_empty());
        assert!(markdown.prepared[&object.id].notices[0].contains("접근 권한"));
        assert!(!markdown.set_scope(&context, "https://canvas.example/team/", "alice", false));
    }
    #[test]
    fn markdown_deleted_references_and_drop_release_private_bytes_even_when_assets_match() {
        let (context, mut markdown, mut assets) = fixture();
        assets.insert("duplicate".into(), assets["picture"].clone());
        let mut object = object("![A](/api/assets/picture) ![B](/api/assets/duplicate)");
        markdown.prepare(&object, &assets, 1);
        let a = markdown.images["picture"].clone();
        let b = markdown.images["duplicate"].clone();
        assert_ne!(a, b);
        object.text = "![B](/api/assets/duplicate)".into();
        markdown.retain_document(std::slice::from_ref(&object));
        assert!(context.try_load_bytes(&a).is_err());
        assert!(context.try_load_bytes(&b).is_ok());
        drop(markdown);
        assert!(context.try_load_bytes(&b).is_err());
    }
    #[test]
    fn markdown_failed_and_unsupported_images_show_fixed_errors_and_preserve_source() {
        let (_, mut markdown, mut assets) = fixture();
        assets.insert("failed".into(), Err("secret DSN should not appear".into()));
        assets.insert("broken".into(), Ok(b"not an image".to_vec()));
        let object = object("![없음](/api/assets/failed) ![손상](/api/assets/broken) ![로컬](file:///private/secret.png)");
        let original = object.text.clone();
        markdown.prepare(&object, &assets, 1);
        assert!(images(&markdown.prepared[&object.id].display).is_empty());
        assert_eq!(markdown.prepared[&object.id].notices.len(), 3);
        assert!(markdown.prepared[&object.id]
            .notices
            .iter()
            .all(|n| !n.contains("secret")));
        assert_eq!(object.text, original);
    }
    #[test]
    fn markdown_embedded_snapshot_scope_uses_only_memory_and_never_reopens_revoked_scope() {
        let context = Context::default();
        let mut markdown = MarkdownAssets::default();
        let assets = HashMap::from([("picture".into(), Ok(png([14, 180, 82, 255])))]);
        markdown.ensure_embedded_scope(&context);
        let object = object(
            "![첨부](/api/assets/picture) ![endpoint](https://canvas.example/api/assets/picture)",
        );
        markdown.prepare(&object, &assets, 1);
        assert_eq!(images(&markdown.prepared[&object.id].display).len(), 1);
        assert!(markdown.endpoint.is_none());
        markdown.set_scope(&context, "https://canvas.example/", "viewer", false);
        markdown.ensure_embedded_scope(&context);
        markdown.prepare(&object, &assets, 1);
        assert!(markdown.images.is_empty());
    }
}
