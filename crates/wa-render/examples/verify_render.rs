//! Native export fixture with a workspace-unique executable name.
use std::{collections::HashSet, path::PathBuf};
use wa_core::Object;
use wa_render::{Format, RenderOptions};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let out = PathBuf::from(std::env::args().nth(1).ok_or("output directory required")?);
    std::fs::create_dir_all(&out)?;
    let mut objects = Vec::new();
    for index in 0..2 {
        let x = index as f64 * 600.;
        let id = format!("frame-{index}");
        objects.push(Object {
            id: id.clone(),
            kind: "frame".into(),
            title: format!("발표 {}", index + 1),
            x,
            y: 0.,
            width: 480.,
            height: 300.,
            z: index as f64 * 10.,
            color: if index == 0 { "#fff7e8" } else { "#e7f4ff" }.into(),
            parent_id: None,
            text: String::new(),
            data: serde_json::json!({"design":{"layout":{"clip":true}}}),
            content_version: 1,
        });
        objects.push(Object{id:format!("text-{index}"),kind:"text".into(),title:"텍스트".into(),x:x+28.,y:40.,width:420.,height:130.,z:index as f64*10.+1.,color:"#183047".into(),parent_id:Some(id),text:"함께 만드는 캔버스\nRust · 한글 · UTF-8".into(),data:serde_json::json!({"design":{"typography":{"family":"sans-serif","size":26},"foreground":"#183047"}}),content_version:1});
    }
    for format in [
        Format::Png,
        Format::Jpeg,
        Format::Webp,
        Format::Svg,
        Format::Html,
        Format::Tailwind,
        Format::Pdf,
        Format::Bundle,
    ] {
        let output = wa_render::render(
            &objects,
            "Rust 렌더 검증",
            &[],
            None,
            &RenderOptions {
                format,
                scale: 1.,
                selection: HashSet::new(),
            },
        )?;
        let filename = if matches!(format, Format::Tailwind) {
            "canvas-tailwind.html".into()
        } else {
            format!("canvas.{}", format.extension())
        };
        std::fs::write(out.join(filename), output.bytes)?;
    }
    let pdf = wa_render::slides_pdf(
        &objects,
        &["frame-0".into(), "frame-1".into()],
        &[],
        "발표 검증",
    )?;
    std::fs::write(out.join("slides.pdf"), pdf.bytes)?;
    std::fs::write(
        out.join("source.json"),
        serde_json::to_vec_pretty(&objects)?,
    )?;
    println!("{}", out.display());
    Ok(())
}
