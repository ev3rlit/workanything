//! ANSI state only. The device service is the sole owner of the PTY.
use alacritty_terminal::{
    event::VoidListener,
    grid::{Dimensions, Scroll},
    index::{Column, Line, Point, Side},
    selection::{Selection, SelectionType},
    term::{Config, Term, TermMode},
    vte::ansi::{Color, Processor},
};
use egui::{vec2, Color32, FontId, Key, Rect, Sense};
struct Size {
    cols: usize,
    rows: usize,
}
impl Dimensions for Size {
    fn total_lines(&self) -> usize {
        self.rows
    }
    fn screen_lines(&self) -> usize {
        self.rows
    }
    fn columns(&self) -> usize {
        self.cols
    }
}
pub struct TerminalView {
    term: Term<VoidListener>,
    parser: Processor,
    cols: usize,
    rows: usize,
    preedit: String,
}
impl Default for TerminalView {
    fn default() -> Self {
        let size = Size {
            cols: 100,
            rows: 24,
        };
        Self {
            term: Term::new(Config::default(), &size, VoidListener),
            parser: Processor::new(),
            cols: 100,
            rows: 24,
            preedit: String::new(),
        }
    }
}
impl TerminalView {
    pub fn dimensions(&self) -> (usize, usize) {
        (self.cols, self.rows)
    }
    pub fn resize(&mut self, cols: usize, rows: usize) {
        self.cols = cols.clamp(1, 500);
        self.rows = rows.clamp(1, 500);
        self.term.resize(Size {
            cols: self.cols,
            rows: self.rows,
        });
    }
    pub fn feed(&mut self, bytes: &[u8]) {
        self.parser.advance(&mut self.term, bytes);
    }
    pub fn text(&self) -> String {
        let offset = self.term.grid().display_offset() as i32;
        self.term.bounds_to_string(
            Point::new(Line(-offset), Column(0)),
            Point::new(Line(self.rows as i32 - 1 - offset), Column(self.cols - 1)),
        )
    }
    /// Read-only bounded projection of the current ANSI grid for a private canvas card.
    /// Input, scrollback, selection and IME state are untouched.
    pub fn snapshot_svg(&self) -> String {
        let cols = self.cols.min(128);
        let rows = self.rows.min(56);
        let (width, height) = (cols * 8, rows * 18);
        let mut svg=format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\"><rect width=\"100%\" height=\"100%\" fill=\"#181c22\"/>");
        let offset = self.term.grid().display_offset() as i32;
        let rendered = self.term.renderable_content();
        let hex = |color: Color32| format!("#{:02x}{:02x}{:02x}", color.r(), color.g(), color.b());
        for cell in rendered.display_iter {
            let row = cell.point.line.0 + offset;
            if row >= rows as i32 {
                break;
            }
            if row < 0 || cell.point.column.0 >= cols {
                continue;
            }
            let (x, y) = (cell.point.column.0 * 8, row as usize * 18);
            let bg = ansi_color(cell.bg, false);
            if bg != Color32::from_rgb(24, 28, 34) {
                svg.push_str(&format!(
                    "<rect x=\"{x}\" y=\"{y}\" width=\"8\" height=\"18\" fill=\"{}\"/>",
                    hex(bg)
                ));
            }
            if cell.c != ' ' && !cell.c.is_control() {
                let text = cell
                    .c
                    .to_string()
                    .replace('&', "&amp;")
                    .replace('<', "&lt;")
                    .replace('>', "&gt;");
                svg.push_str(&format!("<text x=\"{x}\" y=\"{}\" font-family=\"monospace\" font-size=\"13\" fill=\"{}\">{text}</text>",y+13,hex(ansi_color(cell.fg,true))));
            }
        }
        if offset == 0 && self.term.mode().contains(TermMode::SHOW_CURSOR) {
            let p = self.term.grid().cursor.point;
            if p.line.0 >= 0 && (p.line.0 as usize) < rows && p.column.0 < cols {
                svg.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"8\" height=\"18\" fill=\"none\" stroke=\"white\"/>",p.column.0*8,p.line.0*18));
            }
        }
        svg.push_str("</svg>");
        svg
    }
    pub fn show(&mut self, ui: &mut egui::Ui, active: bool) -> String {
        let mut input = String::new();
        ui.horizontal(|ui| {
            ui.small("개인 PTY · 터미널을 클릭한 뒤 입력");
            if ui.button("화면 텍스트 복사").clicked() {
                ui.ctx().copy_text(self.text());
            }
            if ui
                .add_enabled(
                    self.term.selection.is_some(),
                    egui::Button::new("선택 복사"),
                )
                .clicked()
            {
                if let Some(text) = self.term.selection_to_string() {
                    ui.ctx().copy_text(text);
                }
            }
            if ui.button("이전 출력").clicked() {
                self.term.scroll_display(Scroll::Delta(self.rows as i32));
            }
            if ui.button("최신 출력").clicked() {
                self.term.scroll_display(Scroll::Bottom);
            }
        });
        egui::ScrollArea::both().max_height(450.).show(ui, |ui| {
            let cell_size = vec2(8.0, 18.0);
            let (rect, response) = ui.allocate_exact_size(
                vec2(
                    self.cols as f32 * cell_size.x,
                    self.rows as f32 * cell_size.y,
                ),
                Sense::click_and_drag(),
            );
            ui.painter()
                .rect_filled(rect, 4.0, Color32::from_rgb(24, 28, 34));
            if response.clicked() {
                response.request_focus();
                self.term.selection = None;
            }
            if response.hovered() && self.rows as f32 * cell_size.y <= 450. {
                let wheel = ui.input(|i| i.smooth_scroll_delta.y);
                if wheel.abs() > 1. {
                    self.term
                        .scroll_display(Scroll::Delta((wheel / 18.).round() as i32));
                }
            }
            let offset = self.term.grid().display_offset() as i32;
            if let Some(pos) = response.interact_pointer_pos() {
                let local = pos - rect.min;
                let point = Point::new(
                    Line(
                        (local.y / cell_size.y)
                            .floor()
                            .clamp(0., self.rows as f32 - 1.) as i32
                            - offset,
                    ),
                    Column(
                        (local.x / cell_size.x)
                            .floor()
                            .clamp(0., self.cols as f32 - 1.) as usize,
                    ),
                );
                if response.drag_started() {
                    self.term.selection =
                        Some(Selection::new(SelectionType::Simple, point, Side::Left));
                }
                if response.dragged() {
                    if let Some(selection) = &mut self.term.selection {
                        selection.update(point, Side::Right);
                    }
                }
            }
            let rendered = self.term.renderable_content();
            for cell in rendered.display_iter {
                let row = cell.point.line.0 + offset;
                if row < 0 || row >= self.rows as i32 {
                    continue;
                }
                let pos = rect.min
                    + vec2(
                        cell.point.column.0 as f32 * cell_size.x,
                        row as f32 * cell_size.y,
                    );
                let bg = ansi_color(cell.bg, false);
                if bg != Color32::from_rgb(24, 28, 34) {
                    ui.painter()
                        .rect_filled(Rect::from_min_size(pos, cell_size), 0.0, bg);
                }
                if rendered
                    .selection
                    .is_some_and(|selection| selection.contains(cell.point))
                {
                    ui.painter().rect_filled(
                        Rect::from_min_size(pos, cell_size),
                        0.,
                        Color32::from_rgb(50, 75, 110),
                    );
                }
                if cell.c != ' ' {
                    ui.painter().text(
                        pos,
                        egui::Align2::LEFT_TOP,
                        cell.c,
                        FontId::monospace(13.0),
                        ansi_color(cell.fg, true),
                    );
                }
            }
            if active
                && response.has_focus()
                && self.term.mode().contains(TermMode::SHOW_CURSOR)
                && offset == 0
            {
                let point = self.term.grid().cursor.point;
                let min = rect.min
                    + vec2(
                        point.column.0 as f32 * cell_size.x,
                        point.line.0 as f32 * cell_size.y,
                    );
                ui.painter().rect_stroke(
                    Rect::from_min_size(min, cell_size),
                    0.,
                    egui::Stroke::new(1., Color32::WHITE),
                    egui::StrokeKind::Inside,
                );
                let to_global = ui
                    .ctx()
                    .layer_transform_to_global(ui.layer_id())
                    .unwrap_or_default();
                ui.ctx().output_mut(|output| {
                    output.ime = Some(egui::output::IMEOutput {
                        rect: to_global * rect,
                        cursor_rect: to_global * Rect::from_min_size(min, cell_size),
                    })
                });
                if !self.preedit.is_empty() {
                    ui.painter().rect_filled(
                        Rect::from_min_size(
                            min,
                            vec2(self.preedit.chars().count() as f32 * 16., cell_size.y),
                        ),
                        0.,
                        Color32::from_rgb(50, 75, 110),
                    );
                    ui.painter().text(
                        min,
                        egui::Align2::LEFT_TOP,
                        &self.preedit,
                        FontId::monospace(13.),
                        Color32::WHITE,
                    );
                }
            }
            if active && response.has_focus() {
                for event in ui.input(|i| i.events.clone()) {
                    match event {
                        egui::Event::Ime(egui::ImeEvent::Preedit(value)) => self.preedit = value,
                        egui::Event::Ime(egui::ImeEvent::Commit(value)) => {
                            input.push_str(&value);
                            self.preedit.clear();
                        }
                        egui::Event::Ime(egui::ImeEvent::Disabled) => self.preedit.clear(),
                        egui::Event::Copy => {
                            if let Some(text) = self.term.selection_to_string() {
                                ui.ctx().copy_text(text);
                            }
                        }
                        egui::Event::Text(text) => input.push_str(&text),
                        egui::Event::Paste(text) => {
                            if self.term.mode().contains(TermMode::BRACKETED_PASTE) {
                                input.push_str("\x1b[200~");
                                input.push_str(&text.replace('\x1b', ""));
                                input.push_str("\x1b[201~");
                            } else {
                                input.push_str(&text);
                            }
                        }
                        egui::Event::Key {
                            key,
                            pressed: true,
                            modifiers,
                            ..
                        } => {
                            if modifiers.ctrl && !modifiers.shift {
                                let name = key.name().as_bytes();
                                if name.len() == 1 && name[0].is_ascii_alphabetic() {
                                    input.push((name[0].to_ascii_uppercase() - b'A' + 1) as char);
                                    continue;
                                }
                            }
                            let text = match key {
                                Key::Enter => "\r",
                                Key::Tab => "\t",
                                Key::Backspace => "\u{7f}",
                                Key::Escape => "\u{1b}",
                                Key::ArrowUp => "\u{1b}[A",
                                Key::ArrowDown => "\u{1b}[B",
                                Key::ArrowRight => "\u{1b}[C",
                                Key::ArrowLeft => "\u{1b}[D",
                                Key::Home => "\u{1b}[H",
                                Key::End => "\u{1b}[F",
                                Key::Delete => "\u{1b}[3~",
                                Key::Insert => "\x1b[2~",
                                Key::PageUp => "\x1b[5~",
                                Key::PageDown => "\x1b[6~",
                                Key::F1 => "\x1bOP",
                                Key::F2 => "\x1bOQ",
                                Key::F3 => "\x1bOR",
                                Key::F4 => "\x1bOS",
                                Key::F5 => "\x1b[15~",
                                Key::F6 => "\x1b[17~",
                                Key::F7 => "\x1b[18~",
                                Key::F8 => "\x1b[19~",
                                Key::F9 => "\x1b[20~",
                                Key::F10 => "\x1b[21~",
                                Key::F11 => "\x1b[23~",
                                Key::F12 => "\x1b[24~",
                                Key::C if modifiers.ctrl => "\u{3}",
                                Key::D if modifiers.ctrl => "\u{4}",
                                Key::L if modifiers.ctrl => "\u{c}",
                                _ => "",
                            };
                            input.push_str(text);
                        }
                        _ => {}
                    }
                }
            }
        });
        input
    }
}
fn ansi_color(color: Color, foreground: bool) -> Color32 {
    const COLORS: [[u8; 3]; 16] = [
        [24, 28, 34],
        [205, 76, 76],
        [109, 183, 104],
        [205, 174, 85],
        [86, 139, 209],
        [168, 115, 198],
        [83, 174, 184],
        [213, 219, 228],
        [92, 101, 115],
        [242, 113, 113],
        [144, 214, 134],
        [239, 210, 126],
        [135, 180, 237],
        [207, 161, 235],
        [124, 211, 218],
        [248, 250, 252],
    ];
    match color {
        Color::Spec(rgb) => Color32::from_rgb(rgb.r, rgb.g, rgb.b),
        Color::Indexed(i) => {
            let rgb = if i < 16 {
                COLORS[i as usize]
            } else if i < 232 {
                let n = i - 16;
                let component = |v| if v == 0 { 0 } else { 55 + 40 * v };
                [component(n / 36), component(n / 6 % 6), component(n % 6)]
            } else {
                [8 + 10 * (i - 232); 3]
            };
            Color32::from_rgb(rgb[0], rgb[1], rgb[2])
        }
        Color::Named(n) => {
            let i = n as usize;
            let rgb = if i < 16 {
                COLORS[i]
            } else if foreground {
                COLORS[7]
            } else {
                COLORS[0]
            };
            Color32::from_rgb(rgb[0], rgb[1], rgb[2])
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_ansi_snapshot_is_bounded_escaped_and_does_not_change_grid() {
        let mut terminal = TerminalView::default();
        terminal.resize(500, 500);
        terminal.feed(b"\x1b[31m<red>&\x1b[0m");
        let before = terminal.text();
        let svg = terminal.snapshot_svg();
        assert!(svg.contains("width=\"1024\" height=\"1008\""));
        assert!(svg.contains("#cd4c4c"));
        assert!(svg.contains("&lt;"));
        assert!(svg.contains("&gt;"));
        assert!(svg.contains("&amp;"));
        assert!(svg.len() < 1024 * 1024);
        assert_eq!(terminal.text(), before);
        assert_eq!(terminal.dimensions(), (500, 500));
    }
    #[test]
    fn ansi_interprets_clear_and_cursor_without_spawning_pty() {
        let mut t = TerminalView::default();
        t.feed(b"hello\rworld\x1b[2J\x1b[HANSI \x1b[31mred\x1b[0m");
        assert!(t.text().starts_with("ANSI red"));
        assert!(!t.text().contains("world"));
    }
}
