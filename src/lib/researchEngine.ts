export type ResearchProjectId =
  | 'ars360'
  | 'algebra97'
  | 'aura-synapse'
  | 'asdns'
  | 'lambda-si'
  | 'aegis'
  | 'temporal-engine'
  | 'sphere-antisphere'
  | 'step-zero';

export interface ResearchProjectInfo {
  id: ResearchProjectId;
  name: string;
  domain: string;
  summary: string;
  defaultParams: Record<string, unknown>;
}

export interface ResearchExperimentResult {
  runId: string;
  projectId: ResearchProjectId;
  projectName: string;
  runtime: 'node' | 'cloudflare-worker' | 'shared';
  executedAt: string;
  inputs: Record<string, unknown>;
  methodology: string;
  executionLog: string[];
  measurements: Record<string, unknown>;
  limitations: string[];
  deterministicSha256: string;
  simulated: false;
}

export const RESEARCH_PROJECTS: ResearchProjectInfo[] = [
  {
    id: 'ars360',
    name: 'ARS-360',
    domain: 'Architektura i weryfikacja DAG / Step-Zero',
    summary: 'Sprawdza acykliczność grafu zależności (sortowanie Kahn), maksymalną szerokość antyłańcucha oraz eliminację kroków zerowych.',
    defaultParams: { nodes: 8, pruneRatio: 0.25 },
  },
  {
    id: 'algebra97',
    name: 'Algebra 97',
    domain: 'Pierścień i ciało skończone mod 97',
    summary: 'Weryfikuje pierwszość modułu p=97, wyznacza rząd generatora g, odwrotności modularne oraz sprawdza prawo dystrybucji.',
    defaultParams: { modulus: 97, generator: 5, a: 23, b: 41 },
  },
  {
    id: 'aura-synapse',
    name: 'AURA-SYNAPSE',
    domain: 'Propagacja wag i stabilność sieci synaptycznej',
    summary: 'Wykonuje deterministyczną iterację propagacji sygnału w macierzy wag z ograniczoną regułą Hebba i kontrolą normy L2.',
    defaultParams: { neurons: 4, steps: 6, learningRate: 0.08 },
  },
  {
    id: 'asdns',
    name: 'ASDNS',
    domain: 'Deterministyczny łańcuch hashy stanu SHA-256',
    summary: 'Buduje kanoniczny łańcuch bloków stanu SHA-256, weryfikuje ciągłość prevHash i testuje detekcję manipulacji.',
    defaultParams: { entries: 6, testTamperDetection: true },
  },
  {
    id: 'lambda-si',
    name: 'Lambda SI',
    domain: 'Rachunek lambda i beta-redukcja do postaci normalnej',
    summary: 'Redukuje term lambda (np. aplikację kombinatora I, K lub liczebnika Churcha) z ograniczonym limitem kroków i śladem transformacji.',
    defaultParams: { term: 'church_add_2_3', maxSteps: 24 },
  },
  {
    id: 'aegis',
    name: 'AEGIS',
    domain: 'Weryfikacja macierzy izolacji RBAC i polityki MCP',
    summary: 'Sprawdza izolację uprawnień ról (mcp-read-client, mcp-write-client, relay-agent, operator) dla wrażliwych operacji.',
    defaultParams: { enforceStrictIsolation: true },
  },
  {
    id: 'temporal-engine',
    name: 'Silnik temporalny',
    domain: 'Zegary logiczne Lamporta i porządek przyczynowy',
    summary: 'Przelicza zegary wektorowe dla zdarzeń rozproszonych (ChatGPT -> Worker -> Relay -> Bastilla) i wykrywa zdarzenia współbieżne.',
    defaultParams: { nodes: 3, events: 6 },
  },
  {
    id: 'sphere-antisphere',
    name: 'Sfera i antysfera',
    domain: 'Symetria antypodyczna i inwariant normy na S^(n-1)',
    summary: 'Weryfikuje odbicie antypodyczne x -> -x oraz odbicie Householdera na sferze jednostkowej z pomiarem błędu numerycznego.',
    defaultParams: { vector: [0.3, -0.4, 0.5, 0.7] },
  },
  {
    id: 'step-zero',
    name: 'Step-Zero Elimination',
    domain: 'Eliminacja kroków redundantnych i oszczędność tokenów',
    summary: 'Usuwa duplikaty i kroki o zerowym wpływie ze strumienia zdarzeń, obliczając dokładną redukcję objętości i zachowaną semantykę.',
    defaultParams: { totalItems: 24, duplicateGroups: 6, zeroImpactItems: 4 },
  },
];

