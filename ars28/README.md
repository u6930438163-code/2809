# ARS28 — cyfrowa przestrzeń relacji
ARS28 is a deterministic engine that changes an explicit computational relation
graph, searches authorized candidate transformations and compares the resulting
objective. It does not manipulate physical spacetime, alter neural weights,
confer consciousness, execute arbitrary shell commands or change a host.
It is an open, bounded tool: the language model may translate a user's goal to
the typed plan contract, but unknown operations are rejected and no proposal
automatically changes the production application.

## Architecture
- **Point 0D**: canonical graph SHA-256, independent of input order.
- **Sphere**: PASS nodes. **Antisphere**: FAIL, UNKNOWN, CONFLICT (preserved
  separately). Topology/geometry may not upgrade an evidence state.
- Exact integer 3D coordinates, quarter-turn rotation, translation, scale.
- Link/unlink weighted directed relations; shortest path only through PASS
  nodes; deterministic tie-break. Compactness uses exact bounded squared
  distances. Refuse out-of-range or unsafe numbers rather than round them.
- Evaluate up to 64 explicitly listed candidate plans (max 32 operations
  each), approve only exact objective improvement. Every proposal contains
  before/after hashes and replay-verified rollback. `applied=false` means the
  computation returned a proposal rather than mutating live state.
- All inputs are caller-supplied abstract graph data, not verified remote
  telemetry. The operator is responsible for ensuring candidates represent
  admissible relationships.

## Use from the chat
In the authenticated Bastilla operator chat, start a natural-language request
with **ARS28**, e.g. “ARS28, znajdź najtańszą ścieżkę A→C przez te węzły…”.
Supply graph, goal and candidate constraints; if missing, the model should
request them rather than claim a change. The only model-callable tools for this
turn are `ars28_plan` and `ars28_verify`, and the forced host-operation preflight is disabled.
`ARS28 status` is a deterministic diagnostic (no provider call).
`ARS28 { ... }` directly accepts the same JSON schema as `optimize` below,
bypassing the model. The authenticated text relay can use these explicit
bounded data commands from the **current question**, not from attached context.
The main backend must be restarted on the new commit before live use.

The main chat also has a separate **ARS28** channel. It keeps its history apart
from the standard operator chat and restricts every model-assisted request to
`ars28_plan` and `ars28_verify`; supported exact status, plan, verification,
and parameter requests run locally without a provider. Arbitrary text can be
discussed or translated into the bounded ARS28 contract, but this channel does
not expose host, shell, network, or deployment tools.

## Offline / CLI
```sh
npm run ars28 -- inspect graph.json
npm run ars28 -- optimize example.json
npm run ars28 -- command command.json
npm run ars28 -- apply operations.json
npm run ars28 -- rollback rollback.json
```
JSON is output to stdout; the CLI does not write or overwrite any graph file.
The user chooses where to store the transaction. A command input has
`{"space":{...},"command":"przesuń o 5 -2 0"}`. Other supported direct text
commands: `obróć wokół z o 90 stopni`, `połącz A -> C koszt 3`,
`rozłącz A -> C`. The grammar returns PLAN_REQUIRED for unknown text.
The arbitrary natural-language pathway is a proposed typed plan, not arbitrary
program execution. JSON commands allow the full reviewed operator set.

**Example**: see example.json. The baseline cost is 12, best candidate cost 3;
the UNKNOWN shortcut is excluded. This is a local abstract-data benchmark,
not a network, scientific or neural-intelligence result.

## Tests
9 core tests including 4096 directed 4-node graphs compared with independent
path enumeration, 3000 quarter-turn identities, rollback, invalid inputs,
ordering, and sphere/antisphere invariants. 4 integration tests verify exact
operator chat, private relay context isolation, exclusive tool selection and
local MCP invocation. Existing AI chat regressions remain intact. Provider
round-trip integration tests use a stub, not a live Gemini completion.

## Parametry SI i naturalne polecenia

