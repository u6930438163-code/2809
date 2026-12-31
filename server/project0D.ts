type Point = readonly [number, number, number];
const origin: Point = [0, 0, 0];
const dot = (a: Point, b: Point) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a: Point, b: Point): Point => [
  a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0],
];
const offset = (a: Point, b: Point): Point => [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
const unit = (v: Point, r: number): Point => [v[0]/r, v[1]/r, v[2]/r];

// ARS-360: A is the centre, B is on the surface. No sample grid required.
export function sphere0D(a: Point, b: Point) {
  const axis = offset(a, b);
  const radius = Math.hypot(...axis);
  if (!Number.isFinite(radius) || radius === 0) return null;
  const n = unit(axis, radius);
  const tangent = cross(Math.abs(n[2]) < 0.9 ? [0,0,1] : [0,1,0], n);
  const u = unit(tangent, Math.hypot(...tangent));
  const v = cross(n, u);
  // All meridians from B to its antipode. Longitude is in degrees.
  function point(longitude: number, t: number): Point {
    if (!Number.isFinite(longitude) || !(t >= 0 && t <= 1)) throw new RangeError('ARS-360');
    const angle = (longitude % 360) * Math.PI / 180;
    const at = (i: 0|1|2) => {
      if (t === 0) return b[i];
      if (t === 1) return a[i] - axis[i];
      return a[i] + radius * (Math.cos(Math.PI*t)*n[i] + Math.sin(Math.PI*t)*
        (Math.cos(angle)*u[i] + Math.sin(angle)*v[i]));
    };
    return [at(0), at(1), at(2)];
  }
  // Signed alignment: +1 at B, 0 on the equator, -1 opposite B.
  function field(p: Point) {
    const d = offset(a, p);
    const length = Math.hypot(...d);
    if (!Number.isFinite(length) || !length) return 0;
    return Math.max(-1, Math.min(1, dot(n, unit(d, length))));
  }
  return { radius, point, field };
}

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
  const attraction = axes.map(() => 0);
  const repulsion = axes.map(() => 0);
  const turns = history.slice(-10).filter(t => t.role === 'user');
  const followUpPattern = /^(a )?(teraz|jak teraz|jaki status|jaki jest status|ile zostało|ile zostało miejsca|ile jest wolne|co z nim)$/u;
  const followUp = followUpPattern.test(message.trim().toLowerCase().replace(/[?.!]+$/u, '').trim());
  for (const turn of [...turns, {content: message}]) {
    const words: string[] = turn.content.toLowerCase().match(/\p{L}+/gu) ?? [];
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
    signs.forEach(({positive, negative}, i) => {
      attraction[i] = reset ? 0 : attraction[i] / 2 + Number(positive);
      repulsion[i] = reset ? 0 : repulsion[i] / 2 + Number(negative);
    });
  }
  // Encode topic by longitude, evidence balance by polar angle.
  // B lies on +Z at the maximum evidence strength. No evidence => no sphere.
  const strengths = attraction.map((p, i) => p + repulsion[i]);
  const sphere = sphere0D(origin, [0, 0, Math.max(...strengths)]);
  const vector = strengths.map((strength, i) => {
    if (!sphere || !strength || attraction[i] === repulsion[i]) return 0;
    const p = sphere.point(360 * i / axes.length, repulsion[i] / strength);
    return strength * sphere.field(p);
  });
  const distance = Math.max(...vector.map(Math.abs));
  const peak = Math.max(...vector);
  const best = vector.indexOf(peak);
  const second = Math.max(0, ...vector.filter((_, i) => i !== best));
  const topic = followUp && peak - second >= 0.25 ? axes[best][0] : null;
  return { vector, distance, topic };
}
