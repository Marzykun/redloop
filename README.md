# Redloop

A lightweight Rust desktop app and CLI for AI-assisted security reviews and research. Compare reports locally, get a second opinion from another provider, and see how many input tokens the provider reused on each turn.

![Redloop Desktop showing a report comparison, subagent result, and token meter](docs/screenshots/workspace.png)

[Build on Windows](#build-the-windows-app) · [Terminal client](#terminal-quick-start) · [Research notes](desktop/RESEARCH.md) · [MIT license](LICENSE)

The screenshots use the production interface with simulated sessions, catalogs, rates and token counts. They illustrate the controls without publishing account data or implying a benchmark.

## Desktop quick start

Build the app using the [Windows instructions](#build-the-windows-app). Open **Redloop** from the Start menu after installing, or extract the complete `build\Redloop-Windows-x64.zip` and launch `Redloop.exe`. Keep the loader, browser helper and extension folder with the executable. The app uses the [Microsoft WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution). Node and Rust are build dependencies only.

**You can use all ten local tools without a provider key.** For chat, [connect a custom endpoint](#connect-a-custom-provider) or set a built-in key in Windows **Edit environment variables for your account**. Keep keys out of the source tree and chat history.

| Provider | Windows user variable |
| --- | --- |
| Abliteration | `ABLITERATION_API_KEY` |
| MartLLM | `MARTLLM_API_KEY` |
| Sable | `SABLE_API_KEY` |
| UncensoredLLM | `UNCENSOREDLLM_API_KEY` |
| Refuseless | `REFUSELESS_API_KEY` |

1. Open **Settings → Model providers**. Refresh keys after changing a variable. Expand a provider to fetch its model list. A key can be detected even when an account has no credit.
2. Search the list and switch models on or off. A hidden model stays out of **Choose model** and **@** until you enable it again. Stars pin shortcuts in the form **model (provider)**. Starred models keep their stars while hidden.
3. Press **Ctrl+M** to choose a model. Expand a provider, or select a favorite directly. Changing the model after sending opens a fresh session. Messages stay with their original provider.
4. Use **Ctrl+N** for a new vertical tab, **Ctrl+Shift+N** for a private tab, **Ctrl+Tab** to cycle and **Ctrl+B** to collapse the sidebar. **F2** opens session options. **Ctrl+K** searches sessions, tools and commands.

Redloop reads the configured provider’s `/models` endpoint on demand. Search and the @ menu can load several catalogs. Catalogs are saved for six hours before refresh. An unsuccessful refresh keeps the previous list. Use **Add an unlisted model ID** in Settings if the provider supports a model its catalog omits. Listing a model does not guarantee access or support for function calling.

| Choose model | Model providers |
| --- | --- |
| [![Provider picker, favorites and expanded model list](docs/screenshots/models.png)](docs/screenshots/models.png) | [![Per-model switches and favorite controls](docs/screenshots/settings.png)](docs/screenshots/settings.png) |

### Work in a project

Open the project name in the sidebar. On the first launch after upgrading to 0.5, previous sessions and cache tests appear in **Personal**. Choose **New project** for a separate set of chats, tests, notes, report drafts and spending limits. Switching projects clears scratch tools and the browser link. Provider credentials, model visibility, favorites, rates and plugin preferences are shared across projects. Projects organize work within one Windows account.

| Project overview | Model recommendations |
| --- | --- |
| [![Project tabs and daily limits](docs/screenshots/projects.png)](docs/screenshots/projects.png) | [![Compare measured models and connect a local server](docs/screenshots/recommendations.png)](docs/screenshots/recommendations.png) |

- **Models** ranks enabled models using completed regular chats and cache tests in this project. Compare output tokens per second including wait time, measured follow-up cache reuse, or estimated cost for 1,000 input and 250 output tokens. A missing cache count stays unknown. The cost comparison uses full input rates when follow-up counts are incomplete. Pinned MartLLM routes have separate rows and retain their pin in new chats. **Use recommendation** opens a fresh chat without sending a prompt. Private chats and worker requests stay out of these rankings.
- **[Memory](docs/screenshots/memory.png)** saves notes, imported text or an answer you choose from a regular chat. Search runs locally and matches words in titles, source labels and text. Add an excerpt to the draft to review it before sending. Notes persist even when entered with a private tab open. Each project accepts 200 notes with up to 64 KiB of text per note and 2 MiB total.
- **Agents** lists pending reviews, active tasks, outcomes, model names, timing and estimated costs from project sessions. Open the originating chat to approve a task. Stopping a running turn also stops its parent. Older sessions may show usage without task text.
- **Report** assembles a Markdown document from your summary, selected notes and recommended actions. It numbers the evidence and includes a dated reference for each selected note. Review the full text before copying it. No model call is required.
- **Extensions** lets you enable or disable the built-in subagent, evidence inspection, browser excerpt and public research integrations. Changing the tool list can interrupt prompt cache reuse. The manager loads no third-party code.

### Use a local model

Start a trusted OpenAI-compatible server with a model already installed. Under **Projects → Models**, choose Ollama, LM Studio, llama.cpp or **Custom** for a different port. Enter the exact model ID and save the provider. Select the model to open a chat. Redloop does not download models or start servers.

Enable **Projects → Overview → Local models only** to restrict new model calls, workers, tests and catalog requests to loopback in that project. This also disables public lookups and browser excerpts. Existing chats remain readable. Check that the local server itself runs inference on your machine, since it can forward requests elsewhere. Keyless local endpoints default to zero API cost unless you set rates.

### Connect a custom provider

Open **Settings → Add provider**. Give the provider a short name such as `LocalLab`, enter its OpenAI-compatible API root (including any version path), its exact default model ID and its own Bearer key. Use HTTPS for a hosted service. A local server such as `http://localhost:11434/v1` can run without a key. HTTP is limited to loopback. Use a server you trust with the data you send.

Saving requests `GET /models`. Chat uses `POST /chat/completions`. Redloop keeps the default model available even when discovery fails. Use the provider’s settings to add unlisted model IDs, change the key or remove the provider. The same models work in **Choose model**, favorites, cache tests and explicit `@LocalLab/model-id` assignments.

The desktop stores custom entries separately in `%LOCALAPPDATA%\Redloop\Providers\workspace.bin` using Windows DPAPI. Saved provider metadata returned to the UI excludes credentials. Redirects are disabled. Changing the API root requires a new provider so old conversations cannot silently move to a different server. Removal deletes the local entry and key. It does not revoke the key at the provider or erase saved chats. The CLI has [separate endpoint settings](#build-and-verify).

[View the custom provider form](docs/screenshots/custom-provider.png)

### Ask another model

Start the message with `@`, type a provider or a model name, and choose with the arrow keys and Enter. For instance, type `@MartLLM deepseek`, select an enabled model, then type the task. Redloop inserts the exact `@Provider/model-id` route, including any slashes in the model ID. The @ button can also add a destination to an existing draft.

With **Tools** on, models that support function calling can look up enabled provider and model IDs, request an independent review, or ask to inspect local data or a linked tab. You can ask for a subagent in plain language. The explicit @ route also works with text-only models. The desktop app has no general shell tool.

- Review the destination, model and full task before allowing a subagent. Only the assigned task goes to the worker. The session transcript, brief, linked file and parent credentials are excluded. An assigned task can still contain sensitive text, so read it before approving.
- The worker has no tools or further delegation. **Review** passes its answer back to the parent. Both providers may charge. **Direct** sends one worker request and shows the result locally. That exchange stays out of the parent’s future prompts. A regular tab still saves the exchange locally.
- Denying an explicit @ request stops it before either model is contacted. When a model proposes delegation, the parent request that produced the proposal has already run.
- A standard turn allows up to three approved workers, with one request each and up to 2,048 output tokens requested per worker. Redloop never switches to a different model on failure.

[![Type @ and filter by provider or model](docs/screenshots/subagents.png)](docs/screenshots/subagents.png)

### Control API costs

**Projects → Overview** provides optional daily USD limits for one project and for all projects on this device. Set rates first. Blank or zero leaves a limit off. The ledger counts new desktop usage from this version forward, including cache tests and aggregate costs from private sessions. It resets at local midnight. CLI and other apps are outside the ledger.

With a limit active, each parent, worker and test request needs known rates. Redloop saves a reservation before sending, counting one input token per serialized request byte plus 256 at the higher input rate, plus the maximum output at the output rate. Standard chat output is capped at 1,024 tokens when a daily limit is active. Returned usage replaces the reservation when it can be priced. Cancellations, missing usage or uncertain billing can leave a reservation in the total. Unpriced calls made before enabling limits stay unpriced. **These are local estimates.** Provider tokenization, fees, remote usage and credits can change the actual bill.

- Choose **Direct · 1 call** on a standalone @ task to skip parent review. Set the preferred mode in **Settings → API costs**. Parent review remains the default.
- **Economy mode** requests a maximum of 1,024 output tokens per parent call, three parent calls and one worker call of up to 384 output tokens per turn. New Economy chats start with Tools off. Switch on what you need before the first parent message, or use @ without tools. **F2 → Request limits** overrides the mode for a session. Standard mode allows up to 16 parent calls and leaves the parent output limit to the provider. These limits do not cap input tokens, guarantee a dollar amount or apply to separate cache tests.
- Under **Settings → Model providers**, press **$** beside a model to set USD rates per million uncached input, cached input and output tokens. Estimates appear under replies, in the session meter and on the usage page. Unpriced or incomplete usage stays unknown. New requests remember their rates. Previously unpriced requests use the rates currently entered. The estimate excludes credits, subscriptions, cache writes and any separate service charges.
- Keep related prompts together, reuse a stable brief and avoid sending large files for small questions. Local inspection and linked file excerpts can keep unrelated content out of the prompt. There is no paid retry or automatic cache warming.

[View cost controls](docs/screenshots/costs.png) · [View a direct assignment](docs/screenshots/direct.png) · [OpenAI cost optimization guide](https://developers.openai.com/api/docs/guides/cost-optimization/)

### Chrome and Edge

1. Open **Extensions** and enable the browser connection. This registers the bundled native messaging helper for the current Windows account.
2. Copy the folder shown there. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, then use **Load unpacked** and select the copied folder.
3. Click **Redloop Tab Link** on the page you want to share, or press **Alt+Shift+L** if assigned. Keep Redloop running. Try **Preview locally** or ask a model with Tools enabled to summarize the headings.
4. Approve the exact excerpt before sharing. Click the extension again, navigate away, close the tab or turn off the connection to disconnect.

The extension reads one selected HTTP(S) tab. It can return visible page text, headings and a literal match. It skips forms and editable fields. Page text can still contain private information or misleading instructions. It has no model commands for navigation, form entry, script execution or cookie access. The local transport uses a Windows named pipe. There is no listening web server.

[View the Extensions panel](docs/screenshots/extensions.png) · [View a new session](docs/screenshots/home.png)

#### Optional separate Redloop Browser

To keep research separate from your regular profile, install Redloop with `-Install` and close the app. Run the following commands from the repository root. The installer copies an existing Windows x64 [Chrome for Testing](https://developer.chrome.com/blog/chrome-for-testing/) download. The optional runtime is separate from the app ZIP. Use a trusted copy, refresh it manually and use this browser for non-sensitive research.

~~~powershell
# Only if Playwright's Chrome for Testing is missing
node desktop/node_modules/playwright-core/cli.js install chromium --no-shell
$chrome = node -p "require('./desktop/node_modules/playwright-core').chromium.executablePath()"
.\desktop\install-browser.ps1 -ChromePath $chrome
~~~

Open **Redloop**, then **Redloop Browser** from Start or the app’s **Extensions** panel. The launcher uses its own profile in `%LOCALAPPDATA%\Redloop\ResearchProfile`. Its setup page checks the app connection without sharing a page. Use the extension on one HTTP(S) page at a time. The separate launcher does not change Edge settings. For a regular Edge profile, follow [Microsoft’s manual sideloading instructions](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading) with the extension folder shown in Redloop.

To verify an installed setup, disconnect any linked page and keep the desktop app open, then run `node desktop/check-installed-extension.mjs`. It loads the shipping extension in a disposable profile, checks native messaging and performs a synthetic handshake without reading web content. To remove the optional browser, close it, remove its Start shortcut and the installed `browser` directory. Keep the profile if it contains data you want. Disabling the connection in Extensions also removes the native registration for Edge and Chrome.

### Local security tools

![Local security tools](docs/screenshots/tools.png)

| Tool | Accepted input and limits |
| --- | --- |
| Event timeline | Order up to 10,000 timestamped events in UTC. Include an ISO date, time and explicit zone. Each event retains its original line number. |
| Defang indicators | Rewrite common HTTP(S) links, email addresses and IPv4 addresses for safer quoting. Review the result before publishing. |
| CVSS calculator | Calculate the base score and severity of a complete [FIRST CVSS v3.1](https://www.first.org/cvss/v3.1/specification-document) vector. Temporal and environmental fields are excluded. |
| Redact text | Mask common authorization headers, key assignments, private key blocks and token formats. Email and IPv4 masking is optional. Review the result for missed secrets. |
| SARIF review | Inspect inline SARIF 2.1.0 JSON results and optionally compare another report. Each report is limited to 10,000 results. No files or URLs from the report are followed. |
| [Decepticon reports](#review-decepticon-findings) | Review up to 100 individual Markdown findings from one assessment and copy a remediation checklist. |
| SBOM inventory | Read up to 10,000 CycloneDX JSON components or SPDX 2.x JSON packages. Review versions and missing license metadata. |
| File integrity | Calculate SHA-256, SHA-384 or SHA-512 for a local file up to 64 MiB and compare an optional reference digest. |
| HTTP headers | Review a pasted browser document response. No request is sent to a host. |
| Evidence search | Find a literal string in UTF-8 text, with line numbers and bounded excerpts. |

The **paperclip** puts file text directly in the draft. The **file lock** links one UTF-8 document in memory to the current tab. A model can request an inspection, but you review the resulting excerpt before it goes to the provider. The digest tool is manual. **Add to draft** lets you edit any result before sending. Local text files can be up to 8 MiB. The composer accepts up to 256 KiB per message.

**Research** looks up papers on Crossref and individual advisory IDs on OSV without a model call. These services receive the query. Use only public search terms. Turn on **Research** before the first message to let the model request a lookup. Each query requires approval.

#### Review Decepticon findings

Open **Security tools → Decepticon reports → Try example** to explore the checklist with sample data. **Import findings** accepts individual `.md` or `.markdown` files following [Decepticon’s finding conventions](https://github.com/BitterSecurity/Decepticon/blob/main/docs/agent-file-conventions.md#7-cross-agent-shared-conventions). A successful import replaces the example. No Decepticon installation, Docker service or model request is needed.

![Local checklist with five synthetic findings and one resolved item](docs/screenshots/finding-review.png)

Redloop reads a simple frontmatter header enclosed by `---` lines within the first 16 KiB of a UTF-8 file. Use a single-line `title` and an `id` or `finding_id` such as `FIND-001`. Missing or unrecognized severity is shown as **Unrated**. The importer ignores report bodies, never opens linked evidence and does not accept conversation exports or aggregate reports. Common secrets in titles are masked on a best-effort basis. Review the screen before sharing.

Filter by severity or status, then check off fixes you have verified. **Copy checklist** copies only visible IDs, severities and statuses. Redloop keeps the first entry for a duplicate ID and warns about conflicting titles or severities. Clear the list before reviewing a different assessment. The list and status changes stay in memory until cleared or the app exits. Source files stay unchanged.

### History and cache behavior

![Per-request timing, token totals, cache rates and subagent attribution](docs/screenshots/usage.png)

- **Per reply**, expand the line under the answer for output tokens per second, elapsed time, first visible text when available, token counts and subagent timing. Throughput divides reported output by total model request time, including network and model latency. Wall time also includes tool approvals. The thinking indicator shows activity and counts without displaying private reasoning.
- **Per session**, click the bottom-left meter for usage by session, provider or all chats. The diagnosis separates requests with reads, explicit misses and missing or conflicting counts. Hover over a rate to see the counter and how the prompt was constructed. **Follow-ups** excludes first parent requests and standalone workers. The overall rate includes every request in the selection and weights it by input tokens.
- **Expiry** counts down only for an explicit Unix timestamp in `usage.cache_expires_at` or the corresponding field under `prompt_tokens_details` or `input_tokens_details`. Otherwise Redloop shows **Expiry unreported**. A last hit cannot predict the next hit or the bill.
- **Reuse a brief** with F2 before sending. Redloop puts it at the beginning of the first user message. For a separate review, select **New session with same setup** under F2. The model, tools, brief, privacy setting and optional cache label carry over. Messages and files stay behind. Set a non-secret cache label only for an endpoint that accepts `prompt_cache_key`.
- **Live cache test** uses your streaming preference and the selected session’s model and route when available. Check the destination and turn limit on the confirmation screen. A test costs provider credit and sends two to eight synthetic requests, with no chat content or attachments. Redloop sends no background warming requests or automatic paid retries. In an empty tab the meter opens the latest test matching the provider, model and route.

During a session, the native client retains the exact message prefix, tool schemas, tool results and call IDs in memory. On restart it restores completed visible exchanges, including the approved review sent to the parent for an explicit @ assignment. Omitting private reasoning and raw tool calls can change the prefix. Redloop keeps tool definitions stable and excludes the clock, browser link state and model catalog from the system prompt. See the [Hermes and provider research](desktop/RESEARCH.md#what-redloop-borrowed-from-hermes).

#### When every request shows a miss

1. Check the request details. A zero means the provider reported no cached input. A dash means the count or rate is unavailable. A standalone subagent only receives its task, so it cannot reuse the parent’s conversation.
2. Keep related questions in the same tab. A useful, unchanged brief and a stable set of tools give the provider more of the same beginning to reuse. [Sable](https://sableapi.com/docs) automatically looks for a matching prefix on the same account. Short prompts, write delays, evictions and routing changes can still limit reuse.
3. [MartLLM’s automatic routing](https://martllm.com/docs/models-and-routing) can select a different upstream on each request. To restrict it, open a new MartLLM chat and press **F2 → MartLLM upstream route** before sending. Enter a supported `route_id` from the [provider directory](https://martllm.com/docs/providers). Leave it empty for automatic routing. A specified route sets `provider.only` and disables fallbacks for parent calls and matching tests. It carries over with **New session with same setup**. Standalone workers use their own routes. The restriction can change price or availability and cannot guarantee that two requests reach the same server or get a discount.

Windows DPAPI protects saved projects, notes, sessions, drafts, preferences and diagnostics in `%LOCALAPPDATA%\Redloop\workspace.bin` under your account. Other programs acting as the same user may have access. Private tabs are excluded from this file. Providers still receive what you send. Linked source files and pending approval previews stay in memory. Approved excerpts can become part of saved conversations. **Clear history** removes sessions, notes, report drafts, tool inputs and diagnostics in the current project. Daily spending totals remain. Deleting a project retains its contribution to the device total. Neither operation erases provider records.

Redloop permits six concurrent desktop jobs, one per session. Each turn has a maximum of 16 parent requests. Stopping cancels local work. Providers may still charge for submitted requests. The saved workspace is limited to 31 MiB of serialized data.

### Build the Windows app

Use Windows x64, stable Rust with the GNU toolchain, MinGW with `windres`, Node 24 and npm. The build script checks for the WinGet WinLibs installation. With dependencies already restored, pass `-SkipRestore` for an incremental build.

~~~powershell
.\build-desktop.ps1
# Optionally install to %LOCALAPPDATA%\Programs\Redloop and create a Start menu shortcut.
.\build-desktop.ps1 -Install -SkipRestore
npm --prefix desktop test
cargo test --features desktop --locked
cargo clippy --features desktop --all-targets --locked -- -D warnings
~~~

For an in-place update, first close the old window normally. Only one process can use the workspace at a time. Regular tabs are saved on exit. Private tabs and linked files are cleared.

The script compiles the frontend and embeds it into Rust. It verifies the loader and exercises a hidden WebView2 launch with a known file digest before packaging. The GUI tests use a mocked bridge and a local Edge or Chrome installation. Set `REDLOOP_TEST_BROWSER` to an alternative Chromium executable. No paid endpoint is used in these tests. To uninstall, turn off the browser connection, remove the unpacked browser extension, then remove the app directory and its Redloop shortcut from the current user's Start menu. The workspace is stored separately.

Optional deeper checks use the bundled helper and an isolated Chrome for Testing profile. The extension test uses a single intercepted fixture page and a mock native port. The pipe tests exercise the actual helper separately. The browser download is only needed once.

~~~powershell
.\desktop\check-bridge.ps1
node desktop/node_modules/playwright-core/cli.js install chromium --no-shell
npm --prefix desktop run test:extension
npm --prefix desktop run screenshots
~~~

The screenshot generator writes fifteen PNGs to `docs/screenshots`. It uses simulated accounts and blocks outgoing HTTP requests.

**Optional live delegation check** costs credit. After building the desktop app, use the following commands only if you intend to authorize one synthetic worker request and one parent request. The check compares a worker-generated code with the parent’s reply. It loads no saved sessions or browser data. The ordinary test suite uses local fixtures.

~~~powershell
$env:Path = "$PWD\build\Redloop;$env:Path"
cargo run --locked --features desktop --example check_delegation -- --paid sable martllm
~~~

## Terminal quick start

From PowerShell in the project directory, try a local example. It reads two synthetic results without contacting a provider.

~~~powershell
cargo build --release --locked --bin redloop
.\redloop.ps1 --lookup sarif --evidence .\examples\sample.sarif
.\redloop.ps1 --lookup find --evidence .\examples\review-brief.md "severity"
~~~

Start a model session with an explicit provider. The first command opens an interactive session. The second runs one task. Both skip local MCP servers.

~~~powershell
.\redloop.ps1 -Provider refuseless --no-mcp --research --cache-stats
.\redloop.ps1 -Provider sable --no-mcp "What makes a research source reliable?"
~~~

The launcher uses each provider's corresponding Windows user variable, such as `SABLE_API_KEY`. It restores the calling process's variables on exit. The default is `abliteration`. You can also select `martllm`, `sable`, `uncensoredllm` or `refuseless`. Use `-Model` to override the selected provider's default model. Redloop never switches providers automatically.

Enter one question per line. Use `/tools` to list functions, `/stats` to inspect cache totals, `/help` for commands and `/exit` to quit. Piped lines share a conversation. A quoted task runs once. Use `--` before a task starting with a dash. Answers go to stdout. Prompts, activity, approvals, diagnostics and statistics go to stderr.

## Research without model credit

~~~powershell
.\redloop.ps1 --lookup papers "security warning usability"
.\redloop.ps1 --lookup advisory RUSTSEC-2020-0071
~~~

All `--lookup` commands bypass the model and local MCP configuration. The two above make direct HTTPS requests to public databases. Use only public search terms. The two file commands above stay local.

| Lookup | What it returns | Data sent externally |
| --- | --- | --- |
| `papers` | Up to five journal or conference records with titles, years, venues and DOI links | Search terms to [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) |
| `advisory` | Record link, package names and version boundaries marked fixed in [OSV](https://google.github.io/osv.dev/get-v1-vulns/) | One exact public advisory ID to OSV |
| `find` | Up to 12 numbered matches in a UTF-8 file, with ASCII case ignored | None |
| `sarif` | Inline result counts from a [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html) report | None |

Searches return bibliographic records. Read the underlying paper before relying on a claim. OSV can represent multiple branches and reintroductions. Check the linked advisory for the patched version that applies to your branch. Some IDs are available only under a different alias.

The SARIF summary counts explicit levels and baseline states. Omitted levels appear as unspecified, with no rule-specific inference. Results with suppression metadata remain in the totals. The summary excludes paths, messages and rule text. It neither follows external references nor scans a project.

## Research with a model

~~~powershell
.\redloop.ps1 -Provider refuseless --research --no-mcp --cache-stats --context .\examples\review-brief.md --evidence .\examples\sample.sarif
~~~

- `--research` offers the model `paper_search` and `advisory_lookup`. Public queries are shown before approval. Requests go to fixed HTTPS endpoints with a separate client, without the model's authorization header or redirects.
- `--evidence FILE` makes a local snapshot of one UTF-8 file up to 8 MiB. The model gets `evidence_find` and `evidence_lines`. It can request a literal search or a range of up to 20 lines. In a terminal you see the excerpt before deciding whether to send it. A denial sends only a denial notice. The model cannot supply a path to either function.
- `--context FILE` sends the **whole** UTF-8 brief, up to 256 KiB, in the first user message. Reserve this for reusable background you are allowed to share. The brief and evidence are read once per process. Neither path is added to the prompt.
- Review the provider's data handling rules before sharing sensitive material. Approval of a result makes it part of subsequent requests in this session. Treat all tool output as untrusted. Redloop does not automatically remove personal or client data.

## Streaming and thinking

An interactive terminal requests a streamed completion with usage reporting. A short gliding indicator distinguishes waiting, provider-reported thinking and tool activity. The line clears before text or approval prompts. The completion indicator measures elapsed request time to the first visible answer or tool call. When the provider reports a reasoning-token count, `--cache-stats` shows it.

Separate reasoning fields and common leading `<think>`, `<thinking>`, `<analysis>` and `<reasoning>` blocks stay out of the displayed answer. The original assistant content and `reasoning_content`, when provided, stay in memory for the same endpoint's conversation history. An unmarked passage in ordinary answer text is indistinguishable from an answer.

- `--plain`, `NO_COLOR`, `TERM=dumb`, `REDLOOP_NO_MOTION` and the Windows reduced-motion preference disable animation. Redirected output receives no decorations.
- Use `--no-stream` if an endpoint rejects streaming or its usage options. Pipes use complete JSON responses by default. Use `--stream` to stream through a pipe. A provider that returns JSON to a streaming request is handled in place.
- An interrupted stream can leave partial text on screen. An incomplete tool request is never run. Redloop does not automatically resubmit paid requests. An interactive session accepts another prompt after an error.

## Reusing the prompt cache

Keep related tasks in the same process with the same model, tool set and brief. The system message and sorted function schemas are fixed at startup. Each successful turn appends to the existing messages, retaining prior text and tool call IDs. The brief comes before the variable question and is included once in the conversation. Reusing that brief in another session gives the provider a common prefix. Only include useful material. Ordinary requests have no padding, generated timestamps or cache-warming calls.

A provider may support `--cache-key review-v1`. This sends the optional `prompt_cache_key` parameter with the same non-secret label on every request. Enable it only on a compatible endpoint. [OpenAI's cache guide](https://developers.openai.com/api/docs/guides/prompt-caching/) describes how matching depends on the model and settings. A third-party endpoint can have different behavior from the upstream provider.

### Measuring reuse

~~~powershell
.\redloop.ps1 -Provider sable --cache-test
~~~

This **uses model credit**. The default is two non-streaming turns. Add `--stream` to request streaming with usage reporting. Add `--cache-turns 5` to request up to five turns, or choose another limit from two through eight. The diagnostic sends a synthetic inventory and a one-word question, then waits three seconds before each follow-up. Each request asks for at most 128 output tokens. It skips tools, MCP startup, user input, local context and automatic retries. It reports timing, expected-word checks and usage without printing response text. A failed request ends the test.

`--cache-stats` prints per-request totals, a session total and a separate total after the first request. The hit ratio is the sum of cached input tokens divided by the sum of input tokens for the indicated requests. It measures token reuse. Confirm any billing discount with the provider. The first request itself can be a cache hit.

Redloop reads `usage.prompt_tokens_details.cached_tokens`, [DeepSeek's `prompt_cache_hit_tokens`](https://api-docs.deepseek.com/guides/kv_cache/), `usage.input_tokens_details.cached_tokens`, `usage.cached_tokens` and `usage.cache_read_input_tokens`. Where a gateway exposes [separate input, cache write and cache read counts](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), all three contribute to total input and only reads count as hits. Streaming updates can arrive in several pieces. Redloop keeps the latest non-null value per field. A complete DeepSeek hit/miss split that sums to the input takes precedence over a generic zero. Other contradictory counts and reads larger than the input are marked unknown. Missing counts make the corresponding aggregate unknown, while confirmed reads still appear in the breakdown.

## Optional MCP servers

**Run in a trusted directory or use `--no-mcp`.** A model session starts every server in the current directory's `mcp.json` before asking for tool approvals. Starting a process can itself have side effects. Direct lookups, cache tests and help always skip server startup.

Copy `mcp.json.example` to `mcp.json` and remove unused entries. The local file is gitignored. Without a file, only explicitly selected built-in tools are available.

- Stdio servers use `command`, literal `args` and an optional `env` object. No shell or variable expansion is performed. The child receives a limited set of OS, user-directory, path and locale variables plus explicit settings. The model API key is removed. Child stderr is discarded. This limits accidental inheritance. A process with your user permissions can still read files or access the network.
- HTTP servers use a Streamable HTTP `url` without custom headers. Legacy SSE-only transports are unsupported.
- Review the function name, arguments and data destination before answering `y` or `yes`. Enter, EOF or a nonterminal input or error stream denies the request. **`--yes` preapproves all tools, including sharing evidence and public lookups.** Use it only for trusted, bounded jobs.
- Duplicate names or failed discovery stop startup. Function names may contain 1–64 ASCII letters, digits, underscores or hyphens.

Each task allows 32 model requests. Limits are three minutes for a model request, 30 seconds per MCP server startup, 30 minutes per MCP call and 20 seconds per public lookup. Each tool result sent to the model is capped at 16 KiB with a marker. Model responses are capped at 16 MiB including stream framing. History is never automatically compacted. On context overflow, use `/exit` and start again with a shorter brief or smaller excerpts.

## Build and verify

Use stable Rust 1.100 or newer and a compatible linker. The installed Windows GNU toolchain uses MinGW. The release executable lives at `target\release\redloop.exe`. Python 3.9+ is used only for tests.

~~~powershell
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --release --locked
python -B tests\terminal.py target\release\redloop.exe
~~~

The last command demonstrates streaming and motion in a real terminal with a local fixture. Add `--interactive` for a simulated network failure and evidence denial. The automated suite uses loopback model and MCP servers. It compares serialized prefixes, checks that text arrives before stream completion and tests cache accounting, redaction, approval and interrupted calls.

To run the binary directly with another endpoint, set `REDLOOP_BASE_URL` including any API version, `REDLOOP_MODEL` and `REDLOOP_API_KEY` in the calling process. Use HTTPS for hosted providers. The client appends `/chat/completions` and uses Bearer authentication. Keep credentials out of source files and command histories.

The CLI pins loopctl 0.7.0 for MCP discovery, schema conversion and calls. The chat loop uses reqwest directly to preserve wire-level usage fields and control the conversation prefix.

## License

Redloop is available under the [MIT License](LICENSE). Distributions must retain its copyright and permission notice. Dependencies remain under their respective licenses. The Windows build packages their notices in `THIRD-PARTY-NOTICES.txt`.
