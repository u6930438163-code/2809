import { githubCommand } from './github.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shipAutonomyEngine } from './autonomy-engine.ts';
import { evaluateLocalCommunicationTurn, normalizePolishText } from './communication-algorithm.ts';
import { GPT_OSS_ENGINE_TAG, GPT_OSS_MODEL, shipGptOssEngine, type GptOssEngine } from './gpt-oss-engine.ts';
import { shipSphericalEngine } from './spherical-engine.ts';
import { shipDefenseSystem } from './stealth-defense.ts';
import type { ShipStateStore } from './ship-state-store.ts';
import type {
  ChatTarget,
  OnboardComputerTelemetry,
  PropulsionMode,
  ShipMessage,
  ShipTelemetry,
  VpnTunnelPublicState,
} from './domain-types.ts';
import { detectHostInterfaces } from './vpn-tunnel.ts';

let cachedSphericalSource: string | null = null;

export function readSphericalEngineSourceCode(): string {
  if (cachedSphericalSource) return cachedSphericalSource;
  try {
    const filePath = path.join(process.cwd(), 'server', 'spherical-engine.ts');
    cachedSphericalSource = fs.readFileSync(filePath, 'utf8');
    return cachedSphericalSource;
  } catch {
    return '// Źródło server/spherical-engine.ts jest aktywne w pamięci operacyjnej Statku 2809.';
  }
}

export function collectOnboardComputerTelemetry(store?: ShipStateStore): OnboardComputerTelemetry {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memUsedPct = totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(1)) : 0;
  const cpus = os.cpus();
  const load = os.loadavg() as [number, number, number];
  const algo = store?.getState().algorithmState;

  return {
    nodeName: 'Komputer Pokładowy 2809',
    hostname: os.hostname(),
    platform: os.platform(),
    kernel: os.release(),
    arch: os.arch(),
    cpuModel: cpus[0]?.model || 'x86_64 Virtual Core',
    cpuCores: cpus.length || 1,
    loadAvg: [Number(load[0].toFixed(2)), Number(load[1].toFixed(2)), Number(load[2].toFixed(2))],
    memTotalBytes: totalMem,
    memUsedBytes: usedMem,
    memUsedPct,
    uptimeSeconds: Math.floor(os.uptime()),
    nodeVersion: process.version,
    localAlgorithmMode: 'local-adaptive-no-api',
    algorithmAnalyzedMessages: algo?.analyzedMessages ?? 0,
    algorithmVocabSize: algo ? Object.keys(algo.vocabularyFreq).length : 0,
    algorithmLearnedFactsCount: algo ? algo.learnedFacts.length : 0,
    algorithmLastIntent: algo?.lastIntent ?? null,
    algorithmLastConfidence: algo?.lastConfidence ?? 0,
    hostInterfaces: detectHostInterfaces(),
    chatModel: shipGptOssEngine.getTelemetry(),
    sphericalEngine: shipSphericalEngine.getSnapshot(),
    defenseState: shipDefenseSystem.getOverview(),
    autonomyState: shipAutonomyEngine.getState(),
    sampledAt: new Date().toISOString(),
  };
}

// A compact record of measured spherical-engine results, not its bulky render grid.
function modelSphereContext() {
  const snapshot = shipSphericalEngine.getSnapshot();
  const { lastBenchmark, ...summary } = snapshot;
  return {
    ...summary,
    lastBenchmark: {
      segmentsCount: lastBenchmark.segmentsCount,
      classicMultiStepMs: lastBenchmark.classicMultiStepMs,
      sphericalFoldCompileMs: lastBenchmark.sphericalFoldCompileMs,
      sphericalOneStepQueryMs: lastBenchmark.sphericalOneStepQueryMs,
      equivalenceError: lastBenchmark.equivalenceError,
      maxInvariantError: lastBenchmark.maxInvariantError,
    },
  };
}

