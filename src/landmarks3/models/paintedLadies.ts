import { type Builder, type Surf, type P2, CUT, toPts, obb, centroid, rect } from '../builder';
import { S, shade, mixc, pane, windowIn, holedWall, casing, stairs, gableRoof, hipRoof, decal, shrub, cornice, block, gridFacade, lamp, metal, type Hole } from '../kit';
import type { LandmarkDef, Geo } from '../types';

interface House { body: number; trim: number; accent: number; accent2: number; roof: number; stair: number; gable: 'pair' | 'single' | 'tri' | 'lattice'; bay: 'left' | 'right' | 'round'; door: number; garage?: boolean; porch: 'arch' | 'post' | 'spindle' }

// North to south (722 excluded): 720, 718, 716, 714, 712, 710 Steiner.
const ROW: House[] = [
  { body: 0xa89a80, trim: 0xe6e1d4, accent: 0x8c7a62, accent2: 0x6e5a48, roof: 0x4a4a4c, stair: 0x9a948a, gable: 'single', bay: 'left', door: 0x5a3a2a, porch: 'spindle' },
  { body: 0xa3a68c, trim: 0xe4e0d2, accent: 0x7f8a72, accent2: 0xc8c2a8, roof: 0x55504a, stair: 0x8e8a80, gable: 'single', bay: 'right', door: 0x3e4a3a, porch: 'spindle', garage: true },
  { body: 0xd2b878, trim: 0xece6d8, accent: 0x8e3a30, accent2: 0x4e5a6e, roof: 0x7a4e3c, stair: 0x8e3a30, gable: 'tri', bay: 'right', door: 0x7a2e28, porch: 'arch' },
  { body: 0xb4b4b6, trim: 0xe8e6e0, accent: 0x8a8c94, accent2: 0x6a5a50, roof: 0x6e4a3e, stair: 0x8a8a88, gable: 'tri', bay: 'right', door: 0x4a4048, porch: 'post' },
  { body: 0x9fb2b4, trim: 0xeae8e2, accent: 0x6f8696, accent2: 0xc9d2d0, roof: 0x48494c, stair: 0xb8bcbc, gable: 'pair', bay: 'right', door: 0x3a4a5a, porch: 'arch' },
  { body: 0xa8967a, trim: 0xe8e2d4, accent: 0x8a6e50, accent2: 0xc4a860, roof: 0x4c4c4e, stair: 0x9c9484, gable: 'lattice', bay: 'right', door: 0x4e3a2c, porch: 'spindle', garage: true },
];

const ROT = 0.157 - Math.PI / 2; // fronts face west toward Alamo Square

function spindleRow(b: Builder, x0: number, x1: number, y: number, h: number, z: number, s: Surf) {
  if (b.lo) return;
  b.with(s, () => b.aabb(x0, y, z - 0.03, x1, y + 0.06, z + 0.03, ''));
  b.with({ ...s, kind: 'cutout', aux: CUT.spindles }, () => b.panel(x0, y, x1, y + h, z, [[0, 0], [x1 - x0, 0], [x1 - x0, h], [0, h]]));
}
function bracket(b: Builder, x: number, y: number, z: number, s: number) {
  if (!b.hi) return;
  b.push(); b.move(x, y, z); b.rotY(-Math.PI / 2);
  b.extrude([[0, 0], [0, -s * 1.4], [s * 0.2, -s * 1.4], [s * 0.3, -s * 0.8], [s * 0.6, -s * 0.4], [s, -s * 0.25], [s, 0]], -0.05, 0.05, { back: true });
  b.pop();
}
function turnedPost(b: Builder, x: number, y: number, z: number, h: number) {
  if (!b.hi) { b.box(x, y, z, 0.14, h, 0.14); return; }
  b.box(x, y, z, 0.18, 0.9, 0.18);
  b.lathe(x, y + 0.9, z, [[0.08, 0], [0.06, 0.1], [0.085, 0.3], [0.06, 0.6], [0.055, h - 1.5], [0.08, h - 1.4], [0.06, h - 1.3], [0.08, h - 1.2]], 8);
  b.box(x, y + h - 0.3, z, 0.18, 0.3, 0.18);
}
function panelStrip(b: Builder, x0: number, x1: number, y: number, h: number, z: number, trim: Surf, fill: Surf) {
  if (!b.hi) { if (!b.lo) b.with(fill, () => b.panel(x0, y, x1, y + h, z + 0.01)); return; }
  const n = Math.max(1, Math.round((x1 - x0) / 0.45)), w = (x1 - x0) / n;
  b.with(trim, () => b.aabb(x0, y, z, x1, y + h, z + 0.03, 'k'));
  b.with(fill, () => { for (let i = 0; i < n; i++) b.panel(x0 + i * w + 0.07, y + 0.08, x0 + (i + 1) * w - 0.07, y + h - 0.08, z + 0.035); });
}

