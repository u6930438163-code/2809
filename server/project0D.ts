import { classifyContext, contextEvidence, type ContextTurn } from './ai_core_ars360';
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

// Reference implementation for geometric experiments only.
export function project0D(history: readonly ContextTurn[], message: string, explicitFocus = false) {
  const { attraction, repulsion, followUp } = contextEvidence(history, message, explicitFocus);
  // Encode topic by longitude, evidence balance by polar angle.
  // B lies on +Z at the maximum evidence strength. No evidence => no sphere.
  const strengths = attraction.map((p, i) => p + repulsion[i]);
  const sphere = sphere0D(origin, [0, 0, Math.max(...strengths)]);
  const vector = strengths.map((strength, i) => {
    if (!sphere || !strength || attraction[i] === repulsion[i]) return 0;
    const p = sphere.point(360 * i / strengths.length, repulsion[i] / strength);
    return strength * sphere.field(p);
  });
  return classifyContext(vector, followUp);
}
