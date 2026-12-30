import { randomBytes, randomInt } from 'node:crypto';

// Seven-segment digits drawn as strokes, with no text or answer metadata.
export function renderCaptcha(answer: string) {
  const segments = ['M1 0h12','M14 1v12','M14 15v12','M1 28h12','M0 15v12','M0 1v12','M1 14h12'];
  const masks = [63,6,91,79,102,109,125,7,127,111];
  const digits = [...answer].map((digit,i) => {
    const d = segments.filter((_,bit) => masks[Number(digit)] & (1 << bit)).join(' ');
    return `<path transform="translate(${12+i*29} ${randomInt(10,18)}) rotate(${randomInt(-12,13)} 7 14)" d="${d}"/>`;
  });
  const noise = Array.from({length:5}, () =>
    `<path d="M0 ${randomInt(54)} Q90 ${randomInt(54)} 184 ${randomInt(54)}"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="184" height="54" fill="none"><rect width="184" height="54" fill="#081826"/><g stroke="#a5f3fc" stroke-width="3.5" stroke-linecap="round">${digits.join('')}</g><g stroke="#22d3ee" opacity=".38">${noise.join('')}</g></svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

export function challenges(render = renderCaptcha) {
  const active = new Map<string,{answer:string; until:number}>();
  return {
    issue() {
      const now = Date.now();
      for (const [id,c] of active) {
        if (c.until > now) break;
        active.delete(id);
      }
      if (active.size >= 4096) return null;
      const captchaId = randomBytes(24).toString('hex');
      const answer = String(randomInt(1000000)).padStart(6,'0');
      active.set(captchaId,{answer, until:now+180000});
      return {captchaId, image:render(answer)};
    },
    consume(body?: {captchaId?:unknown; captcha?:unknown; pin?:unknown}) {
      if (typeof body?.captchaId !== 'string') return false;
      const entry = active.get(body.captchaId);
      active.delete(body.captchaId);
      return !!entry && entry.until > Date.now() && body.captcha === entry.answer && body.pin === '2809';
    }
  };
}
