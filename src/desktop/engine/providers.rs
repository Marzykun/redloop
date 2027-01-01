//! Only the settings action can create an endpoint. Chat jobs carry an
//! opaque route ID, never a URL, key or name of a user environment variable.
use super::{PROFILES, Result, Value, json, storage};
use serde::{Deserialize, Serialize};
use std::{net::IpAddr, path::Path, sync::RwLock};

// A process has one locked workspace. The native browser and workspace
// writer also consult this registry to block accidental secret disclosure.
static CUSTOM: RwLock<Vec<Entry>> = RwLock::new(Vec::new());
const MAX_PROVIDERS: usize = 64;
pub(super) const KEYLESS: &str = "\0";

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    id: String,
    name: String,
    base: String,
    model: String,
    key: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum Change {
    Add {
        name: String,
        base: String,
        model: String,
        key: String,
    },
    Rotate {
        id: String,
        key: String,
    },
    Remove {
        id: String,
    },
}

pub(super) struct Endpoint {
    pub id: String,
    pub label: String,
    pub root: String,
    pub model: String,
    token: Option<String>,
}

impl Endpoint {
    pub fn local(&self) -> bool {
        endpoint(&self.root).is_ok_and(|(_, local)| local)
    }
    pub fn key(&self) -> Result<&str> {
        self.token.as_deref().ok_or_else(|| {
            format!(
                "Set {}_API_KEY in your Windows user variables, then refresh providers.",
                self.id.to_ascii_uppercase()
            )
        })
    }
}

pub(super) fn authorize(request: reqwest::RequestBuilder, key: &str) -> reqwest::RequestBuilder {
    if key == KEYLESS {
        request
    } else {
        request.bearer_auth(key)
    }
}

pub(super) fn resolve(id: &str) -> Result<Endpoint> {
    if let Some(p) = PROFILES.iter().find(|p| p.id == id) {
        return Ok(Endpoint {
            id: id.into(),
            label: p.label.into(),
            root: p.root.into(),
            model: p.model.into(),
            token: storage::key(p.id),
        });
    }
    let entries = CUSTOM.read().unwrap();
    let entry = entries
        .iter()
        .find(|p| p.id == id)
        .ok_or("Provider unavailable. Choose an enabled model.")?;
    Ok(Endpoint {
        id: entry.id.clone(),
        label: entry.name.clone(),
        root: entry.base.clone(),
        model: entry.model.clone(),
        token: Some(if entry.key.is_empty() {
            KEYLESS.into()
        } else {
            entry.key.clone()
        }),
    })
}

pub(super) fn route_name(id: &str) -> String {
    CUSTOM
        .read()
        .unwrap()
        .iter()
        .find(|p| p.id == id)
        .map_or_else(|| id.to_owned(), |p| p.name.clone())
}
pub(super) fn route_id(name: &str) -> String {
    CUSTOM
        .read()
        .unwrap()
        .iter()
        .find(|p| p.name.eq_ignore_ascii_case(name))
        .map_or_else(|| name.to_ascii_lowercase(), |p| p.id.clone())
}
pub(super) fn public_profiles() -> Vec<Value> {
    let mut rows: Vec<_> = PROFILES
        .iter()
        .map(|p| {
            json!({
                "id":p.id, "name":p.label, "model":p.model, "base":p.root,
                "configured":storage::key(p.id).is_some()
            })
        })
        .collect();
    rows.extend(CUSTOM.read().unwrap().iter().map(Entry::public));
    rows
}

pub(super) fn mentions_key(text: &str) -> bool {
    CUSTOM
        .read()
        .unwrap()
        .iter()
        .any(|entry| !entry.key.is_empty() && text.contains(&entry.key))
}