`ARS28 parametry`, `ARS28 samoocena` i „Pokaż parametry Bastilli”
wywołują deterministyczny odczyt bieżącego procesu oraz istniejącego lokalnego
rejestru ewolucji (bez dodatkowej inferencji, bez zapisu). Sfera zawiera wyłącznie
potwierdzone obserwacje ze wskazanym zakresem; antysfera obejmuje stany UNKNOWN,
FAIL i CONFLICT. Sam klucz modelu oznacza konfigurację, nie potwierdzone
wnioskowanie. Świeży test połączenia ma ważność 5 minut. Wagi, ogólna
inteligencja i subiektywna świadomość pozostają UNKNOWN bez odpowiedniego
pomiaru. Nie automatyzujemy niezweryfikowanych zmian parametrów.

Naturalne sformułowania typu „zmień relacje przestrzeni cyfrowej” wybierają
ARS28 bez konieczności wpisywania prefiksu. Inne autoryzowane polecenia nadal
przechodzą przez istniejący interpreter i narzędzia; nieznana operacja wymaga
jasnego planu zamiast dowolnego wykonania kodu. Autoryzacja, limity, izolacja,
zgody i wszystkie istniejące zabezpieczenia są zachowane.

### ARS28 verified reasoning (bounded tool)
`ARS28 verify {"tasks":[{"id":"a","kind":"linear","input":{"a":3,"b":5,"c":2}}]}`
returns exact results with independently checked ARS28 relation paths. Seven supported
kinds: linear, subset, logic, dag, memory, code_trace and unknown. See
`verified-example.json` for their typed input formats. At most seven tasks, strict
input bounds, no shell execution, no provider calls, no changes to model weights.
The authenticated relay handles the exact prefix locally in its existing rate,
retention, and retry lifecycle; natural language not matching the prefix is passed
through normally. Unknown external evidence is never promoted to a factual claim.

### ARS28 timeless and expandable sphere

`ARS28 timeless {"events":["A","B","C","D"]}`: canonical unordered multiset,
with a content hash and exact count of possible distinct histories. All 24
permutations have the same point ID, preserving all values and their multiplicity
but not chronology. This is a new information representation, not a physical
point or an elimination of time from the running computer. Nested arrays stay
ordered and user-provided data may contain time fields; only the outer event
ordering/time coordinate is removed.

`ARS28 explore { "space": {...}, "from":"A", "to":"D", "batch":256, "limit":4 }`:
uses the existing validated graph and PASS evidence only. Exact reverse
reachability prunes unreachable branches before exploration (Step-Zero
elimination; the check itself is computation). Identity has zero transitions.
Each call returns up to eight verified simple alternative paths and a compact
DFS continuation cursor; pass the same graph, goal and returned cursor to the
next call. Each batch is bounded to 4096 expansion steps. Negative results mean
no route **within the supplied graph**, not in all possible worlds. The default
open-sphere behavior is HOLD_EXPAND_SPHERE if no new route is found and this graph is exhausted; FOUND_WITHIN_GRAPH means a verified route was found. Set
scopeComplete=true only when the graph is a complete declared search domain.
To expand with newly verified input, submit the new graph without the cursor.
This is the bounded practical analogue of Kobayashi Maru: search alternative
admissible routes rather than invent one or bypass permissions. It guarantees
neither infinite computing resources nor existence of a solution. A continuation
is user-supplied state, not independent proof of exhaustive prior enumeration.
Both functions are pure computations, not external command execution.

CLI: `npm run ars28 -- timeless events.json` or `npm run ars28 -- explore route.json`.
Both also use the existing explicit authenticated ARS28 chat parser.

Reproduce the additional independent-oracle research: `node --import tsx ars28/atemporal-benchmark.ts`.
On the tested build, 1000 seeded directed 12-node graphs produced 546 verified
reachable and 454 unreachable outcomes with zero false positive/negative and
zero budget holds; 24 graphs resumed in multiple batches. A 128-node chain with
one expansion per call yielded its 127-edge path in 128 calls. An initially
unreachable open graph returned HOLD_EXPAND_SPHERE and a newly supplied
validated graph produced the expected route. These are bounded graph tests,
not a proof of universal question answering, arbitrary command execution, or
physical time manipulation.
