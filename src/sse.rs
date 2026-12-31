//! Incremental Chat Completions event decoding. Transport chunks can split
//! a UTF-8 scalar, an SSE line, a function argument or several events.
use crate::Result;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct Events {
    line: Vec<u8>,
    data: String,
    cr: bool,
}

impl Events {
    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<String>> {
        let mut events = Vec::new();
        for &b in bytes {
            if self.cr && b == b'\n' {
                self.cr = false;
                continue;
            }
            self.cr = b == b'\r';
            if !matches!(b, b'\r' | b'\n') {
                self.line.push(b);
                continue;
            }
            let line = std::str::from_utf8(&self.line)
                .map_err(|_| "invalid UTF-8 in event stream")?
                .trim_start_matches('\u{feff}');
            if line.is_empty() && !self.data.is_empty() {
                events.push(std::mem::take(&mut self.data));
            } else if let Some(data) = line.strip_prefix("data:") {
                if !self.data.is_empty() {
                    self.data.push('\n');
                }
                self.data.push_str(data.strip_prefix(' ').unwrap_or(data));
            }
            self.line.clear();
        }
        Ok(events)
    }
}

#[derive(Default)]
pub struct Stream {
    content: String,
    reasoning: String,
    calls: BTreeMap<u64, Value>,
    usage: Value,
    finish: Option<String>,
}

// OpenAI-compatible gateways sometimes send input accounting up front
// and completion accounting in a later, separate usage-only event. These
// are partial snapshots, never increments. Nulls carry no new information.
fn merge_usage(current: &mut Value, update: &Value) {
    if let Some(fields) = update.as_object() {
        if !current.is_object() {
            *current = json!({});
        }
        for (key, value) in fields {
            if !value.is_null() {
                merge_usage(&mut current[key], value);
            }
        }
    } else if !update.is_null() {
        *current = update.clone();
    }
}

impl Stream {
    /// A usage-only event may follow the final choice. Never execute a
    /// partially received tool call, even if its arguments happen to parse.
    pub fn append(&mut self, event: &Value) -> Result<()> {
        if event["usage"].is_object() {
            merge_usage(&mut self.usage, &event["usage"]);
        }
        let choice = &event["choices"][0];
        if choice.is_null() {
            return Ok(());
        }
        if self.finish.is_some() {
            return Err("unexpected data after the final choice".into());
        }
        let delta = &choice["delta"];
        if delta["role"]
            .as_str()
            .is_some_and(|role| role != "assistant")
        {
            return Err("unexpected role in event stream".into());
        }
        self.content
            .push_str(delta["content"].as_str().unwrap_or_default());
        self.reasoning
            .push_str(delta["reasoning_content"].as_str().unwrap_or_default());
        if !delta["tool_calls"].is_null() {
            for part in delta["tool_calls"]
                .as_array()
                .ok_or("invalid tool_calls in stream")?
            {
                let index = part["index"]
                    .as_u64()
                    .filter(|i| *i < 128)
                    .ok_or("invalid streamed tool call index")?;
                let call = self.calls.entry(index).or_insert_with(
                    || json!({"id":"","type":"function","function":{"name":"","arguments":""}}),
                );
                if part["type"].as_str().is_some_and(|s| s != "function") {
                    return Err("unsupported streamed tool type".into());
                }
                if let Some(id) = part["id"].as_str().filter(|s| !s.is_empty()) {
                    if call["id"] != "" && call["id"] != id {
                        return Err("conflicting streamed tool call IDs".into());
                    }
                    call["id"] = json!(id);
                }
                for key in ["name", "arguments"] {
                    if let Some(fragment) = part["function"][key].as_str()
                        && let Value::String(buf) = &mut call["function"][key]
                    {
                        buf.push_str(fragment);
                    }
                }
            }
        }
        self.finish = choice["finish_reason"].as_str().map(String::from);
        Ok(())
    }

    pub fn finish(self, done: bool) -> Result<Value> {
        if self.finish.is_none() && (!done || !self.calls.is_empty()) {
            return Err("model stream ended early, no retry was sent".into());
        }
        if self.finish.as_deref() == Some("tool_calls") && self.calls.is_empty() {
            return Err("missing streamed tool calls".into());
        }
        let mut message = json!({"role":"assistant", "content":null});
        if !self.content.is_empty() {
            message["content"] = Value::String(self.content);
        }
        if !self.reasoning.is_empty() {
            message["reasoning_content"] = Value::String(self.reasoning);
        }
        if !self.calls.is_empty() {
            if self.calls.keys().copied().ne(0..self.calls.len() as u64) {
                return Err("missing streamed tool call index".into());
            }
            message["tool_calls"] = Value::Array(self.calls.into_values().collect());
        }
        Ok(json!({"choices":[{"message":message,"finish_reason":self.finish}],"usage":self.usage}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn framing_survives_one_byte_at_a_time() {
        let mut decoder = Events::default();
        let mut events = Vec::new();
        for b in "\u{feff}: ping\r\nevent: message\r\ndata: a 🐦\r\ndata:b\r\n\r\ndata: c\n\ndata: [DONE]\r\r".as_bytes() {
            events.extend(decoder.push(&[*b]).unwrap());
        }
        assert_eq!(events, ["a 🐦\nb", "c", "[DONE]"]);
    }

    #[test]
    fn unfinished_calls_cannot_run() {
        let mut stream = Stream::default();
        stream
            .append(
                &json!({"choices":[{"delta":{"tool_calls":[{"index":0, "id":"first",
            "function":{"name":"foo","arguments":"{}"}}]}}]}),
            )
            .unwrap();
        assert!(stream.finish(true).is_err());
        assert!(Stream::default().finish(false).is_err());
    }

    #[test]
    fn streaming_usage_preserves_partial_counters_without_double_counting() {
        let mut stream = Stream::default();
        for event in [
            json!({"choices":[{"delta":{"content":"ok"}}],"usage":{"prompt_tokens":1536,
                "prompt_tokens_details":{"cached_tokens":1280},"completion_tokens":1}}),
            json!({"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"completion_tokens":2}}),
            json!({"choices":[],"usage":{"prompt_tokens":null,"prompt_tokens_details":{
                "cached_tokens":null,"audio_tokens":0},"completion_tokens":2}}),
            json!({"choices":[],"usage":{}}),
        ] {
            stream.append(&event).unwrap();
        }
        let result = stream.finish(true).unwrap();
        let usage = &result["usage"];
        assert_eq!(usage["prompt_tokens"], 1536);
        assert_eq!(usage["prompt_tokens_details"]["cached_tokens"], 1280);
        assert_eq!(usage["prompt_tokens_details"]["audio_tokens"], 0);
        assert_eq!(usage["completion_tokens"], 2);
    }

    #[test]
    fn latest_explicit_counter_wins_including_zero() {
        let mut state = json!({"prompt_tokens_details":{"cached_tokens":128}});
        merge_usage(
            &mut state,
            &json!({"prompt_tokens_details":{"cached_tokens":0}}),
        );
        assert_eq!(state["prompt_tokens_details"]["cached_tokens"], 0);
    }
}
