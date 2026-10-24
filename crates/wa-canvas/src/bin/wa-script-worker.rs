fn main() {
    if wa_canvas::script_worker_main().is_err() {
        std::process::exit(1);
    }
}
