//! Explicit compatibility check against existing web Yjs/fflate dependencies.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
use wa_canvas::{export_bundle, export_html, import_bundle, Asset};
use wa_core::Object;
fn node(
    id: &str,
    kind: &str,
    bounds: [f64; 4],
    data: Value,
    parent: Option<&str>,
    text: &str,
) -> Object {
    Object {
        id: id.into(),
        kind: kind.into(),
        title: id.into(),
        x: bounds[0],
        y: bounds[1],
        width: bounds[2],
        height: bounds[3],
        z: 0.,
        color: "#fff4b8".into(),
        parent_id: parent.map(str::to_owned),
        text: text.into(),
        data,
        content_version: 1,
    }
}
fn design_fixtures() -> Vec<Value> {
    let row = vec![
        node(
            "row",
            "frame",
            [20., 40., 500., 180.],
            json!({"design":{"layout":{"direction":"horizontal","padding":[10,20,30,40],"gap":16,"align":"center","justify":"space-between"}}}),
            None,
            "",
        ),
        node(
            "fixed",
            "text",
            [30., 50., 100., 40.],
            json!({}),
            Some("row"),
            "고정🙂",
        ),
        node(
            "fill",
            "shape",
            [140., 50., 80., 60.],
            json!({"shape":"rectangle","design":{"layout":{"widthMode":"fill"}}}),
            Some("row"),
            "",
        ),
    ];
    let column = vec![
        node(
            "column",
            "frame",
            [0., 0., 240., 100.],
            json!({"design":{"layout":{"direction":"vertical","heightMode":"hug","padding":[4,8,12,16],"gap":8,"align":"end"}}}),
            None,
            "",
        ),
        node(
            "first",
            "shape",
            [0., 0., 60., 20.],
            json!({"shape":"rectangle"}),
            Some("column"),
            "",
        ),
        node(
            "second",
            "text",
            [0., 0., 100., 32.],
            json!({}),
            Some("column"),
            "세로",
        ),
    ];
    let source = node(
        "component",
        "component",
        [0., 0., 200., 120.],
        json!({"design":{"layout":{"direction":"vertical","padding":8,"gap":4}}}),
        None,
        "",
    );
    let child = node(
        "child.A",
        "text",
        [10., 10., 100., 20.],
        json!({"design":{"bindings":{"design%2Etypography%2Esize":"alias"}}}),
        Some("component"),
        "기본문구",
    );
    let slot = node(
        "slot",
        "slot",
        [10., 40., 100., 30.],
        json!({"design":{"slot":{"name":"content"}}}),
        Some("component"),
        "",
    );
    let default = node(
        "default",
        "text",
        [12., 42., 80., 20.],
        json!({}),
        Some("slot"),
        "기본슬롯",
    );
    let instance = node(
        "instance",
        "instance",
        [300., 200., 200., 120.],
        json!({"instance":{"sourceId":"component","overrides":{"child%2EA":{"design%2Etypography%2Eweight":700}},"overrideFields":{"child%2EA|text":"인스턴스🙂"}},"design":{"theme":{"mode":"dark"}}}),
        None,
        "",
    );
    let assigned = node(
        "assigned",
        "text",
        [308., 208., 80., 20.],
        json!({"slotPath":"slot"}),
        Some("instance"),
        "지정슬롯",
    );
    let variable = node(
        "variable",
        "variable",
        [0., 0., 1., 1.],
        json!({"variable":{"type":"number","value":14,"values":{"dark":{"id":"dark","order":0,"when":{"mode":"dark"},"value":22}}}}),
        None,
        "",
    );
    let alias = node(
        "alias",
        "variable",
        [0., 0., 1., 1.],
        json!({"variable":{"type":"number","value":{"alias":"variable"}}}),
        None,
        "",
    );
    let component = vec![
        source, child, slot, default, instance, assigned, variable, alias,
    ];
    let path = vec![node(
        "path",
        "path",
        [5., 7., 200., 100.],
        json!({"design":{"path":{"closed":true,"points":{"a":{"id":"a","order":0,"x":0,"y":0,"outX":10,"outY":20},"b":{"id":"b","order":1,"x":80,"y":40,"inX":-10,"inY":5},"c":{"id":"c","order":2,"x":10,"y":70}}}}}),
        None,
        "",
    )];
    let hidden = vec![
        node(
            "hidden-parent",
            "frame",
            [0., 0., 200., 100.],
            json!({"design":{"layout":{"direction":"horizontal","gap":4,"padding":8}}}),
            None,
            "",
        ),
        node(
            "visible",
            "text",
            [10., 10., 40., 30.],
            json!({}),
            Some("hidden-parent"),
            "보임",
        ),
        node(
            "hidden",
            "text",
            [70., 10., 40., 30.],
            json!({"hidden":true}),
            Some("hidden-parent"),
            "숨김",
        ),
    ];
    [("가로 fixed/fill·padding·간격·정렬",row,"row"),("세로 hug·padding·정렬",column,"column"),("component·encoded override·slot·theme·typed alias",component,"instance"),("Bezier handles·닫힌 path",path,"path"),("숨김 자식의 layout 제외",hidden,"hidden-parent")].into_iter().map(|(label,objects,root_id)| {
        let roots=wa_canvas::compute_layout(&objects).unwrap();let root=roots.iter().find(|root|root.object.id==root_id).unwrap();let native:Vec<_>=wa_canvas::flatten_layout(std::slice::from_ref(root)).iter().map(|node|json!({"id":node.id,"kind":node.kind,"x":node.x,"y":node.y,"width":node.width,"height":node.height,"text":node.text,"foreground":node.data["design"]["foreground"],"fontSize":node.data["design"]["typography"]["size"],"opacity":node.data["design"]["opacity"],"theme":node.data["__resolvedTheme"],"instance":node.data["instance"]})).collect();
        let paths:std::collections::BTreeMap<_,_>=objects.iter().filter(|object|object.kind=="path").map(|object|(object.id.clone(),wa_canvas::path_to_svg(&object.data).unwrap())).collect();
        json!({"label":label,"objects":objects,"rootId":root_id,"native":native,"paths":paths})
    }).collect()
}
fn main() {
    let source = vec![Object {
        id: "note".into(),
        kind: "code".into(),
        title: "한글🙂".into(),
        x: 10.,
        y: 20.,
        width: 200.,
        height: 100.,
        z: 0.,
        color: "#fff4b8".into(),
        parent_id: None,
        text: "Rust 원문🙂".into(),
        content_version: 1,
        data: json!({"language":"rust","url":"/api/assets/image"}),
    }];
    let png=STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO9sAAAAASUVORK5CYII=").unwrap();
    let bundle = export_bundle(
        &source,
        "Rust→웹→Rust",
        &[Asset {
            reference: "/api/assets/image".into(),
            mime: "image/png".into(),
            bytes: png.clone(),
        }],
        None,
    )
    .unwrap();
    let mut process = Command::new("node")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("examples/web-portable.mjs"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    writeln!(
        process.stdin.as_mut().unwrap(),
        "{}",
        json!({"bundle":STANDARD.encode(bundle),"design":design_fixtures()})
    )
    .unwrap();
    process.stdin.take();
    let output = process.wait_with_output().unwrap();
    assert!(output.status.success());
    let value: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(value["design"].as_array().unwrap().len(), 5);
    let imported =
        import_bundle(&STANDARD.decode(value["bundle"].as_str().unwrap()).unwrap()).unwrap();
    assert_eq!(imported.objects[0].text, "Yjs🙂Rust 원문🙂");
    assert_eq!(imported.assets[0].bytes, png);
    let doc = wa_core::load(&imported.state).unwrap();
    assert_eq!(
        wa_core::objects(&doc).unwrap()[0].text,
        imported.objects[0].text
    );
    let html = export_html(&imported.objects, "왕복").unwrap();
    assert!(html.content.contains("Yjs🙂Rust 원문🙂"));
    let result = json!({"date":"2026-10-22","kind":"native-portable-web-interop","command":"task verify:rust-canvas","passed":["Rust Bundle v1을 기존 fflate로 해제·manifest SHA256·파일 크기 검증","Rust Yrs v1 원문을 기존 Yjs13.6.33에서 표시·UTF16 부분 편집","기존 fflate가 생성한 Bundle v1을 Rust에서 무결성·자산·문서·CRDT로 왕복","왕복 문서의 Rust HTML/SVG 출력과 한국어·emoji 원문 보존","기존TS resolveDesignTree/pathSvg와Rust의동일입력파생트리5종·Bezier segment실제비교"],"legacyDesignFixtures":value["design"],"count":5,"platform":format!("{}-{}",std::env::consts::OS,std::env::consts::ARCH),"limitations":["브라우저 화면 및 egui 실제 사용자 입력 검증은 별도","지원하지 않는 renderer의 시각 표현을 완전 보존했다고 주장하지 않음"]});
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    let root = package.parent().unwrap().parent().unwrap();
    let mut source_hashes = std::collections::BTreeMap::new();
    fn hashes(
        directory: &Path,
        root: &Path,
        output: &mut std::collections::BTreeMap<String, String>,
    ) {
        for entry in std::fs::read_dir(directory).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                hashes(&path, root, output);
            } else if path.is_file() {
                output.insert(
                    path.strip_prefix(root)
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                    format!("{:x}", Sha256::digest(std::fs::read(path).unwrap())),
                );
            }
        }
    }
    for directory in [
        package.join("src"),
        package.join("examples"),
        package.join("third_party"),
    ] {
        hashes(&directory, root, &mut source_hashes);
    }
    for path in [package.join("Cargo.toml"), root.join("Cargo.lock")] {
        source_hashes.insert(
            path.strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            format!("{:x}", Sha256::digest(std::fs::read(path).unwrap())),
        );
    }
    let mut result = result;
    result["sourceSha256"] = serde_json::to_value(source_hashes).unwrap();
    result["binarySha256"] = json!(format!(
        "{:x}",
        Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())
    ));
    if let Some(path) = std::env::var_os("WA_CANVAS_EVIDENCE") {
        std::fs::write(path, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
    }
    println!("{}", serde_json::to_string_pretty(&result).unwrap());
}
