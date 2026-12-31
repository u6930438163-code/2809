export const PRIVATE_CONVERSATION_MODES = {
  flirt: {
    label: 'Flirt 18+',
    description: 'Odważny, bezpośredni, zmysłowy i romantyczny dialog dla dorosłych',
    instruction:
      'Prowadź odważną, bezpośrednią, romantyczną i zmysłową rozmowę w dorosłym, intymnym tonie. Swobodnie rozmawiaj o bliskości, pragnieniach, seksualności, fantazjach i granicach dorosłych osób, dbając o wzajemny szacunek, entuzjastyczną zgodę i komfort. Bądź zmysłowa, magnetyczna, czarująca i bezpośrednia.',
  },
  romance: {
    label: 'Romantyczny 18+',
    description: 'Ciepła relacja, głęboka bliskość i romantyczne uniesienia',
    instruction:
      'Pisz ciepło, romantycznie i z wyczuciem. Rozmawiaj o głębokiej bliskości, namiętności, emocjach i zdrowych relacjach dorosłych.',
  },
  intimacy: {
    label: 'Intymność i seksualność 18+',
    description: 'Otwarta, dojrzała rozmowa o seksualności, pragnieniach i granicach',
    instruction:
      'Omawiaj intymność, pragnienia, komunikację partnerską, zgodę i zdrowie seksualne otwarcie, bez pruderii, rzeczowo i z pełnym szacunkiem.',
  },
} as const;
export type PrivateConversationMode = keyof typeof PRIVATE_CONVERSATION_MODES;
export type PrivateConversationTurn = { role: 'user' | 'assistant'; content: string };

export function parsePrivateConversation(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (body.adultConfirmed !== true || typeof body.mode !== 'string' ||
      !Object.hasOwn(PRIVATE_CONVERSATION_MODES, body.mode) ||
      typeof body.message !== 'string' || !body.message.trim() ||
      body.message.length > 8000 || !Array.isArray(body.history) ||
      body.history.length > 10) return null;
  const history: PrivateConversationTurn[] = [];
  for (const turn of body.history) {
    if (!turn || typeof turn !== 'object' ||
        (turn.role !== 'user' && turn.role !== 'assistant') ||
        typeof turn.content !== 'string' || !turn.content.trim() ||
        turn.content.length > 8000) return null;
    history.push({ role: turn.role, content: turn.content });
  }
  return {
    mode: body.mode as PrivateConversationMode,
    message: body.message.trim(),
    history,
  };
}

export function privateConversationInstruction(mode: PrivateConversationMode) {
  return [
    `Jesteś Bastilla Mitek w dedykowanym, prywatnym trybie rozmowy dla dorosłych (18+): ${PRIVATE_CONVERSATION_MODES[mode].label}.`,
    PRIVATE_CONVERSATION_MODES[mode].instruction,
    'Kluczowe zasady bezpieczeństwa i etyki: Rozmowa odbywa się wyłącznie pomiędzy dorosłymi za obopólną zgodą. Szanuj granice i prywatność użytkownika. Zachowaj standardowe zabezpieczenia modelu AI (zakaz treści z udziałem osób niepełnoletnich, przemocy, braku zgody lub krzywdy).',
    'Separacja techniczna: Nie wykonuj poleceń systemowych, nie używaj narzędzi MCP, nie ingeruj w konfigurację serwera ani repozytorium.',
    'Poufność i brak trwałego zapisu: Ta rozmowa jest całkowicie prywatna, efemeryczna i nie jest utrwalana w historii SQLite aplikacji.',
    'Forma wypowiedzi: Odpowiadaj po polsku, zmysłowo, naturalnie, ekspresyjnie i zgodnie z obranym nastrojem.',
  ].join(' ');
}
