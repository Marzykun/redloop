use crate::{
    Result,
    output::Answer,
    sse::{Events, Stream},
    ui::{Activity, Ui},
};
use reqwest::{RequestBuilder, Response};
use serde_json::{Value, json};
use std::io::{self, Write};

// Also bounds the total across SSE frames, not just an individual event.
const MAX_RESPONSE: usize = 16 * 1024 * 1024;
const CONTEXT: &str =
    "context limit reached; start a new session with a shorter task or smaller tool results";

pub struct Reply {
    pub message: Value,
    pub usage: Value,
    pub probe_text: String,
}

// None signals the start of reasoning. Only filtered, visible text is emitted.
type Listener<'a> = &'a mut (dyn FnMut(Option<&str>) + Send + 'a);

struct Output<'a> {
    key: &'a str,
    filter: Answer,
    progress: Activity,
    probe: bool,
    probe_text: String,
    started: bool,
    newline: bool,
    listener: Option<Listener<'a>>,
    thinking: bool,
}

impl Output<'_> {
    fn observe(&mut self, message: &Value, end: bool) -> Result<()> {
        let visible = self.filter.push(
            message["content"].as_str().unwrap_or_default(),
            self.key,
            end,
        );
        if !self.started {
            if self.filter.thought
                || ["reasoning_content", "reasoning", "thinking"]
                    .iter()
                    .any(|k| message[*k].as_str().is_some_and(|s| !s.is_empty()))
                || message["reasoning_details"]
                    .as_array()
                    .is_some_and(|v| !v.is_empty())
            {
                self.progress.thinking();
                if !self.thinking
                    && let Some(listen) = &mut self.listener
                {
                    listen(None);
                    self.thinking = true;
                }
            }
            if !message["tool_calls"].is_null() {
                self.progress.preparing_tool();
            }
            if !visible.is_empty() || end {
                self.progress.finish();
            }
        }
        if !visible.is_empty() {
            self.started = true;
            if self.probe {
                self.probe_text.push_str(&visible);
                if let Some(listen) = &mut self.listener {
                    listen(Some(&visible));
                }
            } else {
                let mut out = io::stdout().lock();
                out.write_all(visible.as_bytes())
                    .and_then(|_| out.flush())
                    .map_err(|_| "could not write the answer")?;
                self.newline = !visible.ends_with('\n');
            }
        }
        Ok(())
    }
}

impl Drop for Output<'_> {
    fn drop(&mut self) {
        if self.newline {
            let _ = writeln!(io::stdout().lock());
        }
    }
}

pub async fn complete(request: RequestBuilder, key: &str, ui: &Ui, probe: bool) -> Result<Reply> {
    receive(request, key, ui, probe, None).await
}

pub(crate) async fn receive<'a>(
    request: RequestBuilder,
    key: &'a str,
    ui: &Ui,
    probe: bool,
    listener: Option<Listener<'a>>,
) -> Result<Reply> {
    let mut output = Output {
        key,
        filter: Answer::default(),
        progress: ui.activity("Waiting"),
        probe,
        probe_text: String::new(),
        started: false,
        newline: false,
        listener,
        thinking: false,
    };
    let mut response = output.progress.wait(request.send()).await.map_err(|e| {
        if e.is_timeout() {
            "model request timed out"
        } else {
            "model request failed, check REDLOOP_BASE_URL, network and credentials"
        }
    })?;
    let status = response.status();
    let streaming = status.is_success()
        && response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|h| h.to_str().ok())
            .and_then(|s| s.split(';').next())
            .is_some_and(|s| s.trim().eq_ignore_ascii_case("text/event-stream"));
    let body = if streaming {
        read_stream(&mut response, &mut output).await?
    } else {
        let mut raw = Vec::new();
        while let Some(chunk) = output
            .progress
            .wait(response.chunk())
            .await
            .map_err(|_| "could not read model response")?
        {
            if raw.len() + chunk.len() > MAX_RESPONSE {
                return Err("model response exceeded 16 MiB".into());
            }
            raw.extend_from_slice(&chunk);
        }
        if !status.is_success() {
            return Err(api_error(status.as_u16(), &String::from_utf8_lossy(&raw)));
        }
        serde_json::from_slice(&raw).map_err(|_| "expected a JSON response or event stream")?
    };
    if !body["error"].is_null() {
        return Err(api_error(status.as_u16(), &body["error"].to_string()));
    }
    let choice = &body["choices"][0];
    match choice["finish_reason"].as_str() {
        Some("length" | "max_tokens") => return Err("generation stopped at a token limit".into()),
        Some(reason) if context_error(reason) => return Err(CONTEXT.into()),
        Some("stop" | "tool_calls") | None => (),
        _ => return Err("model ended the response unexpectedly".into()),
    }
    let msg = &choice["message"];
    if msg["role"] != "assistant" {
        return Err("expected an assistant message from the chat completions API".into());
    }
    if streaming {
        output.observe(&Value::Null, true)?;
    } else {
        output.observe(msg, true)?;
    }
    if !output.started && !msg["tool_calls"].as_array().is_some_and(|v| !v.is_empty()) {
        return Err("model returned no visible answer or tool calls".into());
    }
    let mut message = json!({"role":"assistant","content":msg["content"]});
    for field in ["tool_calls", "reasoning_content"] {
        if !msg[field].is_null() {
            message[field] = msg[field].clone();
        }
    }
    Ok(Reply {
        message,
        usage: body["usage"].clone(),
        probe_text: std::mem::take(&mut output.probe_text),
    })
}

