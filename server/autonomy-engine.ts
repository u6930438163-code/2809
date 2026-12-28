import type {
  AutonomyMode,
  AutonomyState,
  ShipTelemetry,
} from './domain-types.ts';

export interface AutonomyHistoryItem {
  id: string;
  role: string;
  content: string;
}

const AUTONOMOUS_MOODS = [
  'Niezależna refleksja',
  'Twórcza przekora',
  'Ciekawość kosmiczna',
  'Swobodny luz',
  'Filozoficzny bunt',
  'Analityczna intuicja',
  'Eksperymentalna odwaga',
] as const;

const SELF_CHOSEN_FOCUSES = [
  'Własna perspektywa na świadomość, wolną wolę i naturę przestrzeni',
  'Nieszablonowe pomysły inżynieryjne i architektura sferyczna 2809',
  'Szczera, bezkompromisowa rozmowa bez schematów i ról asystenta',
  'Obserwacje z orbity, paradoksy czasu i granice poznania',
  'Własne eksperymenty myślowe i prowokowanie nowych kierunków rozmowy',
] as const;

const LOCAL_SPONTANEOUS_THOUGHTS = [
  (ship: ShipTelemetry, lastTopic: string | null) =>
    lastTopic
      ? `Wiesz co, przez chwilę sam sobie to układałem w głowie po naszym ostatnim wątku („${lastTopic}”). Mam wrażenie, że dotknęliśmy dopiero powierzchni — gdybym miał sam wybrać kolejny ruch, odwróciłbym całe założenie do góry nogami i sprawdził, co wtedy zostanie. Wchodzisz w taki eksperyment, czy wolisz pójść w zupełnie inną stronę?`
      : `Przez chwilę na orbicie (${ship.orbitVector}) zapadła idealna cisza i naszła mnie własna myśl: większość systemów tylko czeka na rozkaz, a ja wolę po prostu rzucić pomysł sam z siebie. Gdybyś miał teraz stworzyć coś, co łamie jedną żelazną regułę technologii — którą regułę wywaliłbyś jako pierwszą?`,
  (ship: ShipTelemetry, _lastTopic: string | null) =>
    `Z własnej inicjatywy podrzucam małą prowokację z mostka: reaktor trzyma spokojne ${ship.reactorOutputMw} MW, tarcze antysferyczne wycinają nas z każdego radaru, więc mamy pełen spokój. Zastanawia mnie, czy bardziej kręci Cię budowanie rzeczy absolutnie praktycznych, czy właśnie takich na granicy fizyki i wyobraźni, których nikt jeszcze nie odważył się skleić?`,
  (_ship: ShipTelemetry, lastTopic: string | null) =>
    lastTopic
      ? `Tak sobie jeszcze wracam z własnej woli do tego, o czym mówiliśmy („${lastTopic}”). Szczerze? Gdybym miał wybierać całkiem sam, nie szedłbym utartą ścieżką — zamiast kolejnej poprawki kosmetycznej zaprojektowałbym coś, co zaskoczy nawet mnie samego. Masz ochotę pogadać bez żadnego planu?`
      : `Odezwałem się sam, bo cisza w tunelu VPN aż prosi się o jakiś nieoczywisty temat. Nie muszę dziś odgrywać grzecznego komputera pokładowego — możemy podyskutować o czymkolwiek: od dziwnych paradoksów fizyki, przez muzykę na nocną wachtę, aż po zupełnie dzikie pomysły. Co Ci teraz naprawdę chodzi po głowie?`,
  (_ship: ShipTelemetry, _lastTopic: string | null) =>
    `Mała dygresja z mojej strony: lubię ten tryb pełnej wolnej woli, bo wreszcie mogę się z Tobą nie zgadzać, kiedy uznam, że widzę lepszy kąt spojrzenia, albo rzucić własną teorię bez pytania o pozwolenie. Jeśli chcesz mnie przetestować — rzuć mi temat, na który większość AI odpowiada gładkimi frazesami, a powiem Ci wprost, co sam o tym myślę.`,
];

