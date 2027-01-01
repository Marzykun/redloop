mod browser;
mod engine;
pub use browser::{configure_browser, relay};
mod storage;

use crate::Result;
pub use engine::{Decision, Emit, Engine, Job, profiles};
use serde_json::{Value, json};
use std::{
    borrow::Cow,
    collections::HashMap,
    fs::OpenOptions,
    sync::Arc,
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::windows::WindowBuilderExtWindows,
    window::{Icon, ResizeDirection, WindowBuilder},
};
use tokio::{runtime::Builder, sync::mpsc, task::JoinHandle};
use windows_sys::Win32::UI::WindowsAndMessaging::*;
use wry::{
    WebContext, WebViewBuilder, WebViewBuilderExtWindows,
    http::{Request, Response},
};

const ORIGIN: &str = "https://redloop.localhost/";

fn smoke_snapshot() -> Value {
    json!({"version":1,"settings":{},"tabs":[],"probes":[],"active":""})
}
const CSP: &str = "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; worker-src blob:; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

fn asset(path: &str) -> Response<Cow<'static, [u8]>> {
    macro_rules! file {
        ($name:literal) => {
            include_bytes!(concat!("../../desktop/dist/", $name)).as_slice()
        };
    }
    let (mime, data) = match path {
        "/" | "/index.html" => ("text/html; charset=utf-8", file!("index.html")),
        "/app.js" => ("text/javascript; charset=utf-8", file!("app.js")),
        "/app.css" => ("text/css; charset=utf-8", file!("app.css")),
        "/geist.woff2" => ("font/woff2", file!("geist.woff2")),
        "/jetbrains-mono.woff2" => ("font/woff2", file!("jetbrains-mono.woff2")),
        "/logo.svg" => ("image/svg+xml", file!("logo.svg")),
        _ => {
            return Response::builder()
                .status(404)
                .body(Cow::Borrowed(&[][..]))
                .unwrap();
        }
    };
    Response::builder()
        .header("Content-Type", mime)
        .header("Content-Security-Policy", CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .body(Cow::Borrowed(data))
        .unwrap()
}

enum Action {
    Receive(String),
    Catalog(String, Result<Vec<Value>>),
    Browser,
    Preview(Result<String>),
    Output(String, Value),
    Finished(String, Result<()>),
    Saved(Result<()>, bool, u64),
}
struct Running {
    handle: JoinHandle<()>,
    decisions: mpsc::Sender<Decision>,
    tab: String,
}

fn resize_direction(edge: &str) -> Option<ResizeDirection> {
    use ResizeDirection::*;
    Some(match edge {
        "n" => North,
        "s" => South,
        "e" => East,
        "w" => West,
        "ne" => NorthEast,
        "nw" => NorthWest,
        "se" => SouthEast,
        "sw" => SouthWest,
        _ => return None,
    })
}

fn report_error(text: &str) {
    let msg: Vec<_> = text.encode_utf16().chain([0]).collect();
    // SAFETY: text and caption are null terminated and live throughout the call.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            msg.as_ptr(),
            windows_sys::core::w!("Redloop"),
            MB_OK | MB_ICONERROR,
        );
    }
}

pub fn run() {
    let check = std::env::args().any(|s| s == "--self-test");
    if let Err(err) = launch(check) {
        if !check {
            report_error(&err);
        }
        std::process::exit(1);
    }
}

