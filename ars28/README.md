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
request them rather than claim a change. The only model-callable tool for this
turn is `ars28_plan`, and the forced host-operation preflight is disabled.
`ARS28 status` is a deterministic diagnostic (no provider call).
`ARS28 { ... }` directly accepts the same JSON schema as `optimize` below,
bypassing the model. The authenticated text relay can use these explicit
bounded data commands from the **current question**, not from attached context.
The main backend must be restarted on the new commit before live use.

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

## ARS28 v2 — relacje wieloetapowe

The search engine examines all reachable canonical states within a declared
palette and depth, using the existing immutable ARS28 transformations. It does
not discard a valid intermediate state just because it gives no immediate
gain. For example, with no route A→C, adding A→B alone and B→C alone do not
improve the objective; together they produce a route of cost 5. Duplicate
states are pruned only because future transformations and objective depend on
the current graph, not its history. Breadth-first traversal retains the
shortest prefix to each exact canonical state.

- Up to 12 explicit operators, depth 4, 512 attempts, bounded graph work.
- Theoretical sequence count is symbolic, not a count of verified abilities.
- `optimalWithinPaletteAndDepth` only when exploration finishes and all
  reachable objectives are scorable. Budget exhaustion returns a partial
  proposal and never claims a global optimum.
- Sphere/antisphere trace retains up to 128 entries; total evaluated,
  duplicates, invalid, non-improving, and omitted trace counts remain visible.
- Original evidence states and rollback invariants remain; no live changes,
  no arbitrary code or physical manipulation.

```sh
npm run ars28 -- search ars28/search-example.json
node --import tsx ars28/benchmark-search.mts
```

Authenticated operator chat: request `ARS28` to combine transformations, or
send `ARS28 search { ... }` using the JSON in search-example.json. Text relay
also accepts the explicit JSON from the current question. The new
`ars28_search` tool can propose a bounded composition without running any
external program. When input data or palette is missing, the model must ask for
them. Test execution uses a mock model only; the engine itself is real.

### Local benchmark (synthetic graph fixtures; not model inference)
4,16,64-node graphs, depth 4, four allowed transformations, 11 paired trials.
Independent exhaustive traversal: 252 attempted transitions; ARS28: 60,
16 unique states, exact optimum 5 in all three cases. Median stopwatch results
at one measured host: 5.53→1.48 ms, 9.83→2.61 ms, 31.05→7.97 ms respectively.
No universal speed or intelligence claim; rerun on your host.

### Recursive spherical closure

`npm run ars28 -- sphere ars28/sphere-example.json` or
`ARS28 sphere {"space":{...}}` in the operator chat / `ars28_sphere` in MCP.

A directed relation AB is mapped to a rational point on the unit sphere.
AB and BC generate AC only if they share endpoint B and the original chain
can be replayed. Each round composes the relations of the preceding round;
the maximum covered path length doubles. Positive edge costs and finite
validated input imply that every shortest path uses at most n−1 edges.
The algorithm therefore finds the exact minimum within the supplied graph,
or reports incomplete when the requested round bound is insufficient.
Sphere points are PASS only after replay against original edges. Unknown,
failed and conflicting endpoints remain separated; no path within the graph
is not evidence that no path exists outside the graph. The mapping is exact
rational inverse stereographic projection, not physical geometry manipulation.
New authorized graph evidence can be supplied for further expansion without
a fixed number of research stages; each invocation is finite and bounded.
Pagination uses options.offset and options.limit (64 points maximum).
