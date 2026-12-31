use std::process::Command;

fn check(case: &str) {
    let python = if cfg!(windows) { "python" } else { "python3" };
    let output = Command::new(python)
        .args(["-B", "tests/mock.py", case])
        .env("REDLOOP_BIN", env!("CARGO_BIN_EXE_redloop"))
        .env_remove("REDLOOP_API_KEY")
        .output()
        .expect("Python 3 is required for the local mock servers");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn wire_prefix_stdio_round_trip_and_stats() {
    check("CLI.test_prefix");
}

#[test]
fn pipe_cannot_approve() {
    check("CLI.test_denied");
}

#[test]
fn malformed_call_is_returned_to_the_model() {
    check("CLI.test_bad_arguments");
}

#[test]
fn streamable_http_round_trip() {
    check("CLI.test_http");
}

#[test]
fn overflow_stops_without_retry() {
    check("CLI.test_context");
}

#[test]
fn startup_and_collision_errors() {
    check("CLI.test_startup");
}

#[test]
fn help_and_required_variables() {
    check("CLI.test_env");
}

#[test]
fn streamed_tools_reasoning_and_usage() {
    check("CLI.test_stream");
}

#[test]
fn interrupted_stream_stops_without_executing() {
    check("CLI.test_interrupted");
}

#[test]
fn bounded_probe_ignores_local_servers() {
    check("CLI.test_cache_test");
}

#[test]
fn streaming_probe_collects_split_cache_usage() {
    check("CLI.test_streamed_cache_probe");
}

#[test]
fn multi_turn_probe_keeps_every_prefix_and_checks_limits() {
    check("CLI.test_multiturn");
}

#[test]
fn payment_failure_is_not_a_miss() {
    check("CLI.test_payment");
}

#[test]
fn cross_session_prefix_is_stable() {
    check("CLI.test_context_file");
}

#[test]
fn json_fallback_filters_thoughts() {
    check("CLI.test_json_thinking");
}

#[test]
fn visible_text_arrives_before_done() {
    check("CLI.test_live_stream");
}

#[test]
fn research_tools_are_scoped_and_stable() {
    check("CLI.test_research");
}

#[test]
fn direct_lookups_skip_model_and_mcp() {
    check("CLI.test_direct");
}

#[test]
fn denied_evidence_stays_local() {
    check("CLI.test_research_denied");
}
