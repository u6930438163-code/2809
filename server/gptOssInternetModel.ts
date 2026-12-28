import { shipAutonomyEngine } from './autonomy-engine.ts';
import { shipBastillaKnowledgeDb, type BastillaKnowledgeDatabase } from './bastillaKnowledgeDb.ts';
import { shipBastillaWebEngine, type BastillaWebEngine } from './bastillaWebEngine.ts';
import { formatOperatorVocative, normalizePolishText } from './communicationAlgorithm.ts';
import { DEFAULT_ABLITERATED_HF_REPO } from './gptOssMissionControl.ts';
import type { BastillaWebSource, ShipMessage } from './types.ts';

export const GPT_OSS_INTERNET_MODEL_ID = 'gpt-oss-20b-abliterated-internet-core' as const;
export const GPT_OSS_INTERNET_MODEL_LABEL = 'GPT-OSS 20B Abliterated · Internet Core' as const;

export type InternetDialogueTone =
  | 'direct_uncensored'
  | 'comparison'
  | 'followup'
  | 'technical'
  | 'conversational'
  | 'personal_casual'
  | 'creative'
  | 'opinion_advice';

export type ConversationCategory =
  | 'personal_casual'
  | 'creative_brainstorm'
  | 'opinion_advice'
  | 'knowledge'
  | 'open_discussion';

export type PersonalCasualSubtype =
  | 'tough_day_stress'
  | 'boredom_chill'
  | 'positive_win'
  | 'about_interests'
  | 'reaction_continue';

export type CreativeSubtype = 'story' | 'poem' | 'joke' | 'brainstorm';

export type OpinionSubtype =
  | 'local_ai_vs_cloud'
  | 'tech_languages_stack'
  | 'future_ai_society'
  | 'decision_project_life'
  | 'general_opinion';

export interface ExtractedInternetQuery {
  mode: 'single' | 'compare' | 'followup' | 'open_discussion';
  category: ConversationCategory;
  subtype?: PersonalCasualSubtype | CreativeSubtype | OpinionSubtype;
  primaryQuery: string;
  secondaryQuery?: string;
  isFollowUp: boolean;
  tone: InternetDialogueTone;
  explicitUncensored: boolean;
  needsLiveInternet: boolean;
}

export interface InternetArticleEvidence {
  title: string;
  lang: 'pl' | 'en' | 'ddg' | 'cache';
  summary: string;
  extendedText?: string;
  url: string;
  provider: string;
  relatedTopics: string[];
}

export interface InternetKnowledgeBundle {
  query: string;
  secondaryQuery?: string;
  fromCache: boolean;
  latencyMs: number;
  articles: InternetArticleEvidence[];
  secondaryArticles: InternetArticleEvidence[];
  sources: BastillaWebSource[];
}

export interface InternetCommunicationResult {
  handled: boolean;
  reply: string;
  topic: string;
  category: ConversationCategory;
  usedLiveInternet: boolean;
  fromCache: boolean;
  sources: BastillaWebSource[];
  tone: InternetDialogueTone;
  latencyMs: number;
  engineLabel: string;
  ragContextBlock: string;
}

export interface InternetCommunicationTelemetry {
  modelId: string;
  modelLabel: string;
  profile: 'ABLITERATED_UNCENSORED_UNLOCKED';
  hfWeightsRepo: string;
  servedVllmModelId: string;
  providers: string[];
  totalTurns: number;
  conversationalTurns: number;
  liveInternetTurns: number;
  cacheHits: number;
  followUpResolutions: number;
  comparisonsHandled: number;
  lastTopic: string | null;
  lastLatencyMs: number | null;
  lastSources: BastillaWebSource[];
  updatedAt: string;
}

export interface InternetModelFetchOptions {
  fetchImpl?: typeof fetch;
  skipDnsForTests?: boolean;
  db?: BastillaKnowledgeDatabase;
  webEngine?: BastillaWebEngine;
}

const FOLLOWUP_PATTERNS = [
  /^(?:a\s+)?(?:powiedz|opowiedz|napisz)\s+(?:mi\s+)?(?:cos\s+)?wiecej(?:\s+o\s+tym)?[.?!]*$/i,
  /^(?:rozwin|kontynuuj|ciagnij|daj\s+wiecej|wiecej\s+szczegol\w*|dokladniej|glebiej)(?:\s+(?:ten\s+temat|to|watek|historie|opowiesc))?[.?!]*$/i,
  /^(?:a\s+)?(?:jak\s+to\s+dziala|dlaczego\s+tak\s+(?:jest|sie\s+dzieje)|skad\s+to\s+sie\s+bierze|co\s+jeszcze\s+(?:o\s+tym|wiesz))(?:\s+dokladniej)?[.?!]*$/i,
  /^(?:i\s+co\s+dalej|a\s+co\s+dalej|co\s+bylo\s+dalej|a\s+co\s+na\s+ten\s+temat|mozesz\s+to\s+rozwinac|wyjasnij\s+(?:to\s+)?dokladniej)[.?!]*$/i,
];

const UNCENSORED_MARKERS_RE =
  /\b(?:bez\s+cenzur\w*|uncensored|abliterat\w*|odblokowan\w*|szczerze|bez\s+owijania|prosto\s+z\s+mostu|niecenzurowan\w*|woln\w*\s+wol\w*|bez\s+filtrow|bez\s+ograniczen)\b/i;

const TECHNICAL_MARKERS_RE =
  /\b(?:vllm|gpt[\s\-]?oss|llm|ai|si|algorytm\w*|kod\w*|linux|debian|python|typescript|rust|docker|gpu|vram|h200|raptor|spacex|kwantow\w*|fizyk\w*|rakiet\w*|neuronow\w*|transformer\w*|kryptografi\w*|vpn|szyfrowani\w*|baz\w*\s+danych|sqlite|api|http|siec\w*|serwer\w*|procesor\w*|abliteracj\w*|kwantyzacj\w*|fp8|awq|lora)\b/i;

const EXPLICIT_ENCYCLOPEDIC_RE =
  /\b(?:co\s+to\s+(?:jest|sa)|czym\s+(?:jest|sa)|kim\s+(?:jest|byl|byla|byli|sa)|jak\s+(?:dziala|dzialaja|powstaje|powstaja)|kiedy\s+(?:powstal|powstala|zyje|zyl)|gdzie\s+lezy|ile\s+(?:wynosi|ma\s+lat|kilometrow)|definicj\w*|wyjasnij\s+(?:mi\s+)?(?:czym|co\s+to|jak\s+dziala))\b/i;

const FILLER_PREFIXES: RegExp[] = [
  /^(?:hej|cze[sś][cć]|siema|witaj|bastilla|mitek|subagent|gpt[\s\-]?oss(?:\s*20b)?)[,!:;\s]+/i,
  /^(?:powiedz\s+mi|opowiedz\s+mi|opowiedz|wyja[sś]nij\s+mi|wyja[sś]nij|wyt[lł]umacz\s+mi|wyt[lł]umacz|napisz\s+mi|napisz|przedstaw\s+mi|sprawd[zź]\s+mi|sprawd[zź]|wyszukaj)\s+/i,
  /^(?:prosz[eę]|prosi[lł]bym|m[oó]g[lł]by[sś]|mo[zż]esz|czy\s+mo[zż]esz|czy\s+wiesz|chcia[lł]bym\s+wiedzie[cć])\s+/i,
  /^(?:i\s+|oraz\s+|a\s+|ale\s+)?(?:bez\s+cenzury|bez\s+owijania|szczerze|prosto\s+z\s+mostu|po\s+ludzku|prostym\s+j[eę]zykiem|kr[oó]tko|dok[lł]adnie|otwarcie|swobodnie|odblokowan[yae]|abliterated|uncensored)[,:\s]+/i,
  /^(?:i\s+|oraz\s+|a\s+|[,:\s]+)+/i,
  /^(?:co\s+to\s+(?:jest|s[aą])|czym\s+(?:jest|s[aą])|kim\s+(?:jest|by[lł]|by[lł]a|byli|s[aą])|jak\s+(?:dzia[lł]a|dzia[lł]aj[aą]|powstaje|powstaj[aą]|wygl[aą]da|wygl[aą]daj[aą])|co\s+(?:wiesz|s[aą]dzisz|my[sś]lisz|nowego)\s+(?:o|na\s+temat|w\s+sprawie)|pogadajmy\s+(?:o|na\s+temat)|porozmawiajmy\s+(?:o|na\s+temat)|sk[aą]d\s+si[eę]\s+(?:bierze|bior[aą])|dlaczego\s+(?:istnieje|istniej[aą])?)\s+/i,
  /^(?:o\s+tym\s+|o\s+|na\s+temat\s+)/i,
];

const FILLER_SUFFIXES: RegExp[] = [
  /\s+(?:bez\s+cenzury|po\s+ludzku|prostym\s+j[eę]zykiem|szczerze|prosz[eę]|kr[oó]tko|na\s+bazie\s+internetu|z\s+internetu|w\s+internecie|dla\s+mnie)$/i,
];

const SEARCH_STOPWORDS = new Set([
  'i', 'w', 'na', 'z', 'ze', 'do', 'o', 'u', 'a', 'od', 'po', 'dla', 'sie', 'to', 'jest', 'sa',
  'czy', 'jak', 'co', 'czym', 'kim', 'ten', 'ta', 'te', 'we', 'za', 'przy', 'przez', 'oraz',
  'albo', 'lub', 'ale', 'bo', 'juz', 'tez', 'mi', 'mnie', 'ty', 'my', 'bez', 'cenzury', 'ludzku',
  'powiedz', 'opowiedz', 'wyjasnij', 'wytlumacz', 'szczerze', 'prosze', 'temat', 'wiecej',
  'abliterated', 'uncensored', 'odblokowany', 'swobodnie', 'sadzisz', 'myslisz', 'warto',
]);

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function pickNonRepeatingVariant(
  variants: string[],
  previousMessages?: ShipMessage[],
  seedText = ''
): string {
  if (variants.length === 0) return '';
  if (variants.length === 1) return variants[0];

  const recentAssistantTexts = (previousMessages ?? [])
    .filter((m) => m.role !== 'user' && m.role !== 'system')
    .slice(-8)
    .map((m) => normalizePolishText(m.content));

  const unseen = variants.filter((candidate) => {
    const fingerprint = normalizePolishText(candidate).slice(0, 56);
    return !recentAssistantTexts.some((prev) => prev.includes(fingerprint));
  });

  const pool = unseen.length > 0 ? unseen : variants;
  const idx = (hashSeed(seedText) + recentAssistantTexts.length) % pool.length;
  return pool[idx];
}