/** One storey of a canted bay window. */
function bay(b: Builder, x0: number, x1: number, y: number, h: number, dep: number, H: House, body: Surf, trim: Surf, acc: Surf, frame: Surf) {
  const c = Math.min(0.75, (x1 - x0) * 0.22);
  const pts: P2[] = [[x0, 0], [x0 + c, dep], [x1 - c, dep], [x1, 0]];
  for (let i = 0; i < 3; i++) b.edge(pts[i], pts[i + 1], y, (len) => {
    const m = i === 1 ? 0.22 : 0.16, wy0 = 0.75, wy1 = h - 0.55;
    b.set(body);
    holedWall(b, 0, 0, len, h, [[m, wy0, len - m, wy1]], 0, 0.8);
    windowIn(b, m, wy0, len - m, wy1, { depth: 0.12, frame, trim, wall: body, cols: i === 1 ? 2 : 1, rows: 2 });
    if (!b.lo) {
      b.with(trim, () => { casing(b, m, wy0, len - m, wy1, 0.1, 0.04); b.aabb(0, 0, 0, 0.1, h, 0.05, 'k'); b.aabb(len - 0.1, 0, 0, len, h, 0.05, 'k'); });
      panelStrip(b, 0.12, len - 0.12, 0.15, 0.45, 0, trim, acc);
      b.with(acc, () => b.panel(0.1, wy1 + 0.12, len - 0.1, h - 0.12, 0.015));
    }
  });
  b.with(trim, () => {
    b.sweep(pts, y + h - 0.25, cornice(0.22, 0.3, b.lod), false);
    b.sweep(pts, y, [[0, -0.1], [0.08, -0.05], [0.08, 0.1], [0, 0.12]], false);
    b.cap(pts, y + h + 0.05);
    b.with({ ...trim, ao: 0.5 }, () => b.cap(pts, y - 0.1, false));
  });
}

