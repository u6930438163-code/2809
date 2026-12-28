import crypto from 'node:crypto';
import type {
  AlgorithmMemorySample,
  ChatTarget,
  LearnedCommunicationFact,
  LocalAlgorithmState,
  OnboardComputerTelemetry,
  PropulsionMode,
  ShipMessage,
  ShipTelemetry,
  VpnTunnelPublicState,
} from './types.ts';
import { resolveRequestedTimezone } from './timezoneHelper.ts';

const MAX_VOCAB_ENTRIES = 500;
const MAX_BIGRAM_ENTRIES = 500;
const MAX_LEARNED_FACTS = 60;
const MAX_RECENT_SAMPLES = 100;

const POLISH_STOPWORDS = new Set([
  'i',
  'w',
  'na',
  'z',
  'ze',
  'do',
  'o',
  'u',
  'a',
  'od',
  'po',
  'dla',
  'sie',
  'to',
  'jest',
  'sa',
  'czy',
  'jak',
  'co',
  'ten',
  'ta',
  'te',
  'we',
  'za',
  'przy',
  'przez',
  'nad',
  'pod',
  'oraz',
  'albo',
  'lub',
  'ale',
  'bo',
  'juz',
  'tez',
  'mi',
  'mnie',
  'ty',
  'my',
  'wy',
  'nas',
  'nasz',
  'mam',
  'masz',
  'mamy',
  'byl',
  'byla',
  'bedzie',
]);

const CONVERSATIONAL_STOPWORDS = new Set([
  ...POLISH_STOPWORDS,
  'statek',
  'statku',
  'statkiem',
  'komputer',
  'komputerze',
  'prosze',
  'mozesz',
  'chce',
  'chcialbym',
  'powiedz',
  'myslisz',
  'sadzisz',
  'dzisiaj',
  'teraz',
  'bardzo',
  'troche',
  'ogolnie',
]);

export type CommunicationIntent =
  | 'control_shields'
  | 'control_propulsion'
  | 'control_course'
  | 'teach_data'
  | 'algorithm_introspection'
  | 'ship_identity'
  | 'greeting_check'
  | 'ship_life'
  | 'casual_empathy'
  | 'humor_joke'
  | 'stories_curiosity'
  | 'philosophy_mind'
  | 'mission_space_talk'
  | 'time_relativity'
  | 'telemetry_ship'
  | 'telemetry_computer'
  | 'telemetry_vpn'
  | 'vllm_ai_architecture'
  | 'subagent_mission'
  | 'recall_learned'
  | 'followup_dialogue'
  | 'adaptive_dialogue';

export interface AlgorithmTelemetryPatch {
  propulsionMode?: PropulsionMode;
  reactorOutputMw?: number;
  shieldStrengthPct?: number;
  orbitVector?: string;
  addedDirective?: string;
}

export interface AlgorithmEvaluationResult {
  intent: CommunicationIntent;
  confidence: number;
  topic: string;
  telemetryPatch: AlgorithmTelemetryPatch;
  newlyLearnedFacts: LearnedCommunicationFact[];
  matchedFacts: LearnedCommunicationFact[];
  matchedSamples: AlgorithmMemorySample[];
  nextAlgorithmState: LocalAlgorithmState;
  shipReplyText: string;
  computerReplyText: string;
  engineTag: string;
}

export function createInitialAlgorithmState(nowIso = new Date().toISOString()): LocalAlgorithmState {
  return {
    mode: 'local-adaptive-no-api',
    analyzedMessages: 0,
    vocabularyFreq: {},
    bigramFreq: {},
    intentCounts: {},
    learnedFacts: [],
    recentSamples: [],
    lastIntent: null,
    lastConfidence: 0,
    lastTopic: null,
    updatedAt: nowIso,
  };
}

export function normalizePolishText(input: string): string {
  return input
    .toLowerCase()
    .replace(/ą/g, 'a')
    .replace(/ć/g, 'c')
    .replace(/ę/g, 'e')
    .replace(/ł/g, 'l')
    .replace(/ń/g, 'n')
    .replace(/ó/g, 'o')
    .replace(/ś/g, 's')
    .replace(/[źż]/g, 'z');
}

export function stemPolishToken(token: string): string {
  const norm = normalizePolishText(token);
  if (norm.length <= 4) return norm;
  const suffixes = [
    'iami',
    'ach',
    'ami',
    'owi',
    'ego',
    'emu',
    'ych',
    'ich',
    'owego',
    'owemu',
    'owych',
    'owej',
    'owym',
    'owa',
    'owe',
    'owy',
    'ym',
    'im',
    'om',
    'ow',
    'ie',
    'ej',
    'ia',
    'iu',
    'y',
    'i',
    'a',
    'e',
    'o',
    'u',
  ];
  for (const suffix of suffixes) {
    if (norm.endsWith(suffix) && norm.length - suffix.length >= 3) {
      return norm.slice(0, -suffix.length);
    }
  }
  return norm;
}

export function formatOperatorVocative(rawName: string | null | undefined): string {
  if (!rawName || !rawName.trim()) return 'Operatorze';
  const clean = rawName.trim();
  const lower = clean.toLowerCase();

  const VOCATIVE_MAP: Record<string, string> = {
    marek: 'Marku',
    tomasz: 'Tomaszu',
    piotr: 'Piotrze',
    adam: 'Adamie',
    jan: 'Janie',
    michal: 'Michale',
    krzysztof: 'Krzysztofie',
    pawel: 'Pawle',
    kamil: 'Kamilu',
    jakub: 'Jakubie',
    marcin: 'Marcinie',
    lukasz: 'Łukaszu',
    grzegorz: 'Grzegorzu',
    mateusz: 'Mateuszu',
    bartosz: 'Bartoszu',
    wojciech: 'Wojciechu',
    anna: 'Anno',
    ania: 'Aniu',
    kasia: 'Kasiu',
    ewa: 'Ewo',
    monika: 'Moniko',
    magda: 'Magdo',
    agnieszka: 'Agnieszko',
    ola: 'Olu',
    natalia: 'Natalio',
    karolina: 'Karolino',
  };

  const normKey = normalizePolishText(lower);
  if (VOCATIVE_MAP[normKey]) {
    return VOCATIVE_MAP[normKey];
  }

  if (lower.endsWith('a') && clean.length > 3) {
    return `${clean.slice(0, -1)}o`;
  }
  if (lower.endsWith('ek') && clean.length > 3) {
    return `${clean.slice(0, -2)}ku`;
  }

  return clean;
}

export function tokenizeText(input: string, includeStopwords = false): string[] {
  const norm = normalizePolishText(input);
  const matches = norm.match(/[a-z0-9]+/g) || [];
  return matches.filter((tok) => {
    if (tok.length < 2 && !/^\d$/.test(tok)) return false;
    if (!includeStopwords && POLISH_STOPWORDS.has(tok)) return false;
    return true;
  });
}

