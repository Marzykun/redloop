# What informed Redloop Desktop

These public feature requests and bug reports identify specific tasks worth testing. They do not establish how frequent those problems are.

## Navigation and chat

| Evidence | Redloop behavior |
| --- | --- |
| [OpenCode Desktop](https://opencode.ai/desktop) and [a request for vertical tabs](https://github.com/anomalyco/opencode/issues/36942) | A centered composer and a collapsible left column leave room for a long conversation. Truncated titles keep their full text on hover. |
| [Pins and recent ordering](https://github.com/anomalyco/opencode/issues/67138) and [background activity](https://github.com/anomalyco/opencode/issues/69129) | Pinned sessions stay first. A moving indicator marks work in progress. A separate approval indicator shows where a decision is needed. |
| [WAI-ARIA tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) and [VS Code command palette](https://code.visualstudio.com/docs/getstarted/userinterface#_command-palette) | Up, Down, Home and End work on the tab list. Ctrl+K searches session titles, tools and commands. |
| [Cache and usage totals](https://github.com/anomalyco/opencode/issues/58024) | Token-weighted rates by session, provider or all chats. Follow-ups exclude the first request in each session. Paid diagnostics are reported separately. |

## Security review

| Evidence | Redloop behavior |
| --- | --- |
| [Gitleaks report redaction](https://github.com/gitleaks/gitleaks/issues/2296) and [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) | Redact a selected file or pasted text locally. Inspect the output, then explicitly copy it or put it into a draft. Pattern matching cannot identify every sensitive value. |
| [DefectDojo SARIF reimport issue](https://github.com/DefectDojo/django-DefectDojo/issues/14205) and [SARIF fingerprint guidance](https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/sarif-support-for-code-scanning) | Compare existing reports using one-to-one matching. An unmatched prior result is labeled “Baseline only.” A rename, changed fingerprint or different scan coverage can explain a mismatch. |
| [CycloneDX JSON](https://cyclonedx.org/docs/1.6/json/) and [SPDX package information](https://spdx.github.io/spdx-spec/v2.3/package-information/) | The inventory reads component names, versions, identifiers and licenses. Multiple versions appear together for manual review. |
| [OWASP response header guidance](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html) | A pasted browser document response can be checked for selected policy headers without sending network traffic. Header presence alone cannot establish policy quality. |

## Caching and privacy

[OpenAI’s caching guide](https://developers.openai.com/api/docs/guides/prompt-caching/) explains why static content goes before changing content and why support for cache settings varies by model. [DeepSeek’s cache guide](https://api-docs.deepseek.com/guides/kv_cache/) describes best-effort reuse and time needed to populate the cache. A third-party gateway can change the prompt or route requests differently. The only measurements in Redloop come from the gateway’s response.

The desktop app keeps one provider, model, optional cache label and set of tools per conversation. In memory it appends to the exact previous message list, including tool results and IDs. After a restart the model receives completed visible exchanges. Tool exchanges and private reasoning are not replayed across restarts. A restart can therefore change the matching prefix. The app never sends padding or background paid requests to improve a metric.

The local interface follows [Microsoft’s WebView2 security guidance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security). It uses a fixed origin, blocks navigation and remote page requests, and leaves provider authentication to Rust. [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) protects saved workspace data for the signed-in user. Other processes acting as that user may still have access. Provider policies continue to apply to messages the user sends, including those from private sessions.

## What Redloop borrowed from Hermes

[Hermes prompt assembly](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/developer-guide/prompt-assembly.md) groups durable material ahead of session-specific context. [Its caching implementation](https://github.com/NousResearch/hermes-agent/blob/main/agent/prompt_caching.py) accounts for different provider conventions. [A report about changing tool order](https://github.com/NousResearch/hermes-agent/issues/27339) illustrates why a stable prompt alone can be insufficient.

Redloop uses fixed system text, deterministic tool names and schemas, and one optional user brief at the front of the first user message. A new session can reuse that setup. Dynamic catalogs, timestamps, browser state and file names stay outside the prefix. Changes in the set of enabled models appear only when a model requests the list. Tests compare successive request bodies and verify that an unapproved preview is absent.

There is no single optimal expiry for an OpenAI-compatible gateway. [OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching/) describes prefix matching and routing hints. [DeepSeek](https://api-docs.deepseek.com/guides/kv_cache/) describes best-effort reuse. Redloop sends an optional user-selected cache key and avoids injecting provider-specific cache control into an unknown route. It shows explicit expiry timestamps where available and preserves missing usage fields as unknown.

[Hermes delegation](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/delegation.md) informed the separation between the caller and worker. The desktop worker gets a short assignment with a separate model call. The user approves the exact assignment and destination. A separate provider can serve the worker because the Rust host selects its own endpoint and credential for each approved call.

## Browser and data handling

[Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) grants temporary page access following a user gesture. Redloop also drops the link on navigation. The production manifest has no persistent host permissions. [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and [Edge native messaging](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging) use an allowlisted extension origin and length-prefixed JSON. A current-user registration starts a small helper that connects to the running desktop app.

[OWASP’s AI agent security guidance](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html) informed the decision to treat documents, page text and other agents’ output as untrusted. The model can request small extracts. Review remains necessary because page text, file excerpts and summaries can contain secrets, unrelated personal details or instructions.

[The FIRST CVSS v3.1 specification](https://www.first.org/cvss/v3.1/specification-document) defines the base score constants, scope-dependent formula, severity ranges and rounding method used in the local calculator. It accepts only the eight base metrics, with no inferred values. Severity is one input to prioritization. Actual risk also depends on deployment and exposure.