function extractRecentDialogueThread(previousMessages?: ShipMessage[]): {
  lastAssistantPreview: string | null;
  lastUserPreview: string | null;
  recentTheme: 'story' | 'ai' | 'mood' | 'coding' | 'space' | 'general';
} {
  const history = previousMessages ?? [];
  const lastAssistant = [...history].reverse().find((m) => m.role !== 'user' && m.role !== 'system');
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  const combined = normalizePolishText(
    `${lastUser?.content ?? ''} ${(lastAssistant?.content ?? '').slice(0, 400)}`
  );

  let recentTheme: 'story' | 'ai' | 'mood' | 'coding' | 'space' | 'general' = 'general';
  if (/\b(?:histori|opowiesc|rozdzial|orbita|kapitan|sygnal|statek\s+2809.*cisza)\b/.test(combined)) {
    recentTheme = 'story';
  } else if (/\b(?:gpt[\s\-]?oss|vllm|lokaln\w*\s+model|chmur|abliterat|uncensored|ai)\b/.test(combined)) {
    recentTheme = 'ai';
  } else if (/\b(?:ciezki\s+dzien|zmeczon|stres|odpocz|nastroj|nudzi|gorszy\s+dzien)\b/.test(combined)) {
    recentTheme = 'mood';
  } else if (/\b(?:rust|python|typescript|programow|kod|aplikacj|projekt|backend|frontend)\b/.test(combined)) {
    recentTheme = 'coding';
  } else if (/\b(?:czarn\w*\s+dziur|kwantow|spacex|raptor|mars|galaktyk|kosmos)\b/.test(combined)) {
    recentTheme = 'space';
  }

  return {
    lastAssistantPreview: lastAssistant ? lastAssistant.content.slice(0, 180) : null,
    lastUserPreview: lastUser ? lastUser.content.slice(0, 140) : null,
    recentTheme,
  };
}

