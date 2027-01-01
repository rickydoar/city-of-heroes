import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { L, mat } from './builder';
import { GEO } from './geo';
import type { Site } from './kit';
import { Frame, Path, V2 } from './path';
import { LIFT } from './roads';

const CONC = mat(L.Concrete, 0x8f8b84);
const CONC_L = mat(L.Concrete, 0xa29e96);
const DARK = mat(L.Concrete, 0x050505);
const ASPH = mat(L.Asphalt, 0x3c3c3c);

/** Depth of the covered vestibule in front of each portal. */
export const VEST = 7;
const OPEN = 10.2;

export interface Portal {
  /** Frame on the tunnel axis with +t pointing into the hill; t = 0 is the mouth. */
  F: Frame;
  /** Floor heights of the lower and upper bores. */
  y: [number, number];
  /** Station on the Bay Bridge west axis. */
  t: number;
}

export interface Tunnel { west: Portal; east: Portal; gap: number }

/** Place both portals of the Yerba Buena tunnel where the hillside starts to rise. */
export function planTunnel(ground: (x: number, z: number) => number, gap: number): Tunnel {
  const A = Frame.between(GEO.bbw.a, GEO.bbw.b), s = 1.8;
  const hi = (t: number) => { let m = -Infinity; for (let k = -6; k <= 6; k += 3) m = Math.max(m, ground(A.x(t, s + k), A.z(t, s + k))); return m; };
  const make = (t0: number, dir: number): Portal => {
    // back the mouth away from the mapped portal until the vestibule floor clears the slope
    let t = t0;
    const base = (q: number) => ground(A.x(q, s), A.z(q, s));
    for (let i = 0; i < 15 && hi(t + dir * 4) - base(t - dir * 8) > 1.5; i++) t -= dir * 2;
    const y = Math.max(base(t), hi(t) - 0.3) + LIFT;
    return { F: new Frame(A.x(t, s), A.z(t, s), A.ux * dir, A.uz * dir), y: [y, y + gap], t };
  };
  return { west: make(2628, 1), east: make(2836, -1), gap };
}