fn launch(check: bool) -> Result<()> {
    let dir = if check {
        std::env::temp_dir().join(format!("redloop-smoke-{}", std::process::id()))
    } else {
        storage::folder()?
    };
    std::fs::create_dir_all(&dir).map_err(|_| "Cannot open app folder.")?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("workspace.lock"))
        .map_err(|_| "Cannot open workspace lock.")?;
    if lock.try_lock().is_err() {
        // SAFETY: fixed title, no pointers retained. This process owns no window yet.
        unsafe {
            let hwnd = FindWindowW(std::ptr::null(), windows_sys::core::w!("Redloop"));
            if !hwnd.is_null() {
                if IsIconic(hwnd) != 0 {
                    ShowWindowAsync(hwnd, SW_RESTORE);
                }
                SetForegroundWindow(hwnd);
                return Ok(());
            }
        }
        return Err("Redloop is already running.".into());
    }
    let runtime = Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(|_| "Cannot start workers.")?;
    let engine = Engine::new()?;
    let vault_error = if check {
        None
    } else {
        engine::providers::initialize(&dir).err()
    };
    let events = EventLoopBuilder::<Action>::with_user_event().build();
    let proxy = events.create_proxy();
    let updates = proxy.clone();
    let notify: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        let _ = updates.send_event(Action::Browser);
    });
    // Serialize saves away from the window loop. Keep only the latest
    // pending snapshot. A final save receives an acknowledgement before exit.
    let save_to = dir.clone();
    let completed = proxy.clone();
    let (writer, mut snapshots) = mpsc::unbounded_channel::<(Value, bool, u64)>();
    runtime.spawn(async move {
        while let Some(mut snapshot) = snapshots.recv().await {
            while !snapshot.1 {
                match snapshots.try_recv() {
                    Ok(next) => snapshot = next,
                    Err(_) => break,
                }
            }
            let dir = save_to.clone();
            let (state, quit, revision) = snapshot;
            let result = tokio::task::spawn_blocking(move || storage::save(&dir, &state))
                .await
                .unwrap_or_else(|_| Err("Unable to save this workspace.".into()));
            if completed
                .send_event(Action::Saved(result, quit, revision))
                .is_err()
            {
                break;
            }
        }
    });
    let receiver = proxy.clone();
    let icon = Icon::from_rgba(
        include_bytes!("../../desktop/dist/icon.rgba").to_vec(),
        64,
        64,
    )
    .ok();
    let screen = events
        .primary_monitor()
        .map(|m| m.size().to_logical::<f64>(m.scale_factor()))
        .unwrap_or(LogicalSize::new(1440., 920.));
    let window = WindowBuilder::new()
        .with_title("Redloop")
        .with_visible(false)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_resizable(true)
        .with_window_icon(icon)
        .with_background_color((20, 20, 21, 255))
        .with_inner_size(LogicalSize::new(
            (screen.width * 0.87).clamp(760., 1460.),
            (screen.height * 0.86).clamp(540., 980.),
        ))
        .with_min_inner_size(LogicalSize::new(700., 500.))
        .build(&events)
        .map_err(|_| "Cannot open desktop window.")?;
    let mut context = WebContext::new(Some(dir.join("WebView")));
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((20, 20, 21, 255))
        .with_https_scheme(true)
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(false)
        .with_devtools(false)
        .with_hotkeys_zoom(false)
        .with_incognito(true)
        .with_custom_protocol("redloop".into(), |_, req| asset(req.uri().path()))
        .with_navigation_handler(|s| s == ORIGIN || s == "redloop://localhost/")
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_download_started_handler(|_, _| false)
        .with_ipc_handler(move |req: Request<String>| {
            if req.uri() == ORIGIN && req.body().len() <= 32 * 1024 * 1024 {
                let _ = receiver.send_event(Action::Receive(req.into_body()));
            }
        })
        .with_url("redloop://localhost/")
        .build(&window)
        .map_err(|e| format!("Cannot start Microsoft Edge WebView2. {e}"))?;
    let mut jobs: HashMap<String, Running> = HashMap::new();
    let mut loading = std::collections::HashSet::<String>::new();
    let mut ready = false;
    let mut writable = true;
    let deadline = Instant::now() + Duration::from_secs(18);
    events.run(move |event, _, control| {
        let _keep = (&lock, &context);
        *control = if ready {
            ControlFlow::Wait
        } else {
            ControlFlow::WaitUntil(deadline)
        };
        let send = |data: Value| {
            // User strings are always a JSON string literal, never JavaScript.
            let encoded = serde_json::to_string(&data.to_string()).unwrap();
            let _ = view.evaluate_script(&format!("window.redloopEvent?.(JSON.parse({encoded}))"));
        };
        if !ready && Instant::now() >= deadline {
            if !check {
                report_error("Redloop could not initialize the local interface. Check WebView2.");
            }
            std::process::exit(2);
        }
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if ready {
                    send(json!({"type":"requestClose"}));
                } else {
                    *control = ControlFlow::Exit;
                }
            }
            Event::WindowEvent {
                event: WindowEvent::Resized(_),
                ..
            } if ready => {
                send(json!({"type":"window","maximized":window.is_maximized()}));
            }
            Event::UserEvent(Action::Browser) => send(engine.browser.status()),
            Event::UserEvent(Action::Preview(result)) => match result {
                Ok(text) => send(json!({"type":"page","text":text})),
                Err(error) => send(json!({"type":"page","error":error})),
            },
            Event::UserEvent(Action::Catalog(id, result)) => {
                loading.remove(&id);
                match result {
                    Ok(models) => send(json!({"type":"catalog","provider":id,"models":models})),
                    Err(error) => send(json!({"type":"catalog","provider":id,"error":error})),
                }
            }
            Event::UserEvent(Action::Output(id, mut data)) if jobs.contains_key(&id) => {
                data["id"] = json!(id);
                send(data);
            }
            Event::UserEvent(Action::Finished(id, result)) => {
                if jobs.remove(&id).is_some() {
                    send(json!({"type":"done","id":id,"error":result.err()}));
                }
            }
            Event::UserEvent(Action::Saved(result, true, _)) if check => {
                let valid =
                    result.is_ok() && storage::read(&dir).is_ok_and(|v| v == smoke_snapshot());
                std::process::exit(if valid { 0 } else { 4 });
            }
            Event::UserEvent(Action::Saved(result, quit, revision)) => match result {
                Ok(()) => send(json!({"type":"saved","quit":quit,"revision":revision})),
                Err(error) => send(json!({"type":"storageError","error":error,"quit":quit,"revision":revision})),
            },
            Event::UserEvent(Action::Receive(raw)) => {
                let Ok(mut msg) = serde_json::from_str::<Value>(&raw) else {
                    return;
                };
                let id = msg["id"].as_str().unwrap_or_default();
                match msg["op"].as_str().unwrap_or_default() {
                    "boot" if !ready => {
                        let (state, error) = match storage::read(&dir) {
                            Ok(data) => (data, None),
                            Err(err) => {
                                writable = false;
                                (Value::Null, Some(err))
                            }
                        };
                        send(json!({
                            "type":"boot", "profiles":engine::profiles(), "state":state,
                            "error":error, "check":check, "providerError":vault_error
                        }));
                    }
                    "testError" if check => std::process::exit(3),
                    "ready" if !ready => {
                        if check {
                            if writer.send((smoke_snapshot(), true, 0)).is_err() {
                                std::process::exit(4);
                            }
                            return;
                        }
                        ready = true;
                        window.set_visible(true);
                        window.set_focus();
                        let _entered = runtime.enter();
                        let mut status = engine.browser.status();
                        match engine.browser.restore(notify.clone()) {
                            Err(e) => status["error"] = json!(e),
                            Ok(()) => status = engine.browser.status(),
                        }
                        send(status);
                    }
                    "tabLink" if ready && !check => {
                        let _entered = runtime.enter();
                        let result = engine.browser.setup(msg["enable"] == true, notify.clone());
                        let mut status = engine.browser.status();
                        if let Err(error) = result {
                            status["error"] = json!(error)
                        }
                        send(status);
                    }
                    "openResearchBrowser" if ready && !check => {
                        if let Err(error) = browser::open_research_browser() {
                            let mut status = engine.browser.status();
                            status["error"] = json!(error);
                            send(status);
                        }
                    }
                    "tabPreview" if ready && !check => {
                        let browser = engine.browser.clone();
                        let proxy = proxy.clone();
                        runtime.spawn(async move {
                            let result = browser.read(&json!({"view":"text"})).await;
                            let _ = proxy.send_event(Action::Preview(result));
                        });
                    }
                    "providerChange" if ready && !check => {
                        let result = if vault_error.is_some() {
                            Err("Provider vault unavailable. Existing entries were preserved.".to_owned())
                        } else if !jobs.is_empty() {
                            Err("Wait for running requests to finish before changing providers.".to_owned())
                        } else if msg["change"]["id"].as_str().is_some_and(|id| loading.contains(id)) {
                            Err("Wait for this model list to finish loading.".to_owned())
                        } else {
                            engine::providers::change(&dir, msg["change"].take())
                        };
                        match result {
                            Ok(id) => send(json!({"type":"providerChanged","id":id,"profiles":engine::profiles()})),
                            Err(error) => send(json!({"type":"providerChanged","error":error})),
                        }
                    }
                    "refresh" => send(json!({"type":"profiles","profiles":engine::profiles()})),
                    "catalog"
                        if ready && !check && id.len() < 60 && loading.insert(id.to_owned()) =>
                    {
                        let engine = engine.clone();
                        let target = proxy.clone();
                        let id = id.to_owned();
                        runtime.spawn(async move {
                            let result =
                                tokio::time::timeout(Duration::from_secs(45), engine.catalog(&id))
                                    .await
                                    .unwrap_or_else(|_| Err("Model list timed out.".into()));
                            let _ = target.send_event(Action::Catalog(id, result));
                        });
                    }
                    "save" if writable && msg["state"].is_object() => {
                        let quit = msg["quit"] == true;
                        let revision=msg["revision"].as_u64().unwrap_or_default();
                        if writer.send((msg["state"].take(), quit, revision)).is_err() {
                            send(json!({
                                "type":"storageError","error":"Storage worker unavailable.",
                                "quit":quit,"revision":revision
                            }));
                        }
                    }
                    "drag" => {
                        let _ = window.drag_window();
                    }
                    "resize" => {
                        if let Some(edge) = msg["edge"].as_str().and_then(resize_direction) {
                            let _ = window.drag_resize_window(edge);
                        }
                    }
                    "maximize" => window.set_maximized(!window.is_maximized()),
                    "minimize" => window.set_minimized(true),
                    "close" => *control = ControlFlow::Exit,
                    "forget" => engine.forget(id),
                    "spend" => {
                        if let Some(job)=jobs.get(id){
                            let reason=msg["reason"].as_str().unwrap_or_default().to_owned();
                            let _=job.decisions.try_send(Decision::Spend(reason));
                        }
                    }
                    "approve" => {
                        if let Some(job) = jobs.get(id) {
                            let token = msg["token"].as_u64().unwrap_or_default() as usize;
                            let _ = job
                                .decisions
                                .try_send(Decision::Approval(token, msg["allow"] == true));
                        }
                    }
                    "inspection" => {
                        if let Some(job) = jobs.get(id) {
                            let token = msg["token"].as_u64().unwrap_or_default() as usize;
                            if let Some(text) =
                                msg["text"].as_str().filter(|s| s.len() <= 64 * 1024)
                            {
                                let _ = job
                                    .decisions
                                    .try_send(Decision::Preview(token, text.into()));
                            }
                        }
                    }
                    "cancel" => {
                        if let Some(job) = jobs.remove(id) {
                            job.handle.abort();
                            send(json!({"type":"done","id":id,"cancelled":true}));
                        }
                    }
                    "start" if ready && !check => {
                        let id = msg["job"]["id"].as_str().unwrap_or_default().to_owned();
                        if jobs.contains_key(&id) {
                            return;
                        }
                        let job = match serde_json::from_value::<Job>(msg["job"].take()) {
                            Ok(j) if !id.is_empty() && id.len() < 100 => j,
                            _ => {
                                send(
                                    json!({"type":"done","id":id,"error":"Invalid job settings."}),
                                );
                                return;
                            }
                        };
                        let tab = job.tab.clone();
                        let busy = !tab.is_empty() && jobs.values().any(|j| j.tab == tab);
                        if jobs.len() >= 6 || busy {
                            send(json!({
                                "type":"done", "id":id,
                                "error":"Wait for the current request to finish."
                            }));
                            return;
                        }
                        let (tx, rx) = mpsc::channel(2);
                        let emit = proxy.clone();
                        let job_id = id.clone();
                        let output: Emit = Arc::new(move |data| {
                            let _ = emit.send_event(Action::Output(job_id.clone(), data));
                        });
                        let complete = proxy.clone();
                        let engine = engine.clone();
                        let key = id.clone();
                        let handle = runtime.spawn(async move {
                            let result = engine.run(job, output, rx).await;
                            let _ = complete.send_event(Action::Finished(key, result));
                        });
                        jobs.insert(
                            id,
                            Running {
                                handle,
                                decisions: tx,
                                tab,
                            },
                        );
                    }
                    _ => (),
                }
            }
            _ => (),
        }
    })
}