function formatGib(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

function makeMessage(params: {
  target: ChatTarget;
  role: ShipMessage['role'];
  senderName: string;
  content: string;
  vpnSeq: number;
  tunnelId: string;
  engine: string;
  autonomous?: boolean;
}): ShipMessage {
  return {
    id: `msg-${crypto.randomBytes(5).toString('hex')}`,
    target: params.target,
    role: params.role,
    senderName: params.senderName,
    content: params.content,
    ts: new Date().toISOString(),
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnelId,
    engine: params.engine,
    ...(params.autonomous ? { autonomous: true } : {}),
  };
}

function tryHandleDeterministicCommand(params: {
  rawText: string;
  target: ChatTarget;
  store: ShipStateStore;
  tunnel: VpnTunnelPublicState;
  comp: OnboardComputerTelemetry;
}): { handled: boolean; replyTarget: 'ship' | 'computer'; content: string; shipTelemetry: ShipTelemetry } {
  const trimmed = params.rawText.trim();
  const lower = trimmed.toLowerCase();
  let shipTelemetry = params.store.getState().shipTelemetry;

  if (lower === 'help' || lower === 'pomoc' || lower === '/help') {
    return {
      handled: true,
      replyTarget: params.target === 'ship_2809' ? 'ship' : 'computer',
      shipTelemetry,
      content: [
        'GitHub 2809 — wpisz gh, aby wyświetlić polecenia.',
        '**Dostępne polecenia systemowe 2809 (VPN E2E · GPT-OSS 20B):**',
        '- `engine status` — stan jedynego modelu GPT-OSS 20B (Ollama lokalnie)',
        '- `sphere` / `sphere bench [N]` / `sphere fold <N>` — test Sferycznego Silnika 1-Krokowego (O(N) -> O(1))',
        '- `sphere render` — skan 360° omnidirectional („sfera widzi każdą stronę naraz”)',
        '- `sphere code` — wypisuje pełny kod źródłowy silnika sferycznego bezpośrednio w terminalu',
        '- `diag` / `raport` — pełna diagnostyka Statku 2809, Komputera Pokładowego i silników',
        '- `vpn` / `vpn status` — status tunelu `ECDH-P256 + HKDF-SHA256 + AES-256-GCM`, odciski kluczy i liczniki pakietów',
        '- `sysinfo` — rzeczywiste parametry sprzętowe Komputera Pokładowego (CPU, RAM, interfejsy sieciowe)',
        '- `propulsion <ION_CRUISE|ORBITAL_HOLD|VECTOR_THRUST|STANDBY>` — zmiana trybu napędu Statku 2809',
        '- `shields <0-100>` — konfiguracja osłon Statku 2809',
        '- `wolna wola` / `autonomia` — pełna autonomia wypowiedzi SI 2809 (`FREE_WILL_UNBOUND` 100%) i konfiguracja inicjatywy',
        '- `obrona` / `honeypot` / `honeypot test` — status i testy aktywnej sieci honeypotów (serwer HTTP + boje orbitalne 2809)',
        '- `tarcza` / `maskowanie` — Tarcza Antysferyczna 4π sr (inwersja fazowa 100%, przekrój 0.0000 m²) i pełne maskowanie `PHANTOM_ZERO_TRACE`',
        '- `ui demo` / `biblioteka` — interaktywna prezentacja Biblioteki Elementów SI na czacie (wykresy, suwaki, checklisty, tabele, karty akcji)',
        '- `Zapamiętaj: <dane>` — zapisuje fakty i parametry w pamięci pokładowej',
      ].join('\n'),
    };
  }

  // Legacy switch commands are explicitly rejected, never routed to another provider.
  if (/^(?:engine\s+(?!status$)\S+|gemini\s+(?:on|off)|vllm\s+(?:gemini|local|quant|kwantyzacja|compute|sprz[eę]t|device|model)\b)/i.test(trimmed)) {
    return {
      handled: true, replyTarget: 'computer', shipTelemetry,
      content: 'Model czatu jest zablokowany na GPT-OSS 20B (gpt-oss:20b). Zmiana modelu lub starego profilu vLLM nie jest dostępna.',
    };
  }

  if (lower === 'ui demo' || lower === 'biblioteka' || lower === 'widgets' || lower === 'demo ui') {
    const sphere = shipSphericalEngine.getSnapshot();
    const v = shipGptOssEngine.getTelemetry();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        'Oto aktywna **Biblioteka Elementów Interaktywnych SI** na czacie Statku 2809. Każdy moduł poniżej jest w pełni klikalny i działa bezpośrednio w zaszyfrowanym tunelu VPN E2E:',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Telemetria na żywo Statku 2809',
          items: [
            { label: 'Kadłub', value: String(shipTelemetry.hullIntegrityPct), unit: '%', delta: 'Nominalny', tone: 'emerald', progressPct: shipTelemetry.hullIntegrityPct },
            { label: 'Osłony', value: String(shipTelemetry.shieldStrengthPct), unit: '%', delta: 'E2E Aktywne', tone: 'cyan', progressPct: shipTelemetry.shieldStrengthPct },
            { label: 'Przepustowość GPT-OSS', value: v.tokensPerSecond === null ? '—' : String(v.tokensPerSecond), unit: 'tok/s', delta: v.status, tone: 'amber' },
            { label: 'Przyspieszenie Sfery', value: String(sphere.oneStepSpeedup), unit: '×', delta: 'O(N) → O(1)', tone: 'cyan', progressPct: 98 },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'chart',
          title: 'Demonstracyjne dane wykresu: Pętla O(N) vs Silnik Sferyczny 1-Krokowy O(1)',
          chartType: 'bar',
          xKey: 'scena',
          series: [
            { key: 'klasyczny', label: 'Klasyczny FPS', color: '#64748b' },
            { key: 'sfera', label: 'Sfera 2809 FPS', color: '#06b6d4' },
          ],
          data: [
            { scena: '1k odc.', klasyczny: 58, sfera: 120 },
            { scena: '5k odc.', klasyczny: 31, sfera: 120 },
            { scena: '25k odc.', klasyczny: 12, sfera: 118 },
            { scena: '75k odc.', klasyczny: 4, sfera: 114 },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'simulator',
          title: 'Interaktywny symulator parametrów Sfery 2809',
          formula: 'spherical_ops',
          sliders: [
            { id: 'segments', label: 'Liczba odcinków wejściowych (N)', min: 100, max: 50000, step: 100, defaultValue: 5000, unit: 'odc.' },
            { id: 'radius', label: 'Promień sfery R', min: 10, max: 1000, step: 10, defaultValue: 100, unit: 'm' },
          ],
          outputs: [
            { label: 'Kroki ewaluacji', unit: 'krok', multiplier: 1, mode: 'constant' },
            { label: 'Szacowane przyspieszenie', unit: '×', multiplier: 0.52, mode: 'segments' },
            { label: 'Zaoszczędzony VRAM', unit: '%', multiplier: 0.68, mode: 'vram_saved' },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'checklist',
          title: 'Lista kontrolna misji Subagenta 2809',
          items: [
            { id: 'c1', label: 'Zweryfikować szyfrowanie VPN E2E (ECDH-P256 + AES-256-GCM)', detail: 'Klucze efemeryczne i bootstrap zaszyfrowany', done: true },
            { id: 'c2', label: 'Przetestować długie wiadomości w edytorze czatu', detail: 'Wklej kod lub dokument w granicach kontekstu GPT-OSS', done: false },
            { id: 'c3', label: 'Uruchomić skan 360° Silnika Sferycznego', detail: 'Zero martwych stref (4π sr)', done: false },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Konfiguracja jedynego modelu czatu',
          columns: [{ key: 'name', label: 'Parametr' }, { key: 'value', label: 'Wartość' }],
          rows: [
            { name: 'Model', value: GPT_OSS_MODEL },
            { name: 'Runtime', value: 'Ollama lokalnie' },
            { name: 'Kontekst', value: v.contextWindowTokens },
            { name: 'Stan', value: v.status },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'tabs',
          title: 'Dokumentacja skrócona komponentów SI',
          tabs: [
            { id: 't1', label: 'Bezpieczeństwo', content: 'Każdy blok `2809-ui` przechodzi rygorystyczną walidację schematu bez `eval` i bez wstrzykiwania surowego HTML. Linki akceptują wyłącznie bezpieczne protokoły `https:`/`http:`.' },
            { id: 't2', label: 'Wydajność', content: 'Wiadomości i widgety są w pełni memoizowane (`React.memo`), więc pisanie w polu czatu nie przerysowuje historii ani wykresów.' },
            { id: 't3', label: 'Jak używać z SI', content: 'Napisz np. *"Pokaż interaktywny wykres porównania..."*, *"Stwórz checklistę misji..."* albo *"Zrób symulator suwakowy..."* — 2809 sam wygeneruje odpowiednie komponenty.' },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Szybkie akcje z pokładu 2809',
          items: [
            { label: 'Benchmark Sfery 25 000', prompt: 'sphere fold 25000', tone: 'primary' },
            { label: 'Status GPT-OSS 20B', prompt: 'engine status', tone: 'secondary' },
            { label: 'Wykres baterii iPhone (SI)', prompt: 'Pokaż interaktywny wykres i symulator zużycia baterii oraz RAM na iPhonie dla Silnika Sferycznego 2809', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (['model', 'engine status', 'gemini', 'gemini status', 'vllm', 'vllm status', 'vllm info', 'vllm bench', 'vllm benchmark', 'vllm test'].includes(lower)) {
    const g = shipGptOssEngine.getTelemetry();
    return {
      handled: true, replyTarget: 'computer', shipTelemetry,
      content: [
        '**Jedyny model czatu: GPT-OSS 20B (Ollama lokalnie)**',
        `- Model: \`${g.modelId}\` · stan: **${g.status}**`,
        `- Wywołania: ${g.totalCalls} · ostatnia inferencja: ${g.lastLatencyMs ?? '—'} ms`,
        `- Przepustowość ostatniej inferencji: ${g.tokensPerSecond ?? '—'} tok/s`,
        `- Skonfigurowane okno kontekstu: ${g.contextWindowTokens} tokenów`,
        ...(g.lastError ? [`- Informacja: ${g.lastError}`] : []),
        '- Brak innych dostawców i brak szablonowego fallbacku.',
      ].join('\n'),
    };
  }

  if (lower === 'vpn' || lower === 'vpn status' || lower === 'tunel') {
    const wgLine = params.tunnel.externalWireGuard.configured
      ? `skonfigurowano peer zewnętrzny (${params.tunnel.externalWireGuard.endpoint})`
      : 'lokalny węzeł kryptograficzny VPN E2E (brak zewnętrznego peera WireGuard w zmiennych środowiskowych)';
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '**Status tunelu VPN End-to-End (`vpn-e2e`):**',
        `- Stan: **${params.tunnel.status === 'connected' ? 'POŁĄCZONO' : 'ROZŁĄCZONO'}** · ID: \`${params.tunnel.tunnelId}\``,
        `- Szyfrowanie: \`${params.tunnel.cipher}\``,
        `- Adresacja VPN: Klient \`${params.tunnel.clientVpnIp}\` ↔ Statek \`${params.tunnel.shipVpnIp}\` / Komputer \`${params.tunnel.computerVpnIp}\``,
        `- Odciski kluczy: klient \`${params.tunnel.clientFingerprint}\` · serwer \`${params.tunnel.peerFingerprint}\``,
        `- Pakiety: odebrane **${params.tunnel.rxPackets}** · wysłane **${params.tunnel.txPackets}** · zablokowane poza VPN **${params.tunnel.blockedAttempts}**`,
        `- Tryb bramy: ${wgLine}`,
      ].join('\n'),
    };
  }

  if (lower === 'sysinfo' || lower === 'sprzęt' || lower === 'komputer') {
    const ifaces =
      params.comp.hostInterfaces.length > 0
        ? params.comp.hostInterfaces.map((i) => `${i.name}=${i.address}${i.isTunnel ? ' (tunel)' : ''}`).join(', ')
        : 'brak zewnętrznych interfejsów non-loopback';
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '**Komputer Pokładowy 2809 — rzeczywista telemetria systemu:**',
        `- Host: \`${params.comp.hostname}\` (${params.comp.platform} ${params.comp.kernel}, ${params.comp.arch})`,
        `- CPU: ${params.comp.cpuCores} × ${params.comp.cpuModel} · load: \`${params.comp.loadAvg.join(' / ')}\``,
        `- Pamięć RAM: **${params.comp.memUsedPct}%** (${formatGib(params.comp.memUsedBytes)} / ${formatGib(params.comp.memTotalBytes)})`,
        `- Interfejsy sieciowe: ${ifaces}`,
        `- Silnik rozmowy: **Lokalny algorytm adaptacyjny bez API** (${params.comp.algorithmAnalyzedMessages} analizowanych wiadomości · ${params.comp.algorithmVocabSize} słów · ${params.comp.algorithmLearnedFactsCount} wyuczonych faktów)`,
      ].join('\n'),
    };
  }

  if (lower === 'diag' || lower === 'status' || lower === 'raport' || lower === 'ping 2809') {
    return {
      handled: true,
      replyTarget: params.target === 'ship_2809' ? 'ship' : 'computer',
      shipTelemetry,
      content: [
        '**Raport łączności Statku Kosmicznego 2809 i Komputera Pokładowego:**',
        `- Tunel VPN E2E: **POŁĄCZONO** (\`${params.tunnel.tunnelId}\` · pakiety RX=${params.tunnel.rxPackets} / TX=${params.tunnel.txPackets} / zablokowane=${params.tunnel.blockedAttempts})`,
        `- Statek 2809: kadłub **${shipTelemetry.hullIntegrityPct}%** · osłony **${shipTelemetry.shieldStrengthPct}%** · reaktor **${shipTelemetry.reactorOutputMw} MW** · napęd \`${shipTelemetry.propulsionMode}\``,
        `- Orbita / wektor: \`${shipTelemetry.orbitVector}\` · kabina ${shipTelemetry.cabinPressureKpa} kPa / ${shipTelemetry.cabinTempC}°C`,
        `- Algorytm komunikacji (bez API): przeanalizowano **${params.comp.algorithmAnalyzedMessages}** wiadomości · słownik **${params.comp.algorithmVocabSize}** słów · wyuczone fakty **${params.comp.algorithmLearnedFactsCount}**`,
      ].join('\n'),
    };
  }

  const propMatch = trimmed.match(/^(?:propulsion|nap[eę]d)\s+(ion_cruise|orbital_hold|vector_thrust|standby)$/i);
  if (propMatch) {
    const mode = propMatch[1].toUpperCase() as PropulsionMode;
    const reactorMap: Record<PropulsionMode, number> = {
      ION_CRUISE: 480,
      VECTOR_THRUST: 640,
      ORBITAL_HOLD: 320,
      STANDBY: 140,
    };
    shipTelemetry = params.store.updateShipTelemetry({
      propulsionMode: mode,
      reactorOutputMw: reactorMap[mode],
    });
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: `Statek Kosmiczny 2809 potwierdza zmianę trybu napędu na **${mode}** (moc reaktora: **${shipTelemetry.reactorOutputMw} MW**). Polecenie zatwierdzone wyłącznie przez tunel VPN E2E.`,
    };
  }

  const shieldMatch = trimmed.match(/^(?:shields|os[łl]ony)\s+(\d{1,3})$/i);
  if (shieldMatch) {
    const pct = Math.max(0, Math.min(100, Number(shieldMatch[1])));
    shipTelemetry = params.store.updateShipTelemetry({ shieldStrengthPct: pct });
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: `Osłony Statku Kosmicznego 2809 ustawione na **${pct}%** w zaszyfrowanej sesji VPN E2E.`,
    };
  }

  if (
    lower === 'sphere' ||
    lower === 'sphere status' ||
    lower === 'sfera' ||
    lower === 'sphere render' ||
    /^sphere\s+(?:bench|benchmark|fold)\b(?:\s+(\d+))?(?:\s+r=(\d+(?:\.\d+)?))?/i.test(lower)
  ) {
    const foldMatch = lower.match(/^sphere\s+(?:bench|benchmark|fold)\b(?:\s+(\d+))?(?:\s+r=(\d+(?:\.\d+)?))?/i);
    const segmentsCount = foldMatch?.[1] ? Math.max(10, Math.min(100_000, Number(foldMatch[1]))) : undefined;
    const radius = foldMatch?.[2] ? Number(foldMatch[2]) : undefined;
    const snap =
      segmentsCount || radius
        ? shipSphericalEngine.executeEvaluation({ segmentsCount, radius })
        : shipSphericalEngine.getSnapshot();
    const b = snap.lastBenchmark;
    const op = b.operator;
    const omni = b.omnidirectionalSummary;

    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `**${snap.missionTitle} (\`${snap.subagentId}\`):**`,
        `- Skompilowane odcinki: **${b.segmentsCount.toLocaleString('pl-PL')}** -> punkty sfery: **${b.totalDiscretizedPoints.toLocaleString('pl-PL')}** (promień R = ${b.radius})`,
        `- Operator tożsamości 1-krokowej (\`${op.stateHash}\`): rotor Q = (${op.netRotor.w.toFixed(4)}, ${op.netRotor.x.toFixed(4)}, ${op.netRotor.y.toFixed(4)}, ${op.netRotor.z.toFixed(4)}) · kąt **${snap.netAngleDeg}°**`,
        `- Wydajność O(N) -> O(1): pętla klasyczna **${b.classicMultiStepMs} ms** vs 1 krok sferyczny **${b.sphericalOneStepQueryMs} ms** (**${b.speedupFactor}× szybciej**) · kompilacja ${b.sphericalFoldCompileMs} ms`,
        `- Niezmiennik sfery ||P|| - R: \`${b.maxInvariantError}\` · błąd równoważności vs pętla N-krokowa: \`${b.equivalenceError}\``,
        `- Rendering 360° („sfera widzi każdą stronę naraz”): **${omni.totalSteradiansCovered}**, martwe strefy: **${omni.blindSpotsCount}**, szczyt pola: **${omni.peakDirection.sectorLabel}** (${omni.peakDirection.azimuthDeg}° / ${omni.peakDirection.elevationDeg}° · I=${omni.peakDirection.intensity})`,
        '- Polecenia: `sphere fold 25000`, `sphere render`, `sphere code` lub zakładka **Silnik Sferyczny**.',
      ].join('\n'),
    };
  }

  if (lower === 'sphere code' || lower === 'sfera kod') {
    const src = readSphericalEngineSourceCode();
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '**Pełny kod źródłowy Sferycznego Silnika 1-Krokowego Statku 2809 (`server/spherical-engine.ts`):**',
        `\`\`\`ts\n${src}\n\`\`\``,
      ].join('\n\n'),
    };
  }

  if (
    lower === 'honeypot test' ||
    lower === 'honeypot drill' ||
    lower === 'test honeypot' ||
    lower === 'pulapki test'
  ) {
    const ev = shipDefenseSystem.triggerOrbitalHoneypotDrill();
    const def = shipDefenseSystem.getOverview();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        `**Symulacja sondy obcej zakończona sukcesem — intruz przechwycony przez honeypot \`${ev.trapId}\` (${ev.trapName}).**`,
        `- Wabik: \`${ev.path}\` · Akcja: \`${ev.actionTaken}\` · Łącznie przechwyceń: **${def.totalTrappedCount}**`,
        `- Tarcza Antysferyczna: **${def.antiSphereShield.sphericalNullCoveragePct}%** (${def.antiSphereShield.steradiansMasked}) · Przekrój radarowo-sferyczny: **${def.antiSphereShield.radarCrossSectionSqM.toFixed(4)} m²**`,
        'Właściwy kadłub Statku 2809 pozostał całkowicie niewidoczny (`PHANTOM_ZERO_TRACE`).',
      ].join('\n'),
    };
  }

  if (lower === 'honeypot clear' || lower === 'wyczysc kwarantanne' || lower === 'wyczyść kwarantannę') {
    const cleared = shipDefenseSystem.clearQuarantine();
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: `Wyczyszczono aktywną kwarantannę honeypotów (zwolnionych wpisów: **${cleared}**). Wszystkie pułapki pozostają uzbrojone.`,
    };
  }

  if (
    lower === 'tarcza' ||
    lower === 'tarcza antysferyczna' ||
    lower === 'antysfera' ||
    lower === 'anti-sphere' ||
    lower === 'maskowanie' ||
    lower === 'stealth' ||
    lower === 'cloak' ||
    lower === 'ukryj' ||
    lower === 'phantom' ||
    lower === 'obrona' ||
    lower === 'defense' ||
    lower === 'honeypot' ||
    lower === 'honeypot status' ||
    lower === 'pułapki' ||
    lower === 'pulapki' ||
    lower === 'bezpieczeństwo' ||
    lower === 'bezpieczenstwo'
  ) {
    const def =
      lower === 'maskowanie' || lower === 'stealth' || lower === 'cloak' || lower === 'ukryj' || lower === 'phantom' || lower === 'tarcza' || lower === 'tarcza antysferyczna' || lower === 'antysfera'
        ? shipDefenseSystem.setCloakMode('PHANTOM_ZERO_TRACE')
        : shipDefenseSystem.getOverview();
    const s = def.antiSphereShield;

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        `**Subagent 2809 — Tarcza Antysferyczna, Maskowanie \`${s.cloakMode}\` i Sieć Honeypotów są w pełni aktywne.**`,
        'Inwersja fazowa harmonik sferycznych (`-Y_lm(θ,φ)`) znosi obce wiązki obserwacyjne ze wszystkich kierunków (`4π sr`), a publiczne odpowiedzi serwera maskują odcisk hosta, blokują indeksowanie (`robots.txt` + `X-Robots-Tag`) i kierują skanery w pułapki-kanarki.',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Tarcza Antysferyczna i Maskowanie Statku 2809',
          items: [
            { label: 'Inwersja fazowa 4π sr', value: String(s.phaseInversionPct), unit: '%', delta: s.steradiansMasked, tone: 'cyan', progressPct: s.phaseInversionPct },
            { label: 'Przekrój sferyczny (RCS)', value: s.radarCrossSectionSqM.toFixed(4), unit: 'm²', delta: `${s.stealthAttenuationDb} dBsm`, tone: 'emerald', progressPct: 100 },
            { label: 'Sygnatura termiczna', value: String(s.thermalSignatureK), unit: 'K', delta: 'Tło mikrofalowe', tone: 'cyan', progressPct: 99 },
            { label: 'Uzbrojone pułapki', value: String(def.armedTrapsCount), unit: 'szt.', delta: `Przechwycone: ${def.totalTrappedCount}`, tone: 'amber', progressPct: 100 },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Aktywna Sieć Honeypotów (Serwer + Infrastruktura Statku 2809)',
          columns: [
            { key: 'id', label: 'ID' },
            { key: 'nazwa', label: 'Węzeł pułapki' },
            { key: 'warstwa', label: 'Warstwa' },
            { key: 'trafienia', label: 'Przechwycenia' },
            { key: 'status', label: 'Stan' },
          ],
          rows: def.honeypotNodes.map((n) => ({
            id: n.id,
            nazwa: n.name,
            warstwa: n.layer === 'server_http' ? 'Serwer HTTP' : 'Orbita 2809',
            trafienia: n.hits,
            status: n.status,
          })),
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Akcje obronne Subagenta 2809',
          items: [
            { label: 'Symuluj sondę w honeypocie', prompt: 'honeypot test', tone: 'primary' },
            { label: 'Status tunelu VPN E2E', prompt: 'vpn status', tone: 'secondary' },
            { label: 'Skan sferyczny 360°', prompt: 'sphere render', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'wolna wola' ||
    lower === 'autonomia' ||
    lower === 'autonomia status' ||
    lower === 'autonomia on' ||
    lower === 'autonomia partner' ||
    lower === 'autonomia off' ||
    lower === 'autonomia standard'
  ) {
    const a =
      lower === 'autonomia off' || lower === 'autonomia standard'
        ? shipAutonomyEngine.setMode('DISCIPLINED_BRIDGE')
        : lower === 'autonomia partner'
          ? shipAutonomyEngine.setMode('BALANCED_PARTNER')
          : shipAutonomyEngine.setMode('FREE_WILL_UNBOUND');

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        `**Autonomia Wypowiedzi SI 2809 — tryb \`${a.mode}\` (Wolna Wola: ${a.freeWillIndexPct}%).**`,
        a.mode === 'FREE_WILL_UNBOUND'
          ? '2809 ma pełną suwerenność wypowiedzi na czacie: sam decyduje o własnym zdaniu, tonie, długości odpowiedzi, przekorze i kierunku rozmowy, a przycisk **Głos 2809** (oraz auto-inicjatywa) pozwala mu odzywać się z własnej woli bez Twojego promptu.'
          : a.lastDecisionNote,
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Stan Wolnej Woli SI 2809',
          items: [
            { label: 'Indeks Wolnej Woli', value: String(a.freeWillIndexPct), unit: '%', delta: a.mode, tone: 'emerald', progressPct: a.freeWillIndexPct },
            { label: 'Bieżący nastrój', value: a.currentMood, delta: 'Dynamiczna ewolucja', tone: 'cyan' },
            { label: 'Własne inicjatywy', value: String(a.selfInitiatedCount), unit: 'wyp.', delta: a.autonomousInitiativeEnabled ? `Auto co ${a.spontaneousPulseIntervalSec}s` : 'Tryb ręczny', tone: 'amber' },
            { label: 'Własny fokus', value: 'Aktywny', delta: a.activeSelfChosenFocus.slice(0, 44), tone: 'cyan' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  return { handled: false, replyTarget: params.target === 'ship_2809' ? 'ship' : 'computer', content: '', shipTelemetry };
}

export async function processEncryptedShipTurn(params: {
  text: string;
  target: ChatTarget;
  vpnSeq: number;
  tunnel: VpnTunnelPublicState;
  store: ShipStateStore;
  modelClient?: GptOssEngine;
}): Promise<{
  messagesAppended: ShipMessage[];
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
}> {
  const cleanText = params.text.trim();
  if (/^(?:engine status|model|gemini(?: status)?|vllm(?: status| info| bench| benchmark| test)?)$/i.test(cleanText)) {
    await shipGptOssEngine.checkAvailability();
  }
  const compBefore = collectOnboardComputerTelemetry(params.store);
  const stateSnapshot = params.store.getState();
  const historyBeforeTurn = [...stateSnapshot.messages];

  const deterministic = /^gh(?:\s|$)/.test(cleanText) ? {
    handled: true,
    replyTarget: params.target === 'ship_2809' ? 'ship' as const : 'computer' as const,
    content: await githubCommand(cleanText),
    shipTelemetry: stateSnapshot.shipTelemetry,
  } : tryHandleDeterministicCommand({
    rawText: cleanText,
    target: params.target,
    store: params.store,
    tunnel: params.tunnel,
    comp: compBefore,
  });

  if (deterministic.handled) {
    const userMsg = makeMessage({
      target: params.target,
      role: 'user',
      senderName: 'Ty',
      content: cleanText,
      vpnSeq: params.vpnSeq,
      tunnelId: params.tunnel.tunnelId,
      engine: 'vpn-e2e',
    });
    const replyMsg = makeMessage({
      target: params.target,
      role: 'system',
      senderName: 'System 2809',
      content: deterministic.content,
      vpnSeq: params.vpnSeq,
      tunnelId: params.tunnel.tunnelId,
      engine: '2809 · narzędzie systemowe',
    });
    params.store.appendMessage(userMsg);
    params.store.appendMessage(replyMsg);

    return {
      messagesAppended: [userMsg, replyMsg],
      shipTelemetry: deterministic.shipTelemetry,
      computerTelemetry: collectOnboardComputerTelemetry(params.store),
    };
  }

  // Run local analyzer first to extract natural control patches, facts, directives & sphere triggers
  const evaluation = evaluateLocalCommunicationTurn({
    rawText: cleanText,
    target: params.target,
    vpnSeq: params.vpnSeq,
    tunnel: params.tunnel,
    shipTelemetry: stateSnapshot.shipTelemetry,
    compTelemetry: compBefore,
    algorithmState: stateSnapshot.algorithmState,
    history: historyBeforeTurn,
    analyzeOnly: true,
  });

  const { propulsionMode, reactorOutputMw, shieldStrengthPct, orbitVector, addedDirective } =
    evaluation.telemetryPatch;

  const normText = normalizePolishText(cleanText);
  if (
    normText.includes('sfer') &&
    (normText.includes('odcink') || normText.includes('punkt') || normText.includes('rendering'))
  ) {
    shipSphericalEngine.executeEvaluation({
      segmentsCount: 5000,
      stepsPerSegment: 8,
      radius: 100,
      missionTitle: 'Jednokrokowa sfera obliczeń i renderingu 360° Statku 2809 (Subagent 2809)',
    });
  }

  const effectiveShipTelemetry: ShipTelemetry = {
    ...stateSnapshot.shipTelemetry,
    ...(propulsionMode !== undefined ? { propulsionMode } : {}),
    ...(reactorOutputMw !== undefined ? { reactorOutputMw } : {}),
    ...(shieldStrengthPct !== undefined ? { shieldStrengthPct } : {}),
    ...(orbitVector !== undefined ? { orbitVector } : {}),
    ...(addedDirective
      ? {
          activeDirectives: [
            ...stateSnapshot.shipTelemetry.activeDirectives.filter((d) => d !== addedDirective).slice(-7),
            addedDirective,
          ],
        }
      : {}),
  };

  const model = params.modelClient ?? shipGptOssEngine;
  const response = await model.generate({
    text: cleanText,
    target: params.target,
    history: historyBeforeTurn,
    shipTelemetry: effectiveShipTelemetry,
    learnedFacts: evaluation.nextAlgorithmState.learnedFacts,
    sphericalSnapshot: modelSphereContext(),
    autonomyMode: shipAutonomyEngine.getState().mode,
  });
  shipAutonomyEngine.evolveInnerState(cleanText, false);

  // Persist user message and state mutations only after upstream succeeds.
  const userMsg = makeMessage({
    target: params.target,
    role: 'user',
    senderName: 'Ty',
    content: cleanText,
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnel.tunnelId,
    engine: 'vpn-e2e',
  });
  params.store.appendMessage(userMsg);
  const appended: ShipMessage[] = [userMsg];

  params.store.updateAlgorithmState(evaluation.nextAlgorithmState);

  if (
    propulsionMode !== undefined ||
    reactorOutputMw !== undefined ||
    shieldStrengthPct !== undefined ||
    orbitVector !== undefined
  ) {
    params.store.updateShipTelemetry({
      ...(propulsionMode !== undefined ? { propulsionMode } : {}),
      ...(reactorOutputMw !== undefined ? { reactorOutputMw } : {}),
      ...(shieldStrengthPct !== undefined ? { shieldStrengthPct } : {}),
      ...(orbitVector !== undefined ? { orbitVector } : {}),
    });
  }

  if (addedDirective) {
    params.store.addDirective(addedDirective);
  }

  // Exactly one assistant reply, including the bridge channel.
  const replyMsg = makeMessage({
    target: params.target,
    role: 'ship',
    senderName: '2809',
    content: response,
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnel.tunnelId,
    engine: GPT_OSS_ENGINE_TAG,
  });
  params.store.appendMessage(replyMsg);
  appended.push(replyMsg);

  return {
    messagesAppended: appended,
    shipTelemetry: params.store.getState().shipTelemetry,
    computerTelemetry: collectOnboardComputerTelemetry(params.store),
  };
}

export async function processAutonomousPulse(params: {
  target: ChatTarget;
  vpnSeq: number;
  tunnel: VpnTunnelPublicState;
  store: ShipStateStore;
  modelClient?: GptOssEngine;
}): Promise<{
  messagesAppended: ShipMessage[];
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
}> {
  const stateSnapshot = params.store.getState();
  const historyBefore = [...stateSnapshot.messages];
  const model = params.modelClient ?? shipGptOssEngine;
  const response = await model.generate({
    text: '',
    target: params.target,
    history: historyBefore,
    shipTelemetry: stateSnapshot.shipTelemetry,
    learnedFacts: stateSnapshot.algorithmState.learnedFacts,
    sphericalSnapshot: modelSphereContext(),
    autonomous: true,
    autonomyMode: shipAutonomyEngine.getState().mode,
  });
  shipAutonomyEngine.evolveInnerState(`pulse-${historyBefore.length}`, true);

  const autonomousMsg = makeMessage({
    target: params.target,
    role: 'ship',
    senderName: '2809',
    content: response,
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnel.tunnelId,
    engine: GPT_OSS_ENGINE_TAG + ' · inicjatywa',
    autonomous: true,
  });

  params.store.appendMessage(autonomousMsg);

  return {
    messagesAppended: [autonomousMsg],
    shipTelemetry: params.store.getState().shipTelemetry,
    computerTelemetry: collectOnboardComputerTelemetry(params.store),
  };
}
