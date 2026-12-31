use serde_json::Value;
use std::fmt;

// A total is only known if every contributing response reported that count.
#[derive(Debug, PartialEq, Clone)]
pub struct Usage {
    pub(crate) input: Option<u64>,
    pub(crate) cached: Option<u64>,
}

impl Usage {
    #[cfg(test)]
    pub(crate) fn parse(usage: &Value) -> Self {
        Self::parse_with_source(usage).0
    }

    /// Only actual read counters qualify. Never infer a cache hit from
    /// latency, a matching prefix, the cost, or the number of cache writes.
    pub(crate) fn parse_with_source(usage: &Value) -> (Self, &'static str) {
        let count = |v: &Value| {
            v.as_u64().or_else(|| {
                v.as_str()
                    .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
                    .and_then(|s| s.parse::<u64>().ok())
            })
        };
        let prompt = count(&usage["prompt_tokens"]);
        let input = count(&usage["input_tokens"]);
        let details = count(&usage["prompt_tokens_details"]["cached_tokens"]);
        let response = count(&usage["input_tokens_details"]["cached_tokens"]);
        let hits = count(&usage["prompt_cache_hit_tokens"]);
        let misses = count(&usage["prompt_cache_miss_tokens"]);
        let split_total = hits.and_then(|h| h.checked_add(misses?));
        let reads = count(&usage["cache_read_input_tokens"]);
        // In native Messages-style accounting, input_tokens only counts
        // freshly parsed input. OpenAI-compatible prompt_tokens is inclusive.
        let separate = prompt.is_none()
            && response.is_none()
            && details.is_none()
            && hits.is_none()
            && (reads.is_some() || !usage["cache_creation_input_tokens"].is_null());
        let input = if separate {
            let created = match &usage["cache_creation_input_tokens"] {
                Value::Null => Some(0),
                other => count(other),
            };
            input.and_then(|fresh| fresh.checked_add(reads?)?.checked_add(created?))
        } else {
            prompt.or(input).or(split_total)
        };
        let unknown = |why| {
            (
                Self {
                    input,
                    cached: None,
                },
                why,
            )
        };
        // A malformed counter must not silently lose to a gateway's
        // placeholder zero, even when another field is readable.
        if [
            &usage["prompt_tokens"],
            &usage["input_tokens"],
            &usage["prompt_tokens_details"]["cached_tokens"],
            &usage["input_tokens_details"]["cached_tokens"],
            &usage["prompt_cache_hit_tokens"],
            &usage["prompt_cache_miss_tokens"],
            &usage["cache_read_input_tokens"],
            &usage["cached_tokens"],
        ]
        .into_iter()
        .any(|v| !v.is_null() && count(v).is_none())
        {
            return unknown("inconsistent");
        }
        // A full, balanced DeepSeek split is stronger evidence than a
        // compatibility shim's default cached_tokens: 0. Unresolved
        // contradictions are reported as unknown, not as a hit or a miss.
        let balanced =
            hits.is_some() && misses.is_some() && split_total.is_some() && split_total == input;
        if hits.is_some() && misses.is_some() && !balanced {
            return unknown("inconsistent");
        }
        let fields = [
            (hits, "prompt_cache_hit_tokens"),
            (details, "prompt_tokens_details.cached_tokens"),
            (response, "input_tokens_details.cached_tokens"),
            (reads, "cache_read_input_tokens"),
            (count(&usage["cached_tokens"]), "cached_tokens"),
        ];
        let mut reported = None;
        for (value, field) in fields {
            let Some(value) = value else { continue };
            if input.is_some_and(|n| value > n) || (separate && input.is_none()) {
                return unknown("inconsistent");
            }
            if let Some((n, _)) = reported {
                if n != value && !(balanced && n > 0 && value == 0) {
                    return unknown("inconsistent");
                }
            } else {
                reported = Some((value, field));
            }
        }
        match reported {
            Some((cached, field)) => (
                Self {
                    input,
                    cached: Some(cached),
                },
                field,
            ),
            None => unknown("unreported"),
        }
    }

    fn add(&mut self, other: &Self) {
        fn sum(a: Option<u64>, b: Option<u64>) -> Option<u64> {
            a?.checked_add(b?)
        }
        self.input = sum(self.input, other.input);
        self.cached = sum(self.cached, other.cached);
    }
}

impl fmt::Display for Usage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let count = |n: Option<u64>| n.map_or_else(|| "not reported".into(), |n| n.to_string());
        write!(
            f,
            "input tokens={}, cached tokens={}, hit ratio=",
            count(self.input),
            count(self.cached)
        )?;
        match (self.input, self.cached) {
            (Some(input), Some(cached)) if input > 0 => {
                write!(f, "{:.2}%", 100.0 * cached as f64 / input as f64)
            }
            _ => f.write_str("not reported"),
        }
    }
}

#[derive(Default)]
pub struct Stats {
    requests: usize,
    measured: usize,
    hits: usize,
    total: Option<Usage>,
    followups: Option<Usage>,
}

