//! Filter terminal controls before interpreting text. Parser state and any
//! possible key or markup prefix survive arbitrary network chunk boundaries.
use vte::{Parser, Perform};

#[derive(Default)]
struct Plain(String);

impl Perform for Plain {
    fn execute(&mut self, c: u8) {
        if c == b'\n' || c == b'\t' {
            self.0.push(c as char);
        }
    }
    fn print(&mut self, c: char) {
        match c {
            '\u{061c}'
            | '\u{200e}'..='\u{200f}'
            | '\u{2028}'..='\u{202e}'
            | '\u{2066}'..='\u{2069}' => self.0.extend(c.escape_default()),
            c if c.is_control() => (),
            _ => self.0.push(c),
        }
    }
}

pub fn display(text: &str, key: &str) -> String {
    let mut clean = Plain::default();
    Parser::new().advance(&mut clean, text.as_bytes());
    clean.0.replace(key, "[redacted]")
}

const TAGS: [(&str, &str); 4] = [
    ("<think>", "</think>"),
    ("<thinking>", "</thinking>"),
    ("<reasoning>", "</reasoning>"),
    ("<analysis>", "</analysis>"),
];

#[derive(Default)]
pub struct Answer {
    parser: Parser,
    pending: Plain,
    closing: Option<&'static str>,
    body: bool,
    pub thought: bool,
    tail: String,
}

impl Answer {
    pub fn push(&mut self, text: &str, key: &str, end: bool) -> String {
        self.parser.advance(&mut self.pending, text.as_bytes());
        let pending = &mut self.pending.0;
        // Only interpret leading reasoning blocks. A code snippet discussing
        // a literal tag inside an answer must remain intact.
        while !self.body {
            if let Some(close) = self.closing {
                let Some(pos) = pending
                    .as_bytes()
                    .windows(close.len())
                    .position(|s| s.eq_ignore_ascii_case(close.as_bytes()))
                else {
                    // Preserve a possible split closing delimiter, never its body.
                    let keep =
                        pending.floor_char_boundary(pending.len().saturating_sub(close.len() - 1));
                    pending.drain(..keep);
                    return String::new();
                };
                pending.drain(..pos + close.len());
                self.closing = None;
            }
            let prefix = pending.trim_start();
            if prefix.is_empty() && !end {
                return String::new();
            }
            if let Some((open, close)) = TAGS.iter().find(|(open, _)| {
                prefix
                    .get(..open.len())
                    .is_some_and(|s| s.eq_ignore_ascii_case(open))
            }) {
                self.thought = true;
                self.closing = Some(close);
                pending.drain(..pending.len() - prefix.len() + open.len());
                continue;
            }
            if !end
                && TAGS.iter().any(|(tag, _)| {
                    tag.get(..prefix.len())
                        .is_some_and(|s| s.eq_ignore_ascii_case(prefix))
                })
            {
                return String::new();
            }
            if self.thought {
                pending.drain(..pending.len() - prefix.len());
            }
            self.body = true;
        }
        self.tail.push_str(pending);
        pending.clear();
        let mut safe = String::new();
        let mut rest = self.tail.as_str();
        while let Some((part, more)) = rest.split_once(key) {
            safe.push_str(part);
            safe.push_str("[redacted]");
            rest = more;
        }
        // Don't withhold a whole token to guard against an unlikely key echo.
        // Only hold an actual prefix match, usually zero bytes.
        let mut keep = 0;
        if !end {
            let start = rest.ceil_char_boundary(rest.len().saturating_sub(key.len() - 1));
            if let Some((offset, _)) = rest[start..]
                .char_indices()
                .find(|(n, _)| key.starts_with(&rest[start + n..]))
            {
                keep = rest.len() - start - offset;
            }
        }
        safe.push_str(&rest[..rest.len() - keep]);
        self.tail.drain(..self.tail.len() - keep);
        safe
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_possible_split_hides_thinking_controls_and_keys() {
        let text = "  <think>hidden 📎</think>\n<THINKING>also hidden</thinking> \nAnswer 🔎 \x1b[32msec\x1b[0mret \u{202e}.";
        for (i, _) in text.char_indices() {
            let mut out = Answer::default();
            let mut s = out.push(&text[..i], "secret", false);
            s.push_str(&out.push(&text[i..], "secret", false));
            s.push_str(&out.push("", "secret", true));
            assert!(out.thought);
            assert_eq!(s, "Answer 🔎 [redacted] \\u{202e}.");
        }
    }

    #[test]
    fn partial_or_literal_tags_and_unfinished_thoughts() {
        let render = |s: &str| {
            let mut out = Answer::default();
            let mut visible = String::new();
            for ch in s.chars() {
                visible.push_str(&out.push(&ch.to_string(), "secret", false));
            }
            visible + &out.push("", "secret", true)
        };
        assert_eq!(render("<think>unfinished"), "");
        assert_eq!(render("<analysis>x</analysis>ok"), "ok");
        assert_eq!(render("  code: <think>"), "  code: <think>");
        assert_eq!(render("<th"), "<th");
        assert_eq!(render("sec"), "sec");
        assert_eq!(render("secretsecret"), "[redacted][redacted]");
    }
}
