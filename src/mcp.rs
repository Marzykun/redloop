use crate::Result;
use loopctl::mcp::{McpClient, McpTool, McpToolProvider};
use loopctl::tool::{Tool, ToolContext, ToolSchema};
use rmcp::{ServiceExt, transport::TokioChildProcess};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, fs, io::ErrorKind, process::Stdio, time::Duration};
use tokio::{process::Command, time::timeout};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    #[serde(rename = "mcpServers")]
    servers: BTreeMap<String, Server>,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Server {
    Stdio {
        command: String,
        #[serde(default)]
        args: Vec<String>,
        #[serde(default)]
        env: BTreeMap<String, String>,
    },
    Http {
        url: String,
    },
}

impl Server {
    async fn connect(self) -> Result<McpToolProvider> {
        let client = match self {
            Self::Http { url } => McpClient::http_sse(url)
                .await
                .map_err(|_| "Streamable HTTP connection or initialization failed".to_owned())?,
            Self::Stdio { command, args, env } => {
                // A provider list is always incomplete. Inherit only process
                // essentials, then apply the trusted server's explicit settings.
                let mut child = Command::new(&command);
                child.env_clear();
                for name in [
                    "PATH",
                    "PATHEXT",
                    "SystemRoot",
                    "WINDIR",
                    "COMSPEC",
                    "TEMP",
                    "TMP",
                    "TMPDIR",
                    "HOME",
                    "USERPROFILE",
                    "APPDATA",
                    "LOCALAPPDATA",
                    "PROGRAMFILES",
                    "PROGRAMDATA",
                    "LANG",
                    "LC_ALL",
                    "LC_CTYPE",
                    "TZ",
                    "XDG_RUNTIME_DIR",
                ] {
                    if let Some(value) = std::env::var_os(name) {
                        child.env(name, value);
                    }
                }
                child.args(args).envs(env).env_remove("REDLOOP_API_KEY");
                let (transport, _) = TokioChildProcess::builder(child)
                    .stderr(Stdio::null())
                    .spawn()
                    .map_err(|e| format!("cannot start {command:?}: {e}"))?;
                let service = ().serve(transport).await.map_err(|_| {
                    "stdio initialization failed; check command and arguments".to_owned()
                })?;
                McpClient::from_service(service)
            }
        };
        McpToolProvider::connect(client, None)
            .await
            // Scans routinely outlast loopctl's one-minute default.
            .map(|p| p.with_call_timeout(Duration::from_secs(30 * 60)))
            .map_err(|_| "tools/list failed; check server support and tool schemas".to_owned())
    }
}

#[derive(Default)]
pub struct Tools(BTreeMap<String, (String, McpTool)>);

impl Tools {
    pub async fn load() -> Result<Self> {
        let bytes = match fs::read("mcp.json") {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(format!("cannot read mcp.json: {e}")),
        };
        let config: Config = serde_json::from_slice(&bytes).map_err(|e| {
            format!("invalid mcp.json: {e}; expected command/args/env or url for each server")
        })?;
        let mut tools = Self::default();
        for (server, spec) in config.servers {
            let provider = timeout(Duration::from_secs(30), spec.connect())
                .await
                .map_err(|_| format!("MCP server {server:?} timed out during startup"))?
                .map_err(|e| format!("MCP server {server:?}: {e}"))?;
            for tool in provider.tools() {
                let name = tool.name();
                if name.is_empty()
                    || name.len() > 64
                    || !name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                {
                    return Err(format!(
                        "MCP server {server:?} has unsupported function name {name:?} (expected 1-64 letters, digits, _ or -)"
                    ));
                }
                if let Some((first, _)) = tools.0.get(name) {
                    return Err(format!(
                        "duplicate tool {name:?} from MCP servers {first:?} and {server:?}; rename one or remove a server"
                    ));
                }
                tools
                    .0
                    .insert(name.to_owned(), (server.clone(), tool.clone()));
            }
        }
        Ok(tools)
    }

    pub fn definitions(&self) -> Vec<Value> {
        definitions(self.0.values().map(|(_, tool)| tool.schema()).collect())
    }

    pub async fn call(&self, name: &str, args: Value) -> String {
        let Some((_, tool)) = self.0.get(name) else {
            return "Unknown tool".into();
        };
        match tool.call(args, &ToolContext::default()).await {
            Ok(out) if out.is_error => format!("Tool error: {}", out.text_content()),
            Ok(out) => out.text_content(),
            Err(_) => "MCP call failed; check the server and arguments".into(),
        }
    }
}

fn definitions(mut schemas: Vec<ToolSchema>) -> Vec<Value> {
    schemas.sort_by(|a, b| a.tool.cmp(&b.tool));
    schemas
        .into_iter()
        .map(|schema| {
            let mut tool = json!({"type":"function","function":{
                "name":schema.tool,"description":schema.description,"parameters":schema.input_schema
            }});
            // Also canonicalize nested objects when a dependency enables preserve_order.
            tool.sort_all_objects();
            tool
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_order_and_nested_key_order_do_not_change_wire_bytes() {
        let schema = |name: &str, input_schema| ToolSchema::new(name, "", input_schema);
        let a = || schema("alpha", json!({"type":"object"}));
        let left = definitions(vec![
            schema("zulu", json!({"properties":{"z":{},"a":{}}})),
            a(),
        ]);
        let right = definitions(vec![
            a(),
            schema("zulu", json!({"properties":{"a":{},"z":{}}})),
        ]);
        assert_eq!(left[0]["function"]["name"], "alpha");
        assert_eq!(
            serde_json::to_vec(&left).unwrap(),
            serde_json::to_vec(&right).unwrap()
        );
    }

    #[test]
    fn example_is_valid() {
        let config: Config = serde_json::from_str(include_str!("../mcp.json.example")).unwrap();
        assert_eq!(config.servers.len(), 2);
    }
}
