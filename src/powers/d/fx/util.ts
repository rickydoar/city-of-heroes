import * as THREE from 'three';
import type { Quality } from '@/contracts';

export type V3 = THREE.Vector3;
export type Col = THREE.ColorRepresentation;
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = Object.freeze(new THREE.Vector3(0, 1, 0)) as THREE.Vector3;
export const TAU = Math.PI * 2;
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const pick = <T>(a: readonly T[]): T => a[(Math.random() * a.length) | 0];
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (a: number, b: number, k: number, dt: number) => lerp(a, b, 1 - Math.exp(-k * dt));
export const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3;
export const easeIn = (t: number) => clamp(t) ** 3;
export const easeBack = (t: number) => { const c = 1.9, u = clamp(t) - 1; return 1 + (c + 1) * u * u * u + c * u * u; };
export const yawOf = (d: V3) => Math.atan2(-d.x, -d.z);
export const dirOf = (yaw: number, out = v3()) => out.set(-Math.sin(yaw), 0, -Math.cos(yaw));
export const flat = (d: V3, out = v3()) => { out.set(d.x, 0, d.z); return out.lengthSq() < 1e-8 ? out.set(0, 0, -1) : out.normalize(); };
export const randDir = (out = v3()) => { const y = rnd(-1, 1), a = rnd(0, TAU), r = Math.sqrt(1 - y * y); return out.set(Math.cos(a) * r, y, Math.sin(a) * r); };
export const ringDir = (a: number, out = v3()) => out.set(Math.cos(a), 0, Math.sin(a));
export const angleDiff = (a: number, b: number) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

const cache = new Map<Col, THREE.Color>();
export function col(c: Col): THREE.Color {
  if (c instanceof THREE.Color) return c;
  let k = cache.get(c);
  if (!k) { k = new THREE.Color(c); cache.set(c, k); }
  return k;
}

/** Exposure compensation for emissive output; shared by every effect in the pack. */
export const uEmit = { value: 1 };
export const KEEP_ALPHA = { blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };

export const QUALITY: Record<Quality, number> = { low: 0.35, medium: 0.6, high: 1, ultra: 1.4 };

export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Cheap 3D value noise for geometry sculpting. */
export function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const h = (a: number, b: number, c: number) => { let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1440662683); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  return lerp(
    lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), u), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
}
export const fbm3 = (x: number, y: number, z: number, o = 4) => { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < o; i++) { s += a * noise3(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2.03; } return s / n; };

// ---------- assets ----------
export const assetUrl = (f: string) => (import.meta.env?.BASE_URL ?? './') + 'powers/d/' + f;
export interface Pbr { map: THREE.Texture; normalMap: THREE.Texture; arm: THREE.Texture }
let tex: ReturnType<typeof loadTex> | null = null;
function loadTex() {
  const L = new THREE.TextureLoader();
  const pending: Promise<unknown>[] = [];
  const load = (f: string, srgb = false, repeat = true, flip = true) => {
    let done!: () => void; pending.push(new Promise<void>((r) => (done = r)));
    const t = typeof document === 'undefined' ? (done(), new THREE.Texture()) : L.load(assetUrl(f), () => done(), undefined, () => done());
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.flipY = flip; t.anisotropy = 4;
    return t;
  };
  const pbr = (n: string, gltf = false): Pbr => ({ map: load(`${n}_albedo.jpg`, true, !gltf, !gltf), normalMap: load(`${n}_normal.jpg`, false, !gltf, !gltf), arm: load(`${n}_arm.jpg`, false, !gltf, !gltf) });
  return {
    noise: load('noise.png'), smoke: load('fx_smoke.jpg', false, false, false), volA: load('fx_vol_a.jpg', false, false, false), volB: load('fx_vol_b.jpg', false, false, false), fire: load('fx_fire.jpg', false, false, false),
    decals: load('decals.jpg', false, false, false), lava: load('lava_emit.jpg', true),
    scan: pbr('scan', true), rock: pbr('rock'), concrete: pbr('concrete'), asphalt: pbr('asphalt'), dirt: pbr('dirt'), sand: pbr('sand'), rubble: pbr('rubble'),
    ready: Promise.all(pending),
  };
}
export const textures = () => (tex ??= loadTex());
