//! Read-only tools. The model cannot choose a host, a filesystem path, or
//! credentials. Public metadata requests use a separate, uncredentialed client.
use crate::{Options, Result, chat::read_text, display, ui::Ui};
use reqwest::{Client, Url, redirect::Policy};
use serde_json::{Value, json};
use std::time::Duration;

const MAX_DOCUMENT: usize = 8 * 1024 * 1024;
const MAX_REMOTE: usize = 2 * 1024 * 1024;

pub struct Research {
    public: Option<Client>,
    evidence: Option<String>,
}

impl Research {
    pub fn new(public: bool, file: Option<&str>, key: &str) -> Result<Self> {
        let public = if public {
            Some(
                Client::builder()
                    .https_only(true)
                    .redirect(Policy::none())
                    .retry(reqwest::retry::never())
                    .timeout(Duration::from_secs(20))
                    .user_agent(concat!("redloop/", env!("CARGO_PKG_VERSION")))
                    .build()
                    .map_err(|_| "cannot initialize research client")?,
            )
        } else {
            None
        };
        let evidence = file.map(|p| read_text(p, MAX_DOCUMENT, key)).transpose()?;
        Ok(Self { public, evidence })
    }

    pub fn destination(&self, name: &str) -> Option<&'static str> {
        match name {
            "paper_search" if self.public.is_some() => {
                Some("Sends the search terms to Crossref. Use public keywords only.")
            }
            "advisory_lookup" if self.public.is_some() => Some("Sends the advisory ID to OSV."),
            "evidence_find" | "evidence_lines" if self.evidence.is_some() => {
                Some("Sends matching lines from your selected file to the model.")
            }
            _ => None,
        }
    }

    pub fn add_definitions(&self, defs: &mut Vec<Value>) -> Result<()> {
        if self.public.is_none() && self.evidence.is_none() {
            return Ok(());
        }
        let text = json!({"type":"string","minLength":1,"maxLength":180});
        let start = json!({"type":"integer","minimum":1});
        let specs = [
            (
                "paper_search",
                "Search Crossref for papers. Use public keywords only, never private data. Cite returned DOIs.",
                json!({"query":text}),
                "query",
            ),
            (
                "advisory_lookup",
                "Read OSV metadata and published fixes for an exact public advisory ID such as GHSA, CVE or RUSTSEC.",
                json!({"id":text}),
                "id",
            ),
            (
                "evidence_find",
                "Find literal text in the selected evidence file. Returns numbered excerpts. Optional start is a one-based line number.",
                json!({"query":text,"start":start}),
                "query",
            ),
            (
                "evidence_lines",
                "Read up to 20 numbered lines of the selected evidence file. Cite line numbers.",
                json!({"start":start,"count":{"type":"integer","minimum":1,"maximum":20}}),
                "start",
            ),
        ];
        for (name, description, properties, required) in specs {
            if self.destination(name).is_none() {
                continue;
            }
            if defs.iter().any(|t| t["function"]["name"] == name) {
                return Err(format!("duplicate tool {name:?} in MCP and built-in tools"));
            }
            let mut def = json!({"type":"function","function":{
                "name":name,"description":description,"parameters":{
                    "type":"object","properties":properties,"required":[required],"additionalProperties":false
                }
            }});
            def.sort_all_objects();
            defs.push(def);
        }
        defs.sort_by(|a, b| {
            a["function"]["name"]
                .as_str()
                .cmp(&b["function"]["name"].as_str())
        });
        Ok(())
    }

    pub async fn run(&self, name: &str, args: &Value) -> Result<String> {
        let allowed: &[&str] = match name {
            "paper_search" => &["query"],
            "advisory_lookup" => &["id"],
            "evidence_find" => &["query", "start"],
            "evidence_lines" => &["start", "count"],
            _ => return Err("unknown research tool".into()),
        };
        if args
            .as_object()
            .is_none_or(|o| o.keys().any(|k| !allowed.contains(&k.as_str())))
        {
            return Err("unexpected research tool arguments".into());
        }
        match name {
            "paper_search" | "advisory_lookup" => {
                let client = self.public.as_ref().ok_or("public research disabled")?;
                let url = if name == "paper_search" {
                    paper_url(argument(&args["query"])?)
                } else {
                    advisory_url(argument(&args["id"])?)?
                };
                let record = fetch(client, url).await?;
                if name == "paper_search" {
                    papers(&record)
                } else {
                    advisory(&record)
                }
            }
            _ => {
                let evidence = self
                    .evidence
                    .as_deref()
                    .ok_or("no evidence file selected")?;
                let query = if name == "evidence_find" {
                    Some(argument(&args["query"])?)
                } else {
                    None
                };
                let start = match args.get("start") {
                    None if query.is_some() => 1,
                    other => other
                        .and_then(Value::as_u64)
                        .filter(|n| (1..=MAX_DOCUMENT as u64).contains(n))
                        .ok_or("expected a positive start line")?
                        as usize,
                };
                let count = match args.get("count") {
                    None => 12,
                    Some(n) => n
                        .as_u64()
                        .filter(|n| (1..=20).contains(n))
                        .ok_or("count must be between 1 and 20")?
                        as usize,
                };
                Ok(excerpts(evidence, query, start, count))
            }
        }
    }
}

