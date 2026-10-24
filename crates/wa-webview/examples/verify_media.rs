//! Self-owned native Wry fixture. Verifies engine state and typed controls,
//! not user input, accessibility, or a visually inspected desktop screenshot.
use eframe::egui;
use serde_json::json;
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};
use wa_webview::{
    Content, HostEvent, MediaCommand, MemoryAsset, ViewRect, Viewport, WebContentHost,
};

fn pdf() -> Vec<u8> {
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >>",
        "<< /Length 26 >>\nstream\n1 0 0 rg 0 0 200 100 re f\n\nendstream",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 200] /Contents 6 0 R >>",
        "<< /Length 26 >>\nstream\n0 1 0 rg 0 0 100 200 re f\n\nendstream",
    ];
    let mut data = b"%PDF-1.4\n".to_vec();
    let mut offsets = vec![0];
    for (i, object) in objects.iter().enumerate() {
        offsets.push(data.len());
        data.extend_from_slice(format!("{} 0 obj\n{object}\nendobj\n", i + 1).as_bytes());
    }
    let xref = data.len();
    data.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", offsets.len()).as_bytes());
    for offset in offsets.iter().skip(1) {
        data.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }
    data.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            offsets.len()
        )
        .as_bytes(),
    );
    data
}
fn wav() -> Vec<u8> {
    let len = 8000 * 2 * 2u32;
    let mut b = Vec::new();
    b.extend(b"RIFF");
    b.extend((len + 36).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(8000u32.to_le_bytes());
    b.extend(16000u32.to_le_bytes());
    b.extend(2u16.to_le_bytes());
    b.extend(16u16.to_le_bytes());
    b.extend(b"data");
    b.extend(len.to_le_bytes());
    b.resize(44 + len as usize, 0);
    b
}
struct Fixture {
    host: Option<WebContentHost>,
    stage: u8,
    start: Instant,
    output: PathBuf,
    video: Vec<u8>,
    events: Vec<serde_json::Value>,
    done: bool,
    pause_mark: Option<(f64, Instant)>,
    probe_sent: bool,
}
impl Fixture {
    fn finish(&mut self, ctx: &egui::Context, error: Option<String>) {
        if self.done {
            return;
        }
        self.done = true;
        self.host = None;
        std::fs::write(&self.output,serde_json::to_vec_pretty(&json!({"status":if error.is_none(){"passed-native-content-engine"}else{"failed"},"error":error,"elapsedSeconds":self.start.elapsed().as_secs_f64(),"observations":self.events,"scope":"Actual eframe/Wry child, local PDF engine and typed page/seek IPC. User keyboard/IME, visual screenshot, media comments and full two-desktop flows are separate."})).unwrap()).unwrap();
        ctx.send_viewport_cmd(egui::ViewportCommand::Close);
    }
}
impl eframe::App for Fixture {
    fn update(&mut self, ctx: &egui::Context, frame: &mut eframe::Frame) {
        if self.done {
            return;
        }
        if self.start.elapsed() > Duration::from_secs(80) {
            self.finish(
                ctx,
                Some(format!("native media timeout at stage {}", self.stage)),
            );
            return;
        }
        let mut bounds = None;
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.heading("WorkAnything · isolated native media verification");
            ui.label(format!("stage {}", self.stage));
            bounds = Some(ui.available_rect_before_wrap());
        });
        let r = bounds.unwrap();
        let scale = ctx.zoom_factor() as f64;
        let rect = ViewRect {
            x: r.min.x as f64 * scale,
            y: r.min.y as f64 * scale,
            width: r.width() as f64 * scale,
            height: r.height() as f64 * scale,
        };
        let viewport = Viewport {
            rect,
            clip: rect,
            visible: true,
            occluded: false,
        };
        if self.host.is_none() {
            let (mime, bytes) = match self.stage {
                0 | 10 => ("application/pdf", pdf()),
                2 | 12 => ("audio/wav", wav()),
                6 | 11 => ("video/mp4", self.video.clone()),
                _ => {
                    self.finish(ctx, Some("invalid fixture state".into()));
                    return;
                }
            };
            match Content::media(MemoryAsset {
                path: "fixture".into(),
                mime: mime.into(),
                bytes,
            })
            .and_then(|content| WebContentHost::open(frame, content, viewport))
            {
                Ok(host) => self.host = Some(host),
                Err(e) => {
                    self.finish(ctx, Some(e.to_string()));
                    return;
                }
            }
        }
        let host = self.host.as_mut().unwrap();
        if let Err(error) = host.layout(viewport) {
            self.finish(ctx, Some(error.to_string()));
            return;
        }
        let mut advance = false;
        let mut command = None;
        for event in host.events() {
            if let HostEvent::Media(state) = event {
                if !state.error.is_empty() {
                    self.events.push(json!({"stage":self.stage,"state":state}));
                    self.finish(ctx, Some(state.error));
                    return;
                }
                if !state.ready {
                    continue;
                }
                let accepted = match self.stage {
                    0 => state.kind == "pdf" && state.pages == 2 && state.page == 1,
                    1 => state.kind == "pdf" && state.page == 2,
                    2 => state.kind == "audio" && state.duration >= 1.9,
                    3 => {
                        state.kind == "audio"
                            && (state.time - 1.25).abs() < 0.05
                            && state.paused
                            && state.ready_state >= 2
                    }
                    4 => state.kind == "audio" && !state.paused && state.time > 1.35,
                    5 | 9 => {
                        if state.paused {
                            if let Some((time, at)) = self.pause_mark {
                                self.probe_sent
                                    && at.elapsed() > Duration::from_millis(250)
                                    && (state.time - time).abs() < 0.025
                            } else {
                                self.pause_mark = Some((state.time, Instant::now()));
                                false
                            }
                        } else {
                            false
                        }
                    }
                    6 => state.kind == "video" && state.duration >= 1.9,
                    7 => {
                        state.kind == "video"
                            && (state.time - 1.).abs() < 0.1
                            && state.paused
                            && state.ready_state >= 2
                    }
                    8 => state.kind == "video" && !state.paused && state.time > 1.15,
                    10 => state.kind == "pdf" && state.page == 1,
                    11 => {
                        state.kind == "video"
                            && state.ready_state >= 2
                            && state.paused
                            && state.time < 0.01
                    }
                    12 => {
                        state.kind == "audio"
                            && state.ready_state >= 2
                            && state.paused
                            && state.time < 0.01
                    }
                    _ => false,
                };
                if accepted {
                    self.events.push(json!({"stage":self.stage,"state":state}));
                    match self.stage {
                        0 => {
                            command = Some(MediaCommand::Page { page: 2 });
                            self.stage = 1;
                        }
                        2 => {
                            command = Some(MediaCommand::Seek { time: 1.25 });
                            self.stage = 3;
                        }
                        3 => {
                            command = Some(MediaCommand::Play);
                            self.stage = 4;
                        }
                        4 => {
                            command = Some(MediaCommand::Pause);
                            self.stage = 5;
                            self.pause_mark = None;
                            self.probe_sent = false;
                        }
                        6 => {
                            command = Some(MediaCommand::Seek { time: 1. });
                            self.stage = 7;
                        }
                        7 => {
                            command = Some(MediaCommand::Play);
                            self.stage = 8;
                        }
                        8 => {
                            command = Some(MediaCommand::Pause);
                            self.stage = 9;
                            self.pause_mark = None;
                            self.probe_sent = false;
                        }
                        12 => {
                            self.finish(ctx, None);
                            return;
                        }
                        _ => {
                            advance = true;
                            self.stage += 1;
                            break;
                        }
                    }
                }
            }
        }
        if matches!(self.stage, 5 | 9)
            && !self.probe_sent
            && self
                .pause_mark
                .is_some_and(|(_, at)| at.elapsed() >= Duration::from_millis(300))
        {
            self.probe_sent = true;
            command = Some(MediaCommand::State);
        }
        if let Some(command) = command {
            if let Err(error) = self.host.as_ref().unwrap().media_command(&command) {
                self.finish(ctx, Some(error.to_string()));
                return;
            }
        }
        if advance {
            self.host = None;
        }
        ctx.request_repaint_after(Duration::from_millis(20));
    }
}
fn main() -> eframe::Result {
    let args: Vec<_> = std::env::args().collect();
    let output = PathBuf::from(&args[1]);
    let video = std::fs::read(&args[2]).unwrap();
    eframe::run_native(
        "WA native media fixture",
        eframe::NativeOptions {
            viewport: egui::ViewportBuilder::default().with_inner_size([700., 520.]),
            ..Default::default()
        },
        Box::new(move |_| {
            Ok(Box::new(Fixture {
                host: None,
                stage: 0,
                start: Instant::now(),
                output,
                video,
                events: vec![],
                done: false,
                pause_mark: None,
                probe_sent: false,
            }))
        }),
    )
}
