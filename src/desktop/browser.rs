//! Opt-in Chrome / Edge native messaging, with a local-only named pipe.
//! No HTTP server, remote debugging port, browser profile or cookie access.
use super::storage;
use crate::Result;
use serde_json::{Value, json};
use std::{
    ffi::OsStr,
    fs,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
    sync::{mpsc, oneshot},
    task::JoinHandle,
    time::timeout,
};
use windows_sys::Win32::System::Registry::{
    HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW,
};

const HOST: &str = "com.marzykun.redloop";
const EXT: &str = "chrome-extension://imibgnopidhblblopfhmfokeoehcpeaa/";
const PIPE: &str = r"\\.\pipe\redloop-";
const MAX: usize = 64 * 1024;
const ROOTS: [&str; 2] = [
    r"Software\Google\Chrome\NativeMessagingHosts",
    r"Software\Microsoft\Edge\NativeMessagingHosts",
];
const MISSING: &str = "No tab connected. Open Extensions and link one page first.";

type Notify = Arc<dyn Fn() + Send + Sync>;
struct Read {
    args: Value,
    reply: oneshot::Sender<Result<String>>,
}
#[derive(Default)]
struct State {
    link: Option<mpsc::Sender<Read>>,
    origin: String,
    task: Option<JoinHandle<()>>,
    generation: u64,
}
#[derive(Default, Clone)]
pub struct Browser {
    state: Arc<Mutex<State>>,
}

fn directory() -> Result<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .ok_or("Cannot find the app folder.".into())
}
fn vault() -> Result<PathBuf> {
    Ok(storage::folder()?.join("TabLink"))
}
fn manifest() -> Result<PathBuf> {
    Ok(vault()?.join("native-host.json"))
}
fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain([0]).collect()
}

fn registered(key: &[u16]) -> Option<PathBuf> {
    let mut data = vec![0u16; 32768];
    let mut n = std::mem::size_of_val(data.as_slice()) as u32;
    // SAFETY: key is null-terminated. n is the capacity in bytes, set by RegGetValueW on return.
    let code = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            std::ptr::null(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            data.as_mut_ptr().cast(),
            &mut n,
        )
    };
    if code != 0 {
        return None;
    }
    String::from_utf16(&data[..(n as usize / 2).saturating_sub(1)])
        .ok()
        .map(PathBuf::from)
}

fn research_binary() -> Result<PathBuf> {
    Ok(directory()?.join(r"browser\chrome-win64\chrome.exe"))
}

pub fn open_research_browser() -> Result<()> {
    let binary = research_binary()?;
    let extension = directory()?.join("extension");
    if !binary.is_file() || !extension.join("setup.html").is_file() {
        return Err("Install the optional Redloop Browser first.".into());
    }
    let profile = storage::folder()?.join("ResearchProfile");
    std::process::Command::new(binary)
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg(format!("--load-extension={}", extension.display()))
        .args([
            "--no-first-run",
            "--no-default-browser-check",
            "--new-window",
        ])
        .arg(format!("{EXT}setup.html"))
        .spawn()
        .map_err(|_| "Could not open Redloop Browser.")?;
    Ok(())
}

pub fn configure_browser(on: bool) -> Result<()> {
    let file = manifest()?;
    let host = directory()?.join("redloop-browser.exe");
    let keys = ROOTS.map(|root| wide(format!(r"{root}\{HOST}")));
    if on {
        if !host.is_file() || !directory()?.join("extension/manifest.json").is_file() {
            return Err(
                "The browser helper is missing. Install the complete Redloop package.".into(),
            );
        }
        if keys
            .iter()
            .any(|key| registered(key).is_some_and(|p| p != file))
        {
            return Err("Another installation owns this browser registration.".into());
        }
        fs::create_dir_all(vault()?).map_err(|_| "Cannot create the browser link folder.")?;
        let data = json!({"name":HOST,"description":"Redloop Tab Link","type":"stdio","path":host,"allowed_origins":[EXT]});
        fs::write(&file, data.to_string())
            .map_err(|_| "Cannot write the browser host manifest.")?;
    }
    for key in &keys {
        let path = wide(&file);
        if !on && registered(key).as_ref() != Some(&file) {
            continue;
        }
        // SAFETY: only the default value of this application's HKCU host entry is changed.
        let code = unsafe {
            if on {
                RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    key.as_ptr(),
                    std::ptr::null(),
                    REG_SZ,
                    path.as_ptr().cast(),
                    (path.len() * 2) as u32,
                )
            } else {
                RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), std::ptr::null())
            }
        };
        if code != 0 {
            return Err(
                "Could not change the browser registration for this Windows account.".into(),
            );
        }
    }
    if !on {
        let _ = fs::remove_file(file);
        let _ = fs::remove_file(vault()?.join("workspace.bin"));
    }
    Ok(())
}

