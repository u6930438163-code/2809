# ARSDNS / ASDNS — Autonomiczny, Deterministyczny Rejestr Stanów Dla Roju Agentów
**Multi-Agent Swarm Deterministic State Mesh**

Kompletna, gotowa do uruchomienia implementacja referencyjna w TypeScript (Node.js >= 22, zero zewnętrznych zależności — wykorzystuje wbudowane `node:sqlite`, `node:crypto` oraz `node:test`), zaprojektowana w ramach projektu **SYSTEM 2810 / Bastilla OS**.

---

## 1. Architektura i trzy filary systemu

Standardowe frameworki wieloagentowe opierają się na nietrwałej pamięci konwersacji, podatnej na błędy współbieżności (*race conditions*), nieskończone pętle wywołań narzędzi oraz tzw. halucynacyjne potwierdzenia statusu. **ARSDNS** eliminuje te klasy błędów na poziomie architektury:

1. **WAL-Backed Cryptographic State Mesh (`arsdns/stateMesh.ts`)**
   - Baza SQLite pracująca w trybie `WAL` (`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;`).
   - Każdy zapis stanu roju trafia do niezmiennego rejestru `mesh_ledger`, gdzie każdy wpis wylicza deterministyczny skrót **SHA-256** z kanonicznego JSON-a oraz `prev_hash` poprzedniego wpisu.
   - **Kontrola współbieżności (Optimistic CAS + `BEGIN IMMEDIATE`)**: zapis z nieaktualnym `expectedHeadHash` rzuca `MeshConflictError`, całkowicie eliminując nadpisania i wyścigi między agentami.
   - **Deterministyczny Rollback (`rollbackToSequence`)**: cofa aktywną projekcję `mesh_kv` do dowolnego historycznego numeru sekwencji `seq`, dopisując kryptograficznie podpisany wpis audytowy (`rollback_of_seq`) i wykonując `PRAGMA wal_checkpoint(TRUNCATE)`.
   - **Weryfikacja integralności (`verifyIntegrity`)**: przelicza łańcuch SHA-256 od `seq = 1` do końca i natychmiast wykrywa każdą modyfikację danych lub lukę sekwencji.

2. **Ouroboros DAG Guard (`arsdns/ouroboros.ts`) & Step-Zero Elimination (`arsdns/stepZero.ts`)**
   - **Step-Zero Elimination**: przed skierowaniem zadań do modeli SI lub zewnętrznych narzędzi filtruje puste zapytania, sondy bez wpływu (`zeroImpact: true`) oraz duplikaty w oknie czasowym (zliczając zaoszczędzone tokeny).
   - **Ouroboros DAG**: sprawdza acykliczność grafu zależności zadań i wylicza deterministyczną kolejność topologiczną (algorytm Kahna z leksykograficznym rozstrzyganiem remisów). Wykrycie cyklu natychmiast przerywa wykonanie wyjątkiem `OuroborosCycleError`.

3. **Zero-Fabrication Gate (`arsdns/zeroFabrication.ts`)**
   - Zanim wynik pracy agenta trafi do bazy WAL, bramka atestacyjna porównuje deklarowany stan (`ClaimedAgentOutput`) z rzeczywistymi obserwacjami ze środowiska (`ZeroFabricationEvidence`).
   - Blokuje m.in. fałszowanie statusu `online: true` bez poświadczeń lub przy błędnym kodzie wyjścia sondy, deklarowanie nieprawdziwej wersji systemu operacyjnego (`OS_MISMATCH`), zawyżanie zasobów RAM (`RAM_INFLATION`) oraz zapisy oznaczone jako symulowane (`simulated: true`).

---

## 2. Struktura plików (`arsdns/`)

