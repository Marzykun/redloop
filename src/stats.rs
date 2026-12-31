use serde_json::Value;
use std::fmt;

// A total is only known if every contributing response reported that count.
#[derive(Debug, PartialEq, Clone)]
pub struct Usage {
    pub(crate) input: Option<u64>,
    pub(crate) cached: Option<u64>,
}

impl Usage {
    pub(crate) fn parse(usage: &Value) -> Self {
        let cached = usage["prompt_tokens_details"]["cached_tokens"]
            .as_u64()
            .or_else(|| usage["prompt_cache_hit_tokens"].as_u64())
            .or_else(|| usage["input_tokens_details"]["cached_tokens"].as_u64());
        let input = usage["prompt_tokens"]
            .as_u64()
            .or_else(|| usage["input_tokens"].as_u64())
            .or_else(|| cached?.checked_add(usage["prompt_cache_miss_tokens"].as_u64()?));
        Self {
            input,
            cached: cached.filter(|n| input.is_none_or(|i| *n <= i)),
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
    total: Option<Usage>,
    followups: Option<Usage>,
}

impl Stats {
    pub fn record(&mut self, usage: &Value, report: bool) {
        let current = Usage::parse(usage);
        self.requests += 1;
        if report {
            let reasoning = usage["completion_tokens_details"]["reasoning_tokens"]
                .as_u64()
                .or_else(|| usage["output_tokens_details"]["reasoning_tokens"].as_u64())
                .filter(|&n| n > 0)
                .map(|n| format!(", thinking tokens={n}"))
                .unwrap_or_default();
            eprintln!("request {}: {current}{reasoning}", self.requests);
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