function house(b: Builder, H: House, W: number, D: number, idx: number) {
  const body = S('siding', H.body, { wear: 0.25 }), trim = S('paint', H.trim, { wear: 0.2, rough: 0.45 }), acc = S('paint', H.accent, { wear: 0.25 }), acc2 = S('paint', H.accent2, { wear: 0.25 });
  const frame = S('paint', shade(H.trim, 0.95), { rough: 0.4 }), roof = S('shingle', H.roof, { wear: 0.5 });
  const hw = W / 2, G = 2.5, F = 3.4, top = G + 2 * F, rise = 3.3;
  const gr = b.groundRange(0, -D / 2, W, D);
  const bot = Math.min(gr.min, 0) - 2;
  const left = H.bay === 'left';
  const bayW = W * 0.56;
  const bx0 = left ? -hw + 0.25 : hw - 0.25 - bayW, bx1 = bx0 + bayW;
  const px0 = left ? bx1 + 0.2 : -hw + 0.3, px1 = left ? hw - 0.3 : bx0 - 0.2;
  const pc = (px0 + px1) / 2;

  // shell
  b.set(body);
  b.aabb(-hw, bot, -D, hw, top, 0, 'fbt');
  b.with(S('concrete', 0x8a857c, { wear: 0.6 }), () => b.aabb(-hw - 0.02, bot, -D - 0.02, hw + 0.02, 0.15, 0.02, 'bt'));
  // side + rear windows
  const sideWins = (len: number) => {
    for (let f = 0; f < 2; f++) for (let x = 3; x < len - 1.5; x += 4.2) {
      const y = G + f * F + 0.9;
      if (b.hi) { b.with(trim, () => casing(b, x, y, x + 1, y + 1.8, 0.1, 0.05)); pane(b, x, y, x + 1, y + 1.8, 0.02); b.with(frame, () => b.panel(x, y + 0.88, x + 1, y + 0.94, 0.04)); }
      else if (!b.lo) pane(b, x, y, x + 1, y + 1.8, 0.03);
    }
  };
  b.at(hw, 0, -0.5, Math.PI / 2, () => sideWins(D - 1));
  b.at(-hw, 0, -D, -Math.PI / 2, () => sideWins(D - 1));
  b.at(hw, 0, -D, Math.PI, () => { for (let f = 0; f < 2; f++) for (const x of [1.2, W - 2.4]) { pane(b, x, G + f * F + 0.9, x + 1.2, G + f * F + 2.7, 0.03); if (b.hi) b.with(trim, () => casing(b, x, G + f * F + 0.9, x + 1.2, G + f * F + 2.7)); } });

  // front wall
  const door: Hole = [pc - 0.6, G, pc + 0.6, G + 2.7];
  const up: Hole = [pc - 0.65, G + F + 0.75, pc + 0.65, G + 2 * F - 0.55];
  const gar: Hole = H.garage ? [bx0 + 0.5, 0.05, bx1 - 0.5, G - 0.35] : [bx0 + 0.9, 0.8, bx1 - 0.9, G - 0.6];
  b.set(body);
  b.panel(-hw, bot, hw, 0);
  holedWall(b, -hw, 0, hw, top, [door, up, gar], 0, 0.75);
  windowIn(b, ...up, { depth: 0.15, frame, trim, wall: body, rows: 2, head: 'cornice' });
  if (H.garage) {
    if (!b.lo) b.with({ ...body, ao: 0.6 }, () => { b.quad([gar[0], gar[1], 0], [gar[0], gar[1], -0.3], [gar[0], gar[3], -0.3], [gar[0], gar[3], 0]); b.quad([gar[2], gar[1], -0.3], [gar[2], gar[1], 0], [gar[2], gar[3], 0], [gar[2], gar[3], -0.3]); b.quad([gar[0], gar[3], 0], [gar[0], gar[3], -0.3], [gar[2], gar[3], -0.3], [gar[2], gar[3], 0]); });
    decal(b, 'garage', gar[0], gar[1], gar[2], gar[3], b.lo ? 0.03 : -0.3, { color: mixc(H.trim, H.body, 0.5), ao: 0.8 });
  } else windowIn(b, ...gar, { depth: 0.15, frame, trim, wall: body, cols: 3, rows: 1 });

  // recessed entry
  if (!b.lo) {
    b.with({ ...acc2, tex: 'paint', ao: 0.55 }, () => {
      b.quad([door[0], door[1], 0], [door[0], door[1], -1], [door[0], door[3], -1], [door[0], door[3], 0]);
      b.quad([door[2], door[1], -1], [door[2], door[1], 0], [door[2], door[3], 0], [door[2], door[3], -1]);
      b.quad([door[0], door[3], 0], [door[0], door[3], -1], [door[2], door[3], -1], [door[2], door[3], 0]);
      b.floor(door[0], -1, door[2], 0, G);
    });
  }
  const dz = b.lo ? 0.03 : -1;
  decal(b, 'door', door[0], G, door[2], G + 2.2, dz, { color: mixc(H.door, 0xffffff, 0.55), ao: 0.7 });
  pane(b, door[0], G + 2.2, door[2], door[3], dz, 3, 0.7);
  if (!b.lo) b.with(lamp(0xffc080, 1.2), () => b.box(door[2] + 0.25, G + 2, 0.08, 0.14, 0.24, 0.14, ''));
  b.light(door[2] + 0.25, G + 2.1, 0.3, 0xffc080, { glare: 0.8, intensity: idx % 3 === 1 ? 12 : 0, range: 10 });

  // bays
  for (let f = 0; f < 2; f++) bay(b, bx0, bx1, G + f * F, F, 0.85, H, body, trim, f ? acc : acc2, frame);
  b.with(trim, () => { for (const x of [bx0 + 0.8, bx1 - 0.8]) bracket(b, x, G - 0.1, 0, 0.7); });

  // porch
  const pd = 1.5;
  b.with(S('wood', 0x8a847a), () => b.aabb(px0, G - 0.2, 0, px1, G, pd, 'k'));
  b.with(S('siding', shade(H.body, 0.85), { ao: 0.8 }), () => b.aabb(px0 + 0.05, bot, 0, px1 - 0.05, G - 0.2, pd - 0.05, 'bkt'));
  const porchTop = (y: number, upper: boolean) => {
    b.with(trim, () => {
      turnedPost(b, px0 + 0.1, y, pd - 0.1, F - 0.3); turnedPost(b, px1 - 0.1, y, pd - 0.1, F - 0.3);
      b.aabb(px0 - 0.05, y + F - 0.4, 0, px1 + 0.05, y + F, pd + 0.05, 'k');
      if (H.porch === 'arch' && !upper && !b.lo) {
        const r = (px1 - px0) / 2 - 0.15, ys = y + F - 0.4 - r * 0.8;
        const pts: P2[] = [[px0 + 0.1, ys - 0.3]];
        for (let k = 0; k <= 10; k++) { const a = Math.PI - k / 10 * Math.PI; pts.push([pc + Math.cos(a) * r, ys + Math.sin(a) * r * 0.8]); }
        pts.push([px1 - 0.1, ys - 0.3], [px1 - 0.1, y + F - 0.4], [px0 + 0.1, y + F - 0.4]);
        b.extrude(pts, pd - 0.16, pd - 0.06, { back: true });
      } else { bracket(b, px0 + 0.1, y + F - 0.4, pd - 0.1, 0.3); }
    });
    if (H.porch !== 'arch' || upper) spindleRow(b, px0 + 0.15, px1 - 0.15, y + F - 0.75, 0.35, pd - 0.1, trim);
    b.with(acc, () => b.panel(px0, y + F - 0.32, px1, y + F - 0.1, pd + 0.06));
    if (upper && !b.lo) {
      b.with(trim, () => b.aabb(px0, y + 0.85, pd - 0.15, px1, y + 0.93, pd - 0.05, ''));
      b.with({ ...trim, kind: 'cutout', aux: CUT.baluster }, () => {
        b.panel(px0 + 0.1, y, px1 - 0.1, y + 0.88, pd - 0.1, [[0, 0], [px1 - px0, 0], [px1 - px0, 0.99], [0, 0.99]]);
        for (const x of [px0 + 0.1, px1 - 0.1]) b.quad([x, y, 0], [x, y, pd - 0.1], [x, y + 0.88, pd - 0.1], [x, y + 0.88, 0], [[0, 0], [pd, 0], [pd, 0.99], [0, 0.99]]);
      });
    }
  };
  porchTop(G, false);
  if (H.porch !== 'arch' || idx === 2) porchTop(G + F, true);
  else if (!b.lo) b.with({ ...trim, kind: 'cutout', aux: CUT.baluster }, () => b.panel(px0, G + F, px1, G + F + 0.8, pd, [[0, 0], [px1 - px0, 0], [px1 - px0, 0.99], [0, 0.99]]));
  if (!b.lo) b.with(trim, () => { casing(b, door[0], door[1], door[2], door[3], 0.12, 0.05); casing(b, up[0], up[1], up[2], up[3], 0.12, 0.05); });

  // front stair
  const sw = Math.min(1.7, px1 - px0 - 0.3), gz = b.groundAt(pc, pd + 3.5);
  const sb = Math.min(gz, G - 1.2);
  let end = pd;
  b.with(S('concrete', 0xb4b0a8, { wear: 0.4 }), () => { end = stairs(b, pc - sw / 2, pc + sw / 2, G, sb, pd, 0.28, 0.18, sb - 2); });
  b.with(S('paint', H.stair, { wear: 0.4 }), () => {
    for (const x of [pc - sw / 2 - 0.12, pc + sw / 2 + 0.12]) {
      b.push(); b.move(x, 0, 0); b.rotY(-Math.PI / 2);
      b.extrude([[pd, sb - 2], [end + 0.2, sb - 2], [end + 0.2, sb + 0.8], [pd + 0.3, G + 0.8], [pd, G + 0.8]], -0.12, 0.12, { back: true });
      b.pop();
      if (!b.lo) b.with(trim, () => { b.beam([x, G + 0.84, pd + 0.3], [x, sb + 0.84, end + 0.2], 0.32, 0.08, true); b.box(x, sb, end + 0.2, 0.36, 1.1, 0.36); });
    }
  });

  // trim bands, corner boards, cornice
  b.with(trim, () => {
    b.aabb(-hw, G - 0.15, 0, hw, G + 0.05, 0.08, 'k');
    b.aabb(-hw, G + F - 0.1, 0, hw, G + F + 0.05, 0.06, 'k');
    b.aabb(-hw, 0, 0, -hw + 0.18, top, 0.05, 'k'); b.aabb(hw - 0.18, 0, 0, hw, top, 0.05, 'k');
    b.sweep(rect(0, -D / 2, W, D), top - 0.3, cornice(0.35, 0.4, b.lod));
    if (b.hi) for (let x = -hw + 0.3; x < hw - 0.2; x += 0.9) bracket(b, x, top - 0.25, 0, 0.28);
    if (b.hi) for (let x = -hw + 0.1; x < hw; x += 0.25) b.aabb(x, top - 0.42, 0, x + 0.12, top - 0.3, 0.1, 'kt');
  });

  // gable
  const gableFill = H.gable === 'lattice' ? acc : H.gable === 'pair' ? acc2 : S('siding', H.body, { wear: 0.3 });
  gableRoof(b, 0, top + 0.1, -D / 2, W, D, rise, roof, gableFill, 0.35, { trim, thick: 0.2 });
  const gy = top + 0.1;
  b.with(trim, () => {
    b.aabb(-hw - 0.2, gy - 0.05, 0, hw + 0.2, gy + 0.15, 0.4, 'k');
    if (!b.lo) {
      b.lathe(0, gy + rise - 0.6, 0.42, [[0.03, 0], [0.08, 0.3], [0.05, 0.6], [0.09, 0.9], [0.04, 1.3], [0.01, 1.9]], 6);
      b.beam([-hw - 0.3, gy - 0.25, 0.4], [0, gy + rise + 0.05, 0.4], 0.1, 0.3); b.beam([0, gy + rise + 0.05, 0.4], [hw + 0.3, gy - 0.25, 0.4], 0.1, 0.3);
    }
  });
  const gw = (x: number, w: number, h: number) => {
    const y = gy + 0.55;
    pane(b, x - w / 2, y, x + w / 2, y + h, 0.03);
    if (!b.lo) b.with(trim, () => { casing(b, x - w / 2, y, x + w / 2, y + h, 0.1, 0.08); b.aabb(x - w / 2, y + h / 2 - 0.03, 0, x + w / 2, y + h / 2 + 0.03, 0.06, 'k'); b.aabb(x - w / 2 - 0.18, y + h + 0.1, 0, x + w / 2 + 0.18, y + h + 0.22, 0.16, 'k'); });
  };
  if (H.gable === 'pair') { gw(-0.45, 0.7, 1.3); gw(0.45, 0.7, 1.3); } else gw(0, H.gable === 'lattice' ? 1.1 : 1.2, 1.4);
  if (!b.lo) {
    if (H.gable === 'tri') b.with(acc, () => { for (const s of [-1, 1]) { const t: [number, number, number][] = [[s * 0.95, gy + 0.5, 0.02], [s * 2.3, gy + 0.5, 0.02], [s * 0.95, gy + 1.8, 0.02]]; if (s > 0) b.face(t[0], t[1], t[2]); else b.face(t[1], t[0], t[2]); } });
    if (H.gable === 'lattice') b.with({ ...trim, kind: 'cutout', aux: CUT.grid }, () => {
      for (const s of [-1, 1]) { const a = s * 0.75, c = s * 2.6; const q: [number, number, number][] = [[a, gy + 0.2, 0.04], [c, gy + 0.2, 0.04], [c, gy + 0.6, 0.04], [a, gy + 2.3, 0.04]]; b.quad(q[0], q[1], q[2], q[3], q.map((p) => [p[0] * 2, p[1] * 2] as P2)); }
    });
    if (H.gable === 'single' || H.gable === 'pair') b.with(trim, () => {
      b.beam([-1.6, gy + 2.25, 0.3], [1.6, gy + 2.25, 0.3], 0.08, 0.12);
      for (let i = -3; i <= 3; i++) b.beam([i * 0.12, gy + 2.25, 0.3], [i * 0.4 * 0.9, gy + rise - Math.abs(i) * 0.36 - 0.1, 0.3], 0.05, 0.05);
    });
  }
  // chimney
  b.with(S('brick', 0xc8b8b0, { wear: 0.6 }), () => b.box(hw * 0.5, top, -D * 0.6, 0.7, rise + 0.6, 0.9));
  if (!b.lo) b.with(S('concrete', 0x77736c), () => b.box(hw * 0.5, top + rise + 0.6, -D * 0.6, 0.85, 0.15, 1.05));

  // front garden
  const gx = (bx0 + bx1) / 2;
  if (!H.garage) for (let i = 0; i < 3; i++) { const x = bx0 + 0.7 + i * (bayW - 1.4) / 2, z = 1.6 + (i % 2) * 0.5; shrub(b, x, b.groundAt(x, z), z, 0.75 + b.rand() * 0.3); }
  else { shrub(b, left ? hw - 0.1 : -hw + 0.1, b.groundAt(gx, 2), 2.2, 0.6); }

  b.solid(0, -D / 2, W, D, bot, top + rise, { gable: rise / hw, surface: 'wood' });
  b.solid(pc, pd / 2, px1 - px0, pd, bot, G, { surface: 'wood' });
}

