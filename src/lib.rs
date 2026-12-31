mod chat;
#[cfg(all(windows, feature = "desktop"))]
pub mod desktop;
mod mcp;
mod output;
mod research;
mod sarif;
mod sse;
mod stats;
mod ui;
mod wire;
use output::display;

use chat::Session;
use std::{
    env,
    io::{self, IsTerminal, Write},
    process::ExitCode,
};

type Result<T> = std::result::Result<T, String>;

const HELP: &str = "\
redloop - OpenAI-compatible chat with optional MCP tools

Usage: redloop [options] [--] [\"task\"]
       redloop --cache-test [--cache-turns N]
       redloop --lookup papers \"topic\"
       redloop --lookup advisory ID
       redloop --lookup find --evidence FILE \"phrase\"
       redloop --lookup sarif --evidence FILE

With no task, read one prompt per line until EOF or /exit.
  --cache-stats  Report token counts and cache hit ratios on stderr
  --cache-test   Synthetic cache diagnostic without tools (uses API credit)
  --cache-turns N  Number of diagnostic requests, 2 to 8 (default 2)
  --context FILE Freeze a reusable UTF-8 brief before the first question
  --cache-key ID Optional stable prompt_cache_key for supporting providers
  --stream       Request streaming (automatic in a terminal)
  --no-stream    Request one complete JSON response
  --plain        Disable colored prompts and animation
  --research     Enable paper search (Crossref) and advisory lookup (OSV)
  --evidence FILE  Allow search and excerpts from this one UTF-8 file
  --lookup KIND  Direct lookup without a model, API key or MCP startup
  --no-mcp       Ignore local mcp.json
  --yes          Allow all tool calls without asking (default: ask, deny on pipes)
  -h, --help     Show this help

Set REDLOOP_BASE_URL (including API version), REDLOOP_API_KEY, REDLOOP_MODEL.
Only run in a trusted directory. Servers in ./mcp.json start automatically.";

#[derive(Default)]
struct Options {
    task: Option<String>,
    yes: bool,
    stats: bool,
    probe: bool,
    probe_turns: Option<usize>,
    context: Option<String>,
    cache_key: Option<String>,
    stream: Option<bool>,
    plain: bool,
    no_mcp: bool,
    research: bool,
    evidence: Option<String>,
    lookup: Option<String>,
}

fn valid_cache_key(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn options() -> Result<Option<Options>> {
    let mut opts = Options::default();
    let mut flags = true;
    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        let mut value = || {
            args.next()
                .filter(|v| !v.trim().is_empty() && !v.starts_with("--"))
                .ok_or_else(|| format!("{arg} requires a value"))
        };
        match arg.as_str() {
            "--" if flags => flags = false,
            "-h" | "--help" if flags => return Ok(None),
            "--yes" if flags => opts.yes = true,
            "--cache-stats" if flags => opts.stats = true,
            "--cache-test" if flags => opts.probe = true,
            "--cache-turns" if flags => {
                opts.probe_turns = Some(
                    value()?
                        .parse::<usize>()
                        .ok()
                        .filter(|n| (2..=8).contains(n))
                        .ok_or("choose 2 to 8 cache test turns")?,
                );
            }
            "--plain" if flags => opts.plain = true,
            "--stream" | "--no-stream" if flags => {
                if opts.stream.replace(arg == "--stream").is_some() {
                    return Err("choose one streaming mode".into());
                }
            }
            "--no-mcp" if flags => opts.no_mcp = true,
            "--research" if flags => opts.research = true,
            "--evidence" if flags => opts.evidence = Some(value()?),
            "--lookup" if flags => opts.lookup = Some(value()?),
            "--context" if flags => opts.context = Some(value()?),
            "--cache-key" if flags => {
                let id = value()?;
                if !valid_cache_key(&id) {
                    return Err("use a non-secret cache label of 1-64 letters, digits, dots, dashes or underscores".into());
                }
                opts.cache_key = Some(id);
            }
            _ if flags && arg.starts_with('-') => return Err("unknown option; see --help".into()),
            _ if opts.task.is_some() || arg.trim().is_empty() => {
                return Err("expected a single nonempty quoted task; see --help".into());
            }
            _ => opts.task = Some(arg),
        }
    }
    if opts.probe_turns.is_some() && !opts.probe {
        return Err("--cache-turns requires --cache-test".into());
    }
    if opts.probe
        && (opts.task.is_some()
            || opts.yes
            || opts.context.is_some()
            || opts.lookup.is_some()
            || opts.research
            || opts.evidence.is_some()
            || opts.cache_key.is_some()
            || opts.stream == Some(true))
    {
        return Err("--cache-test runs alone, without tasks or tools".into());
    }
    if let Some(kind) = opts.lookup.as_deref()
        && ((kind == "sarif") != opts.task.is_none()
            || opts.yes
            || opts.stats
            || opts.research
            || opts.stream.is_some()
            || opts.cache_key.is_some()
            || opts.context.is_some()
            || !matches!(kind, "papers" | "advisory" | "find" | "sarif")
            || matches!(kind, "find" | "sarif") != opts.evidence.is_some())
    {
        return Err("check --lookup arguments with --help".into());
    }
    Ok(Some(opts))
}

fn required(name: &str) -> Result<String> {
    env::var(name)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| format!("set {name} to a nonempty value"))
}

fn read_line(prompt: &str) -> Result<Option<String>> {
    if io::stdin().is_terminal() {
        eprint!("{prompt}");
        io::stderr().flush().map_err(|e| e.to_string())?;
    }
    let mut line = String::new();
    let n = io::stdin()
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    Ok((n > 0).then(|| line.trim_end().to_owned()))
}

async fn run() -> Result<()> {
    let Some(opts) = options()? else {
        println!("{HELP}");
        return Ok(());
    };
    if let Some(kind) = opts.lookup.as_deref() {
        return research::lookup(kind, &opts).await;
    }
    let key = required("REDLOOP_API_KEY")?;
    let mut session = Session::new(&key, &opts).await?;
    let result = if opts.probe {
        session.probe(opts.probe_turns.unwrap_or(2)).await
    } else {
        session.run(opts.task).await
    };
    if opts.stats || opts.probe {
        session.stats.finish();
    }
    result
}

pub async fn cli() -> ExitCode {
    if let Err(e) = run().await {
        let key = required("REDLOOP_API_KEY").unwrap_or_else(|_| "\0".into());
        eprintln!("redloop: {}", display(&e, &key));
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_terminal_and_redact() {
        assert_eq!(
            display("a\x1b[31mRED\x1b[0m\r\x1b]0;title\x07b\u{202e}", "RED"),
            "a[redacted]b\\u{202e}"
        );
    }
}
