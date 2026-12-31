# Spherical MCP — ARC/Antysphere prototype

Authenticated native `/mcp` now includes the `spherical_mcp` read-only planner tool. It inherits the existing dedicated bearer token, loopback, strict Origin/Host, payload and concurrency boundaries. No new account, agent, provider, terminal, file write, GitHub mutation, remote execution or deployment is introduced. Existing tools keep their own authorization boundaries. It does not execute selected tools or automatically try alternatives.

## Geometry and evidence

All native tool registrations flow through one registry wrapper: it first registers with the official MCP SDK, then records a request-local descriptor. Only when `spherical_mcp` itself is called is the catalog materialized, including exact input schemas, descriptions, annotations, current authorization/configuration scope and availability evidence. Ordinary MCP calls do not serialize schemas or calculate spherical geometry. This preserves current configuration checks on every planner request; only immutable schema definitions are shared, never credentials, availability decisions, MCP transports or execution state. `tools/list` agrees with catalog names and schemas (tested over HTTP). The central entry is conceptual origin `0D=(0,0,0)`, represented by `spherical_mcp`. Each registered capability, including the entry tool's surface marker, has a deterministic normalized vector on S². The vector derives from SHA-256 of canonical metadata; z is mapped to [-1,1], longitude to [0,2π), x/y from sqrt(1-z²). Great-circle angular distance is acos(clamped dot product), in degrees. Stable metadata yields stable vectors and graph digest. This is a geometric coordinate representation **not** a learned semantic embedding, proof of general intelligence, actual physics or a source of permissions.

Only declared relations count: entry/return-to-entry and explicit result coverage (system status contains bridge status and host telemetry; bridge status embeds AI status). The Antysphere lists known blocked nodes, blocked links due to scope/unavailability, and unavailable named report targets. Absence of a declared edge does not imply a tool is broken; the graph is a planner representation, not an operating-system reachability scan. Paths are limited to 1–4 hops, registry to 32 entries; shortest hop count first, angular path length only as a deterministic tie breaker, then lexicographic order. Geometry has no authority to connect across forbidden scopes.

## Usage

Existing authenticated Streamable HTTP `tools/call` accepts:

```json
{"name":"spherical_mcp","arguments":{"action":"catalog"}}
```

Returns registered nodes, their actual schemas, center, vectors, explicit edges, Antysphere blocks and stable SHA-256. `available` means local registration is callable, or external capability has explicit enable/configuration—not remote connectivity. Named reports remain listed for compatibility when disabled but have `available:false`, no route edges and explicit Antysphere reason. `bastilla_ask` is absent unless the existing one-shot chat flag is enabled; it is marked unavailable when no provider configured. No network request is performed by catalog or route.

```json
{"name":"spherical_mcp","arguments":{"action":"route","target":"host_inspect","maxHops":2}}
```

Returns exact target and path from central entry, input schema, `executed:false`, and only explicit same-scope safe result-superset alternatives (e.g. `svl_system_status` contains host telemetry plus application status, labeled additional data). This plan is not execution evidence. Verify desired data separately with ordinary explicit `tools/call` on exact chosen tool. No implicit tool execution, automatic fallback, retry or authorization expansion.

A remote report or inference route requires explicit scope and all existing configuration gates. Example:

```json
{"name":"spherical_mcp","arguments":{"action":"route","target":"named_host_report","scope":"remote-report","reportTarget":"Mitek_1"}}
```

`MCP_NAMED_REPORTS_ENABLED=true` must already be set. Ebon Hawk requires the existing explicit read-only HTTPS MCP URL and token; configuration is not proof of reachability or hardware. Inference requires existing `MCP_TEXT_CHAT_ENABLED=true` and configured provider, and can consume provider quota if separately called. The planner makes no network/inference calls and never proposes another provider as an alternative. Scope is a restriction on planner routes, not a way to acquire authorization; underlying direct tools retain their existing policy and token checks. Unknown or prohibited target returns `NOT_REGISTERED`; input attempting to execute is rejected. No shell, writes or extra agents.

## Tests

`node --import tsx --test tests/native-mcp.test.mjs` verifies official SDK over real local HTTP: initialize, list/catalog schema parity, unit vectors, determinism, graph angle bounds, scope cuts, blocked named host, bounded routes and same-scope alternatives, authorization and input checks, actual local host inspection, fixed remote report/inference fixtures only. Provider fetch counter confirms catalog and planning perform zero network requests. No production host or remote model connectivity is claimed.
