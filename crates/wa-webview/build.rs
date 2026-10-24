use std::{env, fs, path::Path};

fn visit(root: &Path, directory: &Path, rows: &mut Vec<String>) {
    let mut entries: Vec<_> = fs::read_dir(directory)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            visit(root, &path, rows);
            continue;
        }
        let name = path
            .strip_prefix(root)
            .unwrap()
            .to_str()
            .unwrap()
            .replace('\\', "/");
        if name.ends_with("source-lock.json")
            || name.ends_with("package.json")
            || path
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("LICENSE")
        {
            continue;
        }
        let mime = match path.extension().and_then(|v| v.to_str()).unwrap_or("") {
            "mjs" | "js" => "text/javascript",
            "wasm" => "application/wasm",
            _ => "application/octet-stream",
        };
        rows.push(format!(
            "{name:?} => Some(({mime:?}, include_bytes!({:?}))),",
            path.canonicalize().unwrap()
        ));
    }
}
fn main() {
    let root = Path::new("third_party/pdfjs");
    println!("cargo:rerun-if-changed=third_party/pdfjs");
    let mut rows = Vec::new();
    visit(root, root, &mut rows);
    let source = format!("fn bundled_pdf(path: &str) -> Option<(&'static str, &'static [u8])> {{ match path {{ {} _ => None }} }}", rows.join("\n"));
    fs::write(
        Path::new(&env::var_os("OUT_DIR").unwrap()).join("pdf_assets.rs"),
        source,
    )
    .unwrap();
}