| Plik | Rola |
| --- | --- |
| `arsdns/types.ts` | Kanoniczna serializacja JSON, funkcja `sha256` oraz kontrakty typów |
| `arsdns/stateMesh.ts` | Silnik SQLite WAL z łańcuchem SHA-256, CAS, `verifyIntegrity()` i `rollbackToSequence()` |
| `arsdns/ouroboros.ts` | Walidator acyklicznego grafu zależności (DAG) i deterministyczny planer wykonania |
| `arsdns/stepZero.ts` | Filtr Step-Zero Elimination (pruning pustych, zero-impact i duplikowanych sond) |
| `arsdns/zeroFabrication.ts` | Bramka Zero-Fabrication blokująca niespójne i symulowane raporty |
| `arsdns/coordinator.ts` | Orkiestrator `ArsdnsSwarmCoordinator` spinający cały potok roju |
| `arsdns/index.ts` | Punkt wejścia i eksporty biblioteki |
| `arsdns/cli.ts` | Uruchamialne demo CLI pokazujące wszystkie mechanizmy w praktyce |
| `arsdns/arsdns.test.ts` | Zestaw testów jednostkowych (`node:test`) |

---

## 3. Wymagania i szybkie uruchomienie

- **Node.js 22+** (wbudowane `node:sqlite`, `node:crypto`, `node:test`)
- **tsx** (do bezpośredniego uruchamiania plików `.ts`, obecne w projekcie lub przez `npx --yes tsx`)

### Uruchomienie testów jednostkowych

```bash
npx --yes tsx --test arsdns/arsdns.test.ts
```

### Uruchomienie interaktywnego demo CLI

```bash
npx --yes tsx arsdns/cli.ts
```

Demo wykonuje kolejno:
1. Przetworzenie planu roju przez `StepZeroFilter`, `Ouroboros` i `ZeroFabricationGate` z zapisem w SQLite WAL.
2. Próbę uruchomienia pętli agentów i zablokowanie jej przez `OuroborosCycleError`.
3. Próbę zapisu fałszywego statusu `online` i odrzucenie jej przez `ZeroFabricationError`.
4. Deterministyczny rollback bazy do `seq = 1` wraz z weryfikacją integralności całego łańcucha SHA-256.

---

## 4. Przykład użycia w kodzie (TypeScript)

```ts
import {
  ArsdnsSwarmCoordinator,
  DeterministicStateMesh,
  StepZeroFilter,
} from './arsdns';

const mesh = new DeterministicStateMesh('./data/swarm-mesh.db');
const coordinator = new ArsdnsSwarmCoordinator(mesh, new StepZeroFilter(15_000));

const report = await coordinator.executeSwarm(
  [
    { id: 'probe', agentId: 'agent-1', dependsOn: [], prompt: 'Sprawdź parametry hosta' },
    { id: 'plan', agentId: 'agent-2', dependsOn: ['probe'], prompt: 'Przygotuj plan migracji' },
  ],
  async ({ node, upstreamEntries }) => {
    if (node.id === 'probe') {
      return {
        claim: {
          declaredOnline: false,
          declaredRamMb: 4096,
          summary: 'Zebrano parametry lokalnego sandboxa',
          stateKey: 'host.state',
          stateValue: { os: 'bookworm', ramMb: 4096 },
        },
        evidence: {
          credentialsPresent: false,
          observedRamMb: 4096,
          probeExitCode: 0,
        },
      };
    }

    const parent = upstreamEntries.probe;
    return {
      claim: {
        summary: `Plan na podstawie wpisu seq=${parent.seq}`,
        stateKey: 'migration.plan',
        stateValue: { basedOnHash: parent.stateHash, ready: false },
      },
      evidence: {
        credentialsPresent: false,
        probeExitCode: 0,
      },
    };
  }
);

console.log('Integralność łańcucha:', report.integrity.valid);
console.log('Aktualny headHash:', report.headHash);

// Deterministyczny powrót do sekwencji 1:
const rollback = mesh.rollbackToSequence(1, 'operator', 'Wycofanie planu');
console.log('Stan po rollbacku:', mesh.getAllActiveState(), rollback);

mesh.close();
```

---

## 5. Endpointy API w SYSTEM 2810 (bez modyfikacji GUI)

Moduł został również podpięty do backendu Express w `server.ts`:
- `GET /api/arsdns/status` — zwraca status i weryfikację kryptograficzną bieżącego rejestru ARSDNS (`data/arsdns-mesh.db`).
- `POST /api/arsdns/verify` — uruchamia deterministyczny cykl testowy roju i zwraca raport `Step-Zero`, `Ouroboros`, `SHA-256` oraz `verifyIntegrity()`.
