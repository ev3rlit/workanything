use egui::{text::CCursor, Id, TextEdit};
use std::collections::HashMap;
use wa_client::DocumentSession;

fn javascript_syntax(typescript: bool) -> egui_code_editor::Syntax {
    let mut syntax = egui_code_editor::Syntax::simple("//")
        .with_case_sensitive(true)
        .with_comment_multiline(["/*", "*/"])
        .with_keywords([
            "async",
            "await",
            "break",
            "case",
            "catch",
            "class",
            "const",
            "continue",
            "debugger",
            "default",
            "delete",
            "do",
            "else",
            "export",
            "extends",
            "finally",
            "for",
            "from",
            "function",
            "get",
            "if",
            "import",
            "in",
            "instanceof",
            "let",
            "new",
            "of",
            "return",
            "set",
            "static",
            "super",
            "switch",
            "this",
            "throw",
            "try",
            "typeof",
            "var",
            "void",
            "while",
            "with",
            "yield",
        ])
        .with_special(["true", "false", "null", "undefined", "NaN", "Infinity"]);
    syntax.language = if typescript {
        "typescript"
    } else {
        "javascript"
    };
    if typescript {
        syntax.keywords.extend([
            "abstract",
            "as",
            "asserts",
            "declare",
            "enum",
            "implements",
            "infer",
            "interface",
            "is",
            "keyof",
            "namespace",
            "override",
            "private",
            "protected",
            "public",
            "readonly",
            "satisfies",
            "type",
            "unique",
        ]);
        syntax.types.extend([
            "any", "bigint", "boolean", "never", "number", "object", "string", "symbol", "unknown",
            "void",
        ]);
    }
    syntax
}
fn basic_syntax() -> egui_code_editor::Syntax {
    let mut syntax = egui_code_editor::Syntax::simple("\0");
    syntax.language = "plain";
    syntax
}

#[derive(Default)]
struct Buffer {
    value: String,
    widget: Option<Id>,
    selection: Option<(u32, u32)>,
    composition_selection: Option<(usize, usize)>,
}
#[derive(Default)]
pub struct Editors {
    buffers: HashMap<String, Buffer>,
}
#[derive(Clone, Copy, Default)]
pub struct ImeFrame {
    pub composing: bool,
    pub commit: bool,
    pub cancel: bool,
    /// A new preedit may follow a commit/cancel in the same OS event batch.
    pub ongoing: bool,
}
pub fn ime_frame(previous: bool, events: &[egui::Event]) -> ImeFrame {
    let mut frame = ImeFrame {
        composing: previous,
        ongoing: previous,
        ..Default::default()
    };
    let mut preedit_after_commit = previous;
    for event in events {
        match event {
            egui::Event::Ime(egui::ImeEvent::Preedit(text)) if text != "\n" && text != "\r" => {
                frame.ongoing = !text.is_empty();
                frame.composing |= frame.ongoing;
                preedit_after_commit |= frame.ongoing;
                frame.cancel = !frame.ongoing && (!frame.commit || preedit_after_commit);
            }
            egui::Event::Ime(egui::ImeEvent::Commit(text)) if text != "\n" && text != "\r" => {
                frame.commit |= !text.is_empty();
                frame.composing |= !text.is_empty();
                frame.ongoing = false;
                frame.cancel = text.is_empty();
                if !text.is_empty() {
                    preedit_after_commit = false;
                }
            }
            egui::Event::Ime(egui::ImeEvent::Disabled) => {
                frame.cancel = frame.ongoing || (!frame.commit && frame.composing);
                frame.ongoing = false;
            }
            _ => {}
        }
    }
    trace_ime(previous, events, frame);
    frame
}