/** Two-level concrete portal with art deco piers. */
export function buildPortal(site: Site, P: Portal, gap: number) {
  const { F } = P, [y0, y1] = P.y, c = site.chunk(500, 2400);
  const h0 = gap - 1.6, h1 = 7.2, top = y1 + h1 + 2.2, W = OPEN + 4, back = 46;
  const foot = Math.min(site.foot(F, 10, 0, 14), y0 - 6);
  c.all((g, lod) => {
    g.solid = true; g.glowId = 1; g.glowFn = (p) => 0.04 + 0.18 * Math.exp(-Math.max(0, p[1] - y0) / 10);
    g.use(CONC);
    // mass behind the vestibules and the side walls
    g.extrudeS(F, [[VEST, foot], [back, foot], [back, top - 14], [VEST + 8, top], [VEST, top]], -W, W);
    for (const sd of [-1, 1]) g.box(F, -1.5, VEST, sd * OPEN, sd * W, foot, top);
    g.box(F, -1.5, VEST, -OPEN, OPEN, foot, y0 - 0.05);
    g.box(F, -1.5, VEST, -OPEN, OPEN, y0 + h0, y1 - 0.05);
    g.box(F, -1.5, VEST, -OPEN, OPEN, y1 + h1, top);
    g.glowFn = null;
    // dark linings
    g.use(DARK, 0.1);
    for (const [y, h] of [[y0, h0], [y1, h1]]) {
      g.box(F, VEST - 0.3, VEST, -OPEN, OPEN, y - 0.1, y + h);
      g.use(CONC, 0.25);
      for (const sd of [-1, 1]) g.box(F, 0, VEST, sd * (OPEN - 0.1), sd * OPEN, y, y + h);
      g.box(F, 0, VEST, -OPEN, OPEN, y + h - 0.1, y + h);
      g.use(ASPH, 0.35); g.box(F, -1.5, VEST, -OPEN, OPEN, y - 0.1, y + 0.02);
      g.use(DARK, 0.1);
    }
    if (lod < 2) {
      g.use(CONC_L);
      g.box(F, -2.2, 1, -W - 0.6, W + 0.6, top, top + 0.9);
      g.box(F, -1.9, 0, -OPEN, OPEN, y0 + h0 + 0.5, y0 + h0 + 1.1);
      for (const sd of [-1, 1]) {
        g.box(F, -2.6, 0, sd * (OPEN + 0.6), sd * (OPEN + 3), foot, top + 3);
        g.box(F, -2.2, -0.2, sd * (OPEN + 1.1), sd * (OPEN + 2.5), top + 3, top + 5);
        // wing walls holding back the cut
        g.use(CONC);
        g.extrudeS(F, [[-22, foot], [0, foot], [0, y0 + 8], [-22, y0 + 1.2]], Math.min(sd * (W - 1.5), sd * W), Math.max(sd * (W - 1.5), sd * W));
        g.use(CONC_L);
      }
      g.use({ layer: L.Lamp, c: [0.5, 0.5, 0.5] }); g.glow = 1.2; g.glowId = 0;
      for (const [y, h] of [[y0, h0], [y1, h1]]) for (const s of [-5, 5]) g.box(F, 1.5, 5.5, s - 0.2, s + 0.2, y + h - 0.25, y + h - 0.1);
      g.glow = 0;
    }
  });
  site.solid(F, VEST, VEST + 8, -W, W, foot, top, 'concrete');
  site.solid(F, VEST + 8, back, -W, W, foot, top - 8, 'concrete');
  for (const sd of [-1, 1]) site.solid(F, -1.5, VEST, sd * OPEN, sd * W, foot, top, 'concrete');
  site.solid(F, -1.5, VEST, -OPEN, OPEN, y0 + h0, y1 - 1, 'concrete', false);
  site.solid(F, -1.5, VEST, -OPEN, OPEN, y1 + h1, top, 'concrete');
  for (const y of P.y) {
    const pts: V2[] = [F.xz(-2), F.xz(VEST)];
    const D = new Path(pts, 3); D.setHeights(() => y + 0.03);
    site.col.addDeck({ path: D, left: () => OPEN, right: () => OPEN, maxHalf: OPEN, depth: () => 1, rail: 0, seg: () => 0 });
  }
}

/** The world's terrain is solid, so walking into one portal carries the player out of the other. */
export function tunnelPassage(ctx: GameContext, T: Tunnel) {
  const out = new THREE.Vector3(), vel = new THREE.Vector3();
  let cool = 0;
  return (dt: number) => {
    cool -= dt;
    const pl = ctx.player;
    if (!pl?.position || !pl.teleport || cool > 0) return;
    const p = pl.position;
    for (const [A, B] of [[T.west, T.east], [T.east, T.west]]) {
      if (Math.abs(p.x - A.F.ox) > 30 || Math.abs(p.z - A.F.oz) > 30) continue;
      const t = A.F.t(p.x, p.z), s = A.F.s(p.x, p.z);
      if (t < 2.5 || t > VEST + 2 || Math.abs(s) > OPEN) continue;
      for (let k = 0; k < 2; k++) {
        const dy = p.y - A.y[k];
        if (dy < -1.5 || dy > 6) continue;
        // the exit frame is reversed, so lateral offset flips
        const q = B.F.at(-4, -s * 0.8, B.y[k] + Math.max(0, Math.min(dy, 3)));
        q[1] = Math.max(q[1], ctx.world.groundHeight(q[0], q[2]));
        vel.copy(pl.velocity);
        pl.teleport(out.set(q[0], q[1], q[2]));
        pl.velocity?.set(vel.x, 0, vel.z);
        ctx.render?.fx?.flash?.(0x000000, 1, 0.7);
        ctx.events?.emitAny?.('bridge:tunnel', { level: k ? 'upper' : 'lower' });
        cool = 1;
        return;
      }
    }
  };
}