/** 722 Steiner, the Kavanaugh mansion: hipped roof, corner turret. */
function mansion(b: Builder, W: number, D: number) {
  const body = S('siding', 0x7d8a5c, { wear: 0.3 }), trim = S('paint', 0xd8ccb0, { wear: 0.25 }), acc = S('paint', 0x7a3e34), roof = S('shingle', 0x5e544a, { wear: 0.5 });
  const hw = W / 2, G = 1.8, F = 3.6, top = G + 2 * F;
  const bot = Math.min(b.groundRange(0, -D / 2, W, D).min, 0) - 2;
  b.set(body); b.aabb(-hw, bot, -D, hw, 0, 0, 'bt'); b.aabb(-hw, 0, -D, hw, G, 0, 'bt');
  const sides: [number, number, number, number][] = [[-hw, 0, 0, W], [hw, 0, Math.PI / 2, D], [hw, -D, Math.PI, W], [-hw, -D, -Math.PI / 2, D]];
  for (const [x, z, r, len] of sides) b.at(x, 0, z, r, () => gridFacade(b, len, G, 2, F, 3.2, 1.1, 2.1, body, { frame: trim, trim, wall: body, head: 'cornice', far: 'house', depth: 0.15, sillH: 0.8 }));
  b.with(trim, () => { b.sweep(rect(0, -D / 2, W, D), top - 0.3, cornice(0.5, 0.5, b.lod)); b.sweep(rect(0, -D / 2, W, D), G + F - 0.1, [[0, 0], [0.1, 0.05], [0.1, 0.2], [0, 0.25]]); });
  b.with(roof, () => hipRoof(b, 0, top + 0.2, -D / 2, W + 0.8, D + 0.8, 4.2));
  // front gable and turret
  gableRoof(b, 1.5, top + 0.2, -3, 5, 6, 3, roof, acc, 0.3, { trim, back: false });
  pane(b, 0.9, top + 0.7, 2.1, top + 2, 0.03);
  const tx = -hw + 1.2, tz = -0.6;
  b.with(body, () => b.cyl(tx, bot, tz, 2, top - bot + 1.5, 8, 2, false));
  b.with(roof, () => b.lathe(tx, top + 1.5, tz, [[2.4, 0], [1.6, 1.2], [0.6, 3.4], [0.02, 5.2]], b.q(16, 8, 8), { smooth: true }));
  b.with(trim, () => { b.cyl(tx, top + 1.2, tz, 2.3, 0.35, 8); b.cyl(tx, top + 6.5, tz, 0.05, 1.2, 4); });
  for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * Math.PI * 2; b.at(tx + Math.cos(a) * 1.86, 0, tz - Math.sin(a) * 1.86, a + Math.PI / 2, () => { for (let f = 0; f < 3; f++) { const y = f < 2 ? G + f * F + 0.8 : top + 0.1; const h = f < 2 ? 2 : 0.9; pane(b, -0.45, y, 0.45, y + h, 0.03); if (b.hi) b.with(trim, () => casing(b, -0.45, y, 0.45, y + h, 0.08, 0.06)); } }); }
  // porch
  b.with(S('wood', 0x80786c), () => b.aabb(-1, G - 0.2, 0, hw, G, 2.2, 'k'));
  b.with(body, () => b.aabb(-1, bot, 0, hw, G - 0.2, 2.15, 'bkt'));
  b.with(trim, () => { for (let x = -0.9; x <= hw; x += (hw + 0.8) / 3) turnedPost(b, x, G, 2.05, F - 0.3); b.aabb(-1.1, G + F - 0.3, 0, hw + 0.1, G + F, 2.3, 'k'); });
  b.with(roof, () => b.quad([-1.2, G + F, 2.4], [hw + 0.2, G + F, 2.4], [hw + 0.2, G + F + 0.8, 0], [-1.2, G + F + 0.8, 0]));
  spindleRow(b, -0.9, hw - 0.1, G + F - 0.7, 0.4, 2.05, trim);
  decal(b, 'door', 1.2, G, 2.4, G + 2.5, 0.05);
  b.with(S('concrete', 0xa8a49c), () => stairs(b, 0.9, 2.7, G, Math.min(b.groundAt(1.8, 5), G - 0.8), 2.2));
  b.light(1.8, G + 2.8, 1.5, 0xffc080, { glare: 0.9 });
  for (let i = 0; i < 3; i++) shrub(b, -hw + 1 + i * 1.3, b.groundAt(-hw + 1 + i, 2.6), 2.6, 0.8);
  b.solid(0, -D / 2, W, D, bot, top + 2, { surface: 'wood' });
  b.solid((hw - 1) / 2, 1.1, hw + 1, 2.2, bot, G, { surface: 'wood' });
}

