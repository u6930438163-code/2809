// 0D = fixed origin in topic space. Rebuild per request, never share sessions.
// Chebyshev distance to the origin = strength of the dominant topic.
const axes = [
  ['dysk', /^(dysk\p{L}*|storage|ssd|hdd)$/u],
  ['pamięć RAM', /^(ram|memory|ramu)$/u],
  ['model AI', /^(model\p{L}*|gemini|vllm)$/u],
  ['synchronizacja', /^(sync|synchronizacj\p{L}*)$/u],
  ['zegar', /^(czas|godzin\p{L}*|zegar\p{L}*)$/u],
] as const;

export function project0D(history: readonly {role: string; content: string}[], message: string) {
  const vector = axes.map(() => 0);
  const turns = history.slice(-10).filter(t => t.role === 'user');
  const followUpPattern = /^(a )?(teraz|jak teraz|jaki status|jaki jest status|ile zostało|ile zostało miejsca|ile jest wolne|co z nim)$/u;
  const followUp = followUpPattern.test(message.trim().toLowerCase().replace(/[?.!]+$/u, '').trim());
  for (const turn of [...turns, {content: message}]) {
    const words: string[] = turn.content.toLowerCase().match(/\p{L}+/gu) ?? [];
    const hits = axes.map(([, pattern]) => words.some(w => pattern.test(w)));
    const count = hits.filter(Boolean).length;
    // Forget the previous focus on an unclassified change of subject.
    const short = turn.content.trim().toLowerCase().replace(/[?.!]+$/u, '').trim();
    const continuation = followUpPattern.test(short);
    for (let i = 0; i < vector.length; i++) {
      vector[i] = count > 1 || (count === 0 && !continuation) ? 0
        : vector[i] / 2 + (hits[i] ? 1 / count : 0);
    }
  }
  const distance = Math.max(...vector);
  const best = vector.indexOf(distance);
  const second = Math.max(...vector.filter((_, i) => i !== best));
  const topic = followUp && distance >= 0.25 && distance - second >= 0.25
    ? axes[best][0] : null;
  return { vector, distance, topic };
}