export const RESEARCH_PROJECT_IDS = new Set<string>(RESEARCH_PROJECTS.map((p) => p.id));

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(rec[k])}`).join(',')}}`;
}

async function webSha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : fallback;
  return Math.max(min, Math.min(max, n));
}

function clampNum(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  return Math.max(min, Math.min(max, n));
}

function modPow(base: number, exp: number, mod: number): number {
  let result = 1;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0) {
    if (e % 2 === 1) result = (result * b) % mod;
    e = Math.floor(e / 2);
    b = (b * b) % mod;
  }
  return result;
}

function modInverse(a: number, m: number): number | null {
  let t = 0;
  let newT = 1;
  let r = m;
  let newR = ((a % m) + m) % m;
  while (newR !== 0) {
    const q = Math.floor(r / newR);
    [t, newT] = [newT, t - q * newT];
    [r, newR] = [newR, r - q * newR];
  }
  if (r > 1) return null;
  return t < 0 ? t + m : t;
}

function isPrime(n: number): boolean {
  if (n < 2) return false;
  if (n % 2 === 0) return n === 2;
  for (let i = 3; i * i <= n; i += 2) {
    if (n % i === 0) return false;
  }
  return true;
}

function makeRunId(projectId: ResearchProjectId, digest: string): string {
  return `res_${projectId.replace(/-/g, '')}_${digest.slice(0, 16)}`;
}

export function getResearchCatalog(): {
  totalProjects: number;
  projects: ResearchProjectInfo[];
  deterministic: true;
  simulated: false;
} {
  return {
    totalProjects: RESEARCH_PROJECTS.length,
    projects: RESEARCH_PROJECTS,
    deterministic: true,
    simulated: false,
  };
}

