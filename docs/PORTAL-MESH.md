# BastillaOS Portal Mesh — authenticated logical routing

The existing native `/mcp` now registers `portal_mesh`. The Spherical MCP catalog and tool schemas include this actual registration. Portal Mesh is a **control-plane planner and opt-in read-only measurement tool**, not a new overlay network, VPN, filesystem transfer, root shell, mTLS deployment or background agent. No IP, DNS, interface, firewall, hosting or cloud configuration is changed. The application remains loopback-only unless its existing independently authorized transport is managed by the operator.

## Fidelity to the user's Portal Mesh research

The original Portal Mesh PDF and ZIP specify certificate identity `ID=SHA256(cert DER)`, `P=SHA256(b'ARS360/mesh/1'||concat(sort(binary IDs[32B])))`, `S(k)=SHA256(b'ARS360/state/1'||P||uint64_be(k))`, and complete undirected peer potential `K(n)=n(n-1)/2`. The exact published fixture of `01`, `02`, `03` repeated 32 bytes produces `250feb120c013835523339b8142e983289d1cba63dd20682064db8b5ceb2c619`; tested. P requires at least two unique 32-byte certificate identities. Native default has one actual local capability process and zero certified peer members, so P/S stay null, `WAITING_FOR_PEERS`. The random process identifier is explicitly a logical capability identifier, **not** a certificate. No fake remote nodes, complete mesh sessions, hardware, zero-time transfer, vault prior, default RTT, latency estimate, verified physical path or mTLS claim.

The original measured-source/Antysphere concept is adapted using monotonic application elapsed time, verified/authorized edges only, bounded shortest measured path (at most four hops, 128 edges, 4096 states; overflow HOLD), and process-local bounded failure quarantine `min(60s,2s*2^(failures−1))`. A failed probe never creates an edge. No automatic retry, heartbeat traffic, or ring replay. A prior document's local TCP latency or default metric is not a measurement of this node.

## Local entry

On the existing authenticated Streamable HTTP MCP (`Authorization: Bearer <MCP_AUTH_TOKEN>`), call `tools/call` with:

```json
{"name":"portal_mesh","arguments":{"action":"topology"}}
```

This returns the real registered capability names/schema digests, local logical K1 node, certificate-membership state, and separate prospective named read-only report surfaces (unverified). No external network request is made. Local actual topology has one native node, zero persistent peer sessions. Old AI Studio and Debian relay status is not included or treated as native peer proof.

```json
{"name":"portal_mesh","arguments":{"action":"route","tool":"host_inspect","scope":"local-read"}}
```

Chooses the exact authorized currently registered local target; no external network hop, no invented zero latency (`roundTripMs:null`). The path delegates only to the existing Spherical MCP planner **for planning**, not execution. Same-scope read-only alternatives are documented through Spherical MCP. Actual tool execution requires a later explicit ordinary MCP `tools/call`. Scope cannot authorize new tools, text inference, shell or mutation. Unknown tools and cross-scope routes fail closed. Every response has a unique request ID; stable plan hash identifies a logical selected plan, not durable delivery, WAL dedupe or acknowledged execution. There are no writes or transfers to replay. Original WAL tuple `{P,membership version,sender,seq}` is explicitly not implemented for nonexistent data-plane operations.

## Explicit probe of an existing authorized report target (off by default)

Enable `MCP_PORTAL_MESH_PROBES_ENABLED=true` **and** existing `MCP_NAMED_REPORTS_ENABLED=true` in the protected native service environment only when authorized. Mitek uses its existing dedicated `MITEK_1_REPORT_TOKEN` and fixed `/api/studio/status` endpoint; Ebon uses existing explicit `EBON_HAWK_28_MCP_URL` and dedicated `EBON_HAWK_28_MCP_TOKEN`. Requires distinct scoped read-only credentials, not operator, MCP, relay, GitHub or model credentials. No values are returned or logged. Do not set these just to create a route; no public host or credential is fabricated. Billing remains unchanged.

```json
{"name":"portal_mesh","arguments":{"action":"probe_route","target":"Mitek_1","scope":"remote-report"}}
```

This is the only action that may initiate external requests. It uses only one named configured report target, never caller URLs, shell or data payloads. Mitek is one authenticated HTTPS status read. Ebon is bounded MCP `initialize`, `notifications/initialized`, `tools/list`, and `host_inspect` only. Production transport pins a public IPv4 DNS answer, rejects all private/special IPv4, IPv6-only/literal addresses, non-HTTPS/other ports, non-domain/internal destinations, redirect/proxy use, non-TLS1.3, untrusted hostname certificates, mismatched methods/credentials, and >64 KiB responses. DNS and network timeout ≤6.5s per call; no automatic retry. Ebon endpoint may require up to four calls. No DNS/IP/raw certificate or report payload included in result. Configuration changes invalidate response and HOLD. Failures are quarantined in process memory only; restart resets quarantine; no persistent WAL, no hidden scheduler.

A successful read proves a named authenticated **report surface** and TLS server certificate hash, not mutual TLS or a physical VM. The Ebon read may additionally report native host identity if the already existing named-host checks pass; this is still not bare-metal proof. An observed application transaction elapsed time includes DNS/TLS/HTTP/MCP processing, not a pure network RTT. The selected direct report edge is the shortest **among actually observed authorized alternatives** (currently at most one); no relay fallback, physical shortest path or complete peer mesh is asserted without measurements. Local peer certificate membership remains zero even when one remote server certificate is observed. `executed:false` means no data-plane operation was dispatched; `probeExecuted`/`proof.probeAttempted` identify the explicitly invoked measurement.

## Evidence/tests

`node --import tsx --test tests/native-mcp.test.mjs tests/portal-mesh.test.mjs`: real local SDK HTTP, exact registry parity, logical K1, null P/S, stable plan ID and unique request IDs, no secret leakage, cross-scope/unknown tool/URL rejection, credential/flag checks, private DNS/address fixtures, original certificate hash vector and bounded path fixtures. Remote measurement fixture tests exercise HOLD and authorized edge selection without an external probe. These are not live remote connectivity claims. No production networking, secrets, billable service or user data changes are made by this patch.
