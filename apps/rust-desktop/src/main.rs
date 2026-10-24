mod account_panel;
mod agent_panel;
mod app;
mod auth_panel;
mod canvas;
mod code_reference;
mod compare_panel;
mod content;
mod dashboard;
mod data_panel;
mod design_panel;
mod device_panel;
mod dock_layout;
mod evidence_panel;
mod extension_panel;
mod frame_metrics;
mod git_panel;
mod graph;
mod image_panel;
mod jobs;
mod json_panel;
mod layers_panel;
mod material_panel;
mod presentation;
mod recovery_panel;
mod request_panel;
mod runtime_content;
mod selection;
mod settings;
mod templates;
mod terminal_input;
mod terminal_view;
mod text_editor;
mod transfer;
mod web_panel;

use clap::Parser;
use std::path::PathBuf;

#[derive(Parser)]
#[command(about = "WorkAnything Rust 협업 캔버스")]
struct Args {
    #[arg(long, env = "WA_SERVER", default_value = "http://127.0.0.1:4780")]
    server: String,
    /// 별도 참여자 인스턴스는 서로 다른 프로필 디렉터리를 사용합니다.
    #[arg(long)]
    profile: Option<PathBuf>,
}

fn main() -> eframe::Result {
    let args = Args::parse();
    let profile = args.profile.unwrap_or_else(|| {
        directories::ProjectDirs::from("org", "WorkAnything", "RustDesktop")
            .expect("사용자 설정 폴더")
            .data_local_dir()
            .to_path_buf()
    });
    let options = eframe::NativeOptions {
        persistence_path: Some(profile.join("window.ron")),
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1440.0, 920.0])
            .with_min_inner_size([800.0, 600.0])
            .with_title("WorkAnything · Rust"),
        ..Default::default()
    };
    eframe::run_native(
        "WorkAnything Rust",
        options,
        Box::new(move |cc| Ok(Box::new(app::WorkAnything::new(cc, args.server, profile)))),
    )
}