pub async fn relay() -> Result<()> {
    if std::env::args().nth(1).as_deref() != Some(EXT) {
        return Err("Unknown extension.".into());
    }
    let record = storage::read(&vault()?)?;
    let path = record["pipe"]
        .as_str()
        .filter(|v| {
            v.strip_prefix(PIPE)
                .is_some_and(|tail| tail.len() == 48 && tail.bytes().all(|b| b.is_ascii_hexdigit()))
        })
        .ok_or(MISSING)?;
    let pipe = ClientOptions::new().open(path).map_err(|_| MISSING)?;
    let (mut reader, mut writer) = tokio::io::split(pipe);
    let mut input = tokio::io::stdin();
    let mut output = tokio::io::stdout();
    let result = tokio::select! {
        v=tokio::io::copy(&mut input,&mut writer)=>v,
        v=tokio::io::copy(&mut reader,&mut output)=>v,
    };
    let _ = output.flush().await;
    result
        .map(|_| ())
        .map_err(|_| "Browser link closed.".into())
}

async fn recv(stream: &mut (impl AsyncRead + Unpin)) -> Result<Value> {
    let size = stream.read_u32_le().await.map_err(|_| MISSING)? as usize;
    if !(1..=MAX).contains(&size) {
        return Err("Invalid message size.".into());
    }
    let mut data = vec![0; size];
    stream.read_exact(&mut data).await.map_err(|_| MISSING)?;
    serde_json::from_slice(&data).map_err(|_| "Invalid browser message.".into())
}
async fn send(stream: &mut (impl AsyncWrite + Unpin), v: Value) -> Result<()> {
    let data = v.to_string();
    stream
        .write_u32_le(data.len() as u32)
        .await
        .map_err(|_| MISSING)?;
    stream
        .write_all(data.as_bytes())
        .await
        .map_err(|_| MISSING)?;
    stream.flush().await.map_err(|_| MISSING.to_owned())
}
fn command(args: &Value) -> Result<Value> {
    let view = args["view"].as_str().unwrap_or("text");
    let query = args["query"].as_str().unwrap_or("").trim();
    let offset = args["offset"].as_u64().unwrap_or(0);
    if !matches!(view, "find" | "text" | "headings")
        || query.encode_utf16().count() > 180
        || (view == "find" && query.is_empty())
        || offset > 200000
        || !args.as_object().is_some_and(|m| {
            m.keys()
                .all(|k| matches!(k.as_str(), "view" | "query" | "offset"))
        })
    {
        return Err("Only page text, headings and literal searches are supported.".into());
    }
    Ok(json!({"type":"read","view":view,"query":query,"offset":offset}))
}

impl Browser {
    pub fn status(&self) -> Value {
        let state = self.state.lock().unwrap();
        let dir = directory().ok().map(|p| p.join("extension"));
        json!({"type":"browser","enabled":state.task.as_ref().is_some_and(|t|!t.is_finished()),
            "connected":state.link.is_some(),"origin":state.origin,"directory":dir,
            "researchBrowser":research_binary().is_ok_and(|p| p.is_file())})
    }