fn trace_ime(previous: bool, events: &[egui::Event], frame: ImeFrame) {
    use std::sync::{
        atomic::{AtomicU64, Ordering},
        OnceLock,
    };
    static PATH: OnceLock<Option<std::path::PathBuf>> = OnceLock::new();
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let Some(path) = PATH.get_or_init(|| std::env::var_os("WA_IME_TRACE").map(Into::into)) else {
        return;
    };
    let events: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            egui::Event::Ime(egui::ImeEvent::Enabled) => {
                Some(serde_json::json!({"type":"enabled"}))
            }
            egui::Event::Ime(egui::ImeEvent::Disabled) => {
                Some(serde_json::json!({"type":"disabled"}))
            }
            egui::Event::Ime(egui::ImeEvent::Preedit(value)) => Some(
                serde_json::json!({"type":"preedit","utf16Length":value.encode_utf16().count()}),
            ),
            egui::Event::Ime(egui::ImeEvent::Commit(value)) => Some(
                serde_json::json!({"type":"commit","utf16Length":value.encode_utf16().count()}),
            ),
            _ => None,
        })
        .collect();
    if events.is_empty() || std::fs::metadata(path).is_ok_and(|m| m.len() > 4 * 1024 * 1024) {
        return;
    }
    let mut options = std::fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    if let Ok(mut file) = options.open(path) {
        use std::io::Write;
        let _ = writeln!(
            file,
            "{}",
            serde_json::json!({"sequence":SEQUENCE.fetch_add(1,Ordering::Relaxed),"previous":previous,"events":events,"composing":frame.composing,"ongoing":frame.ongoing,"commit":frame.commit,"cancel":frame.cancel})
        );
    }
}