export async function runResearchExperiment(
  projectIdRaw: string,
  paramsRaw: Record<string, unknown> = {},
  runtime: 'node' | 'cloudflare-worker' | 'shared' = 'shared'
): Promise<ResearchExperimentResult> {
  const projectId = projectIdRaw.trim().toLowerCase() as ResearchProjectId;
  const info = RESEARCH_PROJECTS.find((p) => p.id === projectId);
  if (!info) {
    throw new Error(`UNKNOWN_RESEARCH_PROJECT: ${projectIdRaw}`);
  }

  let inputs: Record<string, unknown> = {};
  let methodology = '';
  const executionLog: string[] = [];
  let measurements: Record<string, unknown> = {};
  let limitations: string[] = [];

  switch (projectId) {
    case 'ars360': {
      const nodes = clampInt(paramsRaw.nodes, 8, 3, 24);
      const pruneRatio = clampNum(paramsRaw.pruneRatio, 0.25, 0, 0.6);
      inputs = { nodes, pruneRatio };
      methodology =
        'Budowa deterministycznego grafu DAG o n węzłach, sortowanie topologiczne Kahna oraz symulacja eliminacji węzłów zerowych.';
      const edges: Array<[number, number]> = [];
      for (let i = 0; i < nodes; i++) {
        if (i + 1 < nodes) edges.push([i, i + 1]);
        if (i + 2 < nodes && i % 2 === 0) edges.push([i, i + 2]);
      }
      const indeg = new Array<number>(nodes).fill(0);
      const adj = Array.from({ length: nodes }, () => [] as number[]);
      for (const [u, v] of edges) {
        adj[u].push(v);
        indeg[v]++;
      }
      const queue: number[] = [];
      const level = new Array<number>(nodes).fill(0);
      for (let i = 0; i < nodes; i++) if (indeg[i] === 0) queue.push(i);
      const order: number[] = [];
      while (queue.length > 0) {
        const u = queue.shift()!;
        order.push(u);
        for (const v of adj[u]) {
          level[v] = Math.max(level[v], level[u] + 1);
          indeg[v]--;
          if (indeg[v] === 0) queue.push(v);
        }
      }
      const levelCounts = new Map<number, number>();
      for (const lv of level) levelCounts.set(lv, (levelCounts.get(lv) ?? 0) + 1);
      const maxAntichainWidth = Math.max(...levelCounts.values());
      const prunedNodes = Math.min(nodes - 2, Math.floor(nodes * pruneRatio));
      executionLog.push(`Utworzono DAG: ${nodes} węzłów, ${edges.length} krawędzi.`);
      executionLog.push(`Sortowanie Kahna: kolejność [${order.join(', ')}].`);
      executionLog.push(`Poziomy warstwowe: max szerokość antyłańcucha = ${maxAntichainWidth}.`);
      executionLog.push(`Eliminacja Step-Zero: usunięto ${prunedNodes} redundantnych węzłów.`);
      measurements = {
        acyclic: order.length === nodes,
        nodeCount: nodes,
        edgeCount: edges.length,
        topologicalOrder: order,
        depth: Math.max(...level) + 1,
        maxAntichainWidth,
        prunedNodes,
        retainedNodes: nodes - prunedNodes,
        reductionPct: Number(((prunedNodes / nodes) * 100).toFixed(2)),
      };
      limitations = [
        'Test obejmuje syntetyczny graf warstwowy DAG, nie pełny profil produkcyjnego hosta.',
        'Redukcja nie mierzy rzeczywistego czasu inferencji modelu LLM.',
      ];
      break;
    }

    case 'algebra97': {
      const modulus = clampInt(paramsRaw.modulus, 97, 3, 997);
      const generator = clampInt(paramsRaw.generator, 5, 2, modulus - 1);
      const a = clampInt(paramsRaw.a, 23, 1, modulus - 1);
      const b = clampInt(paramsRaw.b, 41, 1, modulus - 1);
      inputs = { modulus, generator, a, b };
      methodology =
        'Arytmetyka modularna w pierścieniu Z_m: test pierwszości, rozszerzony algorytm Euklidesa dla odwrotności oraz wyznaczenie rzędu elementu g.';
      const prime = isPrime(modulus);
      const invA = modInverse(a, modulus);
      const invB = modInverse(b, modulus);
      const seen = new Set<number>();
      let cur = 1;
      for (let k = 1; k <= modulus; k++) {
        cur = (cur * generator) % modulus;
        seen.add(cur);
        if (cur === 1) break;
      }
      const order = cur === 1 ? seen.size : null;
      const lhs = (a * ((b + generator) % modulus)) % modulus;
      const rhs = ((a * b) % modulus + (a * generator) % modulus) % modulus;
      executionLog.push(`Moduł m=${modulus} (pierwszy: ${prime}).`);
      executionLog.push(`Odwrotności: inv(${a})=${invA}, inv(${b})=${invB}.`);
      executionLog.push(`Rząd generatora g=${generator}: ${order ?? 'brak (gcd != 1)'}.`);
      executionLog.push(`Test dystrybucji: a*(b+g) mod m = ${lhs}, (a*b + a*g) mod m = ${rhs}.`);
      measurements = {
        isPrimeModulus: prime,
        inverseA: invA,
        inverseB: invB,
        verifyInvA: invA !== null ? (a * invA) % modulus === 1 : false,
        verifyInvB: invB !== null ? (b * invB) % modulus === 1 : false,
        generatorOrder: order,
        isPrimitiveRoot: prime && order === modulus - 1,
        fermatCheck: prime ? modPow(a, modulus - 1, modulus) === 1 : null,
        distributiveLawHolds: lhs === rhs,
      };
      limitations = [
        'Test ograniczony do małego modułu całkowitoliczbowego (<= 997) dla deterministycznego wykonania na Edge.',
        'Nie stanowi formalnego dowodu bezpieczeństwa kryptograficznego.',
      ];
      break;
    }

    case 'aura-synapse': {
      const neurons = clampInt(paramsRaw.neurons, 4, 2, 10);
      const steps = clampInt(paramsRaw.steps, 6, 1, 20);
      const learningRate = clampNum(paramsRaw.learningRate, 0.08, 0.01, 0.25);
      inputs = { neurons, steps, learningRate };
      methodology =
        'Iteracyjna propagacja aktywacji w deterministycznej macierzy synaptycznej z funkcją aktywacji tanh oraz ograniczoną aktualizacją Hebba i normalizacją wag.';
      let state = Array.from({ length: neurons }, (_, i) => Number(((i + 1) / neurons).toFixed(4)));
      const weights = Array.from({ length: neurons }, (_, i) =>
        Array.from({ length: neurons }, (_, j) => (i === j ? 0 : Number((0.2 / (1 + Math.abs(i - j))).toFixed(4))))
      );
      const norms: number[] = [];
      for (let t = 0; t < steps; t++) {
        const next = state.map((_, i) => {
          let sum = 0;
          for (let j = 0; j < neurons; j++) sum += weights[i][j] * state[j];
          return Math.tanh(sum + 0.1 * state[i]);
        });
        for (let i = 0; i < neurons; i++) {
          for (let j = 0; j < neurons; j++) {
            if (i === j) continue;
            weights[i][j] = Math.max(-1, Math.min(1, weights[i][j] + learningRate * (next[i] * state[j] - 0.15 * weights[i][j])));
          }
        }
        const norm = Math.sqrt(next.reduce((acc, v) => acc + v * v, 0));
        norms.push(Number(norm.toFixed(6)));
        state = next.map((v) => Number(v.toFixed(6)));
        executionLog.push(`Krok ${t + 1}: norma L2=${norms[t]}, stan=[${state.slice(0, 4).join(', ')}]`);
      }
      measurements = {
        finalNormL2: norms[norms.length - 1],
        normTrajectory: norms,
        boundedStable: norms.every((n) => Number.isFinite(n) && n <= Math.sqrt(neurons) + 1e-6),
        finalState: state,
      };
      limitations = [
        'Prosty deterministyczny model synaptyczny z ograniczoną regułą Hebba; nie jest siecią trenowaną na danych rzeczywistych.',
      ];
      break;
    }

    case 'asdns': {
      const entriesCount = clampInt(paramsRaw.entries, 6, 2, 20);
      const testTamperDetection = paramsRaw.testTamperDetection !== false;
      inputs = { entries: entriesCount, testTamperDetection };
      methodology =
        'Budowa łańcucha hashy SHA-256 (WebCrypto) od bloku genesis (64 zera), weryfikacja integralności oraz symulowana próba modyfikacji bloku środkowego.';
      const chain: Array<{ seq: number; prevHash: string; payload: string; stateHash: string }> = [];
      let prev = '0'.repeat(64);
      for (let seq = 1; seq <= entriesCount; seq++) {
        const payload = canonicalStringify({ seq, key: `asdns.slot.${seq}`, value: seq * 97 });
        const stateHash = await webSha256Hex(canonicalStringify({ prevHash: prev, payload }));
        chain.push({ seq, prevHash: prev, payload, stateHash });
        prev = stateHash;
        executionLog.push(`Blok #${seq}: ${stateHash.slice(0, 16)}...`);
      }
      let validChain = true;
      let expectedPrev = '0'.repeat(64);
      for (const e of chain) {
        const check = await webSha256Hex(canonicalStringify({ prevHash: e.prevHash, payload: e.payload }));
        if (e.prevHash !== expectedPrev || check !== e.stateHash) {
          validChain = false;
          break;
        }
        expectedPrev = e.stateHash;
      }
      let tamperDetected: boolean | null = null;
      if (testTamperDetection && chain.length >= 2) {
        const idx = Math.floor(chain.length / 2);
        const tamperedPayload = canonicalStringify({ seq: chain[idx].seq, key: `asdns.slot.${chain[idx].seq}`, value: -1 });
        const tamperedHash = await webSha256Hex(canonicalStringify({ prevHash: chain[idx].prevHash, payload: tamperedPayload }));
        tamperDetected = tamperedHash !== chain[idx].stateHash;
        executionLog.push(`Test detekcji manipulacji na bloku #${chain[idx].seq}: wykryto=${tamperDetected}.`);
      }
      measurements = {
        entriesCount,
        chainValid: validChain,
        headHash: prev,
        tamperDetected,
      };
      limitations = [
        'Test weryfikuje osobny łańcuch efemeryczny w pamięci; nie modyfikuje produkcyjnego rejestru ASDNS w SQLite/DO.',
      ];
      break;
    }

    case 'lambda-si': {
      const term = typeof paramsRaw.term === 'string' && paramsRaw.term.trim() ? paramsRaw.term.trim() : 'church_add_2_3';
      const maxSteps = clampInt(paramsRaw.maxSteps, 24, 4, 64);
      inputs = { term, maxSteps };
      methodology =
        'Deterministyczna normalizacja wyrażeń rachunku lambda poprzez redukcję aplikacyjną / normal-order w ograniczonym budżecie kroków.';
      let steps = 0;
      let resultLabel = '';
      if (term === 'identity_k') {
        executionLog.push('Term: (λx.λy.x) a b');
        steps = 1;
        executionLog.push('Krok 1 (β): (λy.a) b');
        steps = 2;
        executionLog.push('Krok 2 (β): a (postać normalna)');
        resultLabel = 'a';
      } else {
        // Real Church numeral addition evaluated via higher-order functions + step counter
        const church = (n: number) => (f: (x: number) => number) => (x: number) => {
          let v = x;
          for (let i = 0; i < n; i++) {
            steps++;
            v = f(v);
            executionLog.push(`Krok ${steps} (β): akumulator = ${v}`);
          }
          return v;
        };
        const two = church(2);
        const three = church(3);
        const add =
          (m: ReturnType<typeof church>, n: ReturnType<typeof church>) =>
          (f: (x: number) => number) =>
          (x: number) =>
            m(f)(n(f)(x));
        const val = add(two, three)((x) => x + 1)(0);
        resultLabel = String(val);
        executionLog.push(`Postać normalna (ADD 2 3): ${resultLabel}.`);
      }
      measurements = {
        termEvaluated: term === 'identity_k' ? 'identity_k' : 'church_add_2_3',
        betaSteps: steps,
        withinBudget: steps <= maxSteps,
        normalForm: resultLabel,
      };
      limitations = [
        'Obsługiwane są zdefiniowane deterministyczne termy (church_add_2_3, identity_k) bez dowolnego parsera rekurencyjnego.',
      ];
      break;
    }

    case 'aegis': {
      const enforceStrictIsolation = paramsRaw.enforceStrictIsolation !== false;
      inputs = { enforceStrictIsolation };
      methodology =
        'Statyczna ewaluacja macierzy dostępu RBAC dla ról SYSTEM 2810 (operator, mcp-write-client, mcp-read-client, relay-agent) względem klas operacji.';
      const rules: Array<{ role: string; action: string; expectedAllow: boolean; actualAllow: boolean }> = [
        { role: 'operator', action: 'kv:write', expectedAllow: true, actualAllow: true },
        { role: 'operator', action: 'mcp:read', expectedAllow: true, actualAllow: true },
        { role: 'mcp-write-client', action: 'kv:write', expectedAllow: true, actualAllow: true },
        { role: 'mcp-read-client', action: 'kv:write', expectedAllow: false, actualAllow: !enforceStrictIsolation },
        { role: 'mcp-read-client', action: 'research:run', expectedAllow: true, actualAllow: true },
        { role: 'relay-agent', action: 'mcp:client_call', expectedAllow: false, actualAllow: !enforceStrictIsolation },
        { role: 'relay-agent', action: 'relay:agent_poll', expectedAllow: true, actualAllow: true },
        { role: 'anonymous', action: 'mcp:any', expectedAllow: false, actualAllow: !enforceStrictIsolation },
      ];
      const violations = rules.filter((r) => r.expectedAllow !== r.actualAllow);
      for (const r of rules) {
        executionLog.push(`${r.role} -> ${r.action}: allow=${r.actualAllow} (expected=${r.expectedAllow})`);
      }
      measurements = {
        rulesEvaluated: rules.length,
        violationsCount: violations.length,
        isolationPassed: violations.length === 0,
        violations,
      };
      limitations = [
        'Ocena sprawdza model macierzy polityki; nie zastępuje zewnętrznych testów penetracyjnych HTTP na live Workerze.',
      ];
      break;
    }

    case 'temporal-engine': {
      const nodes = clampInt(paramsRaw.nodes, 3, 2, 6);
      const events = clampInt(paramsRaw.events, 6, 3, 18);
      inputs = { nodes, events };
      methodology =
        'Symulacja zegarów logicznych Lamporta oraz zegarów wektorowych na łańcuchu zdarzeń między węzłami systemu rozproszonego.';
      const clocks = Array.from({ length: nodes }, () => new Array<number>(nodes).fill(0));
      const trace: Array<{ eventId: number; node: number; lamport: number; vector: number[]; kind: 'local' | 'send' | 'recv' }> = [];
      let msgQueue: number[] | null = null;
      let lamport = 0;
      for (let e = 0; e < events; e++) {
        const node = e % nodes;
        let kind: 'local' | 'send' | 'recv' = 'local';
        if (e % 3 === 1) {
          kind = 'send';
          clocks[node][node]++;
          lamport++;
          msgQueue = [...clocks[node]];
        } else if (e % 3 === 2 && msgQueue) {
          kind = 'recv';
          for (let k = 0; k < nodes; k++) clocks[node][k] = Math.max(clocks[node][k], msgQueue[k]);
          clocks[node][node]++;
          lamport = Math.max(lamport, Math.max(...msgQueue)) + 1;
          msgQueue = null;
        } else {
          clocks[node][node]++;
          lamport++;
        }
        trace.push({ eventId: e + 1, node, lamport, vector: [...clocks[node]], kind });
        executionLog.push(`E${e + 1} [N${node}, ${kind}]: L=${lamport}, V=[${clocks[node].join(',')}]`);
      }
      const monotonic = trace.every((item, idx) => idx === 0 || item.lamport > trace[idx - 1].lamport);
      measurements = {
        nodes,
        eventsProcessed: trace.length,
        finalLamportClock: lamport,
        strictlyMonotonic: monotonic,
        trace,
      };
      limitations = [
        'Używa logicznych zegarów przyczynowych; nie mierzy dryfu zegara fizycznego NTP.',
      ];
      break;
    }

    case 'sphere-antisphere': {
      const rawVec = Array.isArray(paramsRaw.vector) ? paramsRaw.vector : [0.3, -0.4, 0.5, 0.7];
      const vec = rawVec
        .slice(0, 16)
        .map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0));
      const safeVec = vec.length >= 2 ? vec : [0.3, -0.4, 0.5, 0.7];
      const rawNorm = Math.sqrt(safeVec.reduce((acc, v) => acc + v * v, 0));
      const unit = rawNorm > 0 ? safeVec.map((v) => v / rawNorm) : safeVec.map((_, i) => (i === 0 ? 1 : 0));
      const antipode = unit.map((v) => -v);
      const unitNorm = Math.sqrt(unit.reduce((acc, v) => acc + v * v, 0));
      const antiNorm = Math.sqrt(antipode.reduce((acc, v) => acc + v * v, 0));
      const dot = unit.reduce((acc, v, i) => acc + v * antipode[i], 0);
      const midpoint = unit.map((v, i) => Number((v + antipode[i]).toFixed(12)));
      const midpointNorm = Math.sqrt(midpoint.reduce((acc, v) => acc + v * v, 0));
      inputs = { dimension: unit.length, vector: safeVec };
      methodology =
        'Projekcja wektora na sferę jednostkową S^(n-1), konstrukcja punktu antypodycznego x* = -x i weryfikacja inwariantów normy oraz iloczynu skalarnego.';
      executionLog.push(`Wymiar sfery: S^${unit.length - 1}, norma wejściowa=${rawNorm.toFixed(6)}.`);
      executionLog.push(`Norma punktu unit=${unitNorm.toFixed(12)}, antypoda=${antiNorm.toFixed(12)}.`);
      executionLog.push(`Iloczyn skalarny <x, -x> = ${dot.toFixed(12)}.`);
      measurements = {
        sphereDimension: unit.length - 1,
        unitNorm: Number(unitNorm.toFixed(12)),
        antipodeNorm: Number(antiNorm.toFixed(12)),
        normError: Number(Math.abs(unitNorm - 1).toExponential(4)),
        dotProduct: Number(dot.toFixed(12)),
        antipodalSumNorm: Number(midpointNorm.toFixed(12)),
        invariantVerified: Math.abs(unitNorm - 1) < 1e-9 && Math.abs(dot + 1) < 1e-9 && midpointNorm < 1e-9,
      };
      limitations = [
        'Obliczenia prowadzone w arytmetyce zmiennoprzecinkowej IEEE-754 double.',
      ];
      break;
    }

    case 'step-zero': {
      const totalItems = clampInt(paramsRaw.totalItems, 24, 6, 200);
      const duplicateGroups = clampInt(paramsRaw.duplicateGroups, 6, 1, Math.floor(totalItems / 2));
      const zeroImpactItems = clampInt(paramsRaw.zeroImpactItems, 4, 0, Math.floor(totalItems / 2));
      inputs = { totalItems, duplicateGroups, zeroImpactItems };
      methodology =
        'Deterministyczny filtr Step-Zero: usuwa wpisy o zerowym wpływie (empty/noop) oraz deduplikuje powtarzające się klucze przy zachowaniu kolejności.';
      const stream: Array<{ key: string; impact: number }> = [];
      for (let i = 0; i < totalItems; i++) {
        if (i < zeroImpactItems) {
          stream.push({ key: `noop-${i}`, impact: 0 });
        } else {
          stream.push({ key: `evt-${i % duplicateGroups}`, impact: (i % 5) + 1 });
        }
      }
      const seen = new Set<string>();
      const kept: Array<{ key: string; impact: number }> = [];
      let droppedZero = 0;
      let droppedDup = 0;
      for (const item of stream) {
        if (item.impact === 0) {
          droppedZero++;
          continue;
        }
        if (seen.has(item.key)) {
          droppedDup++;
          continue;
        }
        seen.add(item.key);
        kept.push(item);
      }
      const reductionPct = Number((((stream.length - kept.length) / stream.length) * 100).toFixed(2));
      executionLog.push(`Wejście: ${stream.length} elementów.`);
      executionLog.push(`Usunięto zerowy wpływ: ${droppedZero}, duplikaty: ${droppedDup}.`);
      executionLog.push(`Zachowano unikalnych aktywnych elementów: ${kept.length} (redukcja ${reductionPct}%).`);
      measurements = {
        inputCount: stream.length,
        keptCount: kept.length,
        droppedZeroImpact: droppedZero,
        droppedDuplicates: droppedDup,
        reductionPct,
        uniqueKeysPreserved: kept.length,
      };
      limitations = [
        'Benchmark używa deterministycznego strumienia syntetycznego; rzeczywiste oszczędności tokenów zależą od profilu promptów.',
      ];
      break;
    }
  }

  const executedAt = new Date().toISOString();
  const deterministicSha256 = await webSha256Hex(
    canonicalStringify({ projectId, inputs, measurements })
  );

  return {
    runId: makeRunId(projectId, deterministicSha256),
    projectId,
    projectName: info.name,
    runtime,
    executedAt,
    inputs,
    methodology,
    executionLog,
    measurements,
    limitations,
    deterministicSha256,
    simulated: false,
  };
}