fn endpoint(raw: &str) -> Result<(String, bool)> {
    const INVALID: &str =
        "Enter an API base URL without credentials, query parameters or fragments.";
    let raw = raw.trim();
    if raw.len() > 1024
        || raw.chars().any(|c| c.is_control() || c.is_whitespace())
        || raw.contains(['\\', '@'])
        || !raw.contains("://")
    {
        return Err(INVALID.into());
    }
    let url = reqwest::Url::parse(raw).map_err(|_| INVALID)?;
    let host = url.host_str().ok_or(INVALID)?;
    let local = host == "localhost"
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if url.scheme() != "https" && !(local && url.scheme() == "http") {
        return Err("Use HTTPS for a remote API. HTTP is only supported on loopback.".into());
    }
    if url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(INVALID.into());
    }
    let base = url.as_str().trim_end_matches('/');
    let lower = base.to_ascii_lowercase();
    if lower.ends_with("/chat/completions") || lower.ends_with("/models") {
        return Err(
            "Use the API root, for example https://example.com/v1. Redloop appends the operation."
                .into(),
        );
    }
    Ok((base.into(), local))
}

impl Entry {
    fn public(&self) -> Value {
        json!({"id":self.id,"name":self.name,"base":self.base,"model":self.model,
               "configured":true,"custom":true,"keyless":self.key.is_empty()})
    }

    fn validate(&mut self) -> Result<()> {
        self.name = self.name.trim().to_owned();
        self.model = self.model.trim().to_owned();
        self.key = self.key.trim().to_owned();
        if self.name.is_empty()
            || self.name.len() > 32
            || !self
                .name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            || self.name.to_ascii_lowercase().starts_with("custom-")
        {
            return Err(
                "Use 1–32 letters, numbers, dashes or underscores. The custom- prefix is reserved."
                    .into(),
            );
        }
        if self.model.is_empty()
            || self.model.len() > 200
            || self
                .model
                .chars()
                .any(|c| c.is_whitespace() || c.is_control())
        {
            return Err("Enter an exact default model ID up to 200 bytes without spaces.".into());
        }
        let (base, local) = endpoint(&self.base)?;
        self.base = base;
        if !local && self.key.is_empty() {
            return Err("Enter the API key for this hosted provider.".into());
        }
        if self.key.len() > 8192 || !self.key.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("Use a bearer key without spaces or line breaks.".into());
        }
        for value in [&self.base, &self.model, &self.name] {
            if (!self.key.is_empty() && value.contains(&self.key)) || super::mentions_key(value) {
                return Err("Keep API keys out of provider names, URLs and model IDs.".into());
            }
        }
        Ok(())
    }
}

fn unique(entries: &[Entry], name: &str) -> Result<()> {
    if PROFILES.iter().any(|p| p.id.eq_ignore_ascii_case(name))
        || entries.iter().any(|p| p.name.eq_ignore_ascii_case(name))
    {
        return Err("That provider name is already in use.".into());
    }
    Ok(())
}

fn read(dir: &Path) -> Result<Vec<Entry>> {
    let value = storage::read(&dir.join("Providers"))?;
    if value.is_null() {
        return Ok(Vec::new());
    }
    const INVALID: &str = "Could not read the protected provider list. The file was preserved.";
    let data: Vec<Entry> = serde_json::from_value(value).map_err(|_| INVALID)?;
    let mut checked = Vec::new();
    if data.len() > MAX_PROVIDERS {
        return Err(INVALID.into());
    }
    for mut entry in data {
        unique(&checked, &entry.name)?;
        entry.validate()?;
        if !entry
            .id
            .strip_prefix("custom-")
            .is_some_and(|id| id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit()))
            || checked.iter().any(|p| p.id == entry.id)
        {
            return Err(INVALID.into());
        }
        checked.push(entry);
    }
    Ok(checked)
}

pub(in crate::desktop) fn initialize(dir: &Path) -> Result<()> {
    let entries = read(dir)?;
    *CUSTOM.write().unwrap() = entries;
    Ok(())
}

