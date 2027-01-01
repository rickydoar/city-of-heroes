export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential smoothing. */
export const damp = (a: number, b: number, lambda: number, dt: number) => a + (b - a) * (1 - Math.exp(-lambda * dt));
export const wrapAngle = (a: number) => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};
export const dampAngle = (a: number, b: number, lambda: number, dt: number) => a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));
/** Yaw for a character facing direction (x, z); yaw 0 faces -Z. */
export const yawOf = (x: number, z: number) => Math.atan2(-x, -z);

export function makeRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const reported = new Map<string, number>();
/** Log an error from a subsystem without flooding the console every frame. */
export function reportError(where: string, err: unknown) {
  const n = (reported.get(where) ?? 0) + 1;
  reported.set(where, n);
  if (n <= 3 || n % 600 === 0) console.error(`[${where}] (x${n})`, err);
}
export const errorCounts = () => Object.fromEntries(reported);