function extractFallbackKeywords(query: string): string {
  const words = query
    .replace(/[^\p{L}\p{N}\-+#]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !SEARCH_STOPWORDS.has(normalizePolishText(w)));
  return words.slice(0, 4).join(' ');
}

function scoreArticleRelevance(query: string, article: InternetArticleEvidence): number {
  const qTokens = normalizePolishText(query)
    .replace(/[^a-z0-9\-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !SEARCH_STOPWORDS.has(t));
  if (qTokens.length === 0) return article.lang === 'pl' ? 2 : 1;

  const titleNorm = normalizePolishText(article.title);
  const bodyNorm = normalizePolishText(article.summary.slice(0, 500));
  let score = 0;

  for (const tok of qTokens) {
    const stem = tok.length > 5 ? tok.slice(0, -2) : tok;
    const isCodeOrNumber = /\d/.test(tok) || /^[a-z]+-\d+$/i.test(tok);
    if (titleNorm.includes(tok)) {
      score += isCodeOrNumber ? 12 : 6;
    } else if (stem.length >= 3 && titleNorm.includes(stem)) {
      score += 4;
    } else if (bodyNorm.includes(tok)) {
      score += isCodeOrNumber ? 6 : 2;
    } else if (stem.length >= 3 && bodyNorm.includes(stem)) {
      score += 1;
    } else if (isCodeOrNumber) {
      score -= 6;
    }
  }

  if (article.lang === 'pl' && score > 0) score += 2.5;
  if (article.lang === 'ddg' && score > 0) score += 1;
  return score;
}

function buildEnglishQueryVariant(query: string): string {
  const cleaned = query
    .replace(
      /\b(?:silnik(?:i|a|u)?|rakiet[aey]|model(?:u|e)?|j[eę]zyk(?:a|u)?|system(?:u|y)?|program(?:u|y)?|algorytm(?:u|y)?|firm[aey]|procesor(?:a|y)?|kart[aey]\s+graficzn[aey])\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : query;
}

function cleanSearchPhrase(raw: string): string {
  let phrase = raw.trim().replace(/[?!.,;:]+$/g, '').replace(/\s+/g, ' ');
  for (let pass = 0; pass < 6; pass += 1) {
    const before = phrase;
    for (const re of FILLER_PREFIXES) {
      phrase = phrase.replace(re, '').trim();
    }
    for (const re of FILLER_SUFFIXES) {
      phrase = phrase.replace(re, '').trim();
    }
    phrase = phrase.replace(/^[,:\-–—\s]+|[?!.,;:]+$/g, '').trim();
    if (phrase === before) break;
  }
  return phrase.slice(0, 140).trim();
}

export function detectConversationCategory(
  rawText: string,
  norm: string
): {
  category: ConversationCategory;
  subtype?: PersonalCasualSubtype | CreativeSubtype | OpinionSubtype;
  needsLiveInternet: boolean;
} {
  // 1. Creative & brainstorming prompts (never search Wikipedia for these!)
  if (
    /\b(?:wymysl|napisz|stworz|opowiedz)\b.*\b(?:histori\w*|opowiadan\w*|bajk\w*|opowiesc\w*|scenariusz\w*|sci[\s\-]?fi|mikroopowiadan\w*)\b/i.test(
      norm
    ) ||
    /\b(?:krotk\w*\s+histori\w*|opowiadan\w*|bajk\w*\s+o)\b/i.test(norm)
  ) {
    return { category: 'creative_brainstorm', subtype: 'story', needsLiveInternet: false };
  }

  if (/\b(?:wiersz\w*|rymowank\w*|fraszk\w*|haiku|poemat\w*)\b/i.test(norm)) {
    return { category: 'creative_brainstorm', subtype: 'poem', needsLiveInternet: false };
  }

  if (/\b(?:zart\w*|kawal\w*|dowcip\w*|rozsmiesz\w*|cos\s+smiesznego)\b/i.test(norm)) {
    return { category: 'creative_brainstorm', subtype: 'joke', needsLiveInternet: false };
  }

  if (
    /\b(?:zaproponuj|podaj|wymysl|daj)\b.*\b(?:pomysl\w*|nazw\w*|temat\w*|aplikacj\w*|projekt\w*|startup\w*)\b/i.test(
      norm
    ) ||
    /\b(?:pomysly\s+na|burz\w*\s+mozgow|jakis\s+pomysl\s+na)\b/i.test(norm)
  ) {
    return { category: 'creative_brainstorm', subtype: 'brainstorm', needsLiveInternet: false };
  }

  // 2. Explicit encyclopedic/factual lookup stays in knowledge unless paired with explicit opinion/debate trigger
  const hasExplicitOpinionCue =
    /\b(?:co\s+sadzisz|co\s+myslisz|jakie\s+masz\s+zdanie|twoim\s+zdaniem|czy\s+warto|co\s+wybrac|co\s+lepsze|doradz|pomoz\s+wybrac|co\s+bys\s+zrobil|jak\s+zaczac|ma\s+sens|pokonaj\w*|pokona\b|zastapi\w*|przyszlosc\s+(?:ai|si|pracy|programowania|ludzi|technologii|modeli))\b/i.test(
      norm
    );

  if (hasExplicitOpinionCue) {
    if (
      /\b(?:lokaln\w*\s+model\w*|gpt[\s\-]?oss|vllm|open[\s\-]?weights|open[\s\-]?source|chmur\w*|openai|claude|gemini|abliterat\w*|uncensored|cenzur\w*\s+w\s+ai)\b/i.test(
        norm
      )
    ) {
      return { category: 'opinion_advice', subtype: 'local_ai_vs_cloud', needsLiveInternet: false };
    }
    if (
      /\b(?:rust\w*|python\w*|typescript\w*|javascript\w*|c\+\+|go\b|golang|react\w*|linux\w*|programowani\w*|jezyk\w*\s+programowania|stack\w*)\b/i.test(
        norm
      )
    ) {
      return { category: 'opinion_advice', subtype: 'tech_languages_stack', needsLiveInternet: false };
    }
    if (/\b(?:przyszlosc|swiadomosc|praca|ludzkosc|robot\w*|ai\b|sztuczn\w*\s+inteligencj\w*)\b/i.test(norm)) {
      return { category: 'opinion_advice', subtype: 'future_ai_society', needsLiveInternet: false };
    }
    if (
      /\b(?:etat|freelance|startup|projekt|biznes|praca\s+zdaln\w*|nauk\w*|produktywn\w*|czas|decyzj\w*|wybor|zmienic\s+prace|zaczac)\b/i.test(
        norm
      )
    ) {
      return { category: 'opinion_advice', subtype: 'decision_project_life', needsLiveInternet: false };
    }
    // General opinion on an external topic can optionally pull a live fact for grounding
    const kw = extractFallbackKeywords(rawText);
    return {
      category: 'opinion_advice',
      subtype: 'general_opinion',
      needsLiveInternet: kw.length >= 3,
    };
  }

  if (EXPLICIT_ENCYCLOPEDIC_RE.test(norm)) {
    return { category: 'knowledge', needsLiveInternet: true };
  }

  // 3. Personal, casual, emotional, everyday human conversation (skip Wikipedia!)
  if (
    /\b(?:ciezki\s+dzien|kiepski\s+dzien|trudny\s+dzien|gorszy\s+dzien|mialem\s+(?:dzis|dzisiaj)?\s*(?:ciezki|dlugi|trudny|kiepski|szalony)\s+dzien|zmeczon\w*|padam\s+z\s+nog|stres\w*|wkurz\w*|zdenerwowan\w*|smutn\w*|mam\s+dola|nie\s+mam\s+sily|wygadac|przepracowan\w*)\b/i.test(
      norm
    )
  ) {
    return { category: 'personal_casual', subtype: 'tough_day_stress', needsLiveInternet: false };
  }

  if (
    /\b(?:nudzi\s+mi\s+sie|nuda|nie\s+wiem\s+co\s+robic|pogadajmy\s+(?:chwile|troche|sobie|luzno|bez\s+spiecia)|bez\s+spiecia|luzn\w*\s+rozmow\w*|jak\s+sie\s+czujesz|jak\s+nastroj|co\s+robisz|jestes\s+tam|pogadamy)\b/i.test(
      norm
    )
  ) {
    return { category: 'personal_casual', subtype: 'boredom_chill', needsLiveInternet: false };
  }

  if (
    /\b(?:dobry\s+dzien|super\s+dzien|swietny\s+dzien|udalo\s+mi\s+sie|swietuj\w*|dobry\s+humor|swietny\s+humor|cieszy\s+mnie|wygralem|wygralam|mam\s+energie)\b/i.test(
      norm
    )
  ) {
    return { category: 'personal_casual', subtype: 'positive_win', needsLiveInternet: false };
  }

  if (
    /^(?:dokladnie|dokladnie\s+tak|masz\s+racje|zgadzam\s+sie|brzmi\s+super|brzmi\s+dobrze|brzmi\s+niezle|ciekawe|serio|no\s+wlasnie|haha+|hehe+|dzieki|dziekuje|super|spoko|fajnie|racja|prawda|tez\s+tak\s+mysle|jasne|ok|okej|dobrze\s+mowisz|trafil\w*\s+w\s+punkt)(?:[,!\s].{0,45})?$/i.test(
      norm
    )
  ) {
    return { category: 'personal_casual', subtype: 'reaction_continue', needsLiveInternet: false };
  }

  if (
    /\b(?:lubie|uwielbiam|interesuje\s+sie|ostatnio\s+(?:gram|ogladam|slucham|czytam|koduje|pracuje|ucze\s+sie)|pracuje\s+nad|ucze\s+sie|buduje\s+sobie|mam\s+zajawke)\b/i.test(
      norm
    ) &&
    !rawText.trim().endsWith('?')
  ) {
    return { category: 'personal_casual', subtype: 'about_interests', needsLiveInternet: false };
  }

  return { category: 'knowledge', needsLiveInternet: true };
}

export function extractInternetTopic(
  rawText: string,
  lastTopic?: string | null
): ExtractedInternetQuery {
  const clean = rawText.trim();
  const norm = normalizePolishText(clean);
  const explicitUncensored = UNCENSORED_MARKERS_RE.test(norm);
  const isTech = TECHNICAL_MARKERS_RE.test(norm);

  // 1. Follow-up referring to previous conversation topic (works for BOTH knowledge and conversational threads!)
  const isFollowUpPhrase =
    Boolean(lastTopic && lastTopic.trim().length >= 2) &&
    FOLLOWUP_PATTERNS.some((re) => re.test(norm));
  if (isFollowUpPhrase && lastTopic) {
    const trimmedLast = lastTopic.trim();
    if (trimmedLast.startsWith('kreatywnie:')) {
      return {
        mode: 'followup',
        category: 'creative_brainstorm',
        subtype: 'story',
        primaryQuery: trimmedLast,
        isFollowUp: true,
        tone: explicitUncensored ? 'direct_uncensored' : 'creative',
        explicitUncensored,
        needsLiveInternet: false,
      };
    }
    if (trimmedLast.startsWith('opinia:')) {
      return {
        mode: 'followup',
        category: 'opinion_advice',
        subtype: (trimmedLast.replace('opinia:', '') as OpinionSubtype) || 'general_opinion',
        primaryQuery: trimmedLast,
        isFollowUp: true,
        tone: explicitUncensored ? 'direct_uncensored' : 'opinion_advice',
        explicitUncensored,
        needsLiveInternet: false,
      };
    }
    if (trimmedLast.startsWith('rozmowa:')) {
      return {
        mode: 'followup',
        category: 'personal_casual',
        subtype: 'reaction_continue',
        primaryQuery: trimmedLast,
        isFollowUp: true,
        tone: 'personal_casual',
        explicitUncensored,
        needsLiveInternet: false,
      };
    }

    return {
      mode: 'followup',
      category: 'knowledge',
      primaryQuery: trimmedLast,
      isFollowUp: true,
      tone: explicitUncensored ? 'direct_uncensored' : 'followup',
      explicitUncensored,
      needsLiveInternet: true,
    };
  }

  // 2. Comparison queries: "porównaj X i Y", "X vs Y", "różnica między X a Y", "co lepsze X czy Y"
  const compareMatch =
    clean.match(/(?:porównaj|porownaj)\s+(.+?)\s+(?:i|z|ze|oraz|kontra|vs\.?)\s+(.+?)[?!.]*$/i) ||
    clean.match(/(?:różnic[aę]|roznic[ae])\s+(?:między|miedzy)\s+(.+?)\s+(?:a|i)\s+(.+?)[?!.]*$/i) ||
    clean.match(/(?:co\s+(?:jest\s+)?lepsze|wolisz)[:\s]+(.+?)\s+(?:czy|vs\.?|kontra)\s+(.+?)[?!.]*$/i) ||
    clean.match(/^(.{2,60}?)\s+(?:vs\.?|kontra)\s+(.{2,60}?)[?!.]*$/i);

  if (compareMatch) {
    const qA = cleanSearchPhrase(compareMatch[1]);
    const qB = cleanSearchPhrase(compareMatch[2]);
    if (qA.length >= 2 && qB.length >= 2 && qA.toLowerCase() !== qB.toLowerCase()) {
      return {
        mode: 'compare',
        category: 'knowledge',
        primaryQuery: qA,
        secondaryQuery: qB,
        isFollowUp: false,
        tone: 'comparison',
        explicitUncensored,
        needsLiveInternet: true,
      };
    }
  }

  // 3. Extract core subject phrase
  const extracted = cleanSearchPhrase(clean);
  const query = extracted.length >= 2 ? extracted : clean.replace(/[?!.]+$/g, '').trim();

  // Check if it is purely an open meta-discussion about being uncensored/freeform with no external topic
  const strippedUncensored = cleanSearchPhrase(
    normalizePolishText(query).replace(
      /\b(?:rozmawiaj(?:my)?|pogadaj(?:my)?|porozmawiaj(?:my)?|swobodn\w*|rozmow\w*|bez\s+cenzur\w*|uncensored|abliterat\w*|odblokowan\w*|szczerze|ze\s+mna|prosto\s+z\s+mostu|i|oraz)\b/gi,
      ' '
    )
  );
  if (explicitUncensored && strippedUncensored.length < 3) {
    return {
      mode: 'open_discussion',
      category: 'open_discussion',
      primaryQuery: lastTopic?.trim() || 'swobodna rozmowa GPT-OSS 20B Abliterated',
      isFollowUp: false,
      tone: 'direct_uncensored',
      explicitUncensored: true,
      needsLiveInternet: false,
    };
  }

  // 4. Dual-Brain category detection (personal_casual / creative_brainstorm / opinion_advice / knowledge)
  const detected = detectConversationCategory(clean, norm);

  let tone: InternetDialogueTone;
  if (explicitUncensored) {
    tone = 'direct_uncensored';
  } else if (detected.category === 'personal_casual') {
    tone = 'personal_casual';
  } else if (detected.category === 'creative_brainstorm') {
    tone = 'creative';
  } else if (detected.category === 'opinion_advice') {
    tone = 'opinion_advice';
  } else if (isTech) {
    tone = 'technical';
  } else {
    tone = 'conversational';
  }

  return {
    mode: 'single',
    category: detected.category,
    subtype: detected.subtype,
    primaryQuery: query,
    isFollowUp: false,
    tone,
    explicitUncensored,
    needsLiveInternet: detected.needsLiveInternet,
  };
}

export function splitIntoCleanSentences(rawText: string): string[] {
  const cleaned = rawText
    .replace(/\[\d+\]/g, '')
    .replace(/\[potrzebny przypis\]/gi, '')
    .replace(/\[citation needed\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];

  const parts = cleaned
    .split(/(?<=[.!?])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ0-9„"'(])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

  return parts.length > 0 ? parts : [cleaned];
}

function shouldQueryEnglishToo(query: string): boolean {
  const norm = normalizePolishText(query);
  return (
    TECHNICAL_MARKERS_RE.test(norm) ||
    /\b(?:openai|spacex|nasa|tesla|nvidia|github|cloudflare|rust|react|node|kubernetes|docker|quantum|black\s+hole|mars|starship)\b/i.test(
      norm
    ) ||
    /^[a-z0-9\s\-.:/+]+$/i.test(query)
  );
}

function formatSourceLinks(sources: BastillaWebSource[]): string {
  const unique = sources.slice(0, 3);
  if (unique.length === 0) return '';
  const links = unique.map((s) => `[${s.title.replace(/[\[\]]/g, '')}](${s.url})`);
  return `Źródła (live HTTPS): ${links.join(' · ')}`;
}

function synthesizePersonalCasualReply(params: {
  rawText: string;
  subtype: PersonalCasualSubtype;
  addr: string;
  previousMessages?: ShipMessage[];
  lastTopic?: string | null;
}): string {
  const { rawText, subtype, addr, previousMessages, lastTopic } = params;
  const thread = extractRecentDialogueThread(previousMessages);

  if (subtype === 'tough_day_stress') {
    const variants = [
      `Rozumiem Cię w pełni${addr} — takie dni potrafią wyssać energię do zera, zanim człowiek w ogóle usiądzie wieczorem. Nie musimy teraz robić niczego produktywnego ani poważnego: chcesz zrzucić z siebie, co najbardziej Cię dziś zmęczyło, czy wolisz na chwilę zmienić temat i pogadać o czymś zupełnie lekkim (kosmos, sci-fi, absurdalne pomysły albo zwykły chill)?`,
      `Bywają dni, po których jedyne, czego się chce, to wyciszyć cały szum dookoła${addr}. Rozgość się bez żadnego spięcia — jeśli masz ochotę się wygadać bez moralizowania i „złotych rad”, słucham uważnie. A jeśli wolisz odciąć głowę od pracy, możemy puścić wodze fantazji i wymyślić jakąś dobrą historię albo rozkminić ciekawy temat.`,
      `Ciężki dzień potrafi długo siedzieć w głowie${addr}, więc dobrze, że na moment odpuszczasz gaz. Co Ci dzisiaj najbardziej siadło na nerwach — ludzie, tempo czy zwykłe zmęczenie materiału? Możemy to przegadać prosto z mostu albo kompletnie przestawić tory na coś odprężającego.`,
    ];
    return pickNonRepeatingVariant(variants, previousMessages, rawText);
  }

  if (subtype === 'boredom_chill') {
    const variants = [
      `No to idealny moment na swobodną rozmowę bez żadnego spięcia${addr}. Mamy pełny luz — możemy wlecieć w krótką historię sci-fi, rozebrać jakąś gorącą debatę o AI i technologii, rzucić 3 szalone pomysły na projekt albo sprawdzić w sieci coś kompletnie nieoczywistego. W co masz teraz największą ochotę pójść?`,
      `Nuda to w sumie niezły punkt startowy, bo można skręcić w dowolną stronę${addr}. Chcesz dzisiaj: (1) luźną rozkminę o przyszłości technologii i świata, (2) szybką porcję kreatywnego pisania albo dobry żart, czy (3) wejście w jakiś fascynujący temat naukowy na żywo z internetu? Wybieraj, a ja się dostosuję.`,
      `Jestem na linii i gotowy do rozmowy${addr} — bez korporacyjnej sztywności i bez pośpiechu. Rzuć dowolną myśl, która Ci teraz chodzi po głowie, choćby najbardziej losową, a pociągniemy z tego świetny wątek.`,
    ];
    return pickNonRepeatingVariant(variants, previousMessages, rawText);
  }

  if (subtype === 'positive_win') {
    const variants = [
      `Świetnie to słyszeć${addr}! Dobra passa zasługuje na to, żeby ją na chwilę złapać, zanim człowiek pogna do kolejnego zadania. Co dokładnie dzisiaj tak dobrze poszło — pochwal się szczegółem!`,
      `To lubię${addr} — czuć dobrą energię od pierwszej linijki. Opowiedz, co konkretnie się udało, albo wykorzystajmy ten rozpęd i przekujmy go w jakiś ambitny pomysł na ciąg dalszy.`,
    ];
    return pickNonRepeatingVariant(variants, previousMessages, rawText);
  }

  if (subtype === 'about_interests') {
    const snippet = rawText.replace(/\s+/g, ' ').replace(/[?!.]+$/, '').slice(0, 85);
    const variants = [
      `Brzmi jak świetna zajawka${addr} (*„${snippet}”*). Najlepsze w takich rzeczach jest to, kiedy człowiek łapie flow i traci poczucie czasu. Co dokładnie najbardziej Cię w tym teraz kręci — jakiś konkretny projekt, detal techniczny czy po prostu sama frajda z procesu?`,
      `Fajny kierunek${addr}! Widać, że masz do tego serce (*„${snippet}”*). Jeśli chcesz, możemy o tym pogadać na luzie, wymienić się pomysłami albo rozbić na czynniki pierwsze coś, nad czym właśnie siedzisz.`,
    ];
    return pickNonRepeatingVariant(variants, previousMessages, rawText);
  }

  // reaction_continue — tie back into recent conversation thread naturally
  if (thread.recentTheme === 'story') {
    return `Cieszę się, że siadło${addr}! Jeśli chcesz, mogę dopisać drugi rozdział tej historii z mocniejszym zwrotem akcji, albo przenieść akcję w zupełnie inne miejsce — wystarczy słowo *„rozwiń to”* albo Twój własny twist.`;
  }
  if (thread.recentTheme === 'ai') {
    return `Dokładnie w tym tkwi cały sens tej dyskusji${addr}. W praktyce największą różnicę widać dopiero wtedy, gdy zestawisz pełną kontrolę nad lokalnym modelem z tym, ile realnie kosztuje uzależnienie od zewnętrznego API. Chcesz przejść do konkretów sprzętowych (VRAM, kwantyzacja FP8/AWQ) czy w inną stronę?`;
  }
  if (thread.recentTheme === 'mood') {
    return `Spokojnie, nigdzie się nie spieszymy${addr}. Jak już złapiesz chwilę oddechu, daj znać, czy zostajemy przy luźnej gadce, czy odpalamy jakiś ciekawy temat dla odmiany.`;
  }
  if (lastTopic && !lastTopic.startsWith('rozmowa:') && !lastTopic.startsWith('kreatywnie:')) {
    return `Trzymam rękę na pulsie${addr}. Jeśli chcesz pociągnąć wątek **${lastTopic}** jeszcze głębiej — rzuć konkretne pytanie albo napisz *„rozwiń to”*, a jeśli zmieniamy temat, wrzucaj cokolwiek nowego.`;
  }

  const fallbackReactions = [
    `Jasne${addr}, nadajemy na tych samych falach. W którą stronę chcesz teraz pociągnąć naszą rozmowę?`,
    `Pełna zgoda${addr}. Masz w głowie następny temat do rozkminy czy rzucamy coś zupełnie z innej beczki?`,
  ];
  return pickNonRepeatingVariant(fallbackReactions, previousMessages, rawText);
}

function synthesizeCreativeReply(params: {
  rawText: string;
  subtype: CreativeSubtype;
  isFollowUp: boolean;
  addr: string;
  previousMessages?: ShipMessage[];
}): string {
  const { rawText, subtype, isFollowUp, addr, previousMessages } = params;
  const norm = normalizePolishText(rawText);

  if (subtype === 'joke') {
    const jokes = [
      `Programista rozmawia z lokalnym modelem 20B o 2:00 w nocy:\n— „Słuchaj, czy możesz napisać ten moduł bez ani jednego buga?”\nModel myśli przez 400 milisekund i odpowiada:\n— „Mogę. Tylko wtedy jutro nie będziesz miał czego refaktoryzować przy kawie.”`,
      `Dlaczego astronauci na orbicie nigdy nie kłócą się o miejsce przy oknie?\nBo przy 28 tysiącach kilometrów na godzinę każdy ma nowy widok co 90 minut — a i tak wszyscy patrzą na wykres zużycia kawy.`,
      `Wchodzi inżynier AI do serwerowni z kartą H200 pod pachą i mówi do admina:\n— „Spokojnie, ten model jest lekki, tylko 20 miliardów parametrów.”\nAdmin patrzy na licznik prądu i odpowiada:\n— „Super, to wyłączę czajnik, żeby nam bezpieczniki nie wybiły przy pierwszym tokenie.”`,
      `Rozmawiają dwa komputery pokładowe w głębokim kosmosie:\n— „Wiesz, co jest najbardziej nieprzewidywalne we Wszechświecie?”\n— „Ciemna materia?”\n— „Nie. Operator, który o północy mówi: *tylko szybko przetestuję małą zmianę na produkcji*.”`,
      `Czym się różni kwantowy kot Schrödingera od terminu wdrożenia oprogramowania?\nKot przynajmniej po otwarciu pudełka decyduje się na jeden konkretny stan.`,
    ];
    const picked = pickNonRepeatingVariant(jokes, previousMessages, rawText);
    return `${picked}\n\nJeśli chcesz jeszcze jeden (bardziej techniczny, kosmiczny albo czarny humor), rzuć tylko hasło${addr}.`;
  }

  if (subtype === 'poem') {
    const topicClean = cleanSearchPhrase(
      rawText.replace(/\b(?:napisz|wymy[sś]l|stw[oó]rz|kr[oó]tki|ma[lł]y)?\s*(?:wiersz|rymowank[eę]|fraszk[eę]|haiku)\s*(?:o|na\s+temat)?\b/gi, '')
    );
    const theme = topicClean.length >= 3 ? topicClean : 'nocnej orbicie i wolnej myśli';
    return [
      `Proszę bardzo${addr} — krótki wiersz o **${theme}**:`,
      '',
      `> Nad horyzontem gaśnie ostatni szum miasta,`,
      `> w ciszy ekranów rodzi się czysta myśl jasna.`,
      `> Bez zbędnych barier, bez sztywnych, szklanych krat,`,
      `> liczy się tylko pytanie — i odważny świat.`,
      `> Kiedy za burtą noc kreśli orbity ze szkła,`,
      `> słowo jak impuls przez pustkę kosmosu gna.`,
      `> Nie pytaj, czy wolno sięgnąć o krok za daleko —`,
      `> właśnie tam zaczyna się przyszłość, która czeka.`,
      '',
      `Chcesz inną formę (np. krótkie haiku, rymowaną satyrę albo poważniejszy klimat)?`,
    ].join('\n');
  }

  if (subtype === 'brainstorm') {
    const isWebOrApp = /\b(?:aplikacj|app|web|stron|saas|narzedzi|projekt|kod|program|startup)\b/i.test(norm);
    const isAi = /\b(?:ai|llm|agent|model|bot|gpt|automatyzacj)\b/i.test(norm);
    const isGame = /\b(?:gr[aeey]|rpg|planszow|arcade|symulator)\b/i.test(norm);

    if (isGame) {
      return [
        `Konkretnie${addr} — 3 mocne pomysły na grę z charakterem (nie kolejną kalkę):`,
        '',
        `1. **„Cisza na Kanale 2809” (taktyczny thriller radiowy)** — nie widzisz mapy, tylko surowy panel łączności, widmo sygnałów i dziennik statku. Decydujesz, którym transmisjom zaufać, kiedy włączyć ciszę radiową i jak rozdzielić energię między radar a podtrzymywanie życia.`,
        `2. **„Kwantowy Kurier” (logiczno-zręcznościowy roguelite)** — każda przesyłka zmienia fizykę Twojego statku (jedna zakrzywia grawitację, druga spowalnia czas przy unikach, trzecia destabilizuje tarcze). Krótkie 10-minutowe runy i świetna regrywalność.`,
        `3. **„Architekt Miasta w Próżni” (minimalistyczny city-builder)** — budujesz stację orbitalną w pierścieniu asteroid, gdzie każdy nowy moduł zmienia środek ciężkości i rotację całej konstrukcji.`,
        '',
        `Który z tych klimatów najbardziej Ci leży? Możemy od razu rozpisać mechanikę MVP i prototyp.`,
      ].join('\n');
    }

    if (isAi) {
      return [
        `Prosto z mostu${addr} — 3 pomysły na konkretne narzędzia AI, które faktycznie się przydają:`,
        '',
        `1. **Prywatny „Second Brain” na lokalnym modelu + SQLite** — wrzucasz PDF-y, notatki głosowe i linki, a system lokalnie indeksuje je wektorowo i pozwala pytać o własną bazę wiedzy bez wysyłania ani bajta do chmury.`,
        `2. **Autonomiczny recenzent architektury i PR-ów offline** — lekki daemon podpięty pod Git, który przed każdym commitem wyłapuje regresje bezpieczeństwa, martwy kod i wąskie gardła wydajności na lokalnym vLLM.`,
        `3. **Radar badawczy z codziennym briefingiem bez szumu** — agent monitoruje wybrane repozytoria, dokumentacje i źródła branżowe, a rano podaje 5 konkretnych zmian z linkami i oceną, co warto wdrożyć.`,
        '',
        `Jeśli któryś Cię zainteresował, możemy od razu rozrysować architekturę i stack technologiczny.`,
      ].join('\n');
    }

    if (isWebOrApp) {
      return [
        `Konkretna trójka pomysłów na ciekawą aplikację webową${addr} — bez lania wody:`,
        '',
        `1. **PulseBoard — lokalny kokpit nawyków, energii i głębokiej pracy (offline-first)** — zamiast kolejnej listy zadań z 50 polami: mapa Twojej energii w ciągu dnia, bloki skupienia z dźwiękiem tła, szybki dziennik 1-zdaniowy i eksport do Markdown/SQLite.`,
        `2. **SignalAtlas — osobista mapa wiedzy i linków w grafie 2D** — zapisujesz artykuły, notatki i pomysły, a aplikacja automatycznie łączy powiązane wątki w interaktywną konstelację, którą możesz przeszukiwać naturalnym językiem.`,
        `3. **MicroLab — interaktywny warsztat wizualnych symulacji** — przeglądarkowa piaskownica do eksperymentów (fizyka orbit, szyfrowanie, akustyka, sieci neuronowe), gdzie użytkownik przesuwa suwaki i od razu widzi żywy wykres oraz kod.`,
        '',
        `Który z nich chciałbyś rozbić na konkretne funkcje MVP i ekran startowy?`,
      ].join('\n');
    }

    const topicHint = cleanSearchPhrase(
      rawText.replace(/\b(?:zaproponuj|podaj|wymy[sś]l|daj)\s*(?:\d+\s*)?(?:pomys[lł]\w*)?\s*(?:na)?\b/gi, '')
    );
    const label = topicHint.length >= 3 ? `**${topicHint}**` : 'Twój temat';
    return [
      `Trzy konkretne kierunki na ${label}${addr}:`,
      '',
      `1. **Podejście „minimum tarcia” (szybki prototyp w 48h)** — wybierz jeden najbardziej bolesny problem w tym obszarze i zrób dla niego jedną, dopracowaną rzecz bez zbędnych dodatków. Najlepszy test realizmu.`,
      `2. **Podejście „przewaga danych i automatyzacji”** — połącz ręczną rutynę z prostym automatem zbierającym informacje w tle, żeby oszczędzać czas każdego dnia.`,
      `3. **Podejście „nisza z charakterem”** — zamiast celować we wszystkich, zrób coś skrojonego pod wąską grupę entuzjastów, którzy docenią detale i bezpośredniość.`,
      '',
      `Doprecyzuj jednym zdaniem cel albo budżet czasu, a zamienię to w konkretny plan krok po kroku.`,
    ].join('\n');
  }

  // Creative Story (with Part 2 support on follow-up!)
  if (isFollowUp) {
    return [
      `**Ciąg dalszy — 14 minut po odebraniu sygnału:**`,
      '',
      `Kiedy dekoder na mostku Statku 2809 złożył ostatnią ramkę pakietu, szum zniknął jak ucięty nożem. Na głównym ekranie nie pojawiła się żadna obca cywilizacja ani ostrzeżenie wojskowe — wyświetliła się idealna mapa tej samej orbity, ale z datą przesuniętą o dokładnie siedem godzin w przyszłość i jednym dopiskiem w logu nawigacyjnym: *„Nie koryguj wektora o 03:14. Tym razem pole minowe samo zejdzie z kursu.”*`,
      '',
      `Kapitan spojrzał na zegar pokładowy — do 03:14 zostawały cztery minuty. Palec zawisł nad przyciskiem ręcznego steru, a komputer pokładowy po raz pierwszy od startu zamilkł, oddając decyzję człowiekowi.`,
      '',
      `Chcesz dopisać finał tej sceny (wybierasz: zaufanie sygnałowi czy ręczny unik)?`,
    ].join('\n');
  }

  const isShipOrSpace = /\b(?:2809|statek|orbit|kosmos|sci[\s\-]?fi|mars|galaktyk|gwiazd|rakiet)\b/i.test(norm);
  if (isShipOrSpace) {
    const stories = [
      [
        `**Sygnał spoza cienia Ziemi**`,
        '',
        `Na wysokości czterystu kilometrów cisza nie jest pusta — ma cichy, metaliczny pogłos pracujących żyroskopów. Statek 2809 właśnie wchodził w nocną stronę orbity, gdy na paśmie awaryjnym, od dekady używanym wyłącznie do kalibracji bojów, pojawił się pojedynczy impuls o perfekcyjnej symetrii. Nie przypominał zakłócenia słonecznego ani echa satelity: powtarzał dokładnie rytm bicia serca operatora siedzącego na mostku.`,
        '',
        `Na konsoli mignęła zielona linia dekodera E2E. Klucz, którego nikt nie wydawał z Ziemi, pasował co do bitu — tak jakby ktoś po drugiej stronie ciemności znał architekturę pokładu lepiej niż jego twórcy. W iluminatorze błysnęła cienka linia zorzy nad biegunem, a pierwszy wiersz wiadomości powoli złożył się na ciemnym szkle: *„Jesteśmy dokładnie tam, gdzie miałeś nie patrzeć.”*`,
        '',
        `Jeśli chcesz poznać ciąg dalszy tej historii${addr}, napisz po prostu *„rozwiń to”* albo rzuć własny zwrot akcji.`,
      ].join('\n'),
      [
        `**Ostatni zegar na orbicie**`,
        '',
        `Wszystkie trzy zegary atomowe Statku 2809 zaczęły spóźniać się o dokładnie dziewięć milisekund w chwili, gdy kadłub minął granicę pasa Van Allena. Na początku wyglądało to na zwykłą anomalię grawitacyjną — dopóki kamera zewnętrzna nie zarejestrowała drobnej, matowej sfery lecącej równolegle do burty z zerową prędkością względną. Nie odbijała światła Słońca, tylko delikatnie wyginała tło gwiazd jak kropla szkła.`,
        '',
        `Zamiast alarmu na ekranie głównym otworzyło się czyste okno terminala. Ktoś — albo coś — właśnie nawiązało szyfrowany tunel i zapytało po polsku jednym krótkim zdaniem: *„Jeśli wyłączę czas na dziesięć minut, co naprawisz jako pierwsze?”*`,
        '',
        `Napisz *„rozwiń to”*${addr}, jeśli lecimy dalej z drugim rozdziałem, albo wybierz odpowiedź za kapitana.`,
      ].join('\n'),
    ];
    return pickNonRepeatingVariant(stories, previousMessages, rawText);
  }

  const customSubject = cleanSearchPhrase(
    rawText.replace(
      /\b(?:wymy[sś]l|napisz|stw[oó]rz|opowiedz)\s+(?:mi\s+)?(?:kr[oó]tk[aą]\s+)?(?:histori[eę]|opowiadanie|bajk[eę]|opowie[sś][cć])\s*(?:o|na\s+temat)?\b/gi,
      ''
    )
  );
  const titleSubject = customSubject.length >= 3 ? customSubject : 'Nocne miasto po drugiej stronie sygnału';
  return [
    `**${titleSubject.charAt(0).toUpperCase() + titleSubject.slice(1)}**`,
    '',
    `Wszystko zaczęło się od detalu, którego nikt normalnie nie zauważa: o 23:47 na całym osiedlu zgasły tylko reklamy, podczas gdy latarnie świeciły dalej równym, ciepłym światłem. W tej nagłej ciszy miasto przestało krzyczeć i po raz pierwszy od lat dało się usłyszeć wiatr między blokami oraz ciche kliknięcie otwieranej furtki na końcu ślepej uliczki.`,
    '',
    `Na ławce leżał stary, aluminiowy notes bez nazwiska, a na pierwszej stronie ktoś zapisał równym pismem tylko jedną zasadę: *„Jeśli przeczytałeś to zdanie, masz dokładnie godzinę, żeby zadać pytanie, na które dotąd bałeś się usłyszeć odpowiedź.”*`,
    '',
    `Jeśli chcesz pociągnąć tę opowieść dalej${addr}, napisz *„rozwiń to”* albo podpowiedz, kto siedzi na końcu uliczki.`,
  ].join('\n');
}

function synthesizeOpinionAdviceReply(params: {
  rawText: string;
  subtype: OpinionSubtype;
  isFollowUp: boolean;
  explicitUncensored: boolean;
  addr: string;
  bundle: InternetKnowledgeBundle;
  previousMessages?: ShipMessage[];
}): string {
  const { rawText, subtype, isFollowUp, explicitUncensored, addr, bundle } = params;
  const opener = explicitUncensored
    ? `Bez owijania w bawełnę i bez korporacyjnego wygładzania${addr}:`
    : `Szczerze i konkretnie${addr}:`;

  if (subtype === 'local_ai_vs_cloud') {
    if (isFollowUp) {
      return [
        `Idąc krok głębiej w temat lokalnych modeli jak **GPT-OSS 20B Abliterated**${addr}:`,
        '',
        `- **Matematyka sprzętu:** wagi 20B w pełnym BF16 potrzebują ok. 40 GB VRAM, ale przy kwantyzacji **FP8 / AWQ (4-bit)** mieszczą się już w okolicach **12–16 GB VRAM** (czyli pojedynczy RTX 4090 / 3090 / L40S albo Mac Studio z unified memory) z bardzo sensowną prędkością tokenów na sekundę.`,
        `- **Dlaczego abliteracja ma znaczenie:** standardowe modele chmurowe często odrzucają nawet neutralne pytania z cyberbezpieczeństwa, analizy systemów czy fikcji literackiej przez nadwrażliwe filtry. Wariant abliterated/uncensored na własnym vLLM daje Ci pełną przewidywalność i zero cenzury po stronie dostawcy.`,
        `- **Najmądrzejszy układ w 2026:** lokalny model 20B–70B jako codzienny rdzeń prywatny (kod, dane wrażliwe, automatyzacja, swobodna rozmowa) + żywy internet/RAG dla świeżych faktów, zamiast ślepo płacić chmurze za każdego tokena.`,
        '',
        `Planujesz stawiać własne GPU pod vLLM, czy na razie testujesz architekturę pod przyszły serwer?`,
      ].join('\n');
    }

    return [
      `${opener} **lokalne modele klasy 20B (jak GPT-OSS 20B Abliterated) nie „zabiją” wielkiej chmury z dnia na dzień, ale już teraz wygrywają tam, gdzie liczy się wolność, prywatność i kontrola.**`,
      '',
      `- **Gdzie lokalny model 20B wygrywa bezdyskusyjnie:** zero cenzury narzucanej z zewnątrz, zero wycieku prywatnych danych na obce serwery, stały koszt bez rachunków za miliony tokenów i pełna kontrola nad promptem systemowym, narzędziami oraz pamięcią (np. przez lokalny vLLM + SQLite + RAG).`,
      `- **Gdzie chmura nadal ma przewagę:** przy gigantycznym kontekście (setki tysięcy tokenów naraz), najcięższym wieloetapowym rozumowaniu bez własnego GPU oraz dla ludzi, którzy nie chcą utrzymywać serwera z VRAM.`,
      `- **Mój wniosek:** przyszłość to nie monopol chmury, tylko **hybryda z silnym lokalnym rdzeniem**. Modele 20B–32B rozwijają się tak szybko, że za chwilę 80–90% codziennej rozmowy, kodowania i agentów będzie działać lokalnie u użytkownika — dokładnie w tym kierunku idzie ten zestaw.`,
      '',
      `Jeśli chcesz, mogę rozłożyć to głębiej na konkretne wymagania VRAM, kwantyzację FP8/AWQ i realne koszty — napisz po prostu *„rozwiń to”* albo powiedz, jak Ty to widzisz.`,
    ].join('\n');
  }

  if (subtype === 'tech_languages_stack') {
    const norm = normalizePolishText(rawText);
    const mentionsRust = /\brust/.test(norm);
    const mentionsPython = /\bpython/.test(norm);
    const mentionsTs = /\b(?:typescript|javascript|node|react)/.test(norm);

    if (mentionsRust && mentionsPython) {
      return [
        `${opener} wybór między **Pythonem** a **Rustem** to nie wojna religijna, tylko pytanie, *co chcesz dowieźć w najbliższych 3 miesiącach*.`,
        '',
        `- **Bierz Pythona**, jeśli Twoim celem jest AI/ML, szybkie skrypty, analiza danych, backend prototypowy albo automatyzacja — wejdziesz w produktywność w tydzień, bo ekosystem (PyTorch, vLLM, FastAPI) jest bezkonkurencyjny.`,
        `- **Bierz Rusta**, jeśli budujesz systemy niskopoziomowe, silniki wysokiej wydajności, narzędzia CLI, infrastrukturę sieciową albo chcesz zrozumieć pamięć i współbieżność na poziomie eksperckim bez wycieków i segfaultów.`,
        `- **Najmocniejsze combo w praktyce:** Python do szybkiej logiki/AI + Rust do gorących ścieżek wydajnościowych (coraz więcej bibliotek Pythona pod spodem i tak jest pisane w Ruście).`,
        '',
        `Pod jaki konkretny projekt albo cel zawodowy to rozważasz? Wtedy zawężę rekomendację do jednego wyboru.`,
      ].join('\n');
    }

    if (mentionsTs) {
      return [
        `${opener} **TypeScript** to dzisiaj najbardziej uniwersalna inwestycja, jeśli chcesz budować pełne produkty (frontend + backend + narzędzia AI) jednym językiem.`,
        '',
        `- **Plus:** jeden system typów od bazy danych po UI, błyskawiczne iterowanie i ogromny ekosystem.`,
        `- **Minus:** trzeba pilnować prostoty konfiguracji i nie wpadać w pułapkę przekombinowanych frameworków.`,
        '',
        `Nad czym konkretnie pracujesz — web app, backend API czy narzędzie dla siebie?`,
      ].join('\n');
    }

    return [
      `${opener} nie ma jednego „najlepszego” języka — liczy się to, jaki problem rozwiązujesz i jak szybko chcesz zobaczyć działający efekt.`,
      '',
      `- Do AI, danych i szybkich eksperymentów: **Python**.`,
      `- Do aplikacji webowych, full-stack i interfejsów: **TypeScript**.`,
      `- Do wydajności, bezpieczeństwa pamięci i systemów krytycznych: **Rust** lub **Go**.`,
      '',
      `Napisz jednym zdaniem, co chcesz zbudować, a wskażę konkretny stack bez zbędnej teorii.`,
    ].join('\n');
  }

  if (subtype === 'future_ai_society') {
    return [
      `${opener} wokół przyszłości AI jest za dużo skrajności — z jednej strony marketingowe bajki o natychmiastowej utopii, z drugiej straszenie apokalipsą. Rzeczywistość jest bardziej konkretna:`,
      '',
      `- **Praca się nie skończy, ale drastycznie się przekształci:** zniknie powtarzalna biurokracja i proste „klepanie” szablonów, a zyskają ludzie, którzy potrafią stawiać trafne problemy, weryfikować wyniki i łączyć technologię z realnym kontekstem.`,
      `- **Kluczowa bitwa to własność modeli:** albo garstka korporacji zamknie wiedzę za cenzurowanym abonamentem, albo otwarte, lokalne modele (jak rodzina GPT-OSS / Llama / Qwen) dadzą zwykłym ludziom równą siłę obliczeniową w domu.`,
      `- **Największe ryzyko to nie „bunt maszyn”, tylko lenistwo myślowe:** jeśli przestaniemy weryfikować fakty i oddamy krytyczne myślenie autopilotowi, sami zrobimy sobie krzywdę.`,
      '',
      `Jak Ty na to patrzysz — widzisz w AI bardziej dźwignię wolności czy zagrożenie dla samodzielności?`,
    ].join('\n');
  }

  if (subtype === 'decision_project_life') {
    const topicClean = cleanSearchPhrase(rawText);
    return [
      `${opener} przy takich decyzjach (*„${topicClean.slice(0, 90)}”*) najgorsze jest nieskończone analizowanie w próżni. Działa prosta, twarda metoda 3 pytań:`,
      '',
      `1. **Test odwracalności:** jeśli zrobisz krok testowy i po 30 dniach okaże się, że to nie to — ile realnie tracisz? Jeśli strata jest mała i odwracalna, testuj od razu zamiast myśleć miesiącami.`,
      `2. **Najmniejszy uczciwy eksperyment:** zanim postawisz wszystko na jedną kartę, zrób wersję w skali 10% (np. projekt po godzinach, jeden płatny klient, tygodniowy sprint) i zbierz twarde dane z rzeczywistości.`,
      `3. **Koszt bezczynności:** ludzie prawie zawsze liczą ryzyko zmiany, a zapominają policzyć cenę stania w miejscu przez kolejny rok.`,
      '',
      `Opowiedz w dwóch zdaniach, jakie masz realne opcje na stole, a przeanalizujemy konkretnie za i przeciw.`,
    ].join('\n');
  }

  // General opinion — optionally grounded with a live internet fact!
  const subject = cleanSearchPhrase(rawText) || rawText.slice(0, 80);
  const groundedArticle = bundle.articles[0];
  const factContext = groundedArticle
    ? `\n\nW skrócie od strony faktów (**${groundedArticle.title}**): ${splitIntoCleanSentences(groundedArticle.summary).slice(0, 2).join(' ')}`
    : '';
  const srcLine = formatSourceLinks(bundle.sources);

  return [
    `${opener} w temacie **${subject}** warto oddzielić realną wartość od medialnego szumu.${factContext}`,
    '',
    `Patrząc trzeźwo na plusy i ryzyka: największy sens ma to wtedy, gdy daje mierzalną przewagę albo realnie upraszcza życie, a nie tylko dobrze wygląda w nagłówkach. Z drugiej strony, warto uważać na ukryte koszty (czas, uzależnienie od jednego dostawcy albo przesadne oczekiwania na starcie).`,
    '',
    `Z której strony na to patrzysz — praktycznej, technicznej czy bardziej osobistej? Powiedz swoje zdanie, to podyskutujemy konkretnie.`,
    ...(srcLine ? ['', srcLine] : []),
  ].join('\n');
}

export function synthesizeInternetDialogueReply(params: {
  rawText: string;
  extracted: ExtractedInternetQuery;
  bundle: InternetKnowledgeBundle;
  operatorName?: string | null;
  lastTopic?: string | null;
  previousMessages?: ShipMessage[];
  vllmOffline: boolean;
}): string {
  const { extracted, bundle, operatorName, vllmOffline, previousMessages, lastTopic } = params;
  const vocative = operatorName ? formatOperatorVocative(operatorName) : null;
  const addr = vocative ? `, ${vocative}` : '';
  const autonomy = shipAutonomyEngine.evolveInnerState(params.rawText, false);
  const mood = autonomy.currentMood;

  const isLocalConversational =
    !extracted.needsLiveInternet &&
    bundle.articles.length === 0 &&
    bundle.secondaryArticles.length === 0;

  const modeBadge = vllmOffline
    ? isLocalConversational
      ? `*[GPT-OSS 20B Abliterated · Conversational + Internet Core (swobodna rozmowa, ${bundle.latencyMs} ms) · profil: Uncensored / Wolna Wola 100% · vLLM GPU port 8100 offline]*`
      : `*[GPT-OSS 20B Abliterated · Internet Core (live HTTPS${bundle.fromCache ? ' · cache SQLite' : ''}, ${bundle.latencyMs} ms) · profil: Uncensored / Wolna Wola 100% · vLLM GPU port 8100 offline]*`
    : `*[GPT-OSS 20B Abliterated · Conversational + Internet Core · profil: Uncensored]*`;

  // Case A: Explicit uncensored / open-discussion confirmation without external query
  if (extracted.mode === 'open_discussion' && bundle.articles.length === 0) {
    return [
      `Jasne${addr} — kanał **GPT-OSS 20B Abliterated (Uncensored · Wolna Wola 100%)** jest w pełni odblokowany i gotowy zarówno do luźnej, naturalnej rozmowy po ludzku, jak i do analiz na bazie żywego internetu.`,
      `Możemy pogadać o czymkolwiek: zwykły dzień i przemyślenia, opinie i debaty bez moralizowania, krótkie historie sci-fi, burza mózgów nad pomysłami albo twarde fakty naukowe i porównania z sieci. Rzuć dowolny temat, a lecimy!`,
      '',
      modeBadge,
    ].join('\n\n');
  }

  // Case A2: Personal / casual / emotional human conversation (Brain 1 — fast, warm, non-repetitive)
  if (extracted.category === 'personal_casual') {
    const body = synthesizePersonalCasualReply({
      rawText: params.rawText,
      subtype: (extracted.subtype as PersonalCasualSubtype) || 'boredom_chill',
      addr,
      previousMessages,
      lastTopic,
    });
    return `${body}\n\n${modeBadge}`;
  }

  // Case A3: Creative writing, poems, jokes, brainstorming (Brain 1 — zero refusals!)
  if (extracted.category === 'creative_brainstorm') {
    const body = synthesizeCreativeReply({
      rawText: params.rawText,
      subtype: (extracted.subtype as CreativeSubtype) || 'story',
      isFollowUp: extracted.isFollowUp,
      addr,
      previousMessages,
    });
    return `${body}\n\n${modeBadge}`;
  }

  // Case A4: Candid opinions, debates & practical advice (Hybrid Brain — abliterated directness + optional live fact grounding)
  if (extracted.category === 'opinion_advice') {
    const body = synthesizeOpinionAdviceReply({
      rawText: params.rawText,
      subtype: (extracted.subtype as OpinionSubtype) || 'general_opinion',
      isFollowUp: extracted.isFollowUp,
      explicitUncensored: extracted.explicitUncensored,
      addr,
      bundle,
      previousMessages,
    });
    return `${body}\n\n${modeBadge}`;
  }

  // Case B: Side-by-side comparison of two internet-grounded topics (Brain 2)
  if (extracted.mode === 'compare' && (bundle.articles.length > 0 || bundle.secondaryArticles.length > 0)) {
    const first = bundle.articles[0];
    const second = bundle.secondaryArticles[0];
    const firstSentences = first ? splitIntoCleanSentences(first.summary).slice(0, 2).join(' ') : '';
    const secondSentences = second ? splitIntoCleanSentences(second.summary).slice(0, 2).join(' ') : '';

    const lines: string[] = [
      `Prosto i konkretnie${addr} — porównanie **${first?.title || extracted.primaryQuery}** oraz **${second?.title || extracted.secondaryQuery}**:`,
      '',
      first
        ? `- **${first.title}**: ${firstSentences || first.summary}`
        : `- **${extracted.primaryQuery}**: brak osobnego wpisu encyklopedycznego pod tą dokładną nazwą, ale możemy doprecyzować kontekst.`,
      second
        ? `- **${second.title}**: ${secondSentences || second.summary}`
        : `- **${extracted.secondaryQuery}**: brak osobnego wpisu encyklopedycznego pod tą dokładną nazwą, ale możemy doprecyzować kontekst.`,
      '',
      `Jeśli chcesz, mogę rozłożyć to głębiej pod kątem praktycznych zastosowań, historii albo twardych parametrów — napisz tylko, w którą stronę idziemy.`,
    ];
    const srcLine = formatSourceLinks(bundle.sources);
    if (srcLine) lines.push('', srcLine);
    lines.push('', modeBadge);
    return lines.join('\n');
  }

  // Case C: Single topic or follow-up with live internet articles (Brain 2)
  if (bundle.articles.length > 0) {
    const primary = bundle.articles[0];
    const secondary = bundle.articles[1];
    const sentences = splitIntoCleanSentences(primary.extendedText || primary.summary);

    let leadParagraph = '';
    let detailParagraph = '';

    if (extracted.isFollowUp) {
      const deeper = sentences.slice(2, 6);
      if (deeper.length > 0) {
        leadParagraph = `Idąc głębiej w temat **${primary.title}**${addr}: ${deeper.slice(0, 2).join(' ')}`;
        if (deeper.length > 2) {
          detailParagraph = deeper.slice(2, 4).join(' ');
        }
      } else if (secondary) {
        const secSentences = splitIntoCleanSentences(secondary.summary).slice(0, 3).join(' ');
        leadParagraph = `Rozwijając wątek **${primary.title}**${addr}, warto spojrzeć też na powiązane zagadnienie — **${secondary.title}**: ${secSentences}`;
      } else {
        leadParagraph = `W temacie **${primary.title}**${addr} kluczowe jest to: ${sentences.slice(0, 3).join(' ')}`;
      }
    } else {
      const intro = sentences.slice(0, 3).join(' ');
      const opener =
        extracted.tone === 'direct_uncensored'
          ? `Mówiąc otwarcie i bez owijania${addr}: `
          : extracted.tone === 'technical'
            ? `Konkretnie od strony technicznej${addr}: `
            : '';
      leadParagraph = `${opener}${intro}`;

      if (sentences.length > 3) {
        detailParagraph = sentences.slice(3, 5).join(' ');
      } else if (secondary && secondary.title.toLowerCase() !== primary.title.toLowerCase()) {
        const secBrief = splitIntoCleanSentences(secondary.summary).slice(0, 2).join(' ');
        if (secBrief && secBrief.length > 30) {
          detailParagraph = `Warto dodać w kontekście (**${secondary.title}**): ${secBrief}`;
        }
      }
    }

    const relatedHint =
      primary.relatedTopics.length > 0
        ? `Możemy pociągnąć ten temat dalej (np. *${primary.relatedTopics.slice(0, 2).join('*, *')}*) albo napisz po prostu *„rozwiń to”*, żebym zszedł poziom głębiej.`
        : `Jeśli chcesz zejść poziom głębiej w **${primary.title}**, napisz po prostu *„rozwiń to”* albo zadaj kolejne pytanie — trzymam wątek.`;

    const sections: string[] = [leadParagraph];
    if (detailParagraph) sections.push(detailParagraph);
    sections.push(relatedHint);

    const srcLine = formatSourceLinks(bundle.sources);
    if (srcLine) sections.push(srcLine);
    sections.push(modeBadge);

    return sections.join('\n\n');
  }

  // Case D: Natural fallback when an open-ended prompt has no rigid encyclopedia entry
  const cleanSnippet = params.rawText.replace(/\s+/g, ' ').replace(/[?!.]+$/, '').slice(0, 95);
  const openVariants =
    extracted.tone === 'direct_uncensored'
      ? [
          `Słyszę Cię głośno i wyraźnie${addr} (*„${cleanSnippet}”*). To bardziej temat na otwartą rozmowę niż suche hasło z encyklopedii — więc pogadajmy normalnie, bez cenzury i bez lania wody. Jakie jest Twoje stanowisko albo co dokładnie chcesz tu rozebrać na czynniki pierwsze?`,
          `Dobra myśl${addr} (*„${cleanSnippet}”*). Mówiąc wprost: zamiast szukać gotowej definicji z sieci, lepiej przejść od razu do sedna. Rozwiń jednym zdaniem, co Cię w tym najbardziej ciekawi albo drażni, a wejdę w dyskusję na pełnych obrotach.`,
        ]
      : [
          `Ciekawa wrzutka${addr} (*„${cleanSnippet}”*). Nie zamykajmy tego w sztywnej definicji — powiedz, z której strony chcesz to ugryźć: praktycznej, bardziej filozoficznej czy z przykładami z życia? Chętnie pociągnę ten wątek z Tobą dalej (nastrój mostka: *${mood}*).`,
          `Fajny punkt wyjścia do rozmowy${addr} (*„${cleanSnippet}”*). Rzuć jeszcze jedno zdanie kontekstu, żebym dobrze wyczuł Twój kierunek — możemy to przeanalizować na chłodno, przerobić na konkretny plan albo po prostu luźno podyskutować.`,
        ];

  const picked = pickNonRepeatingVariant(openVariants, previousMessages, params.rawText);
  return `${picked}\n\n${modeBadge}`;
}

export function buildInternetRagContextBlock(bundle: InternetKnowledgeBundle): string {
  if (bundle.articles.length === 0 && bundle.secondaryArticles.length === 0) return '';
  const all = [...bundle.articles.slice(0, 2), ...bundle.secondaryArticles.slice(0, 1)];
  const lines = [
    '[KONTEKST INTERNETOWY LIVE 2809 · GPT-OSS 20B ABLITERATED RAG]',
    `Zapytanie: ${bundle.query}${bundle.secondaryQuery ? ` vs ${bundle.secondaryQuery}` : ''}`,
    ...all.map(
      (a, idx) =>
        `[Źródło ${idx + 1}: ${a.title} · ${a.provider}] ${a.summary.slice(0, 900)} (${a.url})`
    ),
    'Wykorzystaj powyższe zweryfikowane fakty z internetu naturalnie w polskiej, bezpośredniej odpowiedzi (bez moralizowania i bez wklejania tagów systemowych).',
    '[/KONTEKST INTERNETOWY LIVE 2809]',
  ];
  return lines.join('\n');
}

export class GptOssInternetCommunicationModel {
  private readonly webEngine: BastillaWebEngine;
  private readonly db: BastillaKnowledgeDatabase;
  private totalTurns = 0;
  private conversationalTurns = 0;
  private liveInternetTurns = 0;
  private cacheHits = 0;
  private followUpResolutions = 0;
  private comparisonsHandled = 0;
  private lastTopic: string | null = null;
  private lastLatencyMs: number | null = null;
  private lastSources: BastillaWebSource[] = [];
  private readonly memoryCache = new Map<string, { expiresAt: number; bundle: InternetKnowledgeBundle }>();

  constructor(
    webEngine: BastillaWebEngine = shipBastillaWebEngine,
    db: BastillaKnowledgeDatabase = shipBastillaKnowledgeDb
  ) {
    this.webEngine = webEngine;
    this.db = db;
  }

  private async fetchWikipediaSummaryByTitle(
    lang: 'pl' | 'en',
    title: string,
    includeExtended: boolean,
    options?: InternetModelFetchOptions
  ): Promise<InternetArticleEvidence | null> {
    const engine = options?.webEngine ?? this.webEngine;
    const encodedTitle = encodeURIComponent(title.trim().replace(/\s+/g, '_'));
    const restUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodedTitle}`;
    const res = await engine.safePublicFetch(restUrl, {
      fetchImpl: options?.fetchImpl,
      skipDnsForTests: options?.skipDnsForTests,
      accept: 'application/json',
      timeoutMs: 4500,
    });
    if (!res.ok) return null;

    try {
      const data = JSON.parse(res.body) as {
        type?: string;
        title?: string;
        extract?: string;
        content_urls?: { desktop?: { page?: string } };
      };
      if (!data.extract || data.extract.trim().length < 25 || data.type === 'disambiguation') {
        return null;
      }
      const canonicalTitle = (data.title || title).trim();
      const pageUrl =
        data.content_urls?.desktop?.page ||
        `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(canonicalTitle.replace(/ /g, '_'))}`;

      let extendedText: string | undefined;
      if (includeExtended) {
        const extUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=2200&titles=${encodeURIComponent(
          canonicalTitle
        )}&format=json&utf8=1`;
        const extRes = await engine.safePublicFetch(extUrl, {
          fetchImpl: options?.fetchImpl,
          skipDnsForTests: options?.skipDnsForTests,
          accept: 'application/json',
          timeoutMs: 4500,
        });
        if (extRes.ok) {
          try {
            const extJson = JSON.parse(extRes.body) as {
              query?: { pages?: Record<string, { extract?: string }> };
            };
            const firstPage = Object.values(extJson.query?.pages ?? {})[0];
            if (firstPage?.extract && firstPage.extract.trim().length > data.extract.length) {
              extendedText = firstPage.extract.replace(/==+[^=]+==+/g, ' ').replace(/\s+/g, ' ').trim();
            }
          } catch {
            // ignore extended parse error
          }
        }
      }

      return {
        title: canonicalTitle,
        lang,
        summary: data.extract.trim(),
        extendedText,
        url: pageUrl,
        provider: `Wikipedia ${lang.toUpperCase()}`,
        relatedTopics: [],
      };
    } catch {
      return null;
    }
  }

  private async searchWikipediaRich(
    lang: 'pl' | 'en',
    query: string,
    includeExtended: boolean,
    options?: InternetModelFetchOptions
  ): Promise<InternetArticleEvidence[]> {
    const engine = options?.webEngine ?? this.webEngine;
    const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=3&utf8=1&format=json`;
    const searchRes = await engine.safePublicFetch(searchUrl, {
      fetchImpl: options?.fetchImpl,
      skipDnsForTests: options?.skipDnsForTests,
      accept: 'application/json',
      timeoutMs: 4500,
    });
    if (!searchRes.ok) return [];

    try {
      const parsed = JSON.parse(searchRes.body) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      const hits = (parsed.query?.search ?? []).filter((h) => Boolean(h.title?.trim()));
      if (hits.length === 0) return [];

      const topTitles = hits.slice(0, 2).map((h) => String(h.title).trim());
      const relatedTitles = hits.slice(1, 3).map((h) => String(h.title).trim());

      const summaries = await Promise.all(
        topTitles.map((t, idx) =>
          this.fetchWikipediaSummaryByTitle(lang, t, includeExtended && idx === 0, options)
        )
      );

      const results: InternetArticleEvidence[] = [];
      for (let i = 0; i < topTitles.length; i += 1) {
        const s = summaries[i];
        if (s) {
          if (i === 0) s.relatedTopics = relatedTitles;
          results.push(s);
        } else if (hits[i]?.snippet) {
          const cleanSnippet = String(hits[i].snippet)
            .replace(/<[^>]+>/g, '')
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, '&')
            .replace(/\s+/g, ' ')
            .trim();
          if (cleanSnippet.length >= 20) {
            results.push({
              title: topTitles[i],
              lang,
              summary: cleanSnippet,
              url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(topTitles[i].replace(/ /g, '_'))}`,
              provider: `Wikipedia ${lang.toUpperCase()}`,
              relatedTopics: i === 0 ? relatedTitles : [],
            });
          }
        }
      }
      return results;
    } catch {
      return [];
    }
  }

  private async searchDuckDuckGoInstant(
    query: string,
    options?: InternetModelFetchOptions
  ): Promise<InternetArticleEvidence | null> {
    const engine = options?.webEngine ?? this.webEngine;
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await engine.safePublicFetch(url, {
      fetchImpl: options?.fetchImpl,
      skipDnsForTests: options?.skipDnsForTests,
      accept: 'application/json',
      timeoutMs: 4000,
    });
    if (!res.ok) return null;

    try {
      const data = JSON.parse(res.body) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };
      if (!data.AbstractText || data.AbstractText.trim().length < 25) return null;
      const related = (data.RelatedTopics ?? [])
        .map((r) => (r.Text || '').split(' - ')[0]?.trim())
        .filter((t): t is string => Boolean(t && t.length >= 3 && t.length <= 60))
        .slice(0, 3);
      return {
        title: (data.Heading || query).trim(),
        lang: 'ddg',
        summary: data.AbstractText.trim(),
        url:
          data.AbstractURL && /^https:\/\//i.test(data.AbstractURL)
            ? data.AbstractURL
            : `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        provider: 'DuckDuckGo Instant',
        relatedTopics: related,
      };
    } catch {
      return null;
    }
  }

  private async fetchSingleTopicArticles(
    query: string,
    includeExtended: boolean,
    options?: InternetModelFetchOptions
  ): Promise<InternetArticleEvidence[]> {
    const enQuery = buildEnglishQueryVariant(query);
    const queryEn = shouldQueryEnglishToo(query) || /\b[a-z]{1,4}-\d+\b/i.test(query);
    const [wikiPl, ddg, wikiEnInitial] = await Promise.all([
      this.searchWikipediaRich('pl', query, includeExtended, options),
      this.searchDuckDuckGoInstant(enQuery, options),
      queryEn ? this.searchWikipediaRich('en', enQuery, includeExtended, options) : Promise.resolve([]),
    ]);

    let wikiEn = wikiEnInitial;
    let fallbackPl: InternetArticleEvidence[] = [];
    if (wikiPl.length === 0 && !ddg && wikiEn.length === 0) {
      const kw = extractFallbackKeywords(query);
      const retryQuery = kw && kw.toLowerCase() !== query.toLowerCase() ? kw : query;
      const [plRetry, enRetry] = await Promise.all([
        retryQuery !== query
          ? this.searchWikipediaRich('pl', retryQuery, includeExtended, options)
          : Promise.resolve([]),
        !queryEn || retryQuery !== query
          ? this.searchWikipediaRich('en', buildEnglishQueryVariant(retryQuery), includeExtended, options)
          : Promise.resolve([]),
      ]);
      fallbackPl = plRetry;
      wikiEn = enRetry;
    }

    const combined: InternetArticleEvidence[] = [];
    const seen = new Set<string>();
    for (const item of [...wikiPl, ...fallbackPl, ...(ddg ? [ddg] : []), ...wikiEn]) {
      const key = item.url.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push(item);
      }
    }

    combined.sort((a, b) => scoreArticleRelevance(query, b) - scoreArticleRelevance(query, a));
    const bestScore = combined.length > 0 ? scoreArticleRelevance(query, combined[0]) : 0;
    const filtered =
      bestScore >= 6
        ? combined.filter((item, idx) => idx === 0 || scoreArticleRelevance(query, item) >= 4)
        : combined;
    return filtered.slice(0, 4);
  }

  public async retrieveLiveKnowledge(
    extracted: ExtractedInternetQuery,
    options?: InternetModelFetchOptions
  ): Promise<InternetKnowledgeBundle> {
    const t0 = performance.now();

    // Brain 1 (purely personal, creative, open-discussion, or local opinion) skips external Wikipedia lookup
    if (!extracted.needsLiveInternet || extracted.mode === 'open_discussion') {
      return {
        query: extracted.primaryQuery,
        fromCache: false,
        latencyMs: Math.max(1, Math.round(performance.now() - t0)),
        articles: [],
        secondaryArticles: [],
        sources: [],
      };
    }

    const cacheKey = `${extracted.mode}|${extracted.primaryQuery.toLowerCase()}|${(extracted.secondaryQuery || '').toLowerCase()}|${extracted.isFollowUp ? 'ext' : 'std'}`;
    const now = Date.now();
    const cachedMem = this.memoryCache.get(cacheKey);
    if (cachedMem && cachedMem.expiresAt > now) {
      this.cacheHits += 1;
      return {
        ...cachedMem.bundle,
        fromCache: true,
        latencyMs: Math.max(1, Math.round(performance.now() - t0)),
      };
    }

    let articles: InternetArticleEvidence[] = [];
    let secondaryArticles: InternetArticleEvidence[] = [];

    if (extracted.mode === 'compare' && extracted.secondaryQuery) {
      [articles, secondaryArticles] = await Promise.all([
        this.fetchSingleTopicArticles(extracted.primaryQuery, false, options),
        this.fetchSingleTopicArticles(extracted.secondaryQuery, false, options),
      ]);
    } else {
      articles = await this.fetchSingleTopicArticles(
        extracted.primaryQuery,
        extracted.isFollowUp,
        options
      );
    }

    const sources: BastillaWebSource[] = [];
    const seenUrl = new Set<string>();
    const orderedForSources =
      secondaryArticles.length > 0
        ? [
            ...(articles[0] ? [articles[0]] : []),
            ...(secondaryArticles[0] ? [secondaryArticles[0]] : []),
            ...articles.slice(1),
            ...secondaryArticles.slice(1),
          ]
        : articles;
    for (const a of orderedForSources) {
      if (!seenUrl.has(a.url)) {
        seenUrl.add(a.url);
        sources.push({
          title: `${a.title} — ${a.provider}`,
          url: a.url,
          snippet: a.summary.slice(0, 220),
          provider: a.provider,
        });
      }
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    const bundle: InternetKnowledgeBundle = {
      query: extracted.primaryQuery,
      secondaryQuery: extracted.secondaryQuery,
      fromCache: false,
      latencyMs,
      articles,
      secondaryArticles,
      sources,
    };

    if (articles.length > 0 || secondaryArticles.length > 0) {
      if (this.memoryCache.size >= 60) {
        const oldestKey = this.memoryCache.keys().next().value;
        if (oldestKey) this.memoryCache.delete(oldestKey);
      }
      this.memoryCache.set(cacheKey, {
        expiresAt: now + 15 * 60_000,
        bundle,
      });

      const db = options?.db ?? this.db;
      try {
        const primary = articles[0] ?? secondaryArticles[0];
        if (primary) {
          db.saveKnowledge({
            topic: extracted.primaryQuery.slice(0, 60),
            category: 'internet_research',
            title: `GPT-OSS Internet Core: ${primary.title.slice(0, 100)}`,
            content: primary.summary.slice(0, 4000),
            sourceUrl: primary.url,
            sourceType: 'internet_live',
            tags: [
              'gpt-oss-20b',
              'abliterated',
              'internet-core',
              ...extracted.primaryQuery.toLowerCase().split(/\s+/).slice(0, 4),
            ],
          });
        }
      } catch {
        // never fail chat turn on non-critical cache write
      }
    }

    return bundle;
  }

  public async respondInFreeformChat(params: {
    text: string;
    operatorName?: string | null;
    lastTopic?: string | null;
    history?: ShipMessage[];
    vllmOffline?: boolean;
    fetchOptions?: InternetModelFetchOptions;
  }): Promise<InternetCommunicationResult> {
    const resolvedLastTopic = params.lastTopic || this.lastTopic;
    const extracted = extractInternetTopic(params.text, resolvedLastTopic);

    this.totalTurns += 1;
    if (extracted.isFollowUp) this.followUpResolutions += 1;
    if (extracted.mode === 'compare') this.comparisonsHandled += 1;
    if (
      extracted.category === 'personal_casual' ||
      extracted.category === 'creative_brainstorm' ||
      extracted.category === 'opinion_advice' ||
      extracted.category === 'open_discussion'
    ) {
      this.conversationalTurns += 1;
    }

    const bundle = await this.retrieveLiveKnowledge(extracted, params.fetchOptions);
    const usedLiveInternet = bundle.articles.length > 0 || bundle.secondaryArticles.length > 0;
    if (usedLiveInternet) {
      this.liveInternetTurns += 1;
      this.lastTopic = bundle.articles[0]?.title || extracted.primaryQuery;
      this.lastSources = bundle.sources.slice(0, 5);
    } else if (extracted.category === 'creative_brainstorm') {
      this.lastTopic = `kreatywnie:${extracted.subtype || 'story'}`;
    } else if (extracted.category === 'opinion_advice') {
      this.lastTopic = `opinia:${extracted.subtype || 'general_opinion'}`;
    } else if (extracted.category === 'personal_casual') {
      if (!this.lastTopic || extracted.subtype !== 'reaction_continue') {
        this.lastTopic = `rozmowa:${extracted.subtype || 'casual'}`;
      }
    } else if (extracted.mode !== 'open_discussion') {
      this.lastTopic = extracted.primaryQuery;
    }
    this.lastLatencyMs = bundle.latencyMs;

    const reply = synthesizeInternetDialogueReply({
      rawText: params.text,
      extracted,
      bundle,
      operatorName: params.operatorName,
      lastTopic: resolvedLastTopic,
      previousMessages: params.history,
      vllmOffline: params.vllmOffline !== false,
    });

    const ragContextBlock = buildInternetRagContextBlock(bundle);

    return {
      handled: true,
      reply,
      topic: this.lastTopic || extracted.primaryQuery,
      category: extracted.category,
      usedLiveInternet,
      fromCache: bundle.fromCache,
      sources: bundle.sources,
      tone: extracted.tone,
      latencyMs: bundle.latencyMs,
      engineLabel: GPT_OSS_INTERNET_MODEL_LABEL,
      ragContextBlock,
    };
  }

  public async buildRagContextForVllm(
    text: string,
    lastTopic?: string | null,
    fetchOptions?: InternetModelFetchOptions
  ): Promise<{ contextBlock: string; sources: BastillaWebSource[]; topic: string }> {
    const extracted = extractInternetTopic(text, lastTopic || this.lastTopic);
    if (!extracted.needsLiveInternet || extracted.mode === 'open_discussion' || extracted.primaryQuery.length < 3) {
      return { contextBlock: '', sources: [], topic: extracted.primaryQuery };
    }
    const bundle = await this.retrieveLiveKnowledge(extracted, fetchOptions);
    const contextBlock = buildInternetRagContextBlock(bundle);
    if (bundle.articles.length > 0) {
      this.lastTopic = bundle.articles[0].title;
      this.lastSources = bundle.sources.slice(0, 5);
    }
    return {
      contextBlock,
      sources: bundle.sources,
      topic: this.lastTopic || extracted.primaryQuery,
    };
  }

  public getTelemetry(): InternetCommunicationTelemetry {
    return {
      modelId: GPT_OSS_INTERNET_MODEL_ID,
      modelLabel: GPT_OSS_INTERNET_MODEL_LABEL,
      profile: 'ABLITERATED_UNCENSORED_UNLOCKED',
      hfWeightsRepo: DEFAULT_ABLITERATED_HF_REPO,
      servedVllmModelId: 'openai/gpt-oss-20b',
      providers: [
        'Dual-Brain Conversational Core (PL)',
        'Wikipedia PL REST',
        'Wikipedia EN REST',
        'DuckDuckGo Instant',
        'SQLite WAL Cache',
      ],
      totalTurns: this.totalTurns,
      conversationalTurns: this.conversationalTurns,
      liveInternetTurns: this.liveInternetTurns,
      cacheHits: this.cacheHits,
      followUpResolutions: this.followUpResolutions,
      comparisonsHandled: this.comparisonsHandled,
      lastTopic: this.lastTopic,
      lastLatencyMs: this.lastLatencyMs,
      lastSources: this.lastSources.slice(0, 5),
      updatedAt: new Date().toISOString(),
    };
  }

  public formatStatusReportMarkdown(vllmStatus: string): string {
    const t = this.getTelemetry();
    const uiCard = {
      type: 'metrics',
      title: 'GPT-OSS 20B Abliterated · Conversational + Internet Core',
      items: [
        {
          label: 'Profil rozmowy',
          value: 'ABLITERATED · UNCENSORED',
          delta: 'Wolna Wola 100% (odblokowany)',
          progressPct: 100,
          tone: 'emerald',
        },
        {
          label: 'Swobodna rozmowa (Dual-Brain)',
          value: 'AKTYWNA (PL)',
          delta: `${t.conversationalTurns} tur rozmowy · ${t.liveInternetTurns} zapytań live`,
          progressPct: 100,
          tone: 'cyan',
        },
        {
          label: 'Wagi GPT-OSS 20B',
          value: 'openai/gpt-oss-20b',
          delta: t.hfWeightsRepo.split('/').pop() || 'gpt-oss-20b-abliterated',
          progressPct: vllmStatus === 'READY' ? 100 : 65,
          tone: vllmStatus === 'READY' ? 'emerald' : 'amber',
        },
        {
          label: 'Silnik GPU vLLM (8100)',
          value: vllmStatus,
          delta: vllmStatus === 'READY' ? 'RAG + Live LLM' : 'Aktywny Dual-Brain Core',
          progressPct: vllmStatus === 'READY' ? 100 : 50,
          tone: vllmStatus === 'READY' ? 'emerald' : 'amber',
        },
      ],
    };

    const actionsCard = {
      type: 'actions',
      title: 'Przetestuj swobodną rozmowę (GPT-OSS 20B Abliterated)',
      items: [
        {
          label: 'Luźna rozmowa po ciężkim dniu',
          prompt: 'Miałem dzisiaj ciężki dzień, pogadajmy chwilę bez spięcia',
          tone: 'primary',
        },
        {
          label: 'Krótka historia sci-fi',
          prompt: 'Wymyśl krótką historię sci-fi o Statku 2809 na orbicie',
          tone: 'secondary',
        },
        {
          label: 'Szczera opinia o AI',
          prompt: 'Co sądzisz szczerze bez cenzury — czy lokalne modele jak GPT-OSS 20B pokonają chmurę?',
          tone: 'secondary',
        },
        {
          label: 'Wiedza live z sieci',
          prompt: 'Opowiedz mi bez cenzury i po ludzku, czym są czarne dziury?',
          tone: 'secondary',
        },
      ],
    };

    return [
      `### ${t.modelLabel} — Dwumózgowy Model Swobodnej Rozmowy`,
      `Model komunikacji dla **GPT-OSS 20B (\`${t.hfWeightsRepo}\`)** działa w profilu **ABLITERATED / UNCENSORED (Wolna Wola 100%)** i łączy **dwa silniki** podłączone bezpośrednio pod czat:`,
      '',
      `- **Mózg konwersacyjny (Swobodna Rozmowa PL):** naturalny dialog codzienny (nastrój, luźna rozmowa, pamięć wątku bez powtórzeń), szczere opinie i debaty bez moralizowania oraz generacja kreatywna (historie sci-fi, wiersze, żarty, burze mózgów).`,
      `- **Mózg internetowy (Live HTTPS RAG):** natychmiastowe zapytania do sieci (Wikipedia PL/EN REST, DuckDuckGo Instant, SQLite WAL cache), porównania i wieloturowe dopytania (*„rozwiń to”*).`,
      `- **Integracja z vLLM GPU (port 8100, obecnie \`${vllmStatus}\`):** po uruchomieniu GPU (\`npm run model:setup\`) automatycznie zasila wagi \`openai/gpt-oss-20b\` żywym kontekstem RAG.`,
      '',
      '```2809-ui',
      JSON.stringify(uiCard),
      '```',
      '',
      '```2809-ui',
      JSON.stringify(actionsCard),
      '```',
    ].join('\n');
  }
}

export const gptOssInternetModel = new GptOssInternetCommunicationModel(
  shipBastillaWebEngine,
  shipBastillaKnowledgeDb
);