pub async fn lookup(kind: &str, opts: &Options) -> Result<()> {
    if kind == "sarif" {
        let path = opts.evidence.as_deref().ok_or("specify --evidence FILE")?;
        let text = read_text(path, MAX_DOCUMENT, "\0")?;
        println!("{}", crate::sarif::summary(&text)?);
        return Ok(());
    }
    let input = opts.task.as_deref().ok_or("lookup needs a query")?;
    let (tool, args) = match kind {
        "papers" => ("paper_search", json!({"query":input})),
        "advisory" => ("advisory_lookup", json!({"id":input})),
        "find" => ("evidence_find", json!({"query":input})),
        _ => return Err("unknown lookup type".into()),
    };
    let key = std::env::var("REDLOOP_API_KEY")
        .ok()
        .filter(|v| !v.is_empty());
    let key = key.as_deref().unwrap_or("\0");
    if input.contains(key) {
        return Err("the query contains the active API key".into());
    }
    let research = Research::new(kind != "find", opts.evidence.as_deref(), key)?;
    let result = Ui::new(opts.plain)
        .activity("Looking up")
        .wait(research.run(tool, &args))
        .await?;
    println!("{}", display(&result, key));
    Ok(())
}

fn argument(v: &Value) -> Result<&str> {
    v.as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 180 && !s.chars().any(char::is_control))
        .ok_or_else(|| "expected 1 to 180 printable characters".into())
}

fn excerpts(text: &str, query: Option<&str>, start: usize, count: usize) -> String {
    let term = query.map(str::to_ascii_lowercase);
    let mut result = Vec::new();
    for (i, line) in text.lines().enumerate().skip(start - 1) {
        let pos = if let Some(term) = &term {
            let Some(pos) = line.to_ascii_lowercase().find(term) else {
                continue;
            };
            pos
        } else {
            0
        };
        if result.len() == count {
            if query.is_some() {
                result.push(format!("[more results from line {}]", i + 1));
            }
            break;
        }
        let left =
            line.ceil_char_boundary(pos.saturating_sub(100).min(line.len().saturating_sub(640)));
        let match_end = pos + term.as_ref().map_or(0, String::len);
        let right = line
            .floor_char_boundary((left + 640).min(line.len()))
            .max(match_end);
        let before = if left == 0 { "" } else { "…" };
        let after = if right == line.len() { "" } else { "…" };
        result.push(format!("L{}  {before}{}{after}", i + 1, &line[left..right]));
    }
    if result.is_empty() {
        "No matching lines.".into()
    } else {
        result.join("\n")
    }
}

fn paper_url(query: &str) -> Url {
    let mut url = Url::parse("https://api.crossref.org/works").unwrap();
    url.query_pairs_mut()
        .append_pair("query.bibliographic", query)
        .append_pair("filter", "type:journal-article,type:proceedings-article")
        .append_pair("rows", "5")
        .append_pair("select", "DOI,title,issued,container-title");
    url
}

fn advisory_url(id: &str) -> Result<Url> {
    if !(5..=80).contains(&id.len())
        || !id.contains('-')
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("expected an exact advisory ID such as RUSTSEC-2020-0071".into());
    }
    let mut url = Url::parse("https://api.osv.dev/v1/vulns/").unwrap();
    url.path_segments_mut().unwrap().pop_if_empty().push(id);
    Ok(url)
}

