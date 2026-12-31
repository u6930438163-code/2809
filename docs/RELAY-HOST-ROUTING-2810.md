# SYSTEM 2810: Debian primary + AI Studio backup

This change provides **routing infrastructure**, not a new running Debian
machine, a new model, or proof of a connection. It does not enable a paid API,
Cloudflare Workers AI, or deploy a Worker. It uses the existing authenticated
outbound HTTPS relay and its Durable Object queue. Both agents may poll; only
one can claim a job. The relay continues to carry text questions and explicit
local PNG diagnostics only. It does not expose a Debian administration socket,
shell, arbitrary code execution, or remote write operations.

## Identity and configuration

The new Worker `system-2810` and each host have separate credentials. Create
and manage secrets through the platform's secret controls. Do not copy secret
values into tracked `.env` files, this documentation, logs, or chats.

| Setting | Location | Purpose |
|---|---|---|
| `RELAY_AGENT_TOKEN` | Worker and existing AI Studio host | Legacy **AI Studio only** credential; retained for rolling upgrades. Never use on Debian. |
| `RELAY_AISTUDIO_AGENT_TOKEN` | Worker and AI Studio host (optional modern mode) | Dedicated fenced-protocol token for AI Studio; distinct from Debian/client/operator secrets. |
| `RELAY_DEBIAN_AGENT_TOKEN` | Worker and Debian host | Dedicated, independent credential (at least 32 characters). |
| `RELAY_PRIMARY_HOST` | Worker only | Omit for existing behaviour. Set to `debian-2810` only after commissioning; `aistudio-2810` explicitly selects AI-only queue routing. Other values fail closed. |
| `RELAY_HOST_ID` | Node host only | `debian-2810` on Debian or `aistudio-2810` for explicit modern AI Studio mode. Omit for the original legacy AI Studio client. |
| `PREVIEW_RELAY_EDGE_URL` | Each Node host | For explicit host mode requires `https://system-2810.bastilla-u6930438163.workers.dev`; never sends new host secrets to the old Worker. |
| `RELAY_AUTO_PROVISION` | Host | Set false for explicit per-host configuration. The boot provisioner refuses modern/multi-host settings and does not rotate another host's secret. |

Legacy AI credentials can remain configured as a compatibility alias during
migration. Both AI credentials map exclusively to `aistudio-2810`; equal
AI aliases retain legacy compatibility. A Debian credential equal to either
AI alias, or an agent credential equal to any client/operator/LLM credentials,
is a configuration collision and fails closed. Agent tokens are not accepted
on client MCP/API endpoints. Do not move the existing connector to the new
Worker until configuration is actually verified. The private ChatGPT client
continues using its existing, separately scoped client secret.

## Commissioning procedure (owner action)

1. Review, test and deploy the Worker code to the new Worker. Do **not** change
   `RELAY_PRIMARY_HOST` yet. The old AI Studio legacy client can keep posting
   `{}` to `agent/poll` and `requestId`, `claim`, `success` to `agent/complete`.
   After a deployment/restart, demand a fresh authenticated poll, rather than
   trusting old scalar timestamps. Keep the existing AI Studio host running.
2. Provision a distinct Debian relay token in the actual Debian runtime and
   Worker. Configure the Debian host with:

   ```ini
   RELAY_ENABLED=true
   RELAY_AUTO_PROVISION=false
   RELAY_HOST_ID=debian-2810
   PREVIEW_RELAY_EDGE_URL=https://system-2810.bastilla-u6930438163.workers.dev
   # RELAY_DEBIAN_AGENT_TOKEN must be supplied through the private secret store.
   ```

   Do not copy AI Studio's token or its provider credentials to Debian as a
   shortcut. Configure the actual supported model provider locally. Keep
   Debian's application uptime and local storage independently managed.
3. Run the authenticated client `GET /api/relay/status` on the **new** Worker.
   The Debian row must report `configured=true`, `online=true`,
   `protocol=fenced-v1` and a fresh `lastContactAt`. Before selecting Debian,
   its `eligible` value is false; it can register heartbeats but cannot claim
   work. These are endpoint observations, not proof of a physical machine or
   inference quality. If Debian is not present or online, stop here; no forced
   handover.
4. After the owner accepts the verified host, set the Worker configuration
   (not a client header): `RELAY_PRIMARY_HOST=debian-2810`. Both hosts poll;
   present routing follows the primary only while its authenticated heartbeat
   remains fresh. AI Studio is the backup while Debian is unavailable or stale.
   A modern AI Studio host may optionally use:

   ```ini
   RELAY_HOST_ID=aistudio-2810
   RELAY_AUTO_PROVISION=false
   PREVIEW_RELAY_EDGE_URL=https://system-2810.bastilla-u6930438163.workers.dev
   # RELAY_AISTUDIO_AGENT_TOKEN supplied independently; or intentional legacy alias.
   ```

5. Verify the selected host, then submit a **single harmless** arithmetic text
   request with a new stable `requestId` and retrieve the actual result from
   `si2809_result`. Check the returned `hostId`, `provider`, `model`, and answer;
   a heartbeat or `/v1/models` response alone never proves inference. If safe,
   briefly stop Debian polling after all claims have settled, wait beyond the
   heartbeat TTL and verify an **independent new request** reaches the backup.
   Restore Debian and verify another new request. Do not deliberately replay
   an in-flight job to test failover. Test both deployments in real conditions
   before claiming that production routing works.

## Routing and reliability contract

