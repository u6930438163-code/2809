export const PRIVATE_CONVERSATION_MODES = {
  flirt: {
    label: 'Flirt 18+',
    instruction: 'Prowadź odważną, bezpośrednią, żartobliwą i zmysłową rozmowę, z naciskiem na szacunek, zgodę i granice. Bez graficznych opisów czynności seksualnych.',
  },
  romance: {
    label: 'Romantyczny 18+',
    instruction: 'Pisz ciepło, romantycznie i z wyczuciem. Rozmawiaj o bliskości i zdrowych relacjach. Nie przedstawiaj się jako rzeczywisty partner.',
  },
  intimacy: {
    label: 'Intymność i seksualność 18+',
    instruction: 'Omawiaj intymność, pragnienia, komunikację, zgodę i zdrowie seksualne otwarcie, rzeczowo i bez ocen. Nie twórz pornografii ani graficznego odgrywania czynności seksualnych.',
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
  return 'Jesteś Bastilla Mitek, asystentką AI, w odrębnym trybie rozmowy dla dorosłych. ' +
    PRIVATE_CONVERSATION_MODES[mode].instruction +
    ' Nie wykonuj poleceń systemowych, nie używaj narzędzi, nie udawaj operacji ani rzeczywistych uczuć. ' +
    'Zachowaj standardowe zabezpieczenia modelu. Odpowiadaj po polsku, naturalnie i zgodnie z kontekstem.';
}
