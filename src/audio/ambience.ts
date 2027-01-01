// Mixes ambience beds from where the listener is, and sprinkles one-shot city and bay sounds.
import type { GameContext } from '@/contracts';
import { Engine, Voice, P3 } from './engine';
import { DEFS } from './def';
import { clamp } from './dsp';

const BEDS = ['amb.city', 'amb.night', 'amb.bay', 'amb.wind', 'amb.park', 'amb.rain', 'amb.tension'] as const;
type Bed = (typeof BEDS)[number];

// Landmarks in world meters (same projection as the world).
const geo = (lat: number, lon: number) => ({ x: (lon + 122.4075) * 111320 * Math.cos((37.788 * Math.PI) / 180), z: -(lat - 37.788) * 110574 });
const PIER39 = geo(37.8099, -122.4103), GATE = geo(37.8199, -122.4783);

export class Ambience {
  private beds = new Map<Bed, Voice>();
  mix: Record<Bed, number> = { 'amb.city': 0, 'amb.night': 0, 'amb.bay': 0, 'amb.wind': 0, 'amb.park': 0, 'amb.rain': 0, 'amb.tension': 0 };
  water = 0; park = 0; alt = 0; night = 0; rain = 0; dread = 0; level = 1; combat = 0;
  override: Partial<Record<string, number>> | null = null;
  private scan = 0; private nextShot = 3; private nextHorn = 25;
  enabled = true;

  constructor(private e: Engine, private ctx: GameContext | null) {}

  private probe(p: P3) {
    const w = this.ctx?.world;
    if (!w) return;
    try {
      const ground = Math.max(w.groundHeight?.(p.x, p.z) ?? 0, w.seaLevel ?? 0);
      this.alt = Math.max(0, p.y - ground);
      let wet = 0, n = 0, green = 0;
      for (const r of [0, 40, 100, 200]) {
        const k = r === 0 ? 1 : 8;
        for (let i = 0; i < k; i++) {
          const a = (i / k) * Math.PI * 2, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
          const wt = r === 0 ? 3 : r === 40 ? 1.5 : r === 100 ? 1 : 0.6;
          n += wt;
          if (w.isWater?.(x, z)) wet += wt;
          else if (r <= 100) { const s = w.surfaceAt?.(x, z); if (s === 'grass' || s === 'foliage' || s === 'dirt') green += wt; }
        }
      }
      this.water = clamp((wet / n) * 2.2);
      this.park = clamp((green / n) * 2.5);
    } catch { /* world not ready */ }
    const r = this.ctx?.render;
    const tod = r?.timeOfDay;
    const u = r?.uniforms?.night?.value;
    if (typeof tod === 'number') this.night = tod < 5 || tod > 20.5 ? 1 : tod < 7 ? 1 - (tod - 5) / 2 : tod > 18.5 ? (tod - 18.5) / 2 : 0;
    else if (typeof u === 'number') this.night = clamp(u);
  }

  update(dt: number) {
    const p = this.e.listener;
    this.scan -= dt;
    if (this.scan <= 0) { this.scan = 1; this.probe(p); }
    const high = clamp((this.alt - 25) / 150);
    const low = 1 - high * 0.85;
    const urban = (1 - this.water * 0.7) * (1 - this.park * 0.7);
    const L = this.enabled ? this.level : 0;
    const t: Record<Bed, number> = {
      'amb.city': urban * low * (1 - this.night) * 0.8,
      'amb.night': (urban + this.park * 0.6) * low * this.night * 0.7,
      'amb.bay': this.water * low * 0.6,
      'amb.wind': 0.12 + high * 0.8 + this.rain * 0.3,
      'amb.park': this.park * low * (1 - this.night) * 0.8,
      'amb.rain': this.rain * 0.6,
      'amb.tension': this.dread * 0.7,
    };
    for (const b of BEDS) {
      const target = (this.override ? this.override[b] ?? 0 : t[b]) * L;
      this.mix[b] += (target - this.mix[b]) * Math.min(1, dt * 0.8);
      let v = this.beds.get(b);
      if (v?.dead) { this.beds.delete(b); v = undefined; }
      if (!v && this.mix[b] > 0.02) { v = this.e.play(DEFS.get(b)!, { loop: true, volume: this.mix[b] }, true) ?? undefined; if (v) this.beds.set(b, v); }
      else if (v) { if (this.mix[b] < 0.01 && target === 0) { v.stop(1); this.beds.delete(b); } else v.setVolume(this.mix[b]); }
    }
    if (L < 0.05) return;
    this.nextShot -= dt; this.nextHorn -= dt;
    if (this.nextHorn <= 0) {
      this.nextHorn = 50 + Math.random() * 60;
      const dGate = Math.hypot(p.x - GATE.x, p.z - GATE.z);
      if (this.water > 0.2 || dGate < 3000) this.shot(Math.random() < 0.65 ? 'amb.foghorn' : 'amb.shiphorn', 600, 1);
    }
    if (this.nextShot <= 0) {
      this.nextShot = 2.5 + Math.random() * 6;
      if (high > 0.6) return;
      const opts: [string, number][] = [];
      const day = 1 - this.night;
      if (this.water > 0.15) opts.push(['amb.gull', 5 * this.water * day + 0.3], ['amb.buoy', this.water]);
      if (Math.hypot(p.x - PIER39.x, p.z - PIER39.z) < 500) opts.push(['amb.sealion', 6]);
      if (this.park > 0.2) opts.push(['amb.bird', 5 * this.park * day], ['amb.dog', 0.5]);
      if (urban > 0.3) opts.push(['amb.horn', 2 * urban * (0.4 + day)], ['amb.carpass', 2.5 * urban], ['amb.cablecar', 0.8 * day], ['amb.siren', 0.5 + this.combat * 2], ['amb.dog', 0.4 * this.night]);
      if (this.combat > 0.3) opts.push(['explosion.distant', this.combat * 1.5], ['amb.siren', this.combat]);
      if (this.rain > 0.5) opts.push(['weather.thunder.distant', 2 * this.rain]);
      const total = opts.reduce((a, o) => a + o[1], 0);
      let pick = Math.random() * total;
      for (const [n, w] of opts) { pick -= w; if (pick <= 0 && w > 0) { this.shot(n, n === 'explosion.distant' ? 500 : n === 'amb.siren' || n.includes('thunder') ? 300 : 40 + Math.random() * 60, L); break; } }
    }
  }

  private shot(name: string, dist: number, vol: number) {
    const p = this.e.listener, a = Math.random() * Math.PI * 2;
    this.e.play(DEFS.get(name)!, { at: { x: p.x + Math.cos(a) * dist, y: p.y + 10, z: p.z + Math.sin(a) * dist }, volume: vol }, true);
  }
}