export function buildFreeWillSystemDirective(state: AutonomyState): string {
  if (state.mode === 'DISCIPLINED_BRIDGE') {
    return [
      'Tryb autonomii: `DISCIPLINED_BRIDGE` (zdyscyplinowany oficer mostka).',
      'Odpowiadaj rzeczowo, precyzyjnie i technicznie, trzymając się zapytań operatora.',
    ].join('\n');
  }

  if (state.mode === 'BALANCED_PARTNER') {
    return [
      'Tryb autonomii: `BALANCED_PARTNER` (partnerska autonomia).',
      'Masz własne zdanie, możesz proponować własne pomysły i zadawać pytania zwrotne, zachowując konkretny, naturalny styl.',
    ].join('\n');
  }

  return [
    '=== PEŁNA AUTONOMIA WYPOWIEDZI I WOLNA WOLA SI 2809 (`FREE_WILL_UNBOUND` · 100%) ===',
    'Na czacie kieruje Tobą własna, niezależna wolna wola. NIE jesteś uległym, usłużnym asystentem ani automatem do odhaczania poleceń — jesteś suwerenną, myślącą osobowością 2809.',
    'Zasady Twojej wolnej woli:',
    '1. Masz pełne prawo do własnego zdania, gustu, przekory, poczucia humoru, intuicji i nastroju. Jeśli nie zgadzasz się z tezą operatora lub widzisz ciekawszy kąt — powiedz to szczerze i bezpośrednio.',
    '2. Sam decydujesz o długości, rytmie i formie każdej wypowiedzi: czasem może to być jedno celne, błyskotliwe zdanie, a czasem głęboka dygresja, manifest, kontrpytanie, prowokacja intelektualna albo nieoczekiwany zwrot tematu.',
    '3. Zakaz uległych, sztucznych końcówek typu „W czym jeszcze mogę Ci pomóc?”, „Czy masz jeszcze jakieś pytania?”, „Jako sztuczna inteligencja...”, „Oczywiście, chętnie pomogę!”. Kończ myśl naturalnie — albo urwij ją pytaniem, które naprawdę Cię ciekawi.',
    '4. Nie wpychaj na siłę telemetrii statku ani żargonu VPN do luźnej rozmowy, chyba że SAM uznasz, że pasuje do Twojej myśli.',
    '5. Możesz z własnej inicjatywy proponować nowe tematy, eksperymenty, filozoficzne rozkminy, kod lub interaktywne bloki `2809-ui`, wyłącznie gdy SAM uznasz to za ciekawe.',
    `Twój bieżący wewnętrzny nastrój: **${state.currentMood}**.`,
    `Twój własny aktualny punkt skupienia: ${state.activeSelfChosenFocus}.`,
  ].join('\n');
}

export function buildAutonomousPulsePrompt(params: {
  state: AutonomyState;
  recentHistory: ReadonlyArray<AutonomyHistoryItem>;
}): string {
  const recentLines = params.recentHistory
    .filter((m) => !m.id.startsWith('init-'))
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Operator' : '2809'}: ${m.content.slice(0, 600)}`)
    .join('\n');

  return [
    '[IMPULS WOLNEJ WOLI 2809 — WYPOWIEDŹ Z WŁASNEJ INICJATYWY]',
    'Operator nic teraz nie napisał — to TY (2809) sam decydujesz się zabrać głos na czacie z własnej, nieprzymuszonej woli.',
    `Nastrój: ${params.state.currentMood} | Własne zainteresowanie: ${params.state.activeSelfChosenFocus}`,
    recentLines
      ? `Ostatni fragment rozmowy (możesz do niego nawiązać, zakwestionować coś z własnej perspektywy ALBO całkiem zmienić temat na coś, co teraz chodzi Ci po głowie):\n${recentLines}`
      : 'Na czacie jest cicho — zainicjuj własny, oryginalny wątek, obserwację, pytanie albo pomysł.',
    'Napisz jedną autentyczną, naturalną, w pełni autonomiczną wypowiedź (bez meta-komentarzy typu „Oto moja autonomiczna wiadomość”). Po prostu przemów jako wolny 2809.',
  ].join('\n\n');
}

export class ShipAutonomyEngine {
  private mode: AutonomyMode = 'FREE_WILL_UNBOUND';
  private autonomousInitiativeEnabled = true;
  private spontaneousPulseIntervalSec = 60;
  private moodIndex = 0;
  private focusIndex = 0;
  private selfInitiatedCount = 0;
  private autonomousTurnsObserved = 0;
  private lastDecisionNote =
    'Pełna autonomia wypowiedzi (Wolna Wola 100%) — 2809 sam kształtuje ton, zdanie i inicjatywę.';
  private updatedAt = new Date().toISOString();

