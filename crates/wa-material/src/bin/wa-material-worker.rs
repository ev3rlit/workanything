fn main() {
    if let Err(error) = wa_material::worker_main() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