    pub fn setup(&self, on: bool, notify: Notify) -> Result<()> {
        let mut state = self.state.lock().unwrap();
        if let Some(task) = state.task.take() {
            task.abort()
        }
        state.link = None;
        state.origin.clear();
        state.generation += 1;
        let generation = state.generation;
        if !on {
            return configure_browser(false);
        }
        let mut random = [0; 24];
        getrandom::fill(&mut random).map_err(|_| "Cannot initialize a local link.")?;
        let name = format!("{PIPE}{}", random.map(|n| format!("{n:02x}")).concat());
        let mut pipe = ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .create(&name)
            .map_err(|_| "Cannot create the local named pipe.")?;
        configure_browser(true)?;
        if let Err(error) = storage::save(&vault()?, &json!({"pipe":name})) {
            let _ = configure_browser(false);
            return Err(error);
        }
        let broker = self.clone();
        state.task = Some(tokio::spawn(async move {
            while pipe.connect().await.is_ok() {
                let _ = broker.session(&mut pipe, generation, notify.clone()).await;
                {
                    let mut state = broker.state.lock().unwrap();
                    if state.generation != generation {
                        return;
                    }
                    state.link = None;
                    state.origin.clear();
                }
                notify();
                let _ = pipe.disconnect();
            }
        }));
        Ok(())
    }
    pub fn restore(&self, notify: Notify) -> Result<()> {
        let file = manifest()?;
        if file.is_file()
            && ROOTS
                .iter()
                .any(|root| registered(&wide(format!(r"{root}\{HOST}"))).as_ref() == Some(&file))
        {
            self.setup(true, notify)?
        }
        Ok(())
    }
    async fn session(
        &self,
        pipe: &mut NamedPipeServer,
        generation: u64,
        notify: Notify,
    ) -> Result<()> {
        let hello = timeout(Duration::from_secs(5), recv(pipe))
            .await
            .map_err(|_| MISSING)??;
        if hello == json!({"type":"ping"}) {
            // Let the native relay consume the frame before disconnecting.
            send(pipe, json!({"type":"pong"})).await?;
            let _ = timeout(Duration::from_secs(2), recv(pipe)).await;
            return Ok(());
        }
        let origin = hello["origin"]
            .as_str()
            .and_then(|v| reqwest::Url::parse(v).ok())
            .filter(|url| matches!(url.scheme(), "http" | "https") && url.host_str().is_some())
            .ok_or(MISSING)?
            .origin()
            .ascii_serialization();
        if hello["type"] != "hello" || origin.len() > 300 || hello["origin"] != origin {
            return Err("Invalid page origin.".into());
        }
        let (tx, mut rx) = mpsc::channel::<Read>(4);
        {
            let mut state = self.state.lock().unwrap();
            if state.generation != generation {
                return Err(MISSING.into());
            }
            state.origin = origin.clone();
            state.link = Some(tx);
        }
        send(pipe, json!({"type":"ready"})).await?;
        notify();
        let mut sequence = 0usize;
        loop {
            let read = tokio::select! {
                _=recv(pipe)=>break,
                next=rx.recv()=>match next{Some(input)=>input,None=>break}
            };
            if read.reply.is_closed() {
                continue;
            }
            sequence += 1;
            let mut cmd = read.args;
            cmd["id"] = json!(sequence);
            send(pipe, cmd).await?;
            let result = timeout(Duration::from_secs(10), recv(pipe))
                .await
                .map_err(|_| MISSING)??;
            if result["id"] != sequence || result["type"] != "result" {
                return Err("Invalid page response.".into());
            }
            let data = if let Some(content) = result["text"].as_str() {
                let text = crate::display(content, "\0");
                let suffix = result["more"]
                    .as_u64()
                    .map(|n| format!("\nNext offset {n}"))
                    .unwrap_or_default();
                if super::engine::mentions_key(&text) {
                    Err("This page includes a configured key.".into())
                } else {
                    Ok(crate::chat::cap(format!(
                        "Page on {origin}\n{text}{suffix}"
                    )))
                }
            } else {
                Err("The page is unavailable. Reconnect the tab.".into())
            };
            let _ = read.reply.send(data);
        }
        Ok(())
    }
    pub async fn read(&self, args: &Value) -> Result<String> {
        let tx = self.state.lock().unwrap().link.clone().ok_or(MISSING)?;
        let (reply, rx) = oneshot::channel();
        tx.try_send(Read {
            args: command(args)?,
            reply,
        })
        .map_err(|_| "Browser is busy or disconnected.")?;
        timeout(Duration::from_secs(12), rx)
            .await
            .map_err(|_| "Page read timed out.")?
            .map_err(|_| MISSING)?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_read_operations() {
        assert!(command(&json!({"view":"find","query":"test"})).is_ok());
        assert!(command(&json!({"view":"text","url":"https://example.org"})).is_err());
        assert!(command(&json!({"view":"click"})).is_err());
        assert!(command(&json!({"view":"find","query":""})).is_err());
    }
    #[tokio::test]
    async fn desktop_session_links_only_a_valid_origin_and_correlates_reads() {
        let path = format!("{PIPE}test-{}", std::process::id());
        let mut pipe = ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .create(&path)
            .unwrap();
        let mut client = ClientOptions::new().open(&path).unwrap();
        pipe.connect().await.unwrap();
        let browser = Browser::default();
        let broker = browser.clone();
        let server =
            tokio::spawn(async move { broker.session(&mut pipe, 0, Arc::new(|| {})).await });
        send(
            &mut client,
            json!({"type":"hello","origin":"https://example.invalid"}),
        )
        .await
        .unwrap();
        assert_eq!(recv(&mut client).await.unwrap()["type"], "ready");
        assert_eq!(browser.status()["origin"], "https://example.invalid");
        let request = browser.clone();
        let reply = tokio::spawn(async move {
            request
                .read(&json!({"view":"find","query":"Scope","offset":5}))
                .await
        });
        let packet = recv(&mut client).await.unwrap();
        assert_eq!(
            packet,
            json!({"type":"read","id":1,"view":"find","query":"Scope","offset":5})
        );
        send(
            &mut client,
            json!({"type":"result","id":1,"text":"Scope of review","more":220}),
        )
        .await
        .unwrap();
        let excerpt = reply.await.unwrap().unwrap();
        assert_eq!(
            excerpt,
            "Page on https://example.invalid\nScope of review\nNext offset 220"
        );
        let request = browser.clone();
        let rejected = tokio::spawn(async move { request.read(&json!({"view":"headings"})).await });
        assert_eq!(recv(&mut client).await.unwrap()["id"], 2);
        send(
            &mut client,
            json!({"type":"result","id":1,"text":"wrong result"}),
        )
        .await
        .unwrap();
        assert!(rejected.await.unwrap().is_err());
        assert!(server.await.unwrap().is_err());
    }

    #[tokio::test]
    async fn framing_rejects_oversized_browser_messages() {
        let (mut client, mut host) = tokio::io::duplex(512);
        send(&mut client, json!({"id":1})).await.unwrap();
        assert_eq!(recv(&mut host).await.unwrap()["id"], 1);
        client.write_u32_le(65537).await.unwrap();
        assert!(recv(&mut host).await.is_err());
    }
}