async fn fetch(client: &Client, url: Url) -> Result<Value> {
    let mut response = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|_| "public database request failed")?;
    match response.status().as_u16() {
        200 => (),
        404 => return Err("no record under that ID in this database".into()),
        429 => return Err("public database rate limit reached, try later".into()),
        status => return Err(format!("public database returned HTTP {status}")),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "incomplete public record")?
    {
        if bytes.len() + chunk.len() > MAX_REMOTE {
            return Err("public record exceeds 2 MiB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "invalid public record".into())
}

fn field(v: &Value) -> String {
    v.as_str()
        .unwrap_or("")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(360)
        .collect()
}

fn papers(data: &Value) -> Result<String> {
    // Crossref titles and venues sometimes retain XML character references.
    let label = |value: &Value| {
        field(value)
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")
    };
    let items = data["message"]["items"]
        .as_array()
        .ok_or("expected Crossref works")?;
    let mut results = Vec::new();
    for item in items.iter().take(5) {
        let title = label(&item["title"][0]);
        let doi = field(&item["DOI"]);
        if title.is_empty() || !doi.starts_with("10.") || !doi.contains('/') {
            continue;
        }
        let year = item["issued"]["date-parts"][0][0]
            .as_u64()
            .map(|v| v.to_string())
            .unwrap_or_else(|| "n.d.".into());
        let journal = label(&item["container-title"][0]);
        let suffix = if journal.is_empty() {
            String::new()
        } else {
            format!(" · {journal}")
        };
        results.push(format!(
            "{year}  {title}{suffix}\n      https://doi.org/{doi}"
        ));
    }
    if results.is_empty() {
        return Ok("No matching works with DOIs.".into());
    }
    Ok(results.join("\n\n"))
}

fn advisory(record: &Value) -> Result<String> {
    let id = record["id"].as_str().ok_or("expected an OSV advisory")?;
    advisory_url(id)?;
    let mut lines = vec![
        format!("{id}  {}", field(&record["summary"])),
        format!("https://osv.dev/vulnerability/{id}"),
    ];
    if record["withdrawn"].is_string() {
        lines.push(format!(
            "Withdrawn {}. Do not rely on this record.",
            field(&record["withdrawn"])
        ));
        return Ok(lines.join("\n"));
    }
    let affected = record["affected"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    for entry in affected.iter().take(10) {
        let ecosystem = field(&entry["package"]["ecosystem"]);
        let package = field(&entry["package"]["name"]);
        if package.is_empty() {
            continue;
        }
        // A "fixed" event closes a range. A later "introduced" can reopen
        // it and some feeds use a pair of events to exclude a single version.
        // Never sort version strings lexically or suggest one as an upgrade.
        let mut fixes = Vec::new();
        for range in entry["ranges"].as_array().into_iter().flatten() {
            if !matches!(range["type"].as_str(), Some("SEMVER" | "ECOSYSTEM")) {
                continue;
            }
            for event in range["events"].as_array().into_iter().flatten() {
                if event["fixed"].is_string() && fixes.len() <= 10 {
                    fixes.push(field(&event["fixed"]));
                }
            }
        }
        let versions = if fixes.is_empty() {
            "no version boundary marked fixed".to_owned()
        } else {
            format!(
                "OSV fixed boundaries: {}{}",
                fixes[..fixes.len().min(10)].join(", "),
                if fixes.len() > 10 { ", …" } else { "" }
            )
        };
        lines.push(format!("{ecosystem} / {package}  ·  {versions}"));
    }
    if affected.len() > 10 {
        lines.push("Additional packages listed at the source.".into());
    }
    if !affected.is_empty() {
        lines.push(
            "Check the source for reintroductions and the patched release for your branch.".into(),
        );
    }
    Ok(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hosts_cannot_be_supplied_in_an_argument() {
        for arg in [
            "../private",
            "https://other.test",
            "CVE-1234?x=2",
            "X-999#hash",
        ] {
            assert!(advisory_url(arg).is_err());
        }
        let url = paper_url("a&rows=9000 # ? 🌲");
        assert_eq!(url.host_str(), Some("api.crossref.org"));
        assert_eq!(url.query_pairs().count(), 4);
        assert_eq!(url.query_pairs().next().unwrap().1, "a&rows=9000 # ? 🌲");
    }

    #[test]
    fn rendering_is_bounded_and_uses_primary_record_fields() {
        let works = json!({"message":{"items":[{"DOI":"10.1000/paper","title":["A paper"],
            "issued":{"date-parts":[[2025]]},"container-title":["Journal &amp; Review"]}]}});
        let output = papers(&works).unwrap();
        assert_eq!(
            output,
            "2025  A paper · Journal & Review\n      https://doi.org/10.1000/paper"
        );
        let mut record = json!({"id":"OSV-2020-111","summary":"Example","details":"unwanted",
            "affected":[{"package":{"name":"pkg","ecosystem":"Crates.io"},
                "ranges":[{"type":"SEMVER","events":[{"fixed":"1.2.3"},{"introduced":"1.2.4"},{"fixed":"1.2.12"}]}]}]});
        let output = advisory(&record).unwrap();
        assert!(output.contains("1.2.3, 1.2.12") && !output.contains("unwanted"));
        record["withdrawn"] = json!("2026-01-01");
        let output = advisory(&record).unwrap();
        assert!(output.contains("Withdrawn") && !output.contains("1.2.3"));
    }
    #[test]
    fn excerpts_are_numbered_and_fit_around_the_match() {
        let text = format!("one\n{}MATCH\ntwo\nmatch", "🐦".repeat(512));
        let lines = excerpts(&text, Some("match"), 1, 1);
        assert!(
            lines.starts_with("L2  …") && lines.contains("MATCH") && lines.contains("from line 4")
        );
        assert_eq!(excerpts(&text, None, 3, 2), "L3  two\nL4  match");
        assert_eq!(excerpts(&text, None, 3, 1), "L3  two");
        let long_term = "🔎".repeat(180);
        let unicode = format!("{}{}{}", "前".repeat(400), long_term, "後".repeat(100));
        assert!(excerpts(&unicode, Some(&long_term), 1, 1).contains(&long_term));
        assert_eq!(excerpts(&text, Some("absent"), 2, 5), "No matching lines.");
    }
}