/// Keep IME-confirmed text separate from the widget's temporary preedit. The
/// replacement range is from egui's real character selection, not UTF-16 bytes.
fn committed_ime_text(
    source: &str,
    selection: &mut Option<(usize, usize)>,
    mut cursor: (usize, usize),
    events: &[egui::Event],
) -> String {
    let mut confirmed = source.to_owned();
    for event in events {
        match event {
            egui::Event::Ime(egui::ImeEvent::Preedit(text))
                if !text.is_empty() && text != "\n" && text != "\r" =>
            {
                selection.get_or_insert(cursor);
            }
            egui::Event::Ime(egui::ImeEvent::Commit(text))
                if !text.is_empty() && text != "\n" && text != "\r" =>
            {
                let (a, b) = selection.unwrap_or(cursor);
                let start = a.min(b).min(confirmed.chars().count());
                let end = a.max(b).min(confirmed.chars().count());
                confirmed = confirmed.chars().take(start).collect::<String>()
                    + text
                    + &confirmed.chars().skip(end).collect::<String>();
                cursor = (start + text.chars().count(), start + text.chars().count());
                *selection = Some(cursor);
            }
            _ => {}
        }
    }
    confirmed
}
impl Editors {
    pub fn request_focus(&self, ctx: &egui::Context, id: &str) {
        if let Some(widget) = self.buffers.get(id).and_then(|b| b.widget) {
            ctx.memory_mut(|m| m.request_focus(widget));
        }
    }
    pub fn focused_id(&self, ctx: &egui::Context) -> Option<String> {
        let focused = ctx.memory(|m| m.focused());
        self.buffers
            .iter()
            .find(|(_, buffer)| buffer.widget.is_some() && buffer.widget == focused)
            .map(|(id, _)| id.clone())
    }
    pub fn focused(&self, ctx: &egui::Context) -> bool {
        let focused = ctx.memory(|m| m.focused());
        self.buffers
            .values()
            .any(|b| b.widget.is_some() && b.widget == focused)
    }
    pub fn show(
        &mut self,
        ui: &mut egui::Ui,
        session: &mut DocumentSession,
        object: &wa_core::Object,
        ime: ImeFrame,
    ) -> Result<(), String> {
        let ime = if self
            .buffers
            .get(&object.id)
            .and_then(|buffer| buffer.widget)
            .is_some_and(|widget| ui.memory(|m| m.focused()) == Some(widget))
        {
            ime
        } else {
            ImeFrame::default()
        };
        let ImeFrame {
            composing,
            commit,
            cancel,
            ongoing,
        } = ime;
        let id = object.id.as_str();
        let source = object.text.as_str();
        let code = matches!(
            object.kind.as_str(),
            "code"
                | "mermaid"
                | "openapi"
                | "json"
                | "jsonschema"
                | "database"
                | "script"
                | "shader"
        );
        let buffer = self.buffers.entry(id.into()).or_insert_with(|| Buffer {
            value: source.into(),
            ..Default::default()
        });
        if !composing && buffer.value != source {
            if let Some(widget) = buffer.widget {
                if let Some(mut state) = egui::text_edit::TextEditState::load(ui.ctx(), widget) {
                    if let Some(mut range) = state.cursor.char_range() {
                        if let Some((anchor, head)) = session.local_text_selection(id) {
                            range.secondary.index = char_index(source, anchor);
                            range.primary.index = char_index(source, head);
                        } else {
                            range.primary.index =
                                rebase(&buffer.value, source, range.primary.index);
                            range.secondary.index =
                                rebase(&buffer.value, source, range.secondary.index);
                        }
                        state.cursor.set_char_range(Some(range));
                        state.store(ui.ctx(), widget);
                    }
                }
            }
            buffer.value = source.into();
        }
        let focused = buffer
            .widget
            .is_some_and(|widget| ui.memory(|m| m.focused()) == Some(widget));
        let events = if focused {
            ui.input(|i| i.events.clone())
        } else {
            Vec::new()
        };
        let cursor = buffer
            .widget
            .and_then(|widget| egui::text_edit::TextEditState::load(ui.ctx(), widget))
            .and_then(|state| state.cursor.char_range())
            .map_or((source.chars().count(), source.chars().count()), |range| {
                (range.primary.index, range.secondary.index)
            });
        let confirmed =
            committed_ime_text(source, &mut buffer.composition_selection, cursor, &events);
        let output = if code {
            let syntax = match object.data["codeReference"]["language"]
                .as_str()
                .filter(|value| !value.is_empty())
                .or_else(|| object.data["language"].as_str())
                .unwrap_or(if object.kind == "database" {
                    "sql"
                } else {
                    "plain"
                }) {
                "rust" => egui_code_editor::Syntax::rust(),
                "python" => egui_code_editor::Syntax::python(),
                "sql" => egui_code_editor::Syntax::sql(),
                "lua" => egui_code_editor::Syntax::lua(),
                "bash" | "sh" | "shell" => egui_code_editor::Syntax::shell(),
                "asm" => egui_code_editor::Syntax::asm(),
                "javascript" | "js" | "jsx" => javascript_syntax(false),
                "typescript" | "ts" | "tsx" => javascript_syntax(true),
                _ => basic_syntax(),
            };
            egui_code_editor::CodeEditor::default()
                .id_source(format!("{id}-source"))
                .with_rows(12)
                .with_numlines_shift(
                    object.data["codeReference"]["startLine"]
                        .as_u64()
                        .unwrap_or(1)
                        .clamp(1, 1_000_000) as isize
                        - 1,
                )
                .with_fontsize(13.0)
                .with_syntax(syntax)
                .with_theme(if ui.visuals().dark_mode {
                    egui_code_editor::ColorTheme::GITHUB_DARK
                } else {
                    egui_code_editor::ColorTheme::GITHUB_LIGHT
                })
                .show(ui, &mut buffer.value)
        } else {
            TextEdit::multiline(&mut buffer.value)
                .id_salt((id, "source"))
                .desired_rows(10)
                .desired_width(f32::INFINITY)
                .show(ui)
        };
        buffer.widget = Some(output.response.id);
        let ordinary_input = !composing
            && events.iter().any(|event| {
                matches!(
                    event,
                    egui::Event::Text(_) | egui::Event::Paste(_) | egui::Event::Cut
                )
            });
        if cancel && !ordinary_input {
            buffer.value = confirmed.clone();
            let mut state = output.state.clone();
            if let Some(mut range) = state.cursor.char_range() {
                let max = buffer.value.chars().count();
                range.primary.index = range.primary.index.min(max);
                range.secondary.index = range.secondary.index.min(max);
                state.cursor.set_char_range(Some(range));
            }
            state.store(ui.ctx(), output.response.id);
        }
        let accepted = if ongoing { &confirmed } else { &buffer.value };
        if session.editable()
            && (!composing || commit)
            && (output.response.changed() || commit)
            && accepted != source
        {
            session.edit_text(id, accepted).map_err(|e| e.to_string())?;
        }
        if !ongoing {
            buffer.composition_selection = None;
        }
        if output.response.has_focus() && !ongoing {
            if let Some(range) = output.cursor_range {
                let utf16 = |n: usize| {
                    buffer
                        .value
                        .chars()
                        .take(n)
                        .map(|c| c.len_utf16() as u32)
                        .sum()
                };
                let selection = (utf16(range.secondary.index), utf16(range.primary.index));
                if buffer.selection != Some(selection) {
                    session
                        .text_selection(id, selection.0, selection.1)
                        .map_err(|e| e.to_string())?;
                    buffer.selection = Some(selection);
                }
            }
        } else if output.response.lost_focus() {
            session.clear_text_selection();
            buffer.selection = None;
        }
        for peer in session.remote_text_selections(id) {
            let offset = char_index(&buffer.value, peer.head);
            let caret = output
                .galley
                .pos_from_cursor(CCursor::new(offset))
                .translate(output.galley_pos.to_vec2());
            let color = crate::content::color(&peer.color);
            let painter = ui.painter().with_clip_rect(output.response.rect);
            painter.line_segment(
                [caret.left_top(), caret.left_bottom()],
                egui::Stroke::new(2.0, color),
            );
            painter.text(
                caret.left_top(),
                egui::Align2::LEFT_BOTTOM,
                &peer.name,
                egui::FontId::proportional(10.0),
                color,
            );
            if peer.anchor != peer.head {
                let start = char_index(&buffer.value, peer.anchor.min(peer.head));
                let end = char_index(&buffer.value, peer.anchor.max(peer.head));
                // Draw one cell at a time to preserve multi-line and wrapped selections.
                for index in start..end.min(start + 20000) {
                    let a = output.galley.pos_from_cursor(CCursor::new(index));
                    let b = output.galley.pos_from_cursor(CCursor::new(index + 1));
                    let width = if (a.min.y - b.min.y).abs() < 1.0 {
                        (b.min.x - a.min.x).max(2.0)
                    } else {
                        6.0
                    };
                    let rect = egui::Rect::from_min_size(a.min, egui::vec2(width, a.height()))
                        .translate(output.galley_pos.to_vec2());
                    painter.rect_filled(rect, 0.0, color.gamma_multiply(0.15));
                }
            }
        }
        Ok(())
    }
}
fn char_index(text: &str, utf16: u32) -> usize {
    let mut consumed = 0;
    for (index, ch) in text.chars().enumerate() {
        if consumed >= utf16 {
            return index;
        }
        consumed += ch.len_utf16() as u32;
    }
    text.chars().count()
}
fn rebase(old: &str, new: &str, index: usize) -> usize {
    let a: Vec<_> = old.chars().collect();
    let b: Vec<_> = new.chars().collect();
    let prefix = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let suffix = a[prefix..]
        .iter()
        .rev()
        .zip(b[prefix..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    if index < prefix {
        index
    } else if index >= a.len() - suffix {
        (index as isize + b.len() as isize - a.len() as isize).max(0) as usize
    } else {
        b.len() - suffix
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_egui_selection_matches_confirmed_text_across_mixed_ime_batches() {
        use egui::{Event::Ime, ImeEvent::*};
        let ctx = egui::Context::default();
        let id = Id::new("ime-fixture");
        let mut value = "a🙂b".to_owned();
        let paint = |events: Vec<egui::Event>, value: &mut String| {
            let _ = ctx.run(
                egui::RawInput {
                    screen_rect: Some(egui::Rect::from_min_size(
                        egui::Pos2::ZERO,
                        egui::vec2(400., 200.),
                    )),
                    events,
                    ..Default::default()
                },
                |ctx| {
                    egui::CentralPanel::default().show(ctx, |ui| {
                        TextEdit::multiline(value).id(id).show(ui);
                    });
                },
            );
        };
        paint(vec![], &mut value);
        ctx.memory_mut(|m| m.request_focus(id));
        paint(vec![], &mut value);
        let mut state = egui::text_edit::TextEditState::load(&ctx, id).unwrap();
        state
            .cursor
            .set_char_range(Some(egui::text::CCursorRange::two(
                CCursor::new(1),
                CCursor::new(2),
            )));
        state.store(&ctx, id);
        let mut source = "a🙂b".to_owned();
        let mut selection = None;
        let mut previous = false;
        for (events, expected_display, expected_confirmed, ongoing) in [
            (
                vec![
                    Ime(Enabled),
                    Ime(Preedit(String::new())),
                    Ime(Preedit("ㅎ".into())),
                ],
                "aㅎb",
                "a🙂b",
                true,
            ),
            (
                vec![Ime(Commit("한".into())), Ime(Preedit("ㄱ".into()))],
                "a한ㄱb",
                "a한b",
                true,
            ),
            (
                vec![Ime(Commit("글".into())), Ime(Disabled)],
                "a한글b",
                "a한글b",
                false,
            ),
        ] {
            let range = egui::text_edit::TextEditState::load(&ctx, id)
                .unwrap()
                .cursor
                .char_range()
                .unwrap();
            let frame = ime_frame(previous, &events);
            let confirmed = committed_ime_text(
                &source,
                &mut selection,
                (range.primary.index, range.secondary.index),
                &events,
            );
            paint(events, &mut value);
            assert_eq!(value, expected_display);
            assert_eq!(confirmed, expected_confirmed);
            assert_eq!(frame.ongoing, ongoing);
            source = confirmed;
            previous = ongoing;
        }
    }
    #[test]
    fn javascript_and_typescript_rules_preserve_unicode_without_rust_defaults() {
        use egui_code_editor::{Token, TokenType};
        let source = "function 한글(값) { const impl = `안녕 ${값}`; /* 의견 */ return impl; }";
        let tokens = Token::default().tokens(&javascript_syntax(false), source);
        assert_eq!(
            tokens.iter().map(|t| t.buffer()).collect::<String>(),
            source
        );
        assert!(tokens
            .iter()
            .any(|t| t.buffer() == "function" && t.ty() == TokenType::Keyword));
        assert!(!tokens
            .iter()
            .any(|t| t.buffer() == "impl" && t.ty() == TokenType::Keyword));
        let tokens =
            Token::default().tokens(&javascript_syntax(true), "interface User { name: string; }");
        assert!(tokens
            .iter()
            .any(|t| t.buffer() == "interface" && t.ty() == TokenType::Keyword));
        assert!(tokens
            .iter()
            .any(|t| t.buffer() == "string" && t.ty() == TokenType::Type));
        assert!(!basic_syntax().is_keyword("impl"));
    }
    #[test]
    fn cursor_rebases_unicode_splice() {
        assert_eq!(rebase("a🙂한글", "앞a🙂한글", 3), 4);
        assert_eq!(char_index("a🙂한글", 3), 2);
        assert_eq!(rebase("abcDEFghi", "abcXghi", 8), 6);
    }
    #[test]
    fn enabling_ime_is_not_preedit_and_cancel_is_never_commit() {
        let enabled = ime_frame(false, &[egui::Event::Ime(egui::ImeEvent::Enabled)]);
        assert!(!enabled.composing && !enabled.commit && !enabled.cancel);
        let preedit = ime_frame(
            false,
            &[egui::Event::Ime(egui::ImeEvent::Preedit("ㅎ".into()))],
        );
        assert!(preedit.composing && !preedit.commit);
        let cancelled = ime_frame(true, &[egui::Event::Ime(egui::ImeEvent::Disabled)]);
        assert!(cancelled.cancel && !cancelled.commit);
        let committed = ime_frame(
            true,
            &[
                egui::Event::Ime(egui::ImeEvent::Commit("한".into())),
                egui::Event::Ime(egui::ImeEvent::Disabled),
            ],
        );
        assert!(committed.commit && !committed.cancel);
    }
    #[test]
    fn ordered_ime_batches_keep_new_preedit_private_and_preserve_confirmed_prefix() {
        use egui::{Event::Ime, ImeEvent::*};
        let batch = [Ime(Preedit(String::new())), Ime(Preedit("ㅎ".into()))];
        let first = ime_frame(false, &batch);
        assert!(first.composing && first.ongoing && !first.cancel && !first.commit);
        let mut selection = None;
        assert_eq!(
            committed_ime_text("앞🙂뒤", &mut selection, (2, 2), &batch),
            "앞🙂뒤"
        );
        let batch = [Ime(Commit("한".into())), Ime(Preedit("ㄱ".into()))];
        let next = ime_frame(true, &batch);
        assert!(next.composing && next.ongoing && next.commit && !next.cancel);
        let confirmed = committed_ime_text("앞🙂뒤", &mut selection, (2, 3), &batch);
        assert_eq!(confirmed, "앞🙂한뒤");
        assert_eq!(selection, Some((3, 3)));
        let batch = [Ime(Commit(String::new())), Ime(Disabled)];
        let cancelled = ime_frame(true, &batch);
        assert!(cancelled.cancel && !cancelled.ongoing && !cancelled.commit);
        assert_eq!(
            committed_ime_text(&confirmed, &mut selection, (3, 4), &batch),
            confirmed
        );
        let batch = [
            Ime(Commit("글".into())),
            Ime(Preedit(String::new())),
            Ime(Disabled),
        ];
        let last = ime_frame(true, &batch);
        assert!(last.commit && !last.cancel && !last.ongoing);
        assert_eq!(
            committed_ime_text(&confirmed, &mut selection, (3, 4), &batch),
            "앞🙂한글뒤"
        );
        let mut selected = None;
        let batch = [
            Ime(Preedit("가".into())),
            Ime(Commit("한".into())),
            Ime(Preedit("ㄱ".into())),
            Ime(Commit("글".into())),
        ];
        assert_eq!(
            committed_ime_text("a🙂b", &mut selected, (1, 2), &batch),
            "a한글b"
        );
    }
}
