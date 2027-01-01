use super::*;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread,
};

// A loopback-only Chat Completions stand-in. Nothing here loads a user key
// or performs a public database request.
fn fixture(responses: Vec<(&'static str, String)>) -> (String, thread::JoinHandle<Vec<Value>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let root = format!("http://{}", listener.local_addr().unwrap());
    let handle = thread::spawn(move || {
        let mut requests = Vec::new();
        for (mime, body) in responses {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(&socket);
            let mut headers = String::new();
            loop {
                let n = reader.read_line(&mut headers).unwrap();
                assert!(n > 0);
                if headers.ends_with("\r\n\r\n") {
                    break;
                }
            }
            let lower = headers.to_ascii_lowercase();
            assert!(lower.starts_with("post /chat/completions "));
            assert!(lower.contains("authorization: bearer synthetic-test-only"));
            let len = lower
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .unwrap()
                .parse::<usize>()
                .unwrap();
            let mut input = vec![0u8; len];
            reader.read_exact(&mut input).unwrap();
            requests.push(serde_json::from_slice(&input).unwrap());
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: {mime}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        }
        requests
    });
    (root, handle)
}
fn response(message: Value) -> (&'static str, String) {
    ("application/json",json!({"choices":[{"message":message}],"usage":{"prompt_tokens":512,"prompt_cache_hit_tokens":0,"completion_tokens":3}}).to_string())
}
fn model_job() -> Job {
    Job {
        id: "first".into(),
        tab: "sample".into(),
        provider: "test".into(),
        model: "test-model".into(),
        prompt: "Find a publication".into(),
        stream: true,
        research: true,
        cache_key: "review-v1".into(),
        ..Job::default()
    }
}

#[tokio::test]
async fn approval_denial_and_stream_keep_exact_native_prefix() {
    let tool = json!({"role":"assistant","content":null,"tool_calls":[{
        "id":"r1","type":"function","function":{"name":"paper_search","arguments":r#"{"query":"security usability"}"#}
    }]});
    let stream=[
        json!({"choices":[{"delta":{"role":"assistant","reasoning_content":"private-only"}}]}),
        json!({"choices":[{"delta":{"content":"Visible "}}]}),
        json!({"choices":[{"delta":{"content":"text"},"finish_reason":"stop"}]}),
        json!({"choices":[],"usage":{"prompt_tokens":1024,"prompt_tokens_details":{"cached_tokens":768},
            "completion_tokens":9,"completion_tokens_details":{"reasoning_tokens":4}}})
    ].into_iter().map(|v|format!("data: {v}\n\n")).collect::<String>()+"data: [DONE]\n\n";
    let (root, capture) = fixture(vec![
        response(tool),
        ("text/event-stream", stream),
        response(json!({"role":"assistant","content":"Follow-up"})),
    ]);
    let engine = Engine::new().unwrap();
    let http = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(4))
        .build()
        .unwrap();
    let output = Arc::new(Mutex::new(Vec::new()));
    let observed = output.clone();
    let (tx, rx) = mpsc::channel(2);
    let emit: Emit = Arc::new(move |v| {
        if v["type"] == "approval" {
            // A stale token must not approve the next action.
            tx.try_send(Decision::Approval(0, true)).unwrap();
            tx.try_send(Decision::Approval(
                v["token"].as_u64().unwrap() as usize,
                false,
            ))
            .unwrap();
        }
        observed.lock().unwrap().push(v);
    });
    let api = Api {
        provider: "sable",
        root: &root,
        key: "synthetic-test-only",
        model: "test-model",
        http: &http,
        out: &emit,
    };
    let mut job = model_job();
    engine.chat(&api, &job, rx).await.unwrap();
    job.parent = job.id;
    job.id = "second".into();
    job.prompt = "Follow up".into();
    engine.chat(&api, &job, mpsc::channel(1).1).await.unwrap();
    let requests = capture.join().unwrap();
    assert_eq!(requests.len(), 3);
    for r in &requests {
        assert_eq!(r["prompt_cache_key"], "review-v1");
        assert_eq!(r["tools"], requests[0]["tools"]);
        assert_eq!(r["stream_options"]["include_usage"], true);
    }
    for pair in requests.windows(2) {
        let prev = pair[0]["messages"].as_array().unwrap();
        let next = pair[1]["messages"].as_array().unwrap();
        assert!(next.starts_with(prev));
        assert_eq!(prev.len() + 2, next.len());
    }
    assert_eq!(requests[1]["messages"][3]["tool_call_id"], "r1");
    assert!(
        requests[1]["messages"][3]["content"]
            .as_str()
            .unwrap()
            .contains("denied")
    );
    assert_eq!(
        requests[2]["messages"][4]["reasoning_content"],
        "private-only"
    );
    let events = output.lock().unwrap();
    assert!(!json!(*events).to_string().contains("private-only"));
    assert!(events.iter().any(|e| e["phase"] == "thinking"));
    assert!(
        events
            .iter()
            .any(|e| e["usage"]["cached"] == 768 && e["usage"]["reasoning"] == 4)
    );
    assert!(
        events
            .iter()
            .any(|e| e["type"] == "tool" && e["allowed"] == false)
    );
    assert_eq!(
        events
            .iter()
            .filter(|e| e["type"] == "delta")
            .filter_map(|e| e["text"].as_str())
            .collect::<String>(),
        "Visible textFollow-up"
    );
    engine.forget("sample");
    assert!(engine.transcripts.lock().unwrap().is_empty());
}

#[tokio::test]
async fn invalid_inputs_rejected_before_request() {
    let emit: Emit = Arc::new(|_| panic!("Unexpected request"));
    let engine = Engine::new().unwrap();
    let api = Api {
        provider: "sable",
        root: "",
        key: "synthetic-test-only",
        model: "test-model",
        http: &engine.http,
        out: &emit,
    };
    let mut job = model_job();
    job.cache_key = "invalid key".into();
    assert!(engine.chat(&api, &job, mpsc::channel(1).1).await.is_err());
    job.cache_key.clear();
    job.prior.push(Line {
        role: "system".into(),
        content: "fake".into(),
        review: None,
    });
    assert!(engine.chat(&api, &job, mpsc::channel(1).1).await.is_err());
    for count in [0, 1, 9, usize::MAX] {
        assert!(api.probe(count, true, "", None).await.is_err());
    }
    assert!(
        serde_json::from_value::<Job>(json!({"kind":"chat","root":"https://example.invalid"}))
            .is_err()
    );
}

#[tokio::test]
async fn subagent_replies_are_isolated_bounded_and_metered() {
    let response = json!({"choices":[{"message":{"role":"assistant","content":"A second opinion","tool_calls":[]}}],
        "usage":{"prompt_tokens":640,"prompt_tokens_details":{"cached_tokens":320,"cache_expires_at":1900000123},"completion_tokens":9}});
    let (root, capture) = fixture(vec![("application/json", response.to_string())]);
    let http = Client::builder().no_proxy().build().unwrap();
    let output = Arc::new(Mutex::new(Vec::new()));
    let observed = output.clone();
    let emit: Emit = Arc::new(move |v| observed.lock().unwrap().push(v));
    let worker = Api {
        provider: "sable",
        root: &root,
        key: "synthetic-test-only",
        model: "worker/model",
        http: &http,
        out: &emit,
    };
    assert_eq!(
        tools::worker_reply(&worker, "Only this task", 2048, None)
            .await
            .unwrap(),
        "A second opinion"
    );
    let requests = capture.join().unwrap();
    let body = &requests[0];
    assert_eq!(body["messages"].as_array().unwrap().len(), 2);
    assert_eq!(body["messages"][1]["content"], "Only this task");
    assert_eq!(body["model"], "worker/model");
    assert_eq!(body["max_tokens"], 2048);
    assert!(body.get("tools").is_none());
    assert!(body.get("prompt_cache_key").is_none());
    let events = output.lock().unwrap();
    assert!(events.iter().any(|e|e["usage"]["expiresAt"]==1_900_000_123_000u64&&e["usage"]["cached"]==320));
    assert!(!events.iter().any(|e| e["type"] == "delta"));
}

#[tokio::test]
async fn explicit_delegation_requires_a_listed_route_and_current_approval() {
    let engine = Engine::new().unwrap();
    let (tx, rx) = mpsc::channel(3);
    let emit: Emit = Arc::new(move |v| {
        assert_ne!(v["phase"], "waiting");
        if v["type"] == "approval" {
            assert_eq!(v["name"], "delegate_task");
            assert_eq!(v["args"]["provider"], "martllm");
            assert_eq!(v["args"]["task"], "Find a publication");
            assert!(!v.to_string().contains("private brief"));
            tx.try_send(Decision::Approval(0, true)).unwrap();
            tx.try_send(Decision::Approval(
                v["token"].as_u64().unwrap() as usize,
                false,
            ))
            .unwrap();
        }
    });
    let api = Api {
        provider: "sable",
        root: "",
        key: "synthetic-test-only",
        model: "test-model",
        http: &engine.http,
        out: &emit,
    };
    let mut job = model_job();
    job.brief = "private brief".into();
    job.delegate =
        Some(serde_json::from_value(json!({"provider":"martllm","model":"worker/model"})).unwrap());
    let error = engine
        .chat(&api, &job, mpsc::channel(1).1)
        .await
        .unwrap_err();
    assert!(error.contains("disabled"));
    job.routes.push(job.delegate.clone().unwrap());
    let error = engine.chat(&api, &job, rx).await.unwrap_err();
    assert!(error.contains("Subagent denied"));
    assert!(engine.transcripts.lock().unwrap().is_empty());
}

#[tokio::test]
async fn stable_prefix_and_local_inspection_never_forward_an_unapproved_preview() {
    let calls = json!({"role":"assistant","content":null,"tool_calls":[
        {"id":"local","type":"function","function":{"name":"inspect_evidence","arguments":r#"{"operation":"timeline"}"#}},
        {"id":"models","type":"function","function":{"name":"list_models","arguments":r#"{"provider":"martllm","query":"worker"}"#}}
    ]});
    let (root, capture) = fixture(vec![
        response(calls),
        response(json!({"role":"assistant","content":"OK"})),
        response(json!({"role":"assistant","content":"Next"})),
    ]);
    let engine = Engine::new().unwrap();
    let http = Client::builder().no_proxy().build().unwrap();
    let (tx, rx) = mpsc::channel(3);
    let emit: Emit = Arc::new(move |e| {
        let token = e["token"].as_u64().unwrap_or_default() as usize;
        if e["type"] == "inspect" {
            tx.try_send(Decision::Preview(token, "should stay local".into()))
                .unwrap();
        }
        if e["type"] == "approval" {
            assert_eq!(e["preview"], "should stay local");
            tx.try_send(Decision::Approval(token, false)).unwrap();
        }
    });
    let api = Api {
        provider: "sable",
        root: &root,
        key: "synthetic-test-only",
        model: "test-model",
        http: &http,
        out: &emit,
    };
    let mut job = model_job();
    job.assist = true;
    job.evidence = true;
    job.brief = "REUSABLE_BRIEF".to_owned();
    job.routes=serde_json::from_value(json!([{"provider":"martllm","model":"listed-worker"},{"provider":"sable","model":"another-worker"}])).unwrap();
    engine.chat(&api, &job, rx).await.unwrap();
    job.routes.clear();
    job.evidence = false;
    job.parent = job.id;
    job.id = "second".into();
    job.prompt = "Another task".into();
    engine.chat(&api, &job, mpsc::channel(1).1).await.unwrap();
    let requests = capture.join().unwrap();
    let names = requests[0]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["function"]["name"].as_str().unwrap())
        .collect::<Vec<_>>();
    assert!(names.is_sorted());
    assert!(
        names.contains(&"delegate_task")
            && names.contains(&"browser_read")
            && names.contains(&"inspect_evidence")
    );
    assert!(!requests[0].to_string().contains("listed-worker"));
    assert!(requests[1].to_string().contains("listed-worker"));
    for r in &requests {
        let encoded = r.to_string();
        assert!(!encoded.contains("another-worker") && !encoded.contains("should stay local"));
        assert_eq!(encoded.matches("REUSABLE_BRIEF").count(), 1);
        assert_eq!(r["tools"], requests[0]["tools"]);
        assert!(
            r["messages"]
                .as_array()
                .unwrap()
                .starts_with(requests[0]["messages"].as_array().unwrap())
        );
    }
}

// Two independent HTTP fixtures exercise the complete parent -> approval ->
// child -> parent path without using the machine's provider credentials.
#[tokio::test]
async fn model_requested_delegation_shares_only_an_approved_task() {
    let route = json!({"provider":"martllm","model":"child-model"});
    let args =
        json!({"provider":"martllm","model":"child-model","task":"Read this synthetic paragraph"});
    let tool = json!({"role":"assistant","content":null,"tool_calls":[{
        "id":"opinion","type":"function","function":{"name":"delegate_task","arguments":args.to_string()}
    }]});
    let (parent, capture_parent) = fixture(vec![
        response(tool),
        response(json!({"role":"assistant","content":"Finished."})),
    ]);
    let (child, capture_child) = fixture(vec![response(
        json!({"role":"assistant","content":"Worker response."}),
    )]);
    let mut engine = Engine::new().unwrap();
    engine.worker_fixture = Some(child);
    let http = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(4))
        .build()
        .unwrap();
    let mut job = model_job();
    job.assist = true;
    job.research = false;
    job.provider = "sable".into();
    job.brief = "Private notes from the parent".into();
    job.routes = serde_json::from_value(json!([route])).unwrap();
    let (tx, rx) = mpsc::channel(1);
    let logs = Arc::new(Mutex::new(vec![]));
    let saved = logs.clone();
    let emit: Emit = Arc::new(move |event| {
        if event["type"] == "approval" {
            assert_eq!(event["args"], args);
            tx.try_send(Decision::Approval(
                event["token"].as_u64().unwrap() as usize,
                true,
            ))
            .unwrap();
        }
        saved.lock().unwrap().push(event);
    });
    let api = Api {
        provider: "sable",
        root: &parent,
        key: "synthetic-test-only",
        model: "parent-model",
        http: &http,
        out: &emit,
    };
    engine.chat(&api, &job, rx).await.unwrap();
    let parent_calls = capture_parent.join().unwrap();
    let child_calls = capture_child.join().unwrap();
    assert!(
        parent_calls[0]
            .to_string()
            .contains("Private notes from the parent")
    );
    let result = &parent_calls[1]["messages"][3];
    assert_eq!(result["tool_call_id"], "opinion");
    assert_eq!(result["role"], "tool");
    assert_eq!(result["content"], "MartLLM / child-model\nWorker response.");
    let request = &child_calls[0];
    assert_eq!(request["model"], "child-model");
    assert_eq!(
        request["messages"][1]["content"],
        "Read this synthetic paragraph"
    );
    assert!(!request.to_string().contains(&job.prompt));
    assert!(!request.to_string().contains(&job.brief));
    assert!(request.get("tools").is_none() && request.get("prompt_cache_key").is_none());
    let logs = logs.lock().unwrap();
    assert_eq!(logs.iter().filter(|v| v["type"] == "approval").count(), 1);
    assert_eq!(logs.iter().filter(|v| v["type"] == "usage").count(), 3);
    assert!(
        logs.iter()
            .any(|v| v["usage"]["agent"] == true && v["usage"]["provider"] == "martllm")
    );
    assert_eq!(
        logs.iter()
            .filter(|v| v["type"] == "delta")
            .map(|v| v["text"].as_str().unwrap())
            .collect::<String>(),
        "Finished."
    );
}

#[tokio::test]
async fn direct_reply_only_spends_one_worker_call_without_changing_parent_history() {
    let (child, capture_child) = fixture(vec![response(
        json!({"role":"assistant","content":"Only my answer."}),
    )]);
    let mut engine = Engine::new().unwrap();
    engine.worker_fixture = Some(child);
    let mut job = model_job();
    job.direct = true;
    job.assist = true;
    job.brief = "private parent instructions".into();
    job.prior = vec![Line {
        role: "user".into(),
        content: "parent notes".into(),
        review: None,
    }];
    job.routes =
        serde_json::from_value(json!([{"provider":"martllm","model":"worker-model"}])).unwrap();
    job.delegate = Some(job.routes[0].clone());
    job.budget = Budget {
        output: 1024,
        worker: 384,
        rounds: 3,
        workers: 1,
    };
    let (tx, rx) = mpsc::channel(1);
    let log = Arc::new(Mutex::new(vec![]));
    let sink = log.clone();
    let emit: Emit = Arc::new(move |event| {
        if event["type"] == "approval" {
            tx.try_send(Decision::Approval(
                event["token"].as_u64().unwrap() as usize,
                true,
            ))
            .unwrap();
        }
        sink.lock().unwrap().push(event);
    });
    // This URL is intentionally invalid. Any parent request fails the test.
    let api = Api {
        provider: "sable",
        root: "",
        key: "synthetic-test-only",
        model: "parent",
        http: &engine.http,
        out: &emit,
    };
    engine.chat(&api, &job, rx).await.unwrap();
    let calls = capture_child.join().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0]["max_tokens"], 384);
    assert_eq!(calls[0]["messages"][1]["content"], job.prompt);
    assert!(!calls[0].to_string().contains("parent notes"));
    assert!(!calls[0].to_string().contains(&job.brief));
    assert!(!calls[0].to_string().contains(&job.cache_key));
    assert!(engine.transcripts.lock().unwrap().is_empty());
    let events = log.lock().unwrap();
    assert_eq!(events.iter().filter(|v| v["type"] == "usage").count(), 1);
    assert!(
        events
            .iter()
            .any(|v| v["usage"]["provider"] == "martllm" && v["usage"]["agent"] == true)
    );
    assert_eq!(
        events.last().unwrap(),
        &json!({"type":"delta","text":"Only my answer."})
    );
}

#[tokio::test]
async fn budget_and_plugin_checks_precede_transport() {
    let engine = Engine::new().unwrap();
    let mut job = model_job();
    job.research = false;
    job.stream = false;
    job.assist = true;
    job.metered = true;
    job.budget.output = 1024;
    job.disabled.insert("delegation".into());
    job.disabled.insert("browser".into());
    let (root, capture) = fixture(vec![response(json!({"role":"assistant","content":"ok"}))]);
    let (tx, rx) = mpsc::channel(2);
    let emit: Emit = Arc::new(move |e| {
        if e["type"] == "reserve" {
            assert_eq!(e["output"], 1024);
            assert!(e["input"].as_u64().unwrap() > 256);
            assert!(!e.to_string().contains("publication"));
            tx.try_send(Decision::Spend("ok".into())).unwrap();
        }
    });
    let api = Api {
        provider: "sable",
        root: &root,
        key: "synthetic-test-only",
        model: "parent",
        http: &engine.http,
        out: &emit,
    };
    engine.chat(&api, &job, rx).await.unwrap();
    let req = &capture.join().unwrap()[0];
    let tools = req["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 1);
    assert_eq!(tools[0]["function"]["name"], "inspect_evidence");
    let (tx, rx) = mpsc::channel(1);
    tx.try_send(Decision::Spend("limit".into())).unwrap();
    let quiet: Emit = Arc::new(|_| {});
    let denied = Api { out: &quiet, ..api };
    assert!(
        engine
            .chat(&denied, &job, rx)
            .await
            .unwrap_err()
            .contains("daily budget")
    );
    job.local_only = true;
    job.provider = "sable".into();
    assert!(
        engine
            .run(job, quiet, mpsc::channel(1).1)
            .await
            .unwrap_err()
            .contains("loopback")
    );
}

#[tokio::test]
async fn budget_stops_before_an_unusable_tool_call_and_limits_output() {
    let engine = Engine::new().unwrap();
    let mut job = model_job();
    job.research = false;
    job.assist = true;
    job.budget = Budget {
        output: 1024,
        worker: 384,
        rounds: 1,
        workers: 1,
    };
    let tool = json!({"role":"assistant","content":null,"tool_calls":[{
        "id":"tool","type":"function","function":{"name":"delegate_task","arguments":"{}"}
    }]});
    let (parent, capture) = fixture(vec![response(tool)]);
    let emit: Emit = Arc::new(|event| assert_ne!(event["type"], "approval"));
    let api = Api {
        provider: "sable",
        root: &parent,
        key: "synthetic-test-only",
        model: "parent",
        http: &engine.http,
        out: &emit,
    };
    let err = engine
        .chat(&api, &job, mpsc::channel(1).1)
        .await
        .unwrap_err();
    assert!(err.contains("limit of 1"));
    let requests = capture.join().unwrap();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0]["max_tokens"], 1024);
    assert!(engine.transcripts.lock().unwrap().is_empty());
}

