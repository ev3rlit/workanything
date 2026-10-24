//! Bounded, ordered private input. A sent batch is never retried after ambiguity.
#[derive(Default)]
pub struct TerminalInput {
    route: String,
    queued: String,
}
impl TerminalInput {
    pub fn bind(&mut self, route: &str) {
        if self.route != route {
            self.clear();
            self.route = route.into();
        }
    }
    pub fn clear(&mut self) {
        self.queued.clear();
    }
    pub fn push(&mut self, text: &str) -> Result<(), &'static str> {
        if self.queued.len().saturating_add(text.len()) > 64 * 1024 {
            return Err(
                "터미널 입력 대기 한도(64KiB)에 도달했습니다. 이번 입력은 보내지 않았습니다.",
            );
        }
        self.queued.push_str(text);
        Ok(())
    }
    pub fn next(&mut self) -> Option<String> {
        if self.queued.is_empty() {
            return None;
        }
        let mut end = self.queued.len().min(16 * 1024);
        while !self.queued.is_char_boundary(end) {
            end -= 1;
        }
        Some(self.queued.drain(..end).collect())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pending_frames_are_preserved_in_order_and_utf8_batches_respect_server_limit() {
        let mut input = TerminalInput::default();
        input.bind("device/terminal");
        input.push("printf '").unwrap();
        let first = input.next().unwrap();
        for text in ["한국어", "🙂".repeat(4096).as_str(), "\\n'\r"] {
            input.push(text).unwrap();
        }
        let mut sent = first;
        while let Some(batch) = input.next() {
            assert!(batch.len() <= 16384);
            sent.push_str(&batch);
        }
        assert_eq!(sent, format!("printf '한국어{}\\n'\r", "🙂".repeat(4096)));
        input.push("old session input").unwrap();
        input.bind("other/terminal");
        assert!(input.next().is_none());
        input.push("discard on failure").unwrap();
        input.clear();
        assert!(input.next().is_none());
    }
    #[test]
    fn overflow_rejects_the_whole_new_input() {
        let mut input = TerminalInput::default();
        input.push("retained").unwrap();
        assert!(input.push(&"x".repeat(65536)).is_err());
        assert_eq!(input.next().as_deref(), Some("retained"));
    }
}