impl Stats {
    pub fn record(&mut self, usage: &Value, report: bool) {
        let (current, field) = Usage::parse_with_source(usage);
        self.requests += 1;
        self.measured += usize::from(current.cached.is_some());
        self.hits += usize::from(current.cached.is_some_and(|n| n > 0));
        if report {
            let output = usage["completion_tokens"]
                .as_u64()
                .or_else(|| usage["output_tokens"].as_u64())
                .map(|n| format!(", output tokens={n}"))
                .unwrap_or_default();
            let reasoning = usage["completion_tokens_details"]["reasoning_tokens"]
                .as_u64()
                .or_else(|| usage["output_tokens_details"]["reasoning_tokens"].as_u64())
                .filter(|&n| n > 0)
                .map(|n| format!(", thinking tokens={n}"))
                .unwrap_or_default();
            eprintln!(
                "request {}: {current}{output}{reasoning}, cache counter={field}",
                self.requests
            );
        }
        if self.requests > 1 {
            match &mut self.followups {
                Some(total) => total.add(&current),
                None => self.followups = Some(current.clone()),
            }
        }
        match &mut self.total {
            Some(total) => total.add(&current),
            None => self.total = Some(current),
        }
    }

    pub fn finish(&self) {
        if let Some(total) = &self.total {
            eprintln!("session: {total}");
            eprintln!(
                "cache reads: hits={}, misses={}, unknown={}",
                self.hits,
                self.measured - self.hits,
                self.requests - self.measured
            );
        } else {
            eprintln!("No completed model requests");
        }
        if let Some(total) = &self.followups {
            eprintln!("after first request: {total}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn formats_and_weighted_ratio() {
        let mut total = Usage::parse(
            &json!({"prompt_tokens":100, "prompt_tokens_details":{"cached_tokens":80}}),
        );
        assert_eq!(total.cached, Some(80));
        let second = Usage::parse(&json!({"prompt_tokens":300,"prompt_cache_hit_tokens":20}));
        assert_eq!(second.cached, Some(20));
        total.add(&second);
        assert_eq!(
            total.to_string(),
            "input tokens=400, cached tokens=100, hit ratio=25.00%"
        );
    }

    #[test]
    fn absent_is_distinct_from_zero() {
        let mut total = Usage::parse(&json!({"prompt_tokens":100,"prompt_cache_hit_tokens":0}));
        assert!(total.to_string().ends_with("0.00%"));
        total.add(&Usage::parse(&json!({"prompt_tokens":20})));
        assert_eq!(
            total.to_string(),
            "input tokens=120, cached tokens=not reported, hit ratio=not reported"
        );
        assert_eq!(Usage::parse(&Value::Null).input, None);
    }

    #[test]
    fn gateway_counters_require_consistent_totals() {
        let split = json!({"prompt_tokens":1000, "prompt_tokens_details":{"cached_tokens":0},
            "prompt_cache_hit_tokens":800,"prompt_cache_miss_tokens":200});
        assert_eq!(
            Usage::parse_with_source(&split),
            (
                Usage {
                    input: Some(1000),
                    cached: Some(800)
                },
                "prompt_cache_hit_tokens"
            )
        );
        for inconsistent in [
            json!({"prompt_tokens":1500,"prompt_cache_hit_tokens":800,"prompt_cache_miss_tokens":200}),
            json!({"prompt_tokens":-1,"cached_tokens":0}),
            json!({"prompt_tokens":1000,"prompt_cache_hit_tokens":"bad","cached_tokens":0}),
            json!({"prompt_tokens":1500,"prompt_cache_hit_tokens":300,"prompt_tokens_details":{"cached_tokens":0}}),
            json!({"prompt_tokens":1500,"cached_tokens":1501}),
            json!({"prompt_cache_hit_tokens":u64::MAX,"prompt_cache_miss_tokens":1}),
        ] {
            assert_eq!(Usage::parse_with_source(&inconsistent).1, "inconsistent");
            assert_eq!(Usage::parse(&inconsistent).cached, None);
        }
        assert_eq!(
            Usage::parse(&json!({"prompt_tokens":"1024","cached_tokens":"512"})).cached,
            Some(512)
        );
        for value in [json!(-1), json!("1.5"), json!(false), Value::Null] {
            assert_eq!(
                Usage::parse(&json!({"input_tokens":1000,"cached_tokens":value})).cached,
                None
            );
        }
    }

    #[test]
    fn cache_writes_never_become_reads() {
        let native = json!({"input_tokens":80,"cache_read_input_tokens":800,"cache_creation_input_tokens":120});
        assert_eq!(
            Usage::parse(&native),
            Usage {
                input: Some(1000),
                cached: Some(800)
            }
        );
        let inclusive = json!({"prompt_tokens":1000,"cache_read_input_tokens":800,"cache_creation_input_tokens":120});
        assert_eq!(Usage::parse(&inclusive), Usage::parse(&native));
        assert_eq!(
            Usage::parse(&json!({"input_tokens":170,"cache_creation_input_tokens":100})).cached,
            None
        );
        assert_eq!(
            Usage::parse(
                &json!({"input_tokens":170,"input_tokens_details":{"cache_write_tokens":100}})
            )
            .cached,
            None
        );
    }

    #[test]
    fn followups_and_alternate_usage_shapes() {
        let mut stats = Stats::default();
        stats.record(&json!({"prompt_tokens": 1000}), false);
        stats.record(
            &json!({"prompt_cache_hit_tokens": 750,"prompt_cache_miss_tokens": 250}),
            false,
        );
        stats.record(
            &json!({"input_tokens": 500,"input_tokens_details":{"cached_tokens":450}}),
            false,
        );
        assert_eq!(
            stats.total.unwrap(),
            Usage {
                input: Some(2500),
                cached: None
            }
        );
        assert_eq!(
            stats.followups.unwrap(),
            Usage {
                input: Some(1500),
                cached: Some(1200)
            }
        );
        let impossible = Usage::parse(&json!({"prompt_tokens": 1, "prompt_cache_hit_tokens": 2}));
        assert_eq!(impossible.cached, None);
    }
}
