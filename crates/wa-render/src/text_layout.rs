//! Font-backed line wrapping. This reuses the renderer's loaded font database
//! and COSMIC's shaping/UAX line breaking; no browser or font network is used.
use super::{err, Rasterizer, Result};
use cosmic_text::{fontdb, Attrs, Buffer, Family, FontSystem, Metrics, Shaping, Weight, Wrap};
use std::collections::HashMap;
use wa_canvas::{TextLayout, TextLine, TextSpec};
pub(crate) struct TextEngine {
    system: FontSystem,
    aliases: HashMap<String, String>,
}
impl TextEngine {
    fn new(renderer: &Rasterizer) -> Self {
        let mut db = (*renderer.options.fontdb).clone();
        let mut aliases = HashMap::new();
        for (index, (name, ids)) in renderer.font_aliases.iter().enumerate() {
            let family = format!("__workanything_font_{index}");
            for id in ids {
                if let Some(mut face) = db.face(*id).cloned() {
                    let language = face
                        .families
                        .first()
                        .map(|(_, language)| *language)
                        .unwrap_or(fontdb::Language::English_UnitedStates);
                    face.families = vec![(family.clone(), language)];
                    db.push_face_info(face);
                }
            }
            aliases.insert(name.clone(), family);
        }
        Self {
            system: FontSystem::new_with_locale_and_db("ko-KR".into(), db),
            aliases,
        }
    }
    fn layout(&mut self, spec: &TextSpec) -> Result<TextLayout> {
        if spec.width <= 0. || spec.height <= 0. || spec.text.is_empty() {
            return Ok(TextLayout {
                lines: vec![],
                truncated: false,
            });
        }
        let name = spec
            .family
            .split(',')
            .next()
            .unwrap_or("sans-serif")
            .trim()
            .trim_matches(['\'', '"']);
        let family = if let Some(alias) = self.aliases.get(name) {
            Family::Name(alias)
        } else {
            match name {
                "sans-serif" | "system-ui" => Family::SansSerif,
                "serif" => Family::Serif,
                "monospace" => Family::Monospace,
                name => Family::Name(name),
            }
        };
        let attrs = Attrs::new().family(family).weight(Weight(spec.weight));
        let mut normal = 1.2;
        let query = fontdb::Query {
            families: &[family],
            weight: fontdb::Weight(spec.weight),
            ..Default::default()
        };
        if let Some(id) = self.system.db().query(&query) {
            if let Some(font) = self.system.get_font(id, Weight(spec.weight)) {
                let metrics = font.metrics();
                normal = (metrics.ascent - metrics.descent + metrics.leading)
                    / f32::from(metrics.units_per_em);
            }
        }
        let line_height = spec.size * spec.line_height.unwrap_or(normal.clamp(0.5, 3.));
        let mut buffer = Buffer::new(
            &mut self.system,
            Metrics::new(spec.size, line_height.max(0.1)),
        );
        let viewport = (spec.clip[3] - spec.y).clamp(0., 1e7) as f32;
        buffer.set_size(
            &mut self.system,
            Some(spec.width as f32),
            Some(if spec.vertical == "center" {
                spec.height as f32
            } else {
                viewport
            }),
        );
        buffer.set_wrap(
            &mut self.system,
            if spec.anywhere {
                Wrap::WordOrGlyph
            } else {
                Wrap::Word
            },
        );
        buffer.set_text(
            &mut self.system,
            &spec.text,
            &attrs,
            Shaping::Advanced,
            None,
        );
        buffer.shape_until_scroll(&mut self.system, false);
        let mut lines = Vec::new();
        let mut truncated = false;
        for run in buffer.layout_runs() {
            if lines.len() >= 4096 {
                truncated = true;
                break;
            }
            let start = run
                .glyphs
                .iter()
                .map(|glyph| glyph.start)
                .min()
                .unwrap_or(0);
            let end = run.glyphs.iter().map(|glyph| glyph.end).max().unwrap_or(0);
            let text = run.text.get(start..end).unwrap_or("").to_owned();
            let x = spec.x as f32
                + match spec.align.as_str() {
                    "center" => spec.width as f32 / 2.,
                    "right" => spec.width as f32,
                    _ => 0.,
                };
            lines.push(TextLine {
                text,
                x,
                y: spec.y as f32 + run.line_y,
            });
        }
        if spec.vertical == "center" {
            let total = lines.len() as f32 * line_height;
            let offset = (spec.height as f32 - total) / 2.;
            for line in &mut lines {
                line.y += offset;
            }
        }
        Ok(TextLayout { lines, truncated })
    }
}
impl Rasterizer {
    pub fn layout_text(&self, specs: &[TextSpec]) -> Result<HashMap<String, TextLayout>> {
        if specs.len() > 20_000
            || specs.iter().map(|spec| spec.text.len()).sum::<usize>() > 64 * 1024 * 1024
        {
            return Err(err("텍스트레이아웃입력한도초과"));
        }
        let mut state = self
            .text_system
            .lock()
            .map_err(|_| err("텍스트레이아웃작업이중단됐습니다"))?;
        if state.is_none() {
            *state = Some(TextEngine::new(self));
        }
        let engine = state.as_mut().unwrap();
        let mut layouts = HashMap::new();
        for spec in specs {
            if ![
                spec.x,
                spec.y,
                spec.width,
                spec.height,
                f64::from(spec.size),
            ]
            .into_iter()
            .all(|value| value.is_finite() && value.abs() <= 1e12)
                || spec.size <= 0.
                || spec
                    .line_height
                    .is_some_and(|height| !height.is_finite() || height <= 0.)
                || spec
                    .clip
                    .iter()
                    .any(|value| !value.is_finite() || value.abs() > 1e12)
                || spec.text.len() > 1_000_000
            {
                return Err(err("텍스트레이아웃필드한도오류"));
            }
            layouts.insert(spec.id.clone(), engine.layout(spec)?);
        }
        Ok(layouts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn spec(text: &str, width: f64) -> TextSpec {
        TextSpec {
            id: "text".into(),
            text: text.into(),
            x: 14.,
            y: 14.,
            width,
            height: 300.,
            family: "sans-serif".into(),
            size: 16.,
            weight: 400,
            line_height: Some(1.7),
            align: "left".into(),
            vertical: "top".into(),
            foreground: "#000000".into(),
            design: true,
            anywhere: true,
            clip: [0., 0., width + 28., 328.],
        }
    }
    #[test]
    fn font_backed_word_or_glyph_wrap_preserves_unicode_and_explicit_whitespace() {
        let renderer = Rasterizer::default();
        assert!(
            renderer.options.fontdb.faces().next().is_some(),
            "실제폰트가필요합니다"
        );
        let narrow = spec("ABCDEFGHIJKLMN 한글🙂\n  다음 줄", 55.);
        let wide = spec(&narrow.text, 1000.);
        let a = renderer
            .layout_text(&[narrow])
            .unwrap()
            .remove("text")
            .unwrap();
        let b = renderer
            .layout_text(&[wide])
            .unwrap()
            .remove("text")
            .unwrap();
        assert!(
            a.lines.len() > b.lines.len(),
            "{:?} / {:?}",
            a.lines,
            b.lines
        );
        assert_eq!(b.lines.len(), 2);
        assert_eq!(b.lines[1].text, "  다음 줄");
        assert_eq!(
            a.lines
                .iter()
                .map(|line| line.text.as_str())
                .collect::<String>()
                .replace(' ', ""),
            "ABCDEFGHIJKLMN한글🙂다음줄"
        );
        assert!(
            a.lines
                .windows(2)
                .all(|lines| (20.0..35.0).contains(&(lines[1].y - lines[0].y))),
            "{:?}",
            a.lines
        );
        // Latin uses one font's fixed 27.2px strut. A Korean/emoji fallback can
        // change its baseline within the same line box (ascent/descent differ).
        assert!((a.lines[1].y - a.lines[0].y - 27.2).abs() < 0.01);
        assert!(a.lines.iter().all(|line| line.x == 14.));
        let mut normal = spec("ABCDEFGHIJKLMN", 20.);
        normal.anywhere = false;
        assert_eq!(
            renderer.layout_text(&[normal]).unwrap()["text"].lines.len(),
            1,
            "일반shape의긴단어는CSSnormalwrap처럼강제분할하지않습니다"
        );
    }
    #[test]
    fn selected_font_alias_and_finite_text_limits_use_the_same_font_database() {
        let mut renderer = Rasterizer::default();
        let face = renderer.options.fontdb.faces().next().unwrap().id;
        renderer
            .font_aliases
            .insert("Team Alias".into(), vec![face]);
        let mut input = spec("AA AA AA", 30.);
        input.family = "'Team Alias', sans-serif".into();
        let result = renderer.layout_text(&[input.clone()]).unwrap();
        assert!(!result["text"].lines.is_empty());
        input.line_height = Some(f32::NAN);
        assert!(renderer.layout_text(&[input]).is_err());
    }
    #[test]
    #[ignore = "실제 고정 Chromium과 동일 TTF를 사용하는 별도 renderer 비교"]
    fn actual_browser_text_uses_the_same_font_wrap_and_web_overflow_contract() {
        use base64::Engine;
        use std::{
            io::Write,
            process::{Command, Stdio},
        };
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let bytes =
            std::fs::read(root.join(
                "crates/wa-webview/third_party/pdfjs/standard_fonts/LiberationSans-Regular.ttf",
            ))
            .unwrap();
        let font = wa_core::Object {
            id: "fixture-font".into(),
            kind: "font".into(),
            title: "font".into(),
            x: 0.,
            y: 0.,
            width: 1.,
            height: 1.,
            z: 0.,
            color: "#fff".into(),
            parent_id: None,
            text: String::new(),
            data: serde_json::json!({"font":{"family":"WA Fixture","url":"/api/assets/font"}}),
            content_version: 1,
        };
        let mut renderer = Rasterizer::default();
        renderer
            .fonts(
                &[wa_canvas::Asset {
                    reference: "/api/assets/font".into(),
                    mime: "font/ttf".into(),
                    bytes: bytes.clone(),
                }],
                &[font],
            )
            .unwrap();
        let specs = [
            ("word", "office alphabet something", 76.),
            ("glyph", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", 55.),
            ("space", "  A  B\n  C D", 200.),
        ]
        .into_iter()
        .map(|(id, text, width)| {
            let mut spec = spec(text, width);
            spec.id = id.into();
            spec.family = "WA Fixture".into();
            spec
        })
        .collect::<Vec<_>>();
        let native = renderer.layout_text(&specs).unwrap();
        let input = serde_json::json!({"font":base64::engine::general_purpose::STANDARD.encode(bytes),"specs":specs,"binary":std::env::current_exe().unwrap(),"sources":["Cargo.lock","crates/wa-render/Cargo.toml","crates/wa-render/src/lib.rs","crates/wa-render/src/text_layout.rs","crates/wa-canvas/src/text.rs","crates/wa-canvas/src/export.rs","crates/wa-canvas/src/layers.rs","apps/web/src/style.css","crates/wa-webview/third_party/pdfjs/standard_fonts/LiberationSans-Regular.ttf"]});
        let program = r#"
import {chromium} from 'playwright';import fs from 'node:fs';import crypto from 'node:crypto';
const input=JSON.parse(fs.readFileSync(0,'utf8'));let browser;const timer=setTimeout(()=>process.exit(2),20000);timer.unref();
try{browser=await chromium.launch({headless:true,chromiumSandbox:true});const page=await browser.newPage();
await page.setContent('<style>'+fs.readFileSync('apps/web/src/style.css','utf8')+'\n@font-face{font-family:"WA Fixture";src:url(data:font/ttf;base64,'+input.font+')}\n</style>');
const result=await page.evaluate(async specs=>{await document.fonts.load('16px "WA Fixture"');const output={};for(const s of specs){const element=document.createElement('div');element.className='design-text';Object.assign(element.style,{fontFamily:'"WA Fixture"',fontSize:s.size+'px',fontWeight:String(s.weight),lineHeight:String(s.lineHeight),width:s.width+'px',height:s.height+'px'});element.textContent=s.text;document.body.append(element);const text=element.firstChild,rows=[];for(let i=0;i<s.text.length;i++){if(s.text[i]==='\n')continue;const range=document.createRange();range.setStart(text,i);range.setEnd(text,i+1);const rect=range.getBoundingClientRect();let row=rows.find(row=>Math.abs(row.top-rect.top)<0.1);if(!row){row={top:rect.top,text:''};rows.push(row)}row.text+=s.text[i];}const css=getComputedStyle(element);output[s.id]={lines:rows.map(row=>row.text.replace(/ +$/,'')),overflow:css.overflow,wrap:css.overflowWrap,whiteSpace:css.whiteSpace};element.remove();}return output;},input.specs);const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');console.log(JSON.stringify({version:browser.version(),at:new Date().toISOString(),sourceSha256:Object.fromEntries(input.sources.map(file=>[file,hash(file)])),binarySha256:hash(input.binary),result}));
}finally{if(browser)await browser.close();clearTimeout(timer)}
"#;
        let mut child = Command::new("node")
            .args(["--input-type=module", "-e", program])
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.to_string().as_bytes())
            .unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let browser: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        for spec in &specs {
            let actual = native[&spec.id]
                .lines
                .iter()
                .map(|line| line.text.trim_end_matches(' ').to_owned())
                .collect::<Vec<_>>();
            let expected: Vec<String> =
                serde_json::from_value(browser["result"][&spec.id]["lines"].clone()).unwrap();
            assert_eq!(actual, expected, "{}", spec.id);
            assert_eq!(browser["result"][&spec.id]["overflow"], "hidden");
            assert_eq!(browser["result"][&spec.id]["wrap"], "anywhere");
            assert_eq!(browser["result"][&spec.id]["whiteSpace"], "pre-wrap");
        }
        if let Ok(path) = std::env::var("WA_TEXT_EVIDENCE") {
            let path = std::path::PathBuf::from(path);
            let path = if path.is_absolute() {
                path
            } else {
                root.join(path)
            };
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).unwrap()
            }
            std::fs::write(path,serde_json::to_vec_pretty(&serde_json::json!({"status":"passed","cases":3,"browser":browser,"native":native,"scope":"same pinned LiberationSans TTF, actual current web CSS; word/glyph wrapping, preserved indentation/newline, own overflow CSS; no OS egui input or complete glyph pixel parity"})).unwrap()).unwrap();
        }
    }
}
