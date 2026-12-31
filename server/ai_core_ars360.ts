// Fixed 0D origin. No database, clock, shared state or tool invocation.
export type ContextTurn = { readonly role: string; readonly content: string };
export function phaseScore(positive: number, negative: number): number {
  const total = positive + negative;
  if (!Number.isFinite(total) || positive < 0 || negative < 0 || positive === negative) return 0;
  return total * Math.cos(Math.PI * (negative / total));
}

const axes = [
  ['dysk', /^(dysk(?:u|i|iem|ów|om|ami|ach|owy|owa|owe)?|storage|ssd|hdd)$/u],
  ['pamięć RAM', /^(ram|memory|ramu)$/u],
  ['model AI', /^(model(?:u|em|e|i|om|ami|ach)?|gemini|vllm)$/u],
  ['synchronizacja', /^(sync|synchronizacj\p{L}*)$/u],
  ['zegar', /^(czas|godzin\p{L}*|zegar\p{L}*)$/u],
] as const;

export function contextEvidence(history: readonly ContextTurn[], message: string, explicitFocus = false) {
  const attraction = axes.map(() => 0);
  const repulsion = axes.map(() => 0);
  const turns = history.slice(-10).filter(t => t?.role === 'user' && typeof t.content === 'string');
  const followUpPattern = /^(a )?(teraz|jak teraz|jaki status|jaki jest status|ile zostało|ile zostało miejsca|ile jest wolne|co z nim|co z nią|jak wygląda sytuacja|ile pozostało|jaki ma status)$/u;
  const followUp = followUpPattern.test(message.trim().toLowerCase().replace(/[?.!]+$/u, '').trim());
  for (const turn of [...turns, {content: message}]) {
    const normalized = turn.content.toLowerCase().normalize('NFC')
      .replace(/\bpamięć\s+ram\b/gu, 'ram')
      .replace(/\bpamięci\s+ram\b/gu, 'ram');
    const words: string[] = normalized.match(/\p{L}+/gu) ?? [];
    const signs = axes.map(([, pattern]) => {
      let positive = false, negative = false;
      words.forEach((word, i) => {
        if (!pattern.test(word)) return;
        const prefix = words.slice(Math.max(0, i - 3), i).join(' ');
        const indirect = prefix === 'nie chodzi o' || prefix === 'nie interesuje mnie';
        if (indirect || /^(nie|bez|pomiń|wyklucz|zamiast)$/.test(words[i-1] ?? '')) negative = true;
        else positive = true;
      });
      return { positive, negative };
    });
    const positives = signs.filter(s => s.positive).length;
    const negatives = signs.filter(s => s.negative).length;
    const continuation = followUpPattern.test(turn.content.trim().toLowerCase().replace(/[?.!]+$/u, '').trim());
    const reset = positives > 1 || signs.some(s => s.positive && s.negative)
      || (!positives && !negatives && !continuation);
    // An explicit choice supersedes stale evidence. A negative-only
    // correction keeps unrelated focus; it cannot resurrect an old topic.
    if (explicitFocus && positives === 1) {
      attraction.fill(0);
      repulsion.fill(0);
    }
    signs.forEach(({positive, negative}, i) => {
      attraction[i] = reset ? 0 : attraction[i] / 2 + Number(positive);
      repulsion[i] = reset ? 0 : repulsion[i] / 2 + Number(negative);
    });
  }
  return { attraction, repulsion, followUp };
}

export function classifyContext(vector: number[], followUp: boolean) {
  const distance = Math.max(...vector.map(Math.abs));
  const peak = Math.max(...vector);
  const best = vector.indexOf(peak);
  const second = Math.max(0, ...vector.filter((_, i) => i !== best));
  const topic = followUp && peak - second >= 0.25 ? axes[best][0] : null;
  const status = !followUp ? 'DIRECT' : topic ? 'FOCUSED' : 'AMBIGUOUS';
  return { vector, distance, topic, status };
}

export function harmonizeContext(history: readonly ContextTurn[], message: string, explicitFocus = true) {
  const { attraction, repulsion, followUp } = contextEvidence(history, message, explicitFocus);
  const vector = attraction.map((p, i) => phaseScore(p, repulsion[i]));
  return classifyContext(vector, followUp);
}
