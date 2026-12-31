//! Explicit paid smoke check using the production desktop routing engine.
//! No chats, custom endpoints, attachments, MCP or browser data are loaded.
#[cfg(not(windows))]
fn main() {
    eprintln!("This check requires the Windows desktop feature.");
}

#[cfg(windows)]
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), String> {
    use redloop::desktop::{Decision, Emit, Engine, Job, profiles};
    use serde_json::{Value, json};
    use std::sync::{Arc, Mutex};
    use tokio::sync::mpsc;
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.len() != 3 || args[0] != "--paid" || args[1] == args[2] {
        return Err("Pass --paid PARENT WORKER to authorize one synthetic request to each distinct built-in provider.".into());
    }
    let known = profiles();
    let resolve = |id: &str| {
        known
            .iter()
            .find(|p| p["id"] == id && p["configured"] == true)
            .ok_or("Both built-in providers need a configured key.")
    };
    let parent = resolve(&args[1])?;
    let child = resolve(&args[2])?;
    let task = "For this harmless routing test, if you have no separate review, choose one arbitrary code of eight uppercase letters and digits. If a separate review is included below, copy its code exactly. Return only the eight characters, no punctuation or explanation.";
    let route = json!({"provider":child["id"],"model":child["model"]});
    let job:Job=serde_json::from_value(json!({
        "id":"routing-check","tab":"synthetic","kind":"chat","provider":parent["id"],"model":parent["model"],
        "budget":{"output":256,"worker":256,"rounds":1,"workers":1},
        "prompt":task,"routes":[route],"delegate":route,"stream":false
    })).map_err(|_|"Invalid synthetic request.")?;
    let events = Arc::new(Mutex::new(Vec::<Value>::new()));
    let output = events.clone();
    let (tx, rx) = mpsc::channel(1);
    let emit: Emit = Arc::new(move |data| {
        if data["type"] == "approval" {
            let exact = data["name"] == "delegate_task"
                && data["args"]["task"] == task
                && data["args"]["model"] == route["model"]
                && data["args"]["provider"] == route["provider"]
                && data["token"] == 1;
            let _ = tx.try_send(Decision::Approval(1, exact));
        }
        output.lock().unwrap().push(data)
    });
    println!(
        "Synthetic route {} -> {} -> {}. Maximum 2 calls, 256 requested output tokens each.",
        args[1], args[2], args[1]
    );
    let result = Engine::new()?.run(job, emit, rx).await;
    let events = events.lock().unwrap();
    let rows = events
        .iter()
        .filter_map(|e| e.get("usage"))
        .collect::<Vec<_>>();
    for u in &rows {
        println!(
            "role={} provider={} model={} input={} cached={} output={} time_ms={}",
            if u["agent"] == true {
                "worker"
            } else {
                "parent"
            },
            u["provider"],
            u["model"],
            u["input"],
            u["cached"],
            u["output"],
            u["ms"]
        );
    }
    if let Err(e) = result {
        let safe = e
            .split_whitespace()
            .filter(|s| s.len() == 3 && s.bytes().all(|c| c.is_ascii_digit()))
            .collect::<Vec<_>>()
            .join(" ");
        let reason = [
            "payment",
            "credit",
            "limit",
            "length",
            "rate",
            "authentication",
            "timeout",
            "timed out",
            "empty",
            "text",
            "content",
            "context",
            "truncated",
        ]
        .iter()
        .find(|reason| e.to_lowercase().contains(**reason))
        .copied()
        .unwrap_or("provider response");
        return Err(format!("Synthetic route did not complete. {reason} {safe}"));
    }
    let code = events
        .iter()
        .find(|e| e["type"] == "tool" && e["name"] == "delegate_task" && e["allowed"] == true)
        .and_then(|e| e["text"].as_str())
        .and_then(|s| s.split_once('\n'))
        .map(|(_, code)| code.trim())
        .unwrap_or("");
    let answer = events
        .iter()
        .filter(|e| e["type"] == "delta")
        .filter_map(|e| e["text"].as_str())
        .collect::<String>();
    if rows.len() != 2
        || rows[0]["agent"] != true
        || rows[0]["provider"] != child["id"]
        || rows[1]["provider"] != parent["id"]
        || code.len() != 8
        || !code
            .bytes()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        || answer.trim() != code
        || task.contains(code)
    {
        return Err(
            "Check failed. The two metered calls or the exact code relay could not be verified."
                .into(),
        );
    }
    println!(
        "PASS: verified exact generated code relay, selected provider IDs, worker attribution and parent response."
    );
    Ok(())
}