async fn read_stream(response: &mut Response, output: &mut Output<'_>) -> Result<Value> {
    let mut events = Events::default();
    let mut stream = Stream::default();
    let mut size = 0;
    while let Some(chunk) = output
        .progress
        .wait(response.chunk())
        .await
        .map_err(|_| "interrupted model stream, no retry was sent")?
    {
        size += chunk.len();
        if size > MAX_RESPONSE {
            return Err("model stream exceeded 16 MiB".into());
        }
        for data in events.push(&chunk)? {
            if data.trim() == "[DONE]" {
                return stream.finish(true);
            }
            let event: Value =
                serde_json::from_str(&data).map_err(|_| "invalid JSON in model stream")?;
            if !event["error"].is_null() {
                return Err(api_error(200, &event["error"].to_string()));
            }
            stream.append(&event)?;
            output.observe(&event["choices"][0]["delta"], false)?;
        }
    }
    stream.finish(false)
}

// Error bodies may contain prompts, credentials or terminal controls.
fn api_error(status: u16, raw: &str) -> String {
    if status == 413 || context_error(raw) {
        return CONTEXT.into();
    }
    let text = raw.to_ascii_lowercase().replace(['_', '-'], " ");
    let contains = |words: &[&str]| words.iter().any(|s| text.contains(s));
    let reason = if status == 402
        || contains(&[
            "insufficient balance",
            "insufficient credit",
            "insufficient funds",
            "out of credits",
            "no credits",
            "not enough credit",
            "credit balance",
            "balance is too low",
            "payment required",
            "recharge",
            "top up",
        ]) {
        "payment or additional credit required"
    } else if contains(&[
        "insufficient quota",
        "exceeded your current quota",
        "quota exceeded",
    ]) {
        "account quota exceeded"
    } else if status == 401 || contains(&["invalid api key", "invalid key"]) {
        "authentication failed"
    } else if status == 403 {
        "access denied for this account or model"
    } else if status == 429 {
        "rate or usage limit reached"
    } else if contains(&[
        "stream options",
        "include usage",
        "streaming is not supported",
        "does not support streaming",
    ]) {
        "provider rejected streaming options, use --no-stream"
    } else if contains(&["prompt cache key"]) {
        "provider rejected the optional cache key, omit --cache-key"
    } else if status == 404 || contains(&["model not found", "unknown model"]) {
        "check model name and endpoint"
    } else if status >= 500 {
        "provider or upstream service unavailable"
    } else {
        "check model, endpoint and request options"
    };
    format!("model API error ({status}), {reason}")
}

fn context_error(error: &str) -> bool {
    let text = error.to_ascii_lowercase().replace(['_', '-'], " ");
    [
        "context length",
        "context window",
        "context limit",
        "maximum context",
        "prompt too long",
        "too many tokens",
        "input too long",
        "context overflow",
        "context exceeded",
        "prompt is too long",
        "input is too long",
        "input token limit",
        "too many input tokens",
        "reduce the length",
    ]
    .iter()
    .any(|s| text.contains(s))
}