fn apply(list: &mut Vec<Entry>, change: Change) -> Result<String> {
    match change {
        Change::Add {
            name,
            base,
            model,
            key,
        } => {
            if list.len() >= MAX_PROVIDERS {
                return Err("The provider list is full.".into());
            }
            let mut bytes = [0; 12];
            getrandom::fill(&mut bytes).map_err(|_| "Could not allocate a provider ID.")?;
            let id = format!("custom-{}", bytes.map(|b| format!("{b:02x}")).concat());
            let mut row = Entry {
                id: id.clone(),
                name,
                base,
                model,
                key,
            };
            row.validate()?;
            unique(list, &row.name)?;
            list.push(row);
            Ok(id)
        }
        Change::Rotate { id, key } => {
            let row = list
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or("Unknown custom provider.")?;
            row.key = key;
            row.validate()?;
            Ok(id)
        }
        Change::Remove { id } => {
            let index = list
                .iter()
                .position(|p| p.id == id)
                .ok_or("Unknown custom provider.")?;
            list.remove(index);
            Ok(id)
        }
    }
}

// Settings actions run serially on the desktop event loop. Save a complete
// candidate before publishing it, keeping the previous state on write failure.
pub(in crate::desktop) fn change(dir: &Path, value: Value) -> Result<String> {
    let change: Change = serde_json::from_value(value).map_err(|_| "Invalid provider settings.")?;
    let mut next = CUSTOM.read().unwrap().clone();
    let id = apply(&mut next, change)?;
    let data = serde_json::to_vec(&next).map_err(|_| "Invalid provider list.")?;
    storage::save_providers(dir, &data)?;
    *CUSTOM.write().unwrap() = next;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desktop::{Emit, Engine, Job};
    use std::{
        fs,
        sync::{Arc, Mutex},
    };
    use tokio::{
        io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
        sync::mpsc,
    };

    #[test]
    fn local_or_https_roots_only() {
        for raw in [
            "http://example.invalid/v1",
            "http://localhost.example.invalid/v1",
            "https://api.example.invalid/v1?token=123",
            "https://a.invalid/#x",
            "https://user@example.invalid/v1",
            "https://user:password@a.invalid/v1",
            "javascript:alert(1)",
            "file:///C:/private",
            "https://example.invalid/v1/chat/completions",
            "https://example.invalid/v1/models/",
            "https://example.invalid/\nother",
        ] {
            assert!(endpoint(raw).is_err(), "{raw}");
        }
        for local in [
            "http://localhost:8080/v1",
            "http://127.0.0.1:11434/v1",
            "http://[::1]:1234/v1",
        ] {
            assert!(endpoint(local).unwrap().1);
        }
        assert_eq!(
            endpoint("https://Example.invalid/api/v1///").unwrap(),
            ("https://example.invalid/api/v1".to_owned(), false)
        );
        let mut entries = Vec::new();
        for (name, key) in [
            ("My API", "dummy-fixture"),
            ("SABLE", "dummy-fixture"),
            ("other", ""),
            ("bad", "bad\nheader"),
        ] {
            assert!(
                apply(
                    &mut entries,
                    Change::Add {
                        name: name.to_owned(),
                        base: "https://example.invalid/v1".into(),
                        model: "test".into(),
                        key: key.to_owned()
                    }
                )
                .is_err()
            );
        }
        assert!(entries.is_empty());
        assert!(
            serde_json::from_value::<Change>(
                json!({"action":"rotate","id":"sable","key":"test","base":"https://invalid.test"})
            )
            .is_err()
        );
    }

    #[tokio::test]
    async fn protected_custom_provider_discovery_chat_rotation_and_removal() {
        const SECRET: &str = "fixture-secret-for-redloop-test";
        let dir = std::env::temp_dir().join(format!(
            "redloop-vault-{}-{}",
            std::process::id(),
            getrandom::u64().unwrap()
        ));
        fs::create_dir(&dir).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            for n in 0..3 {
                let (mut socket, _) =
                    tokio::time::timeout(std::time::Duration::from_secs(5), listener.accept())
                        .await
                        .unwrap()
                        .unwrap();
                let mut input = BufReader::new(&mut socket);
                let mut headers = String::new();
                while !headers.ends_with("\r\n\r\n") {
                    assert!(input.read_line(&mut headers).await.unwrap() > 0);
                }
                let headers = headers.to_ascii_lowercase();
                if n == 0 {
                    assert!(headers.contains(&format!("authorization: bearer {SECRET}")));
                } else {
                    assert!(!headers.contains("authorization:"));
                }
                let body=if n<2 {
                    assert!(headers.starts_with("get /v1/models "));
                    json!({"data":[{"id":"test-model"}]})
                } else {
                    assert!(headers.starts_with("post /v1/chat/completions "));
                    let len=headers.lines().find_map(|line|line.strip_prefix("content-length: ")).unwrap().parse().unwrap();
                    let mut bytes=vec![0;len];
                    input.read_exact(&mut bytes).await.unwrap();
                    let req:Value=serde_json::from_slice(&bytes).unwrap();
                    assert_eq!(req["model"],"test-model");
                    assert_eq!(req["messages"][1]["content"],"Local test");
                    assert!(!req.to_string().contains(SECRET));
                    json!({"choices":[{"message":{"role":"assistant","content":"Local reply"}}],"usage":{"prompt_tokens":25,"completion_tokens":2}})
                }.to_string();
                socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
            }
        });
        let add = json!({"action":"add","name":"LocalResearch","base":base,"model":"test-model","key":SECRET});
        let id = change(&dir, add.clone()).unwrap();
        assert!(change(&dir, add.clone()).is_err());
        assert!(change(&dir, json!({"action":"remove","id":"sable"})).is_err());
        assert!(storage::save(&dir, &json!({"draft":SECRET})).is_err());
        assert!(!dir.join("workspace.bin").exists());
        assert!(mentions_key(SECRET));
        let bytes = fs::read(dir.join("Providers/workspace.bin")).unwrap();
        assert!(!bytes.windows(SECRET.len()).any(|b| b == SECRET.as_bytes()));
        initialize(&dir).unwrap();
        assert_eq!(route_id("localresearch"), id);
        assert_eq!(route_name(&id), "LocalResearch");
        let public = public_profiles();
        assert!(!json!(public).to_string().contains(SECRET));
        assert_eq!(public.last().unwrap()["id"], id);
        let engine = Engine::new().unwrap();
        assert_eq!(engine.catalog(&id).await.unwrap()[0]["id"], "test-model");
        change(&dir, json!({"action":"rotate","id":id,"key":""})).unwrap();
        assert_eq!(resolve(&id).unwrap().key().unwrap(), KEYLESS);
        assert_eq!(engine.catalog(&id).await.unwrap()[0]["id"], "test-model");
        let job=serde_json::from_value::<Job>(json!({"id":"custom-test","tab":"only","kind":"chat","provider":id,"localOnly":true,"prompt":"Local test"})).unwrap();
        assert!(job.local_only);
        let results = Arc::new(Mutex::new(Vec::new()));
        let record = results.clone();
        let emit: Emit = Arc::new(move |e| record.lock().unwrap().push(e));
        engine.run(job, emit, mpsc::channel(1).1).await.unwrap();
        server.await.unwrap();
        assert!(
            results
                .lock()
                .unwrap()
                .iter()
                .any(|v| v["usage"]["provider"] == id)
        );
        change(&dir, json!({"action":"remove","id":id})).unwrap();
        let other = change(&dir, add).unwrap();
        assert_ne!(id, other);
        assert!(resolve(&id).is_err());
        change(&dir, json!({"action":"remove","id":other})).unwrap();
        assert!(read(&dir).unwrap().is_empty());
        fs::remove_file(dir.join("Providers/workspace.bin")).unwrap();
        fs::remove_dir(dir.join("Providers")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