#[test]
fn invalid_request_caps_are_rejected() {
    for b in [
        Budget {
            rounds: 0,
            ..Budget::default()
        },
        Budget {
            rounds: 17,
            ..Budget::default()
        },
        Budget {
            workers: 4,
            ..Budget::default()
        },
        Budget {
            worker: 0,
            ..Budget::default()
        },
        Budget {
            worker: 2049,
            ..Budget::default()
        },
        Budget {
            output: 131073,
            ..Budget::default()
        },
    ] {
        assert!(b.validate().is_err());
    }
    assert!(Budget::default().validate().is_ok());
}

#[tokio::test]
async fn restored_review_retains_the_parent_prefix_and_only_pins_the_parent() {
    let (parent, parent_log) = fixture(vec![
        response(json!({"role":"assistant","content":"Reviewed."})),
        response(json!({"role":"assistant","content":"Restored."})),
        response(json!({"role":"assistant","content":"Continued."})),
    ]);
    let (child, child_log) = fixture(vec![response(
        json!({"role":"assistant","content":"Worker view."}),
    )]);
    let mut engine = Engine::new().unwrap();
    engine.worker_fixture = Some(child);
    let http = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(4))
        .build()
        .unwrap();
    let mut job = model_job();
    job.provider = "martllm".into();
    job.mart_route = "venice".into();
    job.research = false;
    job.assist = true;
    job.brief = "Parent-only background".into();
    job.routes =
        serde_json::from_value(json!([{"provider":"sable","model":"worker-model"}])).unwrap();
    job.delegate = Some(job.routes[0].clone());
    let (tx, rx) = mpsc::channel(1);
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = events.clone();
    let emit: Emit = Arc::new(move |event| {
        if event["type"] == "approval" {
            tx.try_send(Decision::Approval(
                event["token"].as_u64().unwrap() as usize,
                true,
            ))
            .unwrap();
        }
        sink.lock().unwrap().push(event);
    });
    let api = Api {
        provider: "martllm",
        root: &parent,
        key: "synthetic-test-only",
        model: "test-model",
        http: &http,
        out: &emit,
    };
    engine.chat(&api, &job, rx).await.unwrap();
    let review = events
        .lock()
        .unwrap()
        .iter()
        .find(|v| v["type"] == "tool" && v["allowed"] == true)
        .unwrap()["text"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(review.contains("Worker view."));
    // Simulate a process restart. Only approved, visible history is available.
    engine.forget(&job.tab);
    job.parent = job.id;
    job.id = "second".into();
    job.delegate = None;
    job.prior = vec![
        Line {
            role: "user".into(),
            content: job.prompt.clone(),
            review: Some(review),
        },
        Line {
            role: "assistant".into(),
            content: "Reviewed.".into(),
            review: None,
        },
    ];
    job.prompt = "Continue from that review".into();
    engine.chat(&api, &job, mpsc::channel(1).1).await.unwrap();
    job.parent = job.id;
    job.id = "third".into();
    job.prompt = "One more question".into();
    engine.chat(&api, &job, mpsc::channel(1).1).await.unwrap();

    let parent = parent_log.join().unwrap();
    for pair in parent.windows(2) {
        let previous = pair[0]["messages"].as_array().unwrap();
        let next = pair[1]["messages"].as_array().unwrap();
        assert!(next.starts_with(previous));
        assert_eq!(next.len(), previous.len() + 2);
    }
    for request in &parent {
        assert_eq!(
            request["provider"],
            json!({"only":["venice"],"allow_fallbacks":false})
        );
        assert_eq!(request["tools"], parent[0]["tools"]);
        assert_eq!(
            request
                .to_string()
                .matches("Parent-only background")
                .count(),
            1
        );
        assert_eq!(request.to_string().matches("Worker view.").count(), 1);
        assert!(request.get("prefix").is_none());
    }
    let child = child_log.join().unwrap();
    assert_eq!(child.len(), 1);
    assert!(child[0].get("provider").is_none() && child[0].get("prompt_cache_key").is_none());
    assert!(!child[0].to_string().contains(&job.brief));
    let events = events.lock().unwrap();
    let usage: Vec<_> = events
        .iter()
        .filter(|v| v["type"] == "usage")
        .map(|v| &v["usage"])
        .collect();
    assert_eq!(
        usage
            .iter()
            .map(|v| v["prefix"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["worker", "first", "restored", "continued"]
    );
    assert!(
        usage
            .iter()
            .all(|v| v["cacheField"] == "prompt_cache_hit_tokens" && v["cached"] == 0)
    );
}

#[tokio::test]
async fn streaming_probe_reuses_messages_and_keeps_earlier_read_counters() {
    let event_stream = |cached: usize| {
        let body = [
            json!({"choices":[{"delta":{"content":"ok"}}],"usage":{"prompt_tokens":1500,"prompt_tokens_details":{"cached_tokens":cached}}}),
            json!({"choices":[],"usage":{"completion_tokens":2,"prompt_tokens_details":{"audio_tokens":0}}})
        ].into_iter().map(|v| format!("data: {v}\n\n")).collect::<String>()+"data: [DONE]\n\n";
        ("text/event-stream", body)
    };
    let (root, capture) = fixture(vec![event_stream(0), event_stream(1344)]);
    let http = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(4))
        .build()
        .unwrap();
    let log = Arc::new(Mutex::new(vec![]));
    let sink = log.clone();
    let emit: Emit = Arc::new(move |v| sink.lock().unwrap().push(v));
    let mut api = Api {
        provider: "sable",
        root: &root,
        key: "synthetic-test-only",
        model: "flash",
        http: &http,
        out: &emit,
    };
    let mut req = json!({});
    assert!(api.apply_route(&mut req, "venice").is_err());
    api.apply_route(&mut req, "").unwrap();
    assert_eq!(req, json!({}));
    api.provider = "martllm";
    for invalid in [
        "/bad",
        "a b",
        "https://example.invalid",
        "-bad",
        &"a".repeat(65),
    ] {
        assert!(api.apply_route(&mut req, invalid).is_err());
    }
    api.probe(2, true, "venice", None).await.unwrap();
    let captured = capture.join().unwrap();
    for req in &captured {
        assert_eq!(req["stream"], true);
        assert_eq!(req["stream_options"], json!({"include_usage":true}));
        assert_eq!(
            req["provider"],
            json!({"only":["venice"],"allow_fallbacks":false})
        );
        assert!(req.get("tools").is_none() && req.get("prompt_cache_key").is_none());
    }
    assert!(
        captured[1]["messages"]
            .as_array()
            .unwrap()
            .starts_with(captured[0]["messages"].as_array().unwrap())
    );
    let log = log.lock().unwrap();
    let usage: Vec<_> = log
        .iter()
        .filter(|v| v["type"] == "usage")
        .map(|v| &v["usage"])
        .collect();
    assert_eq!(usage.len(), 2);
    assert_eq!(usage[0]["cached"], 0);
    assert_eq!(usage[1]["cached"], 1344);
    assert_eq!(usage[1]["input"], 1500);
    assert_eq!(usage[1]["output"], 2);
    assert_eq!(
        usage[1]["cacheField"],
        "prompt_tokens_details.cached_tokens"
    );
    assert_eq!(usage[1]["prefix"], "continued");
    assert!(!log.iter().any(|v| v["type"] == "delta"));
}
