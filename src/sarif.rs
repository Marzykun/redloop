//! Local counts only. Deserialize just the result metadata, skipping messages,
//! artifact content, rule text, locations and all external references.
use crate::Result;
use serde::{Deserialize, de::IgnoredAny};

#[derive(Deserialize)]
struct Log {
    version: String,
    runs: Vec<Run>,
}

#[derive(Deserialize)]
struct Run {
    results: Option<Vec<Record>>,
}

#[derive(Deserialize)]
struct Record {
    level: Option<String>,
    #[serde(rename = "baselineState")]
    baseline: Option<String>,
    suppressions: Option<Vec<IgnoredAny>>,
}

pub fn summary(text: &str) -> Result<String> {
    let report: Log = serde_json::from_str(text)
        .map_err(|_| "expected a SARIF 2.1.0 file with an array of runs")?;
    if report.version != "2.1.0" {
        return Err("only SARIF version 2.1.0 is supported".into());
    }
    let mut levels = [0usize; 5];
    let mut states = [0usize; 5];
    let mut suppressions = 0;
    let mut missing = 0;
    for run in &report.runs {
        let Some(records) = &run.results else {
            missing += 1;
            continue;
        };
        for record in records {
            let level = match record.level.as_deref() {
                Some("error") => 0,
                Some("warning") => 1,
                Some("note") => 2,
                Some("none") => 3,
                _ => 4,
            };
            levels[level] += 1;
            let state = match record.baseline.as_deref() {
                Some("new") => 0,
                Some("updated") => 1,
                Some("unchanged") => 2,
                Some("absent") => 3,
                _ => 4,
            };
            states[state] += 1;
            if record.suppressions.as_ref().is_some_and(|s| !s.is_empty()) {
                suppressions += 1;
            }
        }
    }
    let total = levels.iter().sum::<usize>();
    let plural = |n| if n == 1 { "" } else { "s" };
    let mut lines = vec![
        format!(
            "SARIF 2.1.0  /  {} run{}  /  {total} inline result{}",
            report.runs.len(),
            plural(report.runs.len()),
            plural(total)
        ),
        format!(
            "Reported level    error {}   warning {}   note {}   none {}   unspecified/other {}",
            levels[0], levels[1], levels[2], levels[3], levels[4]
        ),
        format!(
            "Baseline          new {}   updated {}   unchanged {}   absent {}   unspecified/other {}",
            states[0], states[1], states[2], states[3], states[4]
        ),
        format!("Results with suppression metadata (included above)  {suppressions}"),
    ];
    if missing > 0 {
        lines.push(format!(
            "Runs without an inline results array: {missing}. External files were not read."
        ));
    }
    Ok(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_counts_are_returned() {
        let report = serde_json::json!({"version":"2.1.0","runs":[{"results":[
            {"ruleId":"private","message":{"text":"private"},"level":"warning","baselineState":"new"},
            {"locations":[{"uri":"private"}],"suppressions":[{"kind":"external"}]},
            {"level":"none","baselineState":"absent"}
        ]},{"results":[{"level":"error","baselineState":"updated"}]},{}]});
        let out = summary(&report.to_string()).unwrap();
        assert!(out.contains("3 runs  /  4 inline results"));
        assert!(out.contains("error 1   warning 1   note 0   none 1   unspecified/other 1"));
        assert!(out.contains("new 1   updated 1   unchanged 0   absent 1"));
        assert!(out.contains("included above)  1"));
        assert!(out.contains("without an inline results array"));
        assert!(!out.contains("private"));
        assert!(summary("{}").is_err());
        assert!(summary(r#"{"version":"1","runs":[]}"#).is_err());
    }
}