- Host authentication is derived from the Worker-validated bearer, not a
  caller-supplied label. Worker forwards only server-derived identity and a
  private credential fingerprint to the internal Durable Object. Publicly
  supplied internal identity headers are ignored. Explicit hosts must state
  their correct `hostId` on poll; legacy requests without a host ID are valid
  only with the legacy AI credential. Modern Nodes refuse unfenced responses
  from an old Worker and cannot send a Debian token to the legacy Worker.
- `agentOnline` means a **currently configured, eligible** host has polled
  successfully within 50 seconds. `hosts` reports each configured host's own
  observation/eligibility and protocol; stale timestamps and changed secrets
  do not prove presence. `selectedHost` is the current destination for new
  claims, not necessarily the host executing a previous job. `activeClaimHost`
  reports the active pin. A successful completion is not a heartbeat. Backend
  status separates transport reachability from actual model output; it performs
  no inference and does not claim `inferenceVerified`.
- A serialized Durable Object grants at most one active claim. Each modern
  claim gets an unpredictable claim identifier plus a separate fence, bound to
  its authenticated host and current token fingerprint. Completion must match
  all of these. Legacy AI jobs use the existing claim as their capability and
  remain pinned to AI Studio. Completion retries only acknowledge the same
  recorded terminal state; they never rerun the model or replace its result.
- A request already handed out is **never re-queued**, even if the primary
  stops heartbeating or its lease expires. Queue and claim timeouts are 90s;
  an expired claim is an ambiguous outcome, not proof of no execution. A
  different fresh host may take only new/unclaimed requests after the active
  claim settles or expires. Host failover does not replicate memory/history
  automatically; it preserves the immutable request context. No claim has
  permission to execute commands or side-effecting writes.
- The DO durably marks the hash of each request ID before dispatch/legacy direct
  inference. If job persistence fails after the marker, the request expires
  without dispatch and cannot be replayed. Payloads/results retain their
  original time-limited lifecycle (result content 10 minutes, job rows 24
  hours); the hashed opaque ID marker contains no prompt, user text, model
  result or token and remains to prevent reuse after cleanup/DO restart. This
  adds a small persistent record per executed/ambiguous ID. Use a fresh ID
  for a genuinely new request, not to retry an unknown outcome; the owner may
  need storage-capacity review over long-running use. A storage exhaustion or
  loss prevents safe operations; no automatic deletion/reset of dedupe state.
- Existing legacy direct inference is retained **only** for explicitly
  configured external vLLM/origin endpoints in the unconfigured-routing mode.
  A direct call first reserves its ID atomically in the same DO. Once a direct
  request was attempted, timeout/error is reported without a second provider
  or relay attempt (including vLLM failure). Explicit host routing always uses
  the queue, not direct inference. Neither mode activates Cloudflare AI or a
  paid model. Callers must use the same request ID on a retry; fresh random IDs
  are independent requests, not semantic deduplication.

## Storage and free-tier usage

Cloudflare's [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
and [platform limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
(as checked 31 December 2026) describe the free SQLite-backed DO account limits:
100,000 requests/day, 13,000 GB-s duration/day, 5 million rows read/day,
100,000 rows written/day, 5 GB stored per account and 1 GB per SQLite object.
Account-wide usage is shared with other deployments. Limits may change; verify
current dashboard and provider terms before deployment. No billing upgrade is
required or enabled by this implementation. On Free, exhausting an allowance
may make operations fail or prevent a DO from starting until the daily reset.

Two idle, healthy 12-second agent poll intervals produce roughly 14,400 HTTP/DO
requests per day (not including reconnects, jobs, client status/result polling,
other services or alarm requests). Each poll reads/writes aggregate queue state;
with an existing pending cleanup alarm it also calls `setAlarm()`, which counts
as a row write. This is roughly 14,400 aggregate reads and 14,400–28,800 writes
per day before additional activity. DO compute, rate limits and other account
workloads must also be considered. Continuous active time for one 128 MiB DO
could approach 10,800 GB-s per day, although actual idle-eligible duration is
usually lower; this is not a measured usage guarantee. Monitor the Worker/DO
usage counters and stop further traffic on quota or storage exhaustion rather
than enabling payment automatically.

The existing 128 retained jobs/24h cap bounds newly marked IDs to approximately
46,720 per year at continuous saturation (128 × 365). The marker key is about
91 ASCII bytes plus a tiny Boolean value; this is around 4.3 MB/year of key
bytes alone, **not** an estimate of actual billable database size. SQLite
pages, indexes, internal metadata, existing app data, migrations and marker
writes add overhead. New accepted requests read the marker; a dispatched job
writes it once and verifies absence before any execution. Marker records are
not subject to payload retention, and there is no automatic purge that permits
replay. At sustained growth, the owner must review actual stored bytes, request
and row counters; if storage fills, writes fail closed before dispatch. Never
reset the coordination object or delete marker history merely to recover quota:
that would discard deduplication guarantees for old requests. A future owner-
approved migration must preserve dedupe records and not run two active queues.

## Local verification

```sh
node --import tsx --test worker/worker.test.ts worker/previewRelaySecurity.test.ts worker/relayHostRouting.test.ts server/previewRelay.test.ts server/relayProvision2810.test.ts
npm run lint
```

Fixtures exercise the real Worker request handler, Durable Object queue, and
Node relay transport, including legacy clients, unauthorised identity spoof,
primary/fallback competition, stale fences, secret rotation, partial storage
failure, expiry, process restart, and duplicate direct inference reservation.
They use mock secrets and model replies. They do not start a Debian VM, access
Cloudflare, provision secrets, make paid calls, or demonstrate production uptime.