/** The pale apartment block at the Grove Street corner. */
function apartments(b: Builder, p: P2[]) {
  const r = obb(p), wall = S('plaster', 0xcfc6b4, { wear: 0.45 }), trim = S('plaster', 0xe0d8c8, { wear: 0.4 });
  const base = block(b, p, 21, { wall, trim, style: 'punched', real: true, floorH: 3.5, bay: 3.4, win: [1.3, 1.9], cornice: 1, winOpts: { style: 0, frame: S('paint', 0xe8e4da), trim, head: 'flat' }, seed: 3 });
  b.at(r.cx, base, r.cz, ROT, () => {
    const W = r.d, D = r.w;
    for (const x of [-W / 2 + 3, W / 2 - 3]) {
      b.with(wall, () => b.box(x, 3.5, D / 2 + 0.5, 3.6, 17, 1, 'k'));
      for (let f = 1; f < 6; f++) { pane(b, x - 1.2, f * 3.5 + 0.8, x + 1.2, f * 3.5 + 2.7, D / 2 + 1.02); if (!b.lo) b.with(trim, () => { b.aabb(x - 1.9, f * 3.5, D / 2, x + 1.9, f * 3.5 + 0.2, D / 2 + 1.1, 'k'); b.aabb(x - 0.05, f * 3.5 + 0.8, D / 2 + 1, x + 0.05, f * 3.5 + 2.7, D / 2 + 1.06, 'k'); }); }
    }
    if (!b.lo) b.with(metal(0x2c2c2c, 0.5, 0.6), () => {
      for (let f = 1; f < 6; f++) {
        const y = f * 3.5 + 0.5;
        b.aabb(-2.5, y, D / 2, 2.5, y + 0.06, D / 2 + 1.1, '');
        b.beam([-2.5, y + 1, D / 2 + 1.1], [2.5, y + 1, D / 2 + 1.1], 0.04);
        b.with({ kind: 'cutout', aux: CUT.bars, color: 0x2c2c2c, tex: 'metal' }, () => b.panel(-2.5, y, 2.5, y + 1, D / 2 + 1.1, [[0, 0], [5, 0], [5, 1], [0, 1]]));
        if (f < 5) b.beam([-2, y, D / 2 + 0.6], [1.5, y + 3.5, D / 2 + 0.6], 0.6, 0.05);
      }
    });
  });
}