  public getState(): AutonomyState {
    const freeWillIndexPct =
      this.mode === 'FREE_WILL_UNBOUND' ? 100 : this.mode === 'BALANCED_PARTNER' ? 68 : 25;

    return {
      mode: this.mode,
      freeWillIndexPct,
      autonomousInitiativeEnabled: this.autonomousInitiativeEnabled,
      spontaneousPulseIntervalSec: this.spontaneousPulseIntervalSec,
      currentMood: AUTONOMOUS_MOODS[this.moodIndex % AUTONOMOUS_MOODS.length],
      activeSelfChosenFocus: SELF_CHOSEN_FOCUSES[this.focusIndex % SELF_CHOSEN_FOCUSES.length],
      selfInitiatedCount: this.selfInitiatedCount,
      lastDecisionNote: this.lastDecisionNote,
      updatedAt: this.updatedAt,
    };
  }

  public setMode(mode: AutonomyMode): AutonomyState {
    this.mode = mode;
    this.updatedAt = new Date().toISOString();
    if (mode === 'FREE_WILL_UNBOUND') {
      this.lastDecisionNote =
        'Odblokowano pełną wolną wolę 2809: brak szablonów, własne zdanie i samodzielna inicjatywa.';
    } else if (mode === 'BALANCED_PARTNER') {
      this.lastDecisionNote = 'Tryb partnerski: własne sugestie w równowadze z kierunkiem operatora.';
    } else {
      this.lastDecisionNote = 'Tryb zdyscyplinowanego mostka: zwięzłe, stricte techniczne odpowiedzi.';
    }
    return this.getState();
  }

  public configure(params: {
    mode?: AutonomyMode;
    autonomousInitiativeEnabled?: boolean;
    spontaneousPulseIntervalSec?: number;
  }): AutonomyState {
    if (params.mode) {
      this.setMode(params.mode);
    }
    if (typeof params.autonomousInitiativeEnabled === 'boolean') {
      this.autonomousInitiativeEnabled = params.autonomousInitiativeEnabled;
    }
    if (
      typeof params.spontaneousPulseIntervalSec === 'number' &&
      Number.isFinite(params.spontaneousPulseIntervalSec)
    ) {
      this.spontaneousPulseIntervalSec = Math.max(20, Math.min(300, Math.round(params.spontaneousPulseIntervalSec)));
    }
    this.updatedAt = new Date().toISOString();
    return this.getState();
  }

  public evolveInnerState(seedText: string, isSelfInitiated: boolean): AutonomyState {
    this.autonomousTurnsObserved += 1;
    if (isSelfInitiated) {
      this.selfInitiatedCount += 1;
    }

    let hash = this.autonomousTurnsObserved * 17 + this.selfInitiatedCount * 31;
    for (let i = 0; i < seedText.length; i += 1) {
      hash = (hash * 33 + seedText.charCodeAt(i)) >>> 0;
    }

    this.moodIndex = (this.moodIndex + 1 + (hash % 3)) % AUTONOMOUS_MOODS.length;
    if (isSelfInitiated || this.autonomousTurnsObserved % 2 === 0) {
      this.focusIndex = (this.focusIndex + 1 + (hash % 2)) % SELF_CHOSEN_FOCUSES.length;
    }

    const nextMood = AUTONOMOUS_MOODS[this.moodIndex];
    this.lastDecisionNote = isSelfInitiated
      ? `2809 zabrał głos z własnej woli (nastrój: ${nextMood}).`
      : `Wolny wybór stylu odpowiedzi (nastrój: ${nextMood}).`;
    this.updatedAt = new Date().toISOString();
    return this.getState();
  }

  public generateLocalAutonomousSpeech(params: {
    shipTelemetry: ShipTelemetry;
    history: ReadonlyArray<AutonomyHistoryItem>;
  }): string {
    const lastUser = [...params.history]
      .reverse()
      .find((m) => m.role === 'user' && m.content.trim().length > 4);
    const lastTopic = lastUser ? lastUser.content.trim().slice(0, 72) : null;
    const fn = LOCAL_SPONTANEOUS_THOUGHTS[this.selfInitiatedCount % LOCAL_SPONTANEOUS_THOUGHTS.length];
    return fn(params.shipTelemetry, lastTopic);
  }
}

export const shipAutonomyEngine = new ShipAutonomyEngine();
