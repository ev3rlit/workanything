fn main() {
    let args: Vec<_> = std::env::args().collect();
    let value: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&args[1]).unwrap()).unwrap();
    let objects: Vec<wa_core::Object> = serde_json::from_value(value["objects"].clone()).unwrap();
    let object = objects.iter().find(|o| o.id == value["id"]).unwrap();
    println!(
        "{}",
        wa_material::effect_fingerprint(object, &objects).unwrap()
    );
}