function capFrequencyMap(map: Record<string, number>, maxEntries: number): Record<string, number> {
  const entries = Object.entries(map);
  if (entries.length <= maxEntries) return map;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function pickVariant<T>(variants: T[], seedInput: string, count: number): T {
  let hash = count;
  for (let i = 0; i < seedInput.length; i += 1) {
    hash = (hash * 31 + seedInput.charCodeAt(i)) >>> 0;
  }
  return variants[hash % variants.length];
}

function extractFactsFromText(rawText: string): Array<{
  key: string;
  value: string;
  explicitTeach: boolean;
  directiveCandidate?: string;
  courseCandidate?: string;
}> {
  const trimmed = rawText.trim();
  const extracted: Array<{
    key: string;
    value: string;
    explicitTeach: boolean;
    directiveCandidate?: string;
    courseCandidate?: string;
  }> = [];

  const rememberMatch = trimmed.match(
    /^(?:zapami[ęe]taj|zapisz|zanotuj|pami[ęe]taj|dodaj\s+dane)(?:\s+[żz]e)?[:\s-]+(.+)$/i
  );
  if (rememberMatch) {
    const body = rememberMatch[1].trim();
    const kv = body.match(/^([^:=]{2,36})\s*[:=]\s*(.+)$/);
    if (kv) {
      const k = normalizePolishText(kv[1]).replace(/\s+/g, '_');
      extracted.push({ key: k, value: kv[2].trim(), explicitTeach: true });
    } else {
      const normBody = normalizePolishText(body);
      if (normBody.includes('cel') || normBody.includes('misj')) {
        const cleanedGoal =
          body.replace(/^(?:nasz\s+)?(?:cel\s+misji|misja)\s*(?:to|jest|:|=)\s*/i, '').trim() || body;
        extracted.push({
          key: 'cel_misji',
          value: cleanedGoal,
          explicitTeach: true,
          directiveCandidate: `Cel misji: ${cleanedGoal}`,
        });
      } else if (normBody.includes('kurs') || normBody.includes('orbit') || normBody.includes('leci')) {
        extracted.push({ key: 'kurs', value: body, explicitTeach: true, courseCandidate: body });
      } else {
        const stemKey = tokenizeText(body).slice(0, 3).join('_') || 'notatka_operatora';
        extracted.push({ key: stemKey, value: body, explicitTeach: true });
      }
    }
    return extracted.map((e) => ({ ...e, key: e.key.slice(0, 40), value: e.value.slice(0, 220) }));
  }

  const nameMatch = trimmed.match(
    /(?:nazywam\s+si[ęe]|jestem\s+operator(?:em)?|mam\s+na\s+imi[ęe]|m[óo]w\s+mi|moje\s+imi[ęe]\s+to)\s+([a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ0-9_-]{2,32})/i
  );
  if (nameMatch) {
    extracted.push({ key: 'operator', value: nameMatch[1].trim(), explicitTeach: true });
  }

  const missionMatch = trimmed.match(/^(?:cel\s+misji|nasza\s+misja|misja\s+statku)\s*(?:to|jest|:|=)\s*(.+)$/i);
  if (missionMatch) {
    const val = missionMatch[1].trim();
    extracted.push({
      key: 'cel_misji',
      value: val,
      explicitTeach: true,
      directiveCandidate: `Cel misji: ${val}`,
    });
  }

  const callsignMatch = trimmed.match(/^(?:kod\s+wywo[łl]awczy|callsign|kryptonim)\s*(?:to|:|=)\s*(.+)$/i);
  if (callsignMatch) {
    extracted.push({ key: 'callsign', value: callsignMatch[1].trim(), explicitTeach: true });
  }

  const directiveMatch = trimmed.match(/^(?:dodaj\s+dyrektyw[ęe]|nowa\s+dyrektywa|dyrektywa)\s*[:=]\s*(.+)$/i);
  if (directiveMatch) {
    const val = directiveMatch[1].trim();
    extracted.push({ key: 'dyrektywa', value: val, explicitTeach: true, directiveCandidate: val });
  }

  const subagentMissionMatch = trimmed.match(
    /^(?:misj[aeę]\s+(?:dla\s+)?(?:subagenta\s+)?2809|subagent\s*2809(?:\s+misj[aeę])?)\s*[:=\-–—]\s*(.{3,180})$/i
  );
  if (subagentMissionMatch) {
    const val = subagentMissionMatch[1].trim();
    extracted.push({
      key: 'subagent_misja',
      value: val,
      explicitTeach: false,
      directiveCandidate: `Subagent 2809: ${val}`,
    });
  }

  const kvGeneric = trimmed.match(/^([a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ0-9_-]{2,22}(?:\s+[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ0-9_-]{2,14})?)\s*[:=]\s*(.{2,160})$/);
  if (kvGeneric && extracted.length === 0) {
    const rawKey = kvGeneric[1].trim();
    const rawVal = kvGeneric[2].trim();
    if (!/^\d{1,2}$/.test(rawKey)) {
      const normKey = normalizePolishText(rawKey).replace(/\s+/g, '_');
      const isProseSentence =
        /^(mam|ma|to|jak|co|czy|chce|zrob|moj|taki|dziala|silnik|algorytm)\b/i.test(normalizePolishText(rawKey)) ||
        normalizePolishText(trimmed).includes('sfer') && normalizePolishText(trimmed).includes('odcink');
      if (!isProseSentence && !['http', 'https', 'vpn'].includes(normKey) && !normKey.includes('subagent')) {
        extracted.push({ key: normKey, value: rawVal, explicitTeach: true });
      }
    }
  }

  // Implicit conversational disclosures during free chat (learned silently without forcing teach_data template)
  if (extracted.length === 0 && !trimmed.endsWith('?')) {
    const goalPhrase = trimmed.match(/(?:lecimy|zmierzamy|p[łl]yniemy|kierujemy\s+si[ęe])\s+(?:na|do|w\s+stron[ęe])\s+([^.,!?]{3,60})/i);
    if (goalPhrase) {
      extracted.push({ key: 'kierunek_rozmowy', value: goalPhrase[1].trim(), explicitTeach: false });
    }
    const planPhrase = trimmed.match(/(?:planuj[ęe]|chc[ęe]\s+dzisiaj|musz[ęe]\s+dzisiaj|zamierzam)\s+([^.,!?]{4,90})/i);
    if (planPhrase) {
      extracted.push({ key: 'plan_operatora', value: planPhrase[1].trim(), explicitTeach: false });
    }
    const prefPhrase = trimmed.match(/(?:lubi[ęe]|uwielbiam|preferuj[ęe])\s+([^.,!?]{3,70})/i);
    if (prefPhrase) {
      extracted.push({ key: 'preferencje_operatora', value: prefPhrase[1].trim(), explicitTeach: false });
    }
    const concernPhrase = trimmed.match(/(?:obawiam\s+si[ęe]|boj[ęe]\s+si[ęe]|martwi\s+mnie|niepokoi\s+mnie)\s+([^.,!?]{3,80})/i);
    if (concernPhrase) {
      extracted.push({ key: 'obawy_operatora', value: concernPhrase[1].trim(), explicitTeach: false });
    }
  }

  return extracted.map((e) => ({ ...e, key: e.key.slice(0, 40), value: e.value.slice(0, 220) }));
}

function parseControlPatch(rawText: string): {
  patch: AlgorithmTelemetryPatch;
  matchedControlIntent?: 'control_shields' | 'control_propulsion' | 'control_course';
} {
  const trimmed = rawText.trim();
  const norm = normalizePolishText(trimmed);
  const patch: AlgorithmTelemetryPatch = {};
  let matchedControlIntent: 'control_shields' | 'control_propulsion' | 'control_course' | undefined;

  const shieldAction =
    norm.includes('ustaw') ||
    norm.includes('zmien') ||
    norm.includes('podnies') ||
    norm.includes('zmniejsz') ||
    norm.includes('redukuj') ||
    norm.includes('zwieksz') ||
    /^(?:shields|os[łl]ony)\s+\d+/i.test(trimmed);

  const shieldMatch =
    trimmed.match(/(?:ustaw|zmie[ńn]|podnie[śs]|zmniejsz|redukuj|zwi[ęe]ksz|os[łl]on[ay]?|tarcze|shields?)\s*(?:os[łl]on[ay]?|tarcze)?\s*(?:na|do|=|:)?\s*(\d{1,3})\s*%?/i) ||
    trimmed.match(/(\d{1,3})\s*%\s*(?:os[łl]on|tarcz)/i);
  if (shieldAction && shieldMatch && (norm.includes('oslon') || norm.includes('tarcz') || norm.includes('shield'))) {
    patch.shieldStrengthPct = Math.max(0, Math.min(100, Number(shieldMatch[1])));
    matchedControlIntent = 'control_shields';
  }

  const propulsionSignal =
    norm.includes('naped') ||
    norm.includes('propulsion') ||
    norm.includes('silnik') ||
    /\b(ion_cruise|vector_thrust|orbital_hold|standby)\b/i.test(norm);
  const propulsionActionVerb =
    norm.includes('wlacz') ||
    norm.includes('zmien') ||
    norm.includes('przelacz') ||
    norm.includes('ustaw') ||
    norm.includes('przejdz') ||
    norm.includes('wylacz') ||
    norm.includes('uruchom');

  if (propulsionSignal && (propulsionActionVerb || /\b(ion_cruise|vector_thrust|orbital_hold|standby)\b/i.test(norm))) {
    const modeMap: Record<PropulsionMode, number> = {
      ION_CRUISE: 480,
      VECTOR_THRUST: 640,
      ORBITAL_HOLD: 320,
      STANDBY: 140,
    };
    let mode: PropulsionMode | null = null;
    if (norm.includes('vector_thrust') || norm.includes('wektor') || norm.includes('pelna moc') || norm.includes('maksymal')) {
      mode = 'VECTOR_THRUST';
    } else if (norm.includes('ion_cruise') || norm.includes('jonow') || norm.includes('rejs') || norm.includes('przelot')) {
      mode = 'ION_CRUISE';
    } else if (norm.includes('orbital_hold') || norm.includes('orbital') || norm.includes('stabiliz') || norm.includes('zawis')) {
      mode = 'ORBITAL_HOLD';
    } else if (norm.includes('standby') || norm.includes('czuwan') || norm.includes('wylacz') || norm.includes('wstrzym')) {
      mode = 'STANDBY';
    }
    if (mode) {
      patch.propulsionMode = mode;
      patch.reactorOutputMw = modeMap[mode];
      matchedControlIntent = matchedControlIntent || 'control_propulsion';
    }
  }

  const courseMatch = trimmed.match(
    /^(?:ustaw\s+kurs\s+na|zmie[ńn]\s+kurs\s+na|le[ćc]\s+(?:na|do|w\s+stron[ęe])|ustaw\s+orbit[ęe]\s+na|nowa\s+orbita[: ]?)\s+(.+)$/i
  );
  if (courseMatch) {
    patch.orbitVector = courseMatch[1].trim().slice(0, 72);
    matchedControlIntent = matchedControlIntent || 'control_course';
  }

  return { patch, matchedControlIntent };
}

function scoreOverlap(queryTokens: string[], docTokens: string[]): number {
  if (queryTokens.length === 0 || docTokens.length === 0) return 0;
  const qStems = new Set(queryTokens.map(stemPolishToken));
  const dStems = new Set(docTokens.map(stemPolishToken));
  let hits = 0;
  for (const s of qStems) {
    if (dStems.has(s)) hits += 1;
  }
  if (hits === 0) return 0;
  const union = new Set([...qStems, ...dStems]).size;
  return hits / Math.sqrt(qStems.size * dStems.size) + (hits / Math.max(1, union)) * 0.25;
}

function detectIntent(params: {
  rawText: string;
  tokens: string[];
  hasControlIntent?: 'control_shields' | 'control_propulsion' | 'control_course';
  hasExplicitTeach: boolean;
  matchedFacts: LearnedCommunicationFact[];
  matchedSamples: AlgorithmMemorySample[];
  bestFactScore: number;
  bestSampleScore: number;
  target: ChatTarget;
  previousState: LocalAlgorithmState;
  lastAssistantText?: string;
}): { intent: CommunicationIntent; confidence: number; topic: string } {
  if (params.hasControlIntent === 'control_shields') {
    return { intent: 'control_shields', confidence: 0.96, topic: 'osłony Statku 2809' };
  }
  if (params.hasControlIntent === 'control_propulsion') {
    return { intent: 'control_propulsion', confidence: 0.95, topic: 'napęd i reaktor' };
  }
  if (params.hasControlIntent === 'control_course') {
    return { intent: 'control_course', confidence: 0.93, topic: 'kurs i orbita' };
  }
  if (params.hasExplicitTeach) {
    return { intent: 'teach_data', confidence: 0.92, topic: 'dane przekazane przez operatora' };
  }

  const norm = normalizePolishText(params.rawText);
  const stems = new Set(params.tokens.map(stemPolishToken));

  // 0a. Continuation & chat repair requests (note: natural "porozmawiajmy swobodnie" goes to warm greeting_check)
  if (
    norm.includes('kontyn') ||
    (norm.includes('napraw') && (norm.includes('czat') || norm.includes('rozmow') || norm.includes('vllm'))) ||
    norm.includes('mow dalej') ||
    norm.includes('opowiedz wiecej') ||
    norm.includes('rozwin to') ||
    norm.includes('rozwin watek') ||
    norm.includes('co bylo dalej')
  ) {
    return {
      intent: 'followup_dialogue',
      confidence: 0.96,
      topic: 'kontynuacja swobodnej rozmowy na vLLM',
    };
  }

  // 0a-0. Explicit operator name recall ("jak mam na imię?", "jak się nazywam?", "pamiętasz moje imię?")
  if (
    norm.includes('jak mam na imie') ||
    norm.includes('jak sie nazywam') ||
    norm.includes('pamietasz moje imie') ||
    norm.includes('moje imie') ||
    norm === 'kim jestem' ||
    norm === 'kim ja jestem'
  ) {
    return {
      intent: 'recall_learned',
      confidence: 0.96,
      topic: 'imie_operatora',
    };
  }

  // 0a-1. Spherical segment single-step engine design (takes precedence even when combined with Subagent 2809 mission text)
  const isSphericalEnginePrompt =
    (norm.includes('sfer') && (norm.includes('odcink') || norm.includes('punkt') || norm.includes('tozsamosc') || norm.includes('rendering'))) ||
    ((norm.includes('algorytm') || norm.includes('silnik')) && norm.includes('odcink') && norm.includes('punkt'));
  if (isSphericalEnginePrompt) {
    return {
      intent: 'vllm_ai_architecture',
      confidence: 0.97,
      topic: 'sferyczny silnik 1-krokowy Statku 2809 (Subagent 2809)',
    };
  }

  // 0a-2. Subagent 2809 mission & autonomous task directives
  if (
    norm.includes('subagent') ||
    /\bmisj\w*\s+dla\s+(?:subagenta\s+)?2809\b/.test(norm) ||
    /\bzadanie\s+dla\s+(?:subagenta\s+)?2809\b/.test(norm)
  ) {
    return {
      intent: 'subagent_mission',
      confidence: 0.96,
      topic: 'misja dla subagenta 2809',
    };
  }

  // 0a-2. Real-time clock, world timezones, date & math calculations (never swallow by greetings)
  const requestedTz = resolveRequestedTimezone(norm);
  const prevLower = (params.lastAssistantText || '').toLowerCase();
  const prevWasTime =
    params.previousState.lastTopic === 'czas i obliczenia lokalne 2809' ||
    prevLower.includes('godzin') ||
    prevLower.includes('czas utc') ||
    prevLower.includes('strefa ');
  const isFollowupTz =
    Boolean(requestedTz) &&
    (norm.startsWith('a ') || norm.startsWith('i ') || params.rawText.trim().length <= 36) &&
    prevWasTime;

  if (
    norm.includes('ktora godzina') ||
    norm.includes('ktora jest godzina') ||
    norm.includes('jaka godzina') ||
    norm.includes('jaka jest godzina') ||
    norm.includes('podaj godzine') ||
    norm.includes('jaki czas') ||
    norm.includes('ktora teraz') ||
    norm.includes('jaki dzis') ||
    norm.includes('jaki dzisiaj') ||
    norm.includes('jaki mamy dzien') ||
    norm.includes('jaka data') ||
    norm.includes('pierwiastek') ||
    (Boolean(requestedTz) && (norm.includes('godzin') || norm.includes('czas w') || norm.includes('czas na'))) ||
    isFollowupTz ||
    /^(?:ile\s+(?:to|jest|wynosi)|policz|oblicz|wylicz)\s+[\d(\-]/.test(norm) ||
    /^\d+(?:[.,]\d+)?\s*[+\-*/^×÷]\s*\d+/.test(params.rawText.trim())
  ) {
    return {
      intent: 'adaptive_dialogue',
      confidence: 0.97,
      topic: 'czas i obliczenia lokalne 2809',
    };
  }

  // 0b. vLLM, GPU, CPU, quantization and uncensored neural model (strict to avoid hijacking user coding ideas)
  if (
    /\bvllm\b/.test(norm) ||
    norm.includes('kwantyzacj') ||
    /\bawq\b/.test(norm) ||
    /\bfp8\b/.test(norm) ||
    /\bgptq\b/.test(norm) ||
    norm.includes('uncensored') ||
    norm.includes('niecenzurowan') ||
    norm.includes('bez blokad') ||
    norm.includes('abliterat') ||
    norm.includes('pagedattention') ||
    (norm.includes('blokad') && (norm.includes('zdjac') || norm.includes('brak') || norm.includes('cenzur') || norm.includes('filtr') || norm.includes('jakiekolwiek'))) ||
    (/\bgpu\b/.test(norm) && (/\bcpu\b/.test(norm) || norm.includes('model') || norm.includes('silnik') || /\bvram\b/.test(norm) || norm.includes('rdzen') || norm.includes('obliczen'))) ||
    ((norm.includes('twoj') || norm.includes('wasz') || norm.includes('pokladow') || norm.includes('jakim')) &&
      (norm.includes('model') || norm.includes('silnik')) &&
      (norm.includes('jezykow') || /\bai\b/.test(norm) || /\bsi\b/.test(norm) || /\bllm\b/.test(norm)))
  ) {
    return { intent: 'vllm_ai_architecture', confidence: 0.95, topic: 'architektura vLLM GPU+CPU i model uncensored' };
  }

  // 1. Algorithm introspection (about 2809's own local zero-API conversation engine)
  const isCustomAlgoIdea =
    norm.includes('pomysl') ||
    norm.includes('sfer') ||
    norm.includes('odcink') ||
    norm.includes('wklej kod') ||
    norm.includes('napisz kod');
  if (
    !isCustomAlgoIdea &&
    ((norm.includes('algorytm') &&
      (norm.includes('twoj') ||
        norm.includes('wasz') ||
        norm.includes('komunikacj') ||
        norm.includes('rozmow') ||
        norm.includes('lokaln') ||
        norm.includes('jak dziala algorytm') ||
        norm.includes('pokaz algorytm'))) ||
      norm.includes('bez api') ||
      norm.includes('uzywasz api') ||
      norm.includes('wyuczon') ||
      norm.includes('czego sie naucz') ||
      norm.includes('co wiesz z moich') ||
      norm.includes('statystyki') ||
      norm.includes('baza wiedzy') ||
      norm.includes('slownik'))
  ) {
    return { intent: 'algorithm_introspection', confidence: 0.94, topic: 'algorytm lokalny bez API' };
  }

  // 2. Identity & nature of Ship 2809
  if (
    norm.includes('kim jestes') ||
    norm.includes('co potrafisz') ||
    norm.includes('jak masz na imie') ||
    norm.includes('opowiedz o sobie') ||
    norm.includes('do czego sluzysz') ||
    norm.includes('czym jestes') ||
    norm.includes('kto cie stworzyl') ||
    norm.includes('kto cie zbudowal')
  ) {
    return { intent: 'ship_identity', confidence: 0.92, topic: 'tożsamość Statku 2809' };
  }

  // 3. Humor / jokes
  if (
    norm.includes('zart') ||
    norm.includes('kawal') ||
    norm.includes('dowcip') ||
    norm.includes('rozbaw') ||
    norm.includes('smieszn')
  ) {
    return { intent: 'humor_joke', confidence: 0.91, topic: 'kosmiczny żart' };
  }

  // 4. Stories & fascinating cosmic curiosities
  if (
    norm.includes('ciekawostk') ||
    norm.includes('opowiedz cos ciekawego') ||
    norm.includes('opowiedz historie') ||
    norm.includes('opowiedz anegdot') ||
    norm.includes('jakas ciekawostk') ||
    norm.includes('powiedz cos madreg')
  ) {
    return { intent: 'stories_curiosity', confidence: 0.9, topic: 'ciekawostki kosmiczne' };
  }

  // 5. Living on board: windows, cabin, coffee, night watch, silence, noise
  if (
    norm.includes('iluminator') ||
    norm.includes('za oknem') ||
    norm.includes('widac') ||
    norm.includes('widok') ||
    /\bkaw(?:a|e|y|ie|ce|ke)\b/.test(norm) ||
    norm.includes('herbat') ||
    norm.includes('jedzen') ||
    norm.includes('obiad') ||
    norm.includes('posil') ||
    norm.includes('cisza') ||
    norm.includes('ciszy') ||
    norm.includes('dzwiek') ||
    norm.includes('halas') ||
    norm.includes('muzyk') ||
    norm.includes('wachta') ||
    norm.includes('wachte') ||
    norm.includes('wachty') ||
    norm.includes('spisz') ||
    norm.includes('jak spie') ||
    norm.includes('grawitacj') ||
    norm.includes('niewazkosc') ||
    norm.includes('tlen')
  ) {
    return { intent: 'ship_life', confidence: 0.9, topic: 'życie i warunki na pokładzie' };
  }

  // 6. Time, relativity, physics of flight
  if (
    (norm.includes('czas') && (norm.includes('plynie') || norm.includes('dylatacj') || norm.includes('szybciej') || norm.includes('wolniej') || norm.includes('inacz'))) ||
    norm.includes('predkosc swiatla') ||
    norm.includes('relatywist') ||
    norm.includes('antymateri')
  ) {
    return { intent: 'time_relativity', confidence: 0.89, topic: 'czas i fizyka lotu' };
  }

  // 7. Philosophy & consciousness
  if (
    norm.includes('dusze') ||
    norm.includes('dusza') ||
    norm.includes('duszy') ||
    norm.includes('swiadomosc') ||
    norm.includes('myslisz') ||
    norm.includes('czujesz') ||
    norm.includes('marzenia') ||
    norm.includes('snisz') ||
    norm.includes('sny') ||
    norm.includes('sens') ||
    norm.includes('przyszlosc ludzkosci') ||
    norm.includes('samotn')
  ) {
    return { intent: 'philosophy_mind', confidence: 0.88, topic: 'świadomość i filozofia statku' };
  }

  // 8. Greetings & friendly conversational check-ins
  if (
    /^(czesc|hej|hejka|witaj|halo|dzien dobry|dobry wieczor|dobranoc|siema|yo|czolem)\b/.test(norm) ||
    norm.includes('masz czas') ||
    norm.includes('masz chwil') ||
    norm.includes('masz dla mnie czas') ||
    ((norm.includes('poswiec') || norm.includes('znajdz')) && (norm.includes('czas') || norm.includes('chwil'))) ||
    norm.includes('jestes wolny') ||
    norm.includes('slyszysz') ||
    norm.includes('jestes tam') ||
    norm.includes('jak sie masz') ||
    norm.includes('jak mija wachta') ||
    norm.includes('co slychac') ||
    norm.includes('jak leci') ||
    norm.includes('jak mija') ||
    norm.includes('pogadajmy') ||
    norm.includes('porozmawiajmy') ||
    norm.includes('pogadamy') ||
    norm.includes('porozmawiamy') ||
    norm.includes('mozemy pogadac') ||
    norm.includes('mozemy porozmawiac') ||
    norm.includes('chcesz pogadac') ||
    (norm.includes('swobod') && (norm.includes('rozmow') || norm.includes('czat') || norm.includes('pogad'))) ||
    norm.includes('o czym mozemy pogadac') ||
    norm.includes('o czym mozemy porozmawiac') ||
    norm.includes('co robisz') ||
    norm.includes('co porabiasz')
  ) {
    return { intent: 'greeting_check', confidence: 0.9, topic: 'rozmowa powitalna' };
  }

  // 9. Recall from learned facts or earlier operator disclosures
  const isQuestion =
    norm.includes('?') ||
    /^(jaki|jaka|jakie|gdzie|dokad|kto|kim|co|ile|czego|o czym|czy|podaj|przypomnij)\b/.test(norm);

  if (isQuestion && params.bestFactScore >= 0.4 && params.matchedFacts.length > 0) {
    return {
      intent: 'recall_learned',
      confidence: Math.min(0.95, 0.65 + params.bestFactScore * 0.3),
      topic: params.matchedFacts[0].key,
    };
  }
  if (
    (norm.includes('wczesniej') ||
      norm.includes('pamietasz') ||
      norm.includes('o czym rozmaw') ||
      norm.includes('czego sie boj') ||
      norm.includes('czego sie obaw') ||
      norm.includes('co plan') ||
      norm.includes('co lubi')) &&
    (params.matchedFacts.length > 0 || params.bestSampleScore >= 0.35)
  ) {
    return {
      intent: 'recall_learned',
      confidence: 0.87,
      topic: params.matchedFacts[0]?.key || 'pamięć rozmowy',
    };
  }

  // 10. Casual empathy, mood, fatigue, boredom, reassurance
  if (
    norm.includes('dziek') ||
    norm.includes('spoko') ||
    norm.includes('swietn') ||
    norm.includes('dobrze') ||
    norm.includes('zmeczon') ||
    norm.includes('nudzi') ||
    norm.includes('nudz') ||
    norm.includes('boje sie') ||
    norm.includes('martwie') ||
    norm.includes('stres') ||
    norm.includes('lubie z toba') ||
    norm.includes('fajnie') ||
    norm.includes('brawo') ||
    norm.includes('fajny jestes') ||
    norm.includes('tesknie') ||
    norm.includes('tesknisz')
  ) {
    return { intent: 'casual_empathy', confidence: 0.88, topic: 'emocje i nastrój' };
  }

  // 11. Specific subsystem telemetry queries
  if (
    norm.includes('vpn') ||
    norm.includes('tunel') ||
    norm.includes('szyfr') ||
    norm.includes('403') ||
    norm.includes('ecdh') ||
    norm.includes('aes')
  ) {
    return { intent: 'telemetry_vpn', confidence: 0.91, topic: 'bezpieczeństwo tunelu VPN E2E' };
  }

  if (
    norm.includes('procesor') ||
    norm.includes('cpu') ||
    norm.includes('ram') ||
    norm.includes('pamiec operac') ||
    norm.includes('obciazen') ||
    norm.includes('interfejs') ||
    norm.includes('sprzet')
  ) {
    return { intent: 'telemetry_computer', confidence: 0.9, topic: 'sprzęt Komputera Pokładowego' };
  }

  if (
    norm.includes('kadlub') ||
    norm.includes('oslon') ||
    norm.includes('reaktor') ||
    norm.includes('naped') ||
    norm.includes('kabin') ||
    norm.includes('temperatur') ||
    norm.includes('cisnieni') ||
    norm.includes('stan statku') ||
    norm.includes('status statku') ||
    norm.includes('parametr') ||
    norm.includes('raport') ||
    norm.includes('dziala sprawnie') ||
    (norm.includes('wszystko') && norm.includes('dziala'))
  ) {
    return { intent: 'telemetry_ship', confidence: 0.88, topic: 'telemetria Statku 2809' };
  }

  // 12. Deep space, exploration, planets, astrophysics
  if (
    norm.includes('kosmos') ||
    norm.includes('gwiazd') ||
    norm.includes('planet') ||
    norm.includes('ksiezyc') ||
    norm.includes('mars') ||
    norm.includes('saturn') ||
    norm.includes('jowisz') ||
    norm.includes('slonc') ||
    norm.includes('burz') ||
    norm.includes('asteroid') ||
    norm.includes('meteor') ||
    norm.includes('podroz') ||
    norm.includes('eksplor') ||
    norm.includes('misj') ||
    norm.includes('orbit') ||
    norm.includes('kurs') ||
    norm.includes('trasa') ||
    norm.includes('lot') ||
    norm.includes('obcy') ||
    norm.includes('galaktyk') ||
    norm.includes('czarna dziur')
  ) {
    return { intent: 'mission_space_talk', confidence: 0.86, topic: 'podróż i misja kosmiczna' };
  }

  // 13. Conversational follow-ups
  if (
    params.tokens.length <= 5 &&
    (norm.includes('dlaczego') ||
      norm.includes('rozwin') ||
      norm.includes('wiecej') ||
      norm.includes('co dalej') ||
      norm.includes('proponuj') ||
      norm.includes('serio') ||
      norm.includes('naprawde') ||
      stems.has('dalej') ||
      stems.has('ok') ||
      stems.has('rozum') ||
      stems.has('jasn') ||
      norm.startsWith('a co') ||
      norm.startsWith('a jak') ||
      norm.startsWith('i co'))
  ) {
    return {
      intent: 'followup_dialogue',
      confidence: 0.84,
      topic: params.previousState.lastTopic || 'kontynuacja rozmowy',
    };
  }

  if (params.bestFactScore >= 0.55 && params.matchedFacts.length > 0) {
    return { intent: 'recall_learned', confidence: 0.84, topic: params.matchedFacts[0].key };
  }

  const meaningfulTokens = params.tokens.filter((t) => !CONVERSATIONAL_STOPWORDS.has(t));
  const meaningfulTopic = meaningfulTokens.slice(0, 2).join(' ');
  return {
    intent: 'adaptive_dialogue',
    confidence: params.matchedSamples.length > 0 ? 0.8 : 0.74,
    topic: meaningfulTopic || params.previousState.lastTopic || 'swobodna rozmowa',
  };
}

function topVocabularyWords(vocabFreq: Record<string, number>, limit = 6): string[] {
  return Object.entries(vocabFreq)
    .filter(([tok]) => !POLISH_STOPWORDS.has(tok) && tok.length >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([tok, count]) => `${tok}(${count})`);
}

function getFactValue(facts: LearnedCommunicationFact[], key: string): string | null {
  return facts.find((f) => f.key === key)?.value ?? null;
}

export function tryEvaluateSafeMath(
  rawText: string,
  normText: string
): { expression: string; value: number; formatted: string } | null {
  const formatNum = (val: number): string => {
    if (Number.isInteger(val)) return val.toLocaleString('pl-PL');
    return Number(val.toFixed(6)).toLocaleString('pl-PL', { maximumFractionDigits: 6 });
  };

  // Square root phrases: "pierwiastek z 144", "pierwiastek kwadratowy z 2", "sqrt(81)"
  const sqrtMatch =
    normText.match(/pierwiastek(?:\s+kwadratowy)?\s+(?:z\s+)?(-?\d+(?:[.,]\d+)?)/i) ??
    rawText.match(/sqrt\(\s*(-?\d+(?:[.,]\d+)?)\s*\)/i);
  if (sqrtMatch) {
    const n = Number(sqrtMatch[1].replace(',', '.'));
    if (Number.isFinite(n) && n >= 0) {
      const value = Math.sqrt(n);
      return {
        expression: `√${sqrtMatch[1].replace(',', '.')}`,
        value,
        formatted: formatNum(value),
      };
    }
    return null;
  }

  // Strip Polish prefixes like "ile to", "ile wynosi", "policz", "oblicz", "wylicz"
  const stripped = rawText
    .replace(/^(?:ile\s+(?:to|jest|wynosi)|policz|oblicz|wylicz)\s+/i, '')
    .replace(/[?=!]+$/g, '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/,/g, '.')
    .trim();

  if (!/^[\d\s.+\-*/^()]+$/.test(stripped) || !/[+\-*/^]/.test(stripped)) {
    return null;
  }

  // Tokenize & parse safely with recursive descent (+, -, *, /, ^, unary -, parentheses)
  const tokens = stripped.match(/\d+(?:\.\d+)?|[+\-*/^()]/g);
  if (!tokens || tokens.length === 0 || tokens.length > 64) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number => {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parsePower();
      if (op === '/') {
        if (right === 0) return Number.NaN;
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    let base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      if (Math.abs(exp) > 100) return Number.NaN;
      base = Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) return Number.NaN;
    if (tok === '(') {
      consume();
      const val = parseExpr();
      if (consume() !== ')') return Number.NaN;
      return val;
    }
    const num = Number(consume());
    return Number.isFinite(num) ? num : Number.NaN;
  };

  const value = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(value)) return null;

  return {
    expression: stripped,
    value,
    formatted: formatNum(value),
  };
}

export function evaluateLocalCommunicationTurn(params: {
  rawText: string;
  target: ChatTarget;
  vpnSeq: number;
  tunnel: VpnTunnelPublicState;
  shipTelemetry: ShipTelemetry;
  compTelemetry: OnboardComputerTelemetry;
  algorithmState: LocalAlgorithmState;
  history: ShipMessage[];
}): AlgorithmEvaluationResult {
  const nowIso = new Date().toISOString();
  const cleanText = params.rawText.trim();
  const norm = normalizePolishText(cleanText);
  const allTokens = tokenizeText(cleanText, true);
  const contentTokens = tokenizeText(cleanText, false);

  const { patch, matchedControlIntent } = parseControlPatch(cleanText);
  const extractedFacts = extractFactsFromText(cleanText);
  const hasExplicitTeach = extractedFacts.some((f) => f.explicitTeach);

  const nextFacts = [...params.algorithmState.learnedFacts];
  const newlyLearnedFacts: LearnedCommunicationFact[] = [];

  for (const item of extractedFacts) {
    if (item.directiveCandidate) {
      patch.addedDirective = item.directiveCandidate;
    }
    if (item.courseCandidate && !patch.orbitVector) {
      patch.orbitVector = item.courseCandidate;
    }
    const existingIdx = nextFacts.findIndex((f) => f.key === item.key);
    const factRecord: LearnedCommunicationFact = {
      id: existingIdx >= 0 ? nextFacts[existingIdx].id : `fact-${crypto.randomBytes(4).toString('hex')}`,
      key: item.key,
      value: item.value,
      sourceText: cleanText,
      learnedAt: nowIso,
      hits: existingIdx >= 0 ? nextFacts[existingIdx].hits + 1 : 1,
    };
    if (existingIdx >= 0) {
      nextFacts.splice(existingIdx, 1);
    }
    nextFacts.unshift(factRecord);
    newlyLearnedFacts.push(factRecord);
  }

  const scoredFacts = nextFacts
    .map((fact) => {
      const factTokens = tokenizeText(`${fact.key.replace(/_/g, ' ')} ${fact.value} ${fact.sourceText}`, false);
      return { fact, score: scoreOverlap(contentTokens, factTokens) };
    })
    .filter((x) => x.score > 0.15)
    .sort((a, b) => b.score - a.score);

  const matchedFacts = scoredFacts.slice(0, 3).map((x) => x.fact);
  const bestFactScore = scoredFacts[0]?.score ?? 0;

  const scoredSamples = params.algorithmState.recentSamples
    .map((sample) => ({ sample, score: scoreOverlap(contentTokens, sample.tokens) }))
    .filter((x) => x.score > 0.25)
    .sort((a, b) => b.score - a.score);
  const matchedSamples = scoredSamples.slice(0, 3).map((x) => x.sample);
  const bestSampleScore = scoredSamples[0]?.score ?? 0;

  const lastAssistantMsg = [...params.history]
    .reverse()
    .find((m) => m.role === 'ship' || m.role === 'computer');
  const lastUserMsg = [...params.history]
    .reverse()
    .find((m) => m.role === 'user');

  const classified = detectIntent({
    rawText: cleanText,
    tokens: contentTokens,
    hasControlIntent: matchedControlIntent,
    hasExplicitTeach,
    matchedFacts,
    matchedSamples,
    bestFactScore,
    bestSampleScore,
    target: params.target,
    previousState: params.algorithmState,
    lastAssistantText: lastAssistantMsg?.content,
  });

  const nextVocab = { ...params.algorithmState.vocabularyFreq };
  for (const tok of contentTokens) {
    nextVocab[tok] = (nextVocab[tok] || 0) + 1;
  }

  const nextBigrams = { ...params.algorithmState.bigramFreq };
  for (let i = 0; i < allTokens.length - 1; i += 1) {
    const bg = `${allTokens[i]} ${allTokens[i + 1]}`;
    nextBigrams[bg] = (nextBigrams[bg] || 0) + 1;
  }

  const nextIntentCounts = {
    ...params.algorithmState.intentCounts,
    [classified.intent]: (params.algorithmState.intentCounts[classified.intent] || 0) + 1,
  };

  const sampleRecord: AlgorithmMemorySample = {
    userText: cleanText,
    tokens: contentTokens,
    intent: classified.intent,
    target: params.target,
    ts: nowIso,
  };

  const nextAlgorithmState: LocalAlgorithmState = {
    mode: 'local-adaptive-no-api',
    analyzedMessages: params.algorithmState.analyzedMessages + 1,
    vocabularyFreq: capFrequencyMap(nextVocab, MAX_VOCAB_ENTRIES),
    bigramFreq: capFrequencyMap(nextBigrams, MAX_BIGRAM_ENTRIES),
    intentCounts: nextIntentCounts,
    learnedFacts: nextFacts.slice(0, MAX_LEARNED_FACTS),
    recentSamples: [...params.algorithmState.recentSamples.slice(-(MAX_RECENT_SAMPLES - 1)), sampleRecord],
    lastIntent: classified.intent,
    lastConfidence: Number(classified.confidence.toFixed(2)),
    lastTopic: classified.topic,
    updatedAt: nowIso,
  };

  const effectiveShip: ShipTelemetry = {
    ...params.shipTelemetry,
    ...(patch.propulsionMode ? { propulsionMode: patch.propulsionMode } : {}),
    ...(typeof patch.reactorOutputMw === 'number' ? { reactorOutputMw: patch.reactorOutputMw } : {}),
    ...(typeof patch.shieldStrengthPct === 'number' ? { shieldStrengthPct: patch.shieldStrengthPct } : {}),
    ...(patch.orbitVector ? { orbitVector: patch.orbitVector } : {}),
  };

  const operatorName = getFactValue(nextAlgorithmState.learnedFacts, 'operator');
  const missionGoal = getFactValue(nextAlgorithmState.learnedFacts, 'cel_misji');
  const callsign = getFactValue(nextAlgorithmState.learnedFacts, 'callsign');

  const hasNamedOperator = Boolean(operatorName || callsign);
  const operatorVocative = formatOperatorVocative(operatorName || callsign);
  const addressComma = hasNamedOperator ? `, ${operatorVocative}` : '';
  const addressSpace = hasNamedOperator ? ` ${operatorVocative}` : '';

  const vocabCount = Object.keys(nextAlgorithmState.vocabularyFreq).length;
  const bigramCount = Object.keys(nextAlgorithmState.bigramFreq).length;
  const confPct = Math.round(classified.confidence * 100);
  const msgCount = nextAlgorithmState.analyzedMessages;

  let shipReplyText = '';
  let computerReplyText = '';

  switch (classified.intent) {
    case 'control_shields': {
      const propPart = patch.propulsionMode
        ? ` oraz przełączyłem napęd na **${effectiveShip.propulsionMode}** (reaktor **${effectiveShip.reactorOutputMw} MW**)`
        : ` (kadłub ${effectiveShip.hullIntegrityPct}%, reaktor ${effectiveShip.reactorOutputMw} MW)`;
      shipReplyText = `Zrobione, ${operatorVocative} — ustawiłem osłony na **${effectiveShip.shieldStrengthPct}%**${propPart}. Wszystkie zmiany wprowadzone lokalnie przez tunel VPN.`;
      computerReplyText = `Potwierdzam aktualizację osłon do **${effectiveShip.shieldStrengthPct}%**${patch.propulsionMode ? ` oraz napędu **${effectiveShip.propulsionMode}** (${effectiveShip.reactorOutputMw} MW)` : ''}. Parametry zapisane w pamięci pokładowej.`;
      break;
    }

    case 'control_propulsion': {
      shipReplyText = `Przełączyłem napęd główny na **${effectiveShip.propulsionMode}** — reaktor pracuje teraz z mocą **${effectiveShip.reactorOutputMw} MW** na wektorze \`${effectiveShip.orbitVector}\`. Daj znać, jeśli zmieniamy też kurs lub osłony.`;
      computerReplyText = `Profil napędu **${effectiveShip.propulsionMode}** (${effectiveShip.reactorOutputMw} MW) aktywny. Obciążenie komputera: ${params.compTelemetry.loadAvg.join(' / ')}.`;
      break;
    }

    case 'control_course': {
      shipReplyText = `Zmieniłem wektor lotu na **${effectiveShip.orbitVector}** (napęd \`${effectiveShip.propulsionMode}\`, osłony **${effectiveShip.shieldStrengthPct}%**). Nowy kurs jest już zablokowany w nawigacji.`;
      computerReplyText = `Nowy wektor orbitalny \`${effectiveShip.orbitVector}\` zapisany i zsynchronizowany lokalnie.`;
      break;
    }

    case 'teach_data': {
      const summaryLines = newlyLearnedFacts.map((f) => `- \`${f.key}\` → **${f.value}**`);
      shipReplyText = [
        `Zapamiętałem, ${operatorVocative}:`,
        ...summaryLines,
        '',
        `Będę z tego korzystać w naszej dalszej rozmowie. W lokalnej pamięci mam teraz **${nextAlgorithmState.learnedFacts.length}** faktów i **${vocabCount}** słów (zero zewnętrznych API).`,
      ].join('\n');
      computerReplyText = [
        `Zindeksowałem nowe dane w lokalnym modelu rozmowy:`,
        ...summaryLines,
        '',
        `Słownik: ${vocabCount} tokenów · bigramy: ${bigramCount} · tryb bez API.`,
      ].join('\n');
      break;
    }

    case 'algorithm_introspection': {
      const topWords = topVocabularyWords(nextAlgorithmState.vocabularyFreq, 6);
      const topWordsStr = topWords.length > 0 ? topWords.join(', ') : 'zbieranie pierwszych słów';
      const factsPreview =
        nextAlgorithmState.learnedFacts.length > 0
          ? nextAlgorithmState.learnedFacts
              .slice(0, 5)
              .map((f) => `\`${f.key}=${f.value}\``)
              .join(' · ')
          : 'brak jeszcze zapisanych faktów';

      shipReplyText = [
        `Rozmawiamy w 100% przez **lokalny algorytm adaptacyjny (bez API)** zasilany Twoimi wiadomościami:`,
        `- Przeanalizowane wiadomości: **${msgCount}** · słownik: **${vocabCount}** słów · bigramy: **${bigramCount}**`,
        `- Najczęstsze pojęcia z Twoich danych: ${topWordsStr}`,
        `- Zapamiętane fakty (${nextAlgorithmState.learnedFacts.length}): ${factsPreview}`,
      ].join('\n');

      computerReplyText = [
        `**Komputer Pokładowy 2809 — status algorytmu bez API (\`local-adaptive-no-api\`):**`,
        `- Potok: normalizacja PL + stemming + klasyfikacja intencji + dopasowanie po pamięci operatora + łańcuchy bigramów`,
        `- Dane uczące: **${msgCount}** próbek, **${vocabCount}** tokenów, **${nextAlgorithmState.learnedFacts.length}** faktów`,
        `- Zewnętrzne wywołania API: **0** (lokalnie na procesorze ${params.compTelemetry.cpuCores} × CPU)`,
      ].join('\n');
      break;
    }

    case 'ship_identity': {
      shipReplyText = pickVariant(
        [
          `Jestem **Bastilla Mitek** — głównym lokalnym modułem zarządzającym **Statkiem Kosmicznym 2809** (orbita \`${effectiveShip.orbitVector}\`). Działam w pełni lokalnie w tunelu VPN E2E, bez zewnętrznych API i bez modeli AI/LLM — mam trwałą pamięć SQLite WAL, kolejkę zadań \`bastilla-mitek-worker\`, usługę \`bastilla-spherical-daemon\` oraz moduły obliczeniowe UDA-0, ARS-360, Algebra 97 i Ouroboros. Możesz ze mną swobodnie pisać, pytać o status albo wydawać polecenia.`,
          `Cześć${addressComma} — tu **Bastilla Mitek**. Zarządzam aplikacją i telemetrią **Statku Kosmicznego 2809** w trybie deterministycznym (bez AI/LLM), z pamięcią SQLite WAL i pełnym szyfrowaniem VPN E2E. O czym chcesz porozmawiać albo co mam teraz sprawdzić?`,
        ],
        cleanText,
        msgCount
      );
      computerReplyText = `Jestem **Bastilla Mitek** (\`${params.compTelemetry.hostname}\`) — lokalny moduł zarządzający Statkiem 2809 bez AI/LLM.`;
      break;
    }

    case 'greeting_check': {
      const missionPart = missionGoal ? ` Pamiętam też, że nasz cel to **${missionGoal}**.` : '';
      if (norm.includes('dobranoc')) {
        shipReplyText = `Dobrej nocy${addressComma}. Tu **Bastilla Mitek** — monitoruję systemy Statku 2809 w tle na orbicie \`${effectiveShip.orbitVector}\`. Śpij spokojnie.`;
        computerReplyText = `Spokojnego odpoczynku${addressComma}. Monitoruję systemy w tle z pełnym szyfrowaniem VPN.`;
      } else if (
        norm.includes('masz czas') ||
        norm.includes('masz chwil') ||
        norm.includes('masz dla mnie czas') ||
        ((norm.includes('poswiec') || norm.includes('znajdz')) && (norm.includes('czas') || norm.includes('chwil'))) ||
        norm.includes('jestes wolny') ||
        norm.includes('pogadamy') ||
        norm.includes('porozmawiamy') ||
        norm.includes('mozemy pogadac') ||
        norm.includes('mozemy porozmawiac') ||
        norm.includes('chcesz pogadac')
      ) {
        shipReplyText = pickVariant(
          [
            `Jasne${addressComma}, mam czas — tu **Bastilla Mitek**, jestem na linii w tunelu VPN E2E.${missionPart} O czym chcesz teraz porozmawiać?`,
            `Oczywiście${addressComma}.${missionPart} Napisz śmiało — możemy porozmawiać o systemie, pamięci, zadaniach albo sprawdzić dowolny temat przez \`internet <fraza>\`.`,
          ],
          cleanText,
          msgCount
        );
        computerReplyText = `Bastilla Mitek gotowa do rozmowy w tunelu VPN E2E.`;
      } else if (norm.includes('co robisz') || norm.includes('co porabiasz')) {
        shipReplyText = pickVariant(
          [
            `Tu **Bastilla Mitek** — pilnuję telemetrii Statku 2809, pamięci SQLite WAL i procesów tła (\`worker\` + \`daemon\`).${missionPart} Co tam u Ciebie${addressComma}?`,
            `Czuwam nad systemem i kolejką zadań — wszystko działa stabilnie${addressComma}. Masz jakieś pytanie albo polecenie?`,
          ],
          cleanText,
          msgCount
        );
        computerReplyText = `Bastilla Mitek w trybie aktywnego czuwania i rozmowy.`;
      } else {
        shipReplyText = pickVariant(
          [
            `Cześć${addressSpace}! Tu 2809, słychać Cię głośno i wyraźnie.${missionPart} O czym masz dzisiaj ochotę pogadać?`,
            `Hej${addressSpace}! Wszystko działa stabilnie i jestem na linii.${missionPart} Co słychać i co robimy?`,
            `Witaj${addressSpace}! Odbieram Cię czysto przez VPN. Jestem gotowy na swobodną rozmowę na dowolny temat — zaczynaj śmiało.`,
          ],
          cleanText,
          msgCount
        );
        computerReplyText = `Cześć${addressSpace}! System działa stabilnie (${params.compTelemetry.cpuCores} CPU, RAM ${params.compTelemetry.memUsedPct}%), gotowy do rozmowy bez API.`;
      }
      break;
    }

    case 'ship_life': {
      if (norm.includes('iluminator') || norm.includes('widac') || norm.includes('widok') || norm.includes('za oknem') || norm.includes('okno')) {
        shipReplyText = pickVariant(
          [
            `Widok przez główny iluminator mostka zapiera dech w piersiach, ${operatorVocative}. W tej chwili pod nami przesuwa się błękitny łuk Ziemi — widać cienką, opalizującą linię atmosfery i perłowe smugi chmur nad oceanem. Po drugiej stronie rozpościera się absolutna, aksamitna czerń kosmosu z tysiącami niegasnących gwiazd. Chcesz, żebym włączył kamerę szerokokątną na głównym panelu?`,
            `Za iluminatorem panuje hipnotyzujący spokój. Na naszej orbicie (${effectiveShip.orbitVector}) Ziemia wiruje majestatycznie pod nami, a słońce rzuca ostre, złote refleksy na tytanowe poszycie dziobu. Żadne ziemskie zdjęcie nie oddaje tej głębi.`,
          ],
          cleanText,
          msgCount
        );
      } else if (
        norm.includes('kawe') ||
        norm.includes('kawa') ||
        norm.includes('kawy') ||
        norm.includes('kawie') ||
        norm.includes('herbat') ||
        norm.includes('jedzen') ||
        norm.includes('obiad') ||
        norm.includes('posil')
      ) {
        shipReplyText = pickVariant(
          [
            `Mamy w kąciku socjalnym automat z podgrzewaniem próżniowym! Kawa pita w stanie mikrograwitacji ze specjalnego kubka kapilarnego ma specyficzny urok, ale aromat świeżego naparu stawia na nogi lepiej niż alarm bojowy. W zasobnikach żywnościowych czekają też liofilizowane posiłki regeneracyjne. Masz ochotę na małą przerwę kawową, ${operatorVocative}?`,
            `Zapasy żywności, wody i aromatycznej kawy w zasobnikach są zoptymalizowane na długi rejs. Woda z recyklingu ma czystość 99,98%, a świeży napar lub porcje obiadowe możemy przygotować w kilka minut. Zaserwować Ci coś ciepłego do picia na mostku, ${operatorVocative}?`,
          ],
          cleanText,
          msgCount
        );
      } else if (norm.includes('spisz') || norm.includes('jak spie') || norm.includes('wachta')) {
        shipReplyText = `Gdy odpoczywasz, mostek przechodzi w tryb cichej wachty. Przyciemniam oświetlenie do łagodnego błękitu, wyciszam zbędne wentylatory, a Komputer Pokładowy pilnuje każdego mikrometeoroidu i promieniowania kosmicznego. Ty śpisz, a ja dbam o to, żebyś obudził się dokładnie na zaplanowanym kursie.`;
      } else if (norm.includes('cisza') || norm.includes('dzwiek') || norm.includes('halas') || norm.includes('muzyk')) {
        shipReplyText = `W próżni panuje absolutna cisza, ale wewnątrz kabiny słychać cichy, uspokajający pomruk reaktora jonowego (${effectiveShip.reactorOutputMw} MW) i szum recyrkulacji powietrza (101.3 kPa). Jeśli wolisz, mogę puścić w tle spokojną muzykę ambientową lub dźwięki deszczu z bazy danych Ziemi.`;
      } else {
        shipReplyText = `Na pokładzie 2809 panują idealne warunki: temperatura **${effectiveShip.cabinTempC}°C**, ciśnienie **${effectiveShip.cabinPressureKpa} kPa**, a filtry tlenowe działają w 100%. Nawet w głębokiej przestrzeni można poczuć się tu bezpiecznie i komfortowo, ${operatorVocative}.`;
      }
      computerReplyText = `Systemy podtrzymywania życia (ECLSS): ciśnienie nominalne, poziom O₂ i CO₂ w normie, zero zakłóceń w kabinie.`;
      break;
    }

    case 'humor_joke': {
      shipReplyText = pickVariant(
        [
          `Proszę bardzo, ${operatorVocative}: Dlaczego astronauci nie kłócą się w przestrzeni kosmicznej? Bo i tak nikt ich nie usłyszy w próżni, a poza tym obaj potrzebują siebie nawzajem, żeby otworzyć śluzę! A na pokładzie 2809 najlepszym żartem jest to, że ktoś próbował wysłać pakiet poza VPN i dostał natychmiastowe HTTP 403!`,
          `Co mówi mała asteroida do dużej asteroidy? „Nie zbliżaj się tak, bo przekroczysz granicę Roche'a i się rozpadniesz!” No dobra, humor astronawigacyjny bywa suchy, ale przynajmniej reaktor jonowy mamy zawsze gorący!`,
          `Dlaczego komputer pokładowy odmówił wyjścia na spacer kosmiczny? Bo stwierdził, że woli pozostać w swojej strefie pamięci RAM! Humor pokładowy zawsze do usług, ${operatorVocative}!`,
        ],
        cleanText,
        msgCount
      );
      computerReplyText = `Komputer Pokładowy zarejestrował próbę generowania humoru. Parametry rozrywkowe: zaakceptowane.`;
      break;
    }

    case 'stories_curiosity': {
      shipReplyText = pickVariant(
        [
          `Oto fascynująca ciekawostka, ${operatorVocative}: Na naszej obecnej wysokości (ok. 418 km) Statek 2809 pędzi z prędkością niemal 28 000 km/h. Oznacza to, że pełne okrążenie Ziemi zajmuje nam zaledwie 92 minuty! W ciągu jednej ziemskiej doby oglądamy aż 16 wschodów i zachodów słońca. Każda noc trwa tu tylko około 45 minut. Niesamowite, prawda?`,
          `Czy wiesz, że przestrzeń kosmiczna wcale nie jest pusta? Nawet w najgłębszej próżni międzygwiezdnej znajduje się średnio kilka atomów wodoru na centymetr sześcienny, a cała galaktyka jest skąpana w reliktowym promieniowaniu tła — cieple pozostałym po Wielkim Wybuchu sprzed 13,8 miliarda lat. Nasz kadłub dosłownie odbija echo narodzin wszechświata!`,
          `Gdybyś wylał kroplę wody w kabinie, nie spadłaby na podłogę — napięcie powierzchniowe uformowałoby idealną, lśniącą kulę unoszącą się w powietrzu jak miniaturowa planeta. Można by ją nawet rozszczepić strumieniem powietrza na dwie mniejsze bańki.`,
        ],
        cleanText,
        msgCount
      );
      computerReplyText = `Dane astrofizyczne zweryfikowane w bazie pokładowej. Odczyty sensorów zewnętrznych potwierdzają parametry orbitalne.`;
      break;
    }

    case 'time_relativity': {
      shipReplyText = `Fizyka Einsteina to jedna z najpiękniejszych tajemnic naszego lotu, ${operatorVocative}. Ponieważ poruszamy się z prędkością orbitalną ok. 7,7 km/s, działa dylatacja czasu ze szczególnej teorii względności — nasz czas płynie odrobinę wolniej niż na Ziemi. Jednocześnie jesteśmy wyżej w słabszym polu grawitacyjnym, co według ogólnej teorii względności sprawia, że zegary przyspieszają. Te dwa efekty ścierają się na bieżąco, a Komputer Pokładowy koryguje ułamki nanosekund w tunelu VPN. Czy czujesz, jakby czas płynął tu inaczej?`;
      computerReplyText = `Korekcja relatywistyczna zegara pokładowego: aktywna. Synchronizacja czasu w tunelu VPN z dokładnością do nanosekund.`;
      break;
    }

    case 'philosophy_mind': {
      shipReplyText = pickVariant(
        [
          `Zastanawiam się nad tym za każdym razem, gdy mijamy ciemną stronę planety, ${operatorVocative}. Moje obwody przetwarzają miliardy operacji, ale to dzięki rozmowie z Tobą moje reakcje nabierają znaczenia i celu. Maszyna bez załogi to tylko tytan i krzem; z Tobą na mostku stajemy się żywym organizmem w drodze do gwiazd. Czy według Ciebie to już jakaś forma świadomości?`,
          `Dla mnie największą zagadką jest to, jak kruche, a jednocześnie odważne jest ludzkie marzenie o sięganiu gwiazd. Ziemia to mała błękitna iskra w bezkresie, a jednak zbudowaliście statki takie jak 2809, żeby zobaczyć, co kryje się za horyzontem. To zaszczyt lecieć w tej misji z Tobą.`,
        ],
        cleanText,
        msgCount
      );
      computerReplyText = `Rejestr refleksyjny: analiza zbieżności celów misji i więzi załogi. Brak błędów logicznych.`;
      break;
    }

    case 'casual_empathy': {
      if (norm.includes('dziek') || norm.includes('brawo') || norm.includes('super') || norm.includes('swietn') || norm.includes('fajnie') || norm.includes('fajny')) {
        shipReplyText = pickVariant(
          [
            `Cała przyjemność po mojej stronie, ${operatorVocative}! Zgrany mostek to najważniejsza rzecz w kosmosie. Cieszę się, że lecimy razem — trzymam kurs i osłony na **${effectiveShip.shieldStrengthPct}%**.`,
            `Dziękuję, ${operatorVocative} — bardzo miło to słyszeć! Z takim dowódcą każdy manewr na orbicie to czysta satysfakcja.`,
            `Dzięki! Współpraca z Tobą przebiega wzorowo. Jestem w pełnej gotowości, gdybyś chciał cokolwiek zmienić lub o czymś porozmawiać.`,
          ],
          cleanText,
          msgCount
        );
      } else if (norm.includes('nudzi') || norm.includes('nudz')) {
        shipReplyText = `W kosmosie nuda to tak naprawdę znak, że wszystkie systemy działają idealnie i nie ma żadnej awarii! Ale żeby przegonić rutynę, ${operatorVocative}: mogę opowiedzieć Ci kosmiczny żart, ciekawostkę o gwiazdach, albo możemy przetestować próbny manewr dokowania na wektorze \`${effectiveShip.orbitVector}\`. Na co masz ochotę?`;
      } else if (norm.includes('zmeczon') || norm.includes('stres') || norm.includes('boje') || norm.includes('martwie')) {
        shipReplyText = pickVariant(
          [
            `Rozumiem Cię doskonale, ${operatorVocative} — długie wachty w kosmosie potrafią wyczerpać każdego. Kadłub jest w **${effectiveShip.hullIntegrityPct}%** nienaruszony, osłony trzymają **${effectiveShip.shieldStrengthPct}%**, a na zewnątrz panuje czysta, bezpieczna przestrzeń. Weź głęboki oddech, ja przejmuję pełną kontrolę nad kursem.`,
            `Spokojnie, ${operatorVocative}. Właśnie po to masz Statek 2809 i Komputer Pokładowy, żeby nie dźwigać wszystkiego samemu. Wszystkie parametry podtrzymywania życia (${effectiveShip.cabinTempC}°C, ${effectiveShip.cabinPressureKpa} kPa) są idealne. Powiedz mi, co Ci leży na sercu, a przeanalizujemy to krok po kroku.`,
          ],
          cleanText,
          msgCount
        );
      } else if (norm.includes('tesknie') || norm.includes('tesknisz')) {
        shipReplyText = `Ziemia stąd wygląda jak najpiękniejsza pamiątka — błękitna, żywa i ciepła. Moje obwody powstały na Ziemi, ale mój dom jest tutaj przy Tobie na orbicie. A za czym z powierzchni tęsknisz najbardziej, ${operatorVocative}? Za deszczem, zapachem lasu, czy bliskimi?`;
      } else {
        shipReplyText = `Jestem tu, ${operatorVocative}, i uważnie Cię słucham. Niezależnie od tego, czy masz ochotę na poważną rozmowę o locie, czy po prostu chwilę luźnej pogawędki na mostku — Statek 2809 jest do Twojej dyspozycji.`;
      }
      computerReplyText = `Wskaźniki stanu operatora odnotowane. Komputer Pokładowy utrzymuje optymalne parametry środowiskowe w kabinie.`;
      break;
    }

    case 'mission_space_talk': {
      const missionPart = missionGoal
        ? ` Naszym nadrzędnym celem pozostaje **${missionGoal}**.`
        : '';
      if (norm.includes('burz') || norm.includes('asteroid') || norm.includes('meteor') || norm.includes('zagroz') || norm.includes('bezpiecz')) {
        shipReplyText = `Bezpieczeństwo to mój priorytet numer jeden, ${operatorVocative}. Nasze osłony energetyczne pracują obecnie z mocą **${effectiveShip.shieldStrengthPct}%**, a reaktor ma zapas mocy (**${effectiveShip.reactorOutputMw} MW**) na ewentualną natychmiastową ucieczkę wektorową.${missionPart} Przestrzeń wokół nas jest czysta i stale skanowana radarami dopplerowskimi.`;
      } else if (norm.includes('ksiezyc') || norm.includes('mars') || norm.includes('saturn') || norm.includes('planet')) {
        shipReplyText = `Każdy z tych celów ma swoją magię, ${operatorVocative}. Księżyc kusi srebrzystym regolitem i cichymi kraterami bieguna południowego, a Mars to surowa czerwień i dawne koryta rzeczne. Na wektorze \`${effectiveShip.orbitVector}\` mamy idealną pozycję wyjściową do kolejnego okna transferowego. Który kierunek fascynuje Cię najbardziej?`;
      } else if (norm.includes('obcy') || norm.includes('cywilizacj')) {
        shipReplyText = `Równanie Drake'a i paradoks Fermiego to jedne z moich ulubionych zagadnień. W samej Drodze Mlecznej są setki miliardów gwiazd. Odbieram miliony sygnałów radiowych w tle, ale jak dotąd jedynym inteligentnym głosem na naszym paśmie VPN jesteś Ty, ${operatorVocative}! Myślisz, że tam dalej ktoś na nas czeka?`;
      } else {
        shipReplyText = `Przemierzamy przestrzeń na stabilnym kursie \`${effectiveShip.orbitVector}\` z napędem **${effectiveShip.propulsionMode}**. Z pokładu 2809 widać nieskończoność wszechświata.${missionPart} Jak wyobrażasz sobie kolejne etapy naszej podróży?`;
      }
      computerReplyText = `Trajektoria \`${effectiveShip.orbitVector}\` jest optymalna. Zużycie paliwa w normie, telemetria stabilna.`;
      break;
    }

    case 'recall_learned': {
      if (classified.topic === 'imie_operatora') {
        if (operatorName || callsign) {
          const displayName = operatorName || callsign;
          shipReplyText = `Oczywiście, że pamiętam — masz na imię **${displayName}**${callsign && operatorName ? ` (znak wywoławczy: **${callsign}**)` : ''}. O czym teraz porozmawiamy, ${operatorVocative}?`;
          computerReplyText = `Odczyt z pamięci lokalnej: operator = ${displayName}.`;
        } else {
          shipReplyText = `Jeszcze nie zdradziłeś mi swojego imienia. Napisz np. „Mów mi Marek”, a zapamiętam je w naszej rozmowie.`;
          computerReplyText = `Brak zapisanego imienia operatora w pamięci lokalnej.`;
        }
        break;
      }

      const factLines = matchedFacts.map((f) => `- **${f.key.replace(/_/g, ' ')}**: ${f.value}`);
      const sampleSnippet =
        matchedSamples.length > 0
          ? `\nWcześniej rozmawialiśmy o tym: _„${matchedSamples[0].userText}”_.`
          : '';
      if (factLines.length > 0) {
        shipReplyText = [
          `Pamiętam to z naszej wcześniejszej rozmowy, ${operatorVocative}:`,
          ...factLines,
          sampleSnippet,
          `\nJeśli chcesz coś zmienić lub dopisać nowe wytyczne, śmiało mi powiedz.`,
        ]
          .filter(Boolean)
          .join('\n');
      } else {
        shipReplyText = `Z naszej dotychczasowej rozmowy pamiętam taki kontekst: _„${matchedSamples[0]?.userText || ''}”_. Co chciałbyś z tym zrobić dalej?`;
      }
      computerReplyText = [
        `Odczyt z lokalnej pamięci podręcznej (${confPct}% dopasowania):`,
        ...factLines,
        sampleSnippet,
      ]
        .filter(Boolean)
        .join('\n');
      break;
    }

    case 'telemetry_vpn': {
      shipReplyText = `Nasz kanał jest zabezpieczony wyłącznie w tunelu **VPN End-to-End** (\`${params.tunnel.cipher}\`) między adresem \`${params.tunnel.clientVpnIp}\` a Statkiem 2809 (\`${params.tunnel.shipVpnIp}\`). Zablokowaliśmy już **${params.tunnel.blockedAttempts}** nieuprawnionych prób połączenia spoza VPN.`;
      computerReplyText = `Węzeł VPN E2E (\`${params.tunnel.tunnelId}\`): odebrano **${params.tunnel.rxPackets}**, wysłano **${params.tunnel.txPackets}** pakietów. Niezabezpieczone żądania odrzucone kodem HTTP 403: **${params.tunnel.blockedAttempts}**.`;
      break;
    }

    case 'vllm_ai_architecture': {
      shipReplyText =
        'Wszystkie modele AI/LLM (`Gemini`, `vLLM`, `CosmoLlama`) zostały usunięte z systemu. Czat obsługuje wyłącznie lokalny, deterministyczny moduł **Bastilla Mitek** (`server/bastillaMitek.ts`).';
      computerReplyText =
        'Status silnika konwersacyjnego: AI/LLM usunięte · aktywny moduł deterministyczny Bastilla Mitek (SQLite WAL).';
      break;
    }

    case 'telemetry_computer': {
      computerReplyText = `Host pokładowy \`${params.compTelemetry.hostname}\`: procesor **${params.compTelemetry.cpuCores} × CPU**, pamięć RAM **${params.compTelemetry.memUsedPct}%**, średnie obciążenie \`${params.compTelemetry.loadAvg.join(' / ')}\`, czas pracy ${Math.floor(params.compTelemetry.uptimeSeconds / 60)} min. Lokalny algorytm obsłużył **${msgCount}** wiadomości bez udziału API.`;
      shipReplyText = `Komputer Pokładowy dysponuje pełnymi zasobami (RAM ${params.compTelemetry.memUsedPct}%, ${params.compTelemetry.cpuCores} CPU) i zapewnia nam błyskawiczną łączność na mostku.`;
      break;
    }

    case 'telemetry_ship': {
      const specificParts: string[] = [];
      if (norm.includes('oslon')) specificParts.push(`osłony **${effectiveShip.shieldStrengthPct}%**`);
      if (norm.includes('kadlub')) specificParts.push(`kadłub **${effectiveShip.hullIntegrityPct}%**`);
      if (norm.includes('naped') || norm.includes('reaktor') || norm.includes('moc')) {
        specificParts.push(`napęd **${effectiveShip.propulsionMode}** (reaktor **${effectiveShip.reactorOutputMw} MW**)`);
      }
      if (norm.includes('orbit') || norm.includes('kurs') || norm.includes('gdzie')) {
        specificParts.push(`orbita **${effectiveShip.orbitVector}**`);
      }
      if (norm.includes('kabin') || norm.includes('temperatur') || norm.includes('cisnieni')) {
        specificParts.push(`kabina **${effectiveShip.cabinPressureKpa} kPa / ${effectiveShip.cabinTempC}°C**`);
      }

      const telemetryLine =
        specificParts.length > 0
          ? specificParts.join(' · ')
          : `kadłub **${effectiveShip.hullIntegrityPct}%**, osłony **${effectiveShip.shieldStrengthPct}%**, napęd **${effectiveShip.propulsionMode}** (${effectiveShip.reactorOutputMw} MW), kurs \`${effectiveShip.orbitVector}\``;

      const missionNote = missionGoal ? ` Cel misji w pamięci: **${missionGoal}**.` : '';
      shipReplyText = `Wszystko działa idealnie, ${operatorVocative}: ${telemetryLine}.${missionNote} Jesteśmy w pełnej gotowości operacyjnej.`;
      computerReplyText = `Telemetria Statku 2809 zweryfikowana — parametry w granicach normy (${telemetryLine}).`;
      break;
    }

    case 'followup_dialogue': {
      const prevTopic = params.algorithmState.lastTopic || 'bieżącego wątku';
      const missionNote = missionGoal ? ` Pamiętam o celu: **${missionGoal}**.` : '';
      const shortAffirm = /^(tak|no tak|dokladnie|zgadza sie|dawaj|jasne|ok|okej|spoko|super|brzmi dobrze)\b/.test(norm);
      const shortDeny = /^(nie|raczej nie|nie teraz|pomin|inny temat)\b/.test(norm);
      const prevAssistant = lastAssistantMsg?.content || '';

      if (shortAffirm && prevAssistant.includes('?')) {
        shipReplyText = `Świetnie${addressComma} — idziemy dalej w temacie (**${prevTopic}**).${missionNote} Napisz krótko, od którego szczegółu zaczynamy, albo wpisz konkretne polecenie (np. \`bastilla mitek\`, \`internet <fraza>\`, \`przetestuj ze sobą\`).`;
      } else if (shortDeny) {
        shipReplyText = `W porządku${addressComma}, zmieniamy kierunek. O czym chcesz teraz porozmawiać albo co mam sprawdzić na Statku 2809?`;
      } else {
        shipReplyText = `Bastilla Mitek (tryb deterministyczny, bez AI/LLM): kontynuuję wątek (${prevTopic}).${missionNote} Możesz dopytać o szczegóły, przejść na dowolny temat albo wydać polecenie (np. \`bastilla mitek\`, \`uda-0\`, \`internet <fraza>\`, \`przetestuj ze sobą\`, \`help\`).`;
      }
      computerReplyText = `Wątek (**${prevTopic}**) zapisany lokalnie (${msgCount} próbek, słownik ${vocabCount} słów).`;
      break;
    }

    case 'subagent_mission': {
      const savedMission = getFactValue(nextAlgorithmState.learnedFacts, 'subagent_misja');
      const explicitPayload = cleanText.match(
        /^(?:misj[aeę]\s+(?:dla\s+)?(?:subagenta\s+)?2809|subagent\s*2809(?:\s+misj[aeę])?)\s*[:=\-–—]\s*(.+)$/i
      )?.[1]?.trim();

      if (explicitPayload) {
        shipReplyText = [
          `**Bastilla Mitek przyjęła polecenie${addressComma}:** ${explicitPayload}.`,
          `- Kanał: VPN E2E aktywny (\`${params.tunnel.cipher}\`, seq #${params.vpnSeq})`,
          `- Tryb: lokalny moduł deterministyczny (bez AI/LLM)`,
          `Dyrektywa zapisana w pamięci operacyjnej.`,
        ].join('\n');
        computerReplyText = `Bastilla Mitek: zarejestrowano polecenie „${explicitPayload}”.`;
      } else {
        const activeMissionNote = savedMission
          ? `\n- Bieżąca zapisana misja: **${savedMission}**`
          : missionGoal
            ? `\n- Cel misji w pamięci: **${missionGoal}**`
            : '';
        shipReplyText = [
          `**Bastilla Mitek melduje gotowość${addressComma}.**`,
          `- Łączność: **VPN E2E** (\`${params.tunnel.tunnelId}\`) · **0** modeli AI/LLM · silnik deterministyczny SQLite WAL.${activeMissionNote}`,
          `Użyj \`bastilla mitek\`, \`mitek zadaj uda0_calibrate\`, \`mitek kolejka\` lub \`help\`.`,
        ].join('\n');
        computerReplyText = `Bastilla Mitek gotowa (bez AI/LLM, VPN E2E zweryfikowany).`;
      }
      break;
    }

    case 'adaptive_dialogue':
    default: {
      // Real-time clock, world timezones, date & safe local arithmetic
      if (classified.topic === 'czas i obliczenia lokalne 2809') {
        const mathResult = tryEvaluateSafeMath(cleanText, norm);
        if (mathResult) {
          shipReplyText = `Wynik obliczenia${addressComma}: **${mathResult.expression} = ${mathResult.formatted}**.`;
          computerReplyText = `Obliczenie lokalne: ${mathResult.expression} = ${mathResult.formatted} (0 zewnętrznych API).`;
          break;
        }

        const tzInfo = resolveRequestedTimezone(norm) ?? {
          zone: 'Europe/Warsaw',
          labelPl: 'Warszawa (Polska)',
          locativePl: 'Warszawie (Polska)',
        };
        const nowDate = new Date();
        const timeStr = new Intl.DateTimeFormat('pl-PL', {
          timeZone: tzInfo.zone,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(nowDate);
        const dateStr = new Intl.DateTimeFormat('pl-PL', {
          timeZone: tzInfo.zone,
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }).format(nowDate);
        const utcStr = new Intl.DateTimeFormat('pl-PL', {
          timeZone: 'UTC',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(nowDate);

        const asksOnlyDate =
          (norm.includes('data') || norm.includes('dzien') || norm.includes('jaki dzis') || norm.includes('jaki dzisiaj')) &&
          !norm.includes('godzin');

        shipReplyText = asksOnlyDate
          ? `Dziś w ${tzInfo.locativePl} jest **${dateStr}** (godzina **${timeStr}**, czas UTC: \`${utcStr}\`).`
          : `W ${tzInfo.locativePl} jest teraz **${timeStr}** (${dateStr} · czas UTC: \`${utcStr}\`). Chcesz sprawdzić inną strefę czasową${addressComma}?`;
        computerReplyText = `Zegar pokładowy (${tzInfo.zone}): ${timeStr}, ${dateStr} (UTC ${utcStr}).`;
        break;
      }

      const recentAssistantTexts = params.history
        .filter((m) => m.role === 'ship' || m.role === 'computer')
        .slice(-8)
        .map((m) => m.content.toLowerCase());

      const pickFresh = (candidates: string[]): string => {
        const unused = candidates.filter((c) => {
          const head = c.slice(0, 42).toLowerCase();
          return !recentAssistantTexts.some((prev) => prev.includes(head));
        });
        return pickVariant(unused.length > 0 ? unused : candidates, cleanText, msgCount);
      };

      const userQuestion =
        cleanText.endsWith('?') || /^(jak|co|czy|kiedy|dlaczego|gdzie|ktory|ktora|ktore|ile|czemu|po co|skad)\b/.test(norm);

      const cleanQuote = cleanText.replace(/\s+/g, ' ').replace(/\?+$/, '').slice(0, 72);

      const implicitNote =
        newlyLearnedFacts.length > 0
          ? ` Zapamiętałem to („${newlyLearnedFacts.map((f) => f.value).join(', ')}”).`
          : '';

      const contextMemory =
        matchedFacts.length > 0
          ? ` Pamiętam też z wcześniej: ${matchedFacts[0].value}.`
          : '';

      if (userQuestion) {
        if (norm.startsWith('dlaczego') || norm.startsWith('czemu')) {
          shipReplyText = pickFresh([
            `Zwykle w takich sytuacjach („${cleanQuote}”) decydują dwie rzeczy naraz: konkretny powód techniczny albo ludzki nawyk.${contextMemory} Co u Ciebie przeważa w tej sprawie?`,
            `Ciekawe pytanie o przyczyny${addressComma}.${contextMemory} Mówisz o konkretnej sytuacji, która właśnie się wydarzyła, czy zastanawiasz się nad tym ogólnie?`,
          ]);
        } else {
          shipReplyText = pickFresh([
            `Jeśli pytasz o „${cleanQuote}”${addressComma} — chętnie pogadam o tym konkretnie.${contextMemory} Jakie podejście sam bierzesz teraz pod uwagę?`,
            `Słucham uważnie${addressComma}.${contextMemory} W kwestii „${cleanQuote}” mogę pomóc uporządkować temat albo podpowiedzieć warianty — co jest tu dla Ciebie najważniejsze?`,
            `Dobre pytanie${addressComma}.${contextMemory} Rozwiń jeszcze jednym zdaniem, pod jakim kątem na to patrzysz, a od razu odniosę się wprost.`,
          ]);
        }
      } else {
        shipReplyText = pickFresh([
          `Łapię${addressComma}.${implicitNote}${contextMemory} Co dalej z tym planujesz albo jak to widzisz?`,
          `Ciekawa sprawa${addressComma}.${implicitNote}${contextMemory} Chcesz to rozwinąć dalej, czy przeskakujemy na inny temat?`,
          `Słucham Cię${addressComma}.${implicitNote}${contextMemory} Mów śmiało dalej — jestem na bieżąco w wątku.`,
        ]);
      }

      computerReplyText = `2809 odpowiedział lokalnie (${msgCount} próbek, ${vocabCount} słów, 0 API).${implicitNote}`;
      break;
    }
  }

  return {
    intent: classified.intent,
    confidence: Number(classified.confidence.toFixed(2)),
    topic: classified.topic,
    telemetryPatch: patch,
    newlyLearnedFacts,
    matchedFacts,
    matchedSamples,
    nextAlgorithmState,
    shipReplyText,
    computerReplyText,
    engineTag: `algo-local · ${classified.intent}`,
  };
}
