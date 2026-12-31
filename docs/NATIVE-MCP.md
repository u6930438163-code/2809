# Bastilla OS — native MCP

The existing native application owns the authenticated MCP endpoint at `http://127.0.0.1:3000/mcp`. It is not a public URL. Use an operator-approved local client or separately managed authenticated tunnel that reaches the loopback endpoint. Never forward a public root shell, files, legacy agent API, operator auth or model credentials. Production systemd remains bound to loopback and runs unprivileged.

## Setup

1. Set `MCP_AUTH_TOKEN` as a fresh random 32–512-character URL-safe secret in the protected (mode 0600) native service environment. It must differ from the operator, AI, legacy MCP, relay, GitHub and model credentials. No automatic token creation or exposure.
2. The native service uses `SVL_NATIVE_MODE=true`. MCP is unavailable outside native mode and returns 503 when token is missing/invalid or `MCP_ENABLED=false`. Restart the native service after authorized configuration. Existing browser/operator auth remains separate.
3. For an older local client expecting port 3100, run `npm run mcp` with the same `MCP_AUTH_TOKEN` and optionally `SVL_APP_PORT=3000` / `MCP_PORT=3100`; it forwards only `/mcp` to loopback and uses no operator token. The `mcp:ai-studio` alias likewise binds loopback and is **not** a public gateway. `/healthz` returns 200 only after a real upstream MCP ping. Legacy SSE is retired; use Streamable HTTP. Native `/mcp` is stateless JSON and GET/DELETE return 405. A previously public connector requires a separately approved transport setup; no external deployment is included.

Use POST with `Authorization: Bearer <secret>`, `Content-Type: application/json`, and `Accept: application/json, text/event-stream`; negotiate `initialize`, then `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`. Protocol versions negotiated by installed official MCP SDK; no custom RPC operations. Reject cross-origin/invalid Host/missing token, body >64 KiB, concurrent execution >8, and unknown routes/tools. No chat inference or external model service by default.

### Allowed tools

- `svl_bridge_status`, `svl_system_status`, `svl_ai_status`, `svl_agents` (only Bastilla Mitek; configured status is not live inference)
- `host_inspect`: actual OS-reported hostname/kernel/CPU/RAM of the current native runtime; not proof of bare-metal hardware or remote host.
- `named_host_report`: fixed enum `Mitek_1` / `ebon_hawk_28`, read-only observations from existing named report registry. Disabled unless `MCP_NAMED_REPORTS_ENABLED=true` is explicitly set. Mitek uses fixed public URLs and optional existing read token, Ebon requires independently configured HTTPS MCP URL plus dedicated read token; no caller-supplied URL or shell, no arbitrary host impersonation. No live remote success asserted without observed evidence.
- Optional `bastilla_ask` (only when `MCP_TEXT_CHAT_ENABLED=true`): one-shot text to the configured model, no operator history, attachments, model tool calls or state mutation. Model usage can consume provider quota, and named reports remain separately opt-in. No other agent is connected.
- Fixed read-only resources `bastilla://status`, `bastilla://host`, `bastilla://ai`.

No SSH/root, filesystem read/write, terminal execution, generic search/fetch, GitHub mutation, legacy multi-agent or Ollama control is exposed. Previously published legacy MCP paths intentionally do not restore these. This is native local compatibility, not a fully configured ChatGPT connector.

## Verification

`node --import tsx --test tests/native-mcp.test.mjs tests/mcp-bridge.test.mjs tests/ai-studio-mcp.test.mjs` exercises real loopback HTTP, official SDK initialize/ping/list/call/resources, auth mismatch/cross-origin/Host/oversize denial, distinct operator auth, compatibility proxy, disabled reports and fixtures for named-host HTTP results and Ebon missing configuration. Fixture tokens and data only; no external cloud deployment or billable inference.