export const paintedLadies: LandmarkDef = {
  id: 'paintedLadies', lod: [220, 900], fragility: 1.2,
  views: [
    { name: 'classic', eye: [-62, 14, -22], at: [0, 5, -2], fov: 42 },
    { name: 'front', eye: [-75, 12, 6], at: [0, 5, -4], fov: 40 },
    { name: 'close', eye: [-17, 3.5, -12], at: [-2, 5, 0], fov: 55 },
    { name: 'air', eye: [-50, 45, 50], at: [5, 0, 0], fov: 50 },
  ],
  build(b: Builder, geo: Geo) {
    b.wear = 0.3;
    const list = (geo.buildings ?? []).map((g) => ({ g, p: toPts(g.ring) })).map((o) => ({ ...o, c: centroid(o.p) }));
    const row = list.filter((o) => o.g.roof === 'gabled').sort((a, c) => a.c[1] - c.c[1]);
    const fx = Math.sin(ROT), fz = Math.cos(ROT); // front direction
    row.forEach((o, i) => {
      const r = obb(o.p), D = Math.max(r.w, r.d), W = Math.min(r.w, r.d) - 0.15;
      const x = r.cx + fx * D / 2, z = r.cz + fz * D / 2;
      const y = b.ground(x, z) + 0.1;
      b.chunk('house' + (720 - i * 2), { hp: 70, surface: 'wood', color: ROW[i].body });
      b.aoBase = y; b.aoRange = 2.5; b.aoMin = 0.7;
      b.at(x, y, z, ROT, () => house(b, ROW[i % ROW.length], W, D, i));
    });
    for (const o of list) {
      const r = obb(o.p);
      if (o.g.roof === 'hipped') {
        const D = r.w, W = r.d - 1.5, x = r.cx + fx * D / 2, z = r.cz + fz * D / 2, y = b.ground(x, z);
        b.chunk('house722', { hp: 90, surface: 'wood', color: 0x7d8a5c });
        b.aoBase = y;
        b.at(x, y, z, ROT, () => mansion(b, W, D));
      } else if (o.g.roof !== 'gabled' && Math.hypot(o.c[0], o.c[1]) < 35) {
        b.aoRange = 0;
        if ((o.g.h ?? 0) > 20) { b.chunk('cornerBlock', { hp: 260, surface: 'concrete', color: 0xcfc6b4 }); apartments(b, o.p); }
        else {
          const k = Math.round(o.c[0] * 7 + o.c[1]);
          const col = [0xb8b0a0, 0x9aa4a8, 0xc4b49c, 0xa8a090][Math.abs(k) % 4];
          b.chunk('nb' + k, { hp: 80, surface: 'wood', color: col });
          const p = rect(0, 0, r.w - 0.3, r.d - 0.3);
          const g = b.ground(r.cx, r.cz);
          b.at(r.cx, g, r.cz, r.rot, () => {
            const h = Math.min(o.g.h ?? 10, 11) - 2;
            block(b, p, h, { wall: S('siding', col), trim: S('paint', 0xdedad0), style: 'house', base: 0, seed: k, parapet: 0, cornice: 0.4 });
            b.with(S('shingle', 0x55524e, { wear: 0.5 }), () => hipRoof(b, 0, h, 0, r.w + 0.3, r.d + 0.3, 2.6));
          });
        }
      }
    }
    b.aoRange = 0;
  },
};
