// Converts source vehicle glTFs into the city pack. Usage: node vehicles.mjs <srcDir> <outDir>
import { alignZ, loadDoc, readParts, bounds, xform, ground, group, lod, components, idxBounds, Layers, matTex, atlasLayer, remapUV, Pack, K, G } from './lib.mjs';

const [src, out] = process.argv.slice(2);
const layers = new Layers(), pack = new Pack();

// front: direction the source faces
const CARS = [
  { id: 'sedan', f: 'mercedes-benz-mersedes-e-class', len: 4.87, front: '-x', paint: /^Body_Color$/, glass: /Translucent_Glass/, tail: /Taillight/, head: /^Material\.005$/, drop: /Interior|Leather|Wood_Trim|Carpet|MBE_tex/ },
  { id: 'sedan2', f: 'audi-a7', len: 4.97, front: '-z', paint: /^car_color$/, glass: /^glass/, tail: /Material\.00[13]/, head: /^Material(\.002)?$/ },
  { id: 'wagon', f: 'volvo-v60', len: 4.63, front: '-z', paint: /body_paint/, glass: /win_glass/, tail: /backglass/, head: /hl_front|headlight_dso/, drop: /disk_brake|logo|frame_tex/ },
  { id: 'suv', f: 'honda-cr-v', len: 4.7, front: '+z', paint: /paintBlue/, glass: /winshield/, tail: /redLamp/, head: /^material$|^chromeLamp\.001$/, drop: /license|Material\.005/ },
  { id: 'suv2', f: 'bmw-x3', len: 4.72, front: '+z', paint: /Pintura/, glass: /^Carro_Vidros(_1)?$/, tail: /lanterna|Vidros_Vermelhos|Metal_Vermelho$/, head: /Refletor_Farol$|Metal_Farol/, drop: /Interno|Freio|logos|Vermelho_/ },
  { id: 'suv3', f: 'jeep-cherokee', len: 4.85, front: '+z', paint: /^Body$/, glass: /^Vitre(_ar)?$/, tail: /Feux_rouge/, head: /^Phare(_LED)?$/, drop: /Interieur|Motor|Disk|Frein|Phare_vitre/ },
  { id: 'crossover2', f: 'chevrolet-blazer', len: 4.86, front: '+z', paint: /carpaint/, glass: /glasstinted/, tail: /RED_GLASS|chromered/, drop: /leather|fabric|interior|glassclear|discbrake|gold/ },
  { id: 'pickup', f: 'chevrolet-silverado', len: 5.9, front: '+z', paint: /Body_paint/, glass: /M_glass/, tail: /RED_LIGHT/, head: /BLUE_LIGHT/, drop: /Seats|CUERO|Dash|Interior|m_Doors|m_Info|SPEAKERS|BLUE_BASAGE/ },
  { id: 'pickup2', f: 'ford-ranger', len: 5.36, front: '+z', paint: /carpaint/, glass: /windows_glass/, tail: /redglass|^material$/, drop: /interior|clearglass|disc|Material__29/ },
];
const ROT = { '-z': 0, '+z': Math.PI, '+x': Math.PI / 2, '-x': -Math.PI / 2 };

const avgCache = new Map();
async function avg(tex) {
  if (avgCache.has(tex)) return avgCache.get(tex);
  const { sharp } = await import('./lib.mjs');
  const { data } = await sharp(Buffer.from(tex.getImage())).resize(8, 8, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const c = [0, 0, 0, 0];
  for (let i = 0; i < 64; i++) { const a = data[i * 4 + 3] / 255; for (let k = 0; k < 3; k++) c[k] += (data[i * 4 + k] / 255) ** 2.2 * a; c[3] += a; }
  const r = [0, 1, 2].map((k) => c[k] / (c[3] || 1)); r.push(c[3] / 64);
  avgCache.set(tex, r); return r;
}

function orient(parts, front, len) {
  xform(parts, { rotY: ROT[front] });
  const b = bounds(parts);
  xform(parts, { s: len / b.size[2] });
  return ground(parts);
}

/** Find the four wheels from low geometry and tag them for spinning. */
function wheels(parts) {
  const b = bounds(parts), W = b.size[0];
  // estimate wheel boxes from candidate triangles
  const quad = (c) => (c[0] > 0 ? 1 : 0) + (c[2] > 0 ? 2 : 0);
  // tyre footprint: lowest points
  const low = [[], [], [], []];
  for (const q of parts) for (let i = 0; i < q.n; i++) { const c = [q.p[i * 3], q.p[i * 3 + 1], q.p[i * 3 + 2]]; if (c[1] < 0.06 && Math.abs(c[0]) > W * 0.2) low[quad(c)].push(c); }
  const res = [];
  const wb = low.map((l, i) => {
    if (!l.length) return null;
    const cx = l.reduce((a, c) => a + c[0], 0) / l.length, cz = l.reduce((a, c) => a + c[2], 0) / l.length;
    return { cx, cz, r: 0 };
  });
  if (wb.some((w) => !w)) return { parts, r: 0.34 };
  // radius: scan components near the footprint
  const comps = parts.map((q) => (q.kind === K.Paint || q.kind === K.TexPaint || q.kind === K.Glass ? null : components(q).map((idx) => ({ idx, b: idxBounds(q, idx) }))));
  for (const w of wb) {
    for (const cs of comps) if (cs) for (const { b: cb } of cs) {
      const d = cb.size[1];
      if (Math.abs(cb.c[2] - w.cz) < 0.12 && Math.abs(cb.c[0] - w.cx) < 0.3 && cb.min[1] < 0.05 && Math.abs(cb.size[2] - d) < 0.12 && d > 0.45 && d < 1.3) w.r = Math.max(w.r, d / 2);
    }
  }
  const R = Math.max(...wb.map((w) => w.r)) || 0.34;
  parts.forEach((q, pi) => {
    const cs = comps[pi];
    if (!cs) { res.push(q); return; }
    const rest = [], per = [[], [], [], []];
    for (const { idx, b: cb } of cs) {
      const wi = wb.findIndex((w) => Math.abs(cb.c[0] - w.cx) < 0.28 && cb.size[0] < 0.5 && cb.min[2] > w.cz - R - 0.04 && cb.max[2] < w.cz + R + 0.04 && cb.max[1] < 2 * R + 0.04);
      const dst = wi >= 0 ? per[wi] : rest;
      for (const i of idx) dst.push(i);
    }
    if (rest.length) res.push(q.withIdx(Uint32Array.from(rest)));
    per.forEach((l, i) => { if (l.length) { const w = q.withIdx(Uint32Array.from(l)); w.aux = [R, wb[i].cz, 1, 0]; res.push(w); } });
  });
  return { parts: res, r: R };
}

function finish(id, parts, hiT = 18000, loT = 2000, extra = {}) {
  const { parts: wp, r } = wheels(group(parts));
  const g = group(wp);
  const hi = lod(g, hiT, 0.006, { tries: 2 });
  // far LOD: merge everything untextured-ish per class, drop tiny bits
  const loSrc = group(g.map((q) => { const c = q.clone(); c.aux = [0, 0, 0, 0]; if (c.layer < 0) { c.rough = Math.round(c.rough * 2) / 2; c.metal = c.metal > 0.5 ? 1 : 0; } return c; }));
  let lo = lod(loSrc, loT, 0.06, { sloppy: true, min: 8, flags: ['Permissive', 'Prune'] });
  const b = bounds(hi);
  pack.add(id, hi, lo, { wheelR: +r.toFixed(3), size: b.size.map((s) => +s.toFixed(3)), ...extra });
}

const only = process.env.ONLY?.split(',');
for (const c of CARS) {
  if (only && !only.includes(c.id)) continue;
  const doc = await loadDoc(`${src}/${c.f}.glb`);
  let parts = readParts(doc, (ch, n) => !(c.drop && c.drop.test(n)));
  orient(parts, c.front, c.len);
  const B = bounds(parts), H = B.size[1];
  const kept = [];
  for (const q of parts) {
    const m = q.mat, n = q.name;
    let col = [q.col[0], q.col[1], q.col[2]];
    const alpha = m ? m.getBaseColorFactor()[3] : 1, blend = m && (m.getAlphaMode() === 'BLEND' || m.getExtension('KHR_materials_transmission'));
    const tex = m?.getBaseColorTexture();
    if (tex) { const a = await avg(tex); col = col.map((v, k) => v * a[k]); if (a[3] < 0.3 && m.getAlphaMode() !== 'OPAQUE') continue; }
    const b = q.bounds();
    if (c.paint.test(n)) { q.kind = K.Paint; q.setColor([1, 1, 1]); q.rough = 0.3; q.metal = 0.5; }
    else if (c.tail?.test(n)) { q.setColor([0.5, 0.02, 0.02]); q.glow = G.Tail; q.rough = 0.15; q.metal = 0.2; }
    else if (c.head?.test(n)) {
      // only the front portion glows
      const fr = q.filter((i, j, k) => q.centroid(i, j, k)[2] < -c.len * 0.3);
      fr.setColor([0.8, 0.85, 0.9]); fr.glow = G.Head; fr.rough = 0.1; fr.metal = 0.8;
      const bk = q.filter((i, j, k) => q.centroid(i, j, k)[2] >= -c.len * 0.3);
      bk.setColor([0.5, 0.5, 0.5]); bk.rough = 0.2; bk.metal = 1;
      kept.push(fr, bk); continue;
    } else if (c.glass.test(n)) {
      // glass materials often include lamp covers: keep the cabin, drop covers near the ends
      const cab = q.filter((i, j, k) => { const p = q.centroid(i, j, k); return p[1] > H * 0.55 || (Math.abs(p[2]) < c.len * 0.3 && p[1] > H * 0.4); });
      cab.kind = K.Glass; cab.setColor([0.01, 0.012, 0.015]); cab.rough = 0.04; cab.metal = 0.0; kept.push(cab); continue;
    } else {
      if (blend && alpha < 0.6 && !/red|tail/i.test(n)) continue;
      if (Math.max(...b.size) < 0.04) continue;
      const lum = col[0] * 0.3 + col[1] * 0.6 + col[2] * 0.1;
      if (/tire|tyre|pneu|gum|neuma|rubber/i.test(n)) { col = [0.025, 0.025, 0.025]; q.rough = 0.85; q.metal = 0; }
      else if (/chrom|crom|mirro|espelho|alu|silver|metal|rim|jante|roda/i.test(n)) { const l = Math.max(lum, /noir|preto|black/i.test(n) ? 0.08 : 0.45); col = [l, l, l * 1.02]; q.rough = 0.22; q.metal = 1; }
      else {
        col = col.map((v) => Math.min(0.8, Math.max(0.02, v)));
        q.rough = q.rough < 0.3 ? 0.3 : 0.6; q.metal = q.metal > 0.5 ? 0.8 : 0;
        if (q.metal && lum < 0.05) q.metal = 0;
      }
      q.setColor(col);
    }
    kept.push(q);
  }
  finish(c.id, kept);
}

// ---- Comrade1280 generic cars: recolourable via a paint mask ----
function paintMask(alb, dat) {
  // dominant saturated hue
  const hist = new Float32Array(36); const hsv = (i) => {
    const r = alb[i] / 255, g = alb[i + 1] / 255, b = alb[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0; if (d > 1e-4) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, mx ? d / mx : 0, mx];
  };
  for (let i = 0; i < alb.length; i += 16) { const [h, s, v] = hsv(i); if (s > 0.25 && v > 0.15) hist[Math.floor(h / 10) % 36] += s; }
  let best = 0; for (let i = 0; i < 36; i++) if (hist[i] > hist[best]) best = i;
  const H0 = best * 10 + 5, vals = [];
  const mask = new Float32Array(alb.length / 4);
  for (let i = 0; i < alb.length; i += 4) {
    const [h, s, v] = hsv(i); const dh = Math.min(Math.abs(h - H0), 360 - Math.abs(h - H0));
    const k = Math.max(0, Math.min(1, (s - 0.12) / 0.15)) * Math.max(0, Math.min(1, (40 - dh) / 15));
    mask[i / 4] = k; if (k > 0.9 && (i / 4) % 7 === 0) vals.push(v);
  }
  vals.sort((a, b) => a - b); const ref = vals[Math.floor(vals.length * 0.8)] || 0.5;
  for (let i = 0; i < alb.length; i += 4) {
    const k = mask[i / 4], v = Math.max(alb[i], alb[i + 1], alb[i + 2]) / 255;
    const g = Math.min(255, (v / ref) * 225);
    for (let j = 0; j < 3; j++) alb[i + j] = alb[i + j] * (1 - k) + g * k;
    alb[i + 3] = k * 255;
    dat[i + 2] = dat[i + 2] * (1 - k) + 80 * k; dat[i + 3] = dat[i + 3] * (1 - k) + 120 * k;
  }
}

async function textured(id, parts, len, front, o = {}) {
  orient(parts, front, len);
  const mats = [...new Set(parts.map((q) => q.mat))];
  const isGlass = (m) => /glass/i.test(m.getName());
  const texMats = mats.filter((m) => m.getBaseColorTexture() && !isGlass(m) && !(o.noDecal && /decal/i.test(m.getName())));
  const area = (m) => parts.filter((q) => q.mat === m).reduce((a, q) => a + q.tris, 0);
  texMats.sort((a, b) => area(b) - area(a));
  const main = texMats[0];
  const mainT = await matTex(main, { keepA: false, armAO: false });
  if (o.mask) paintMask(mainT.alb, mainT.dat);
  else for (let i = 0; i < mainT.dat.length; i += 4) { mainT.dat[i + 2] = Math.max(70, mainT.dat[i + 2]); mainT.dat[i + 3] *= 0.6; }
  o.edit?.(mainT.alb, mainT.dat);
  const L0 = layers.add(id, mainT.alb, mainT.dat);
  let A = null;
  if (texMats.length > 1) {
    const ents = [];
    for (const m of texMats.slice(1)) { const t = await matTex(m, { r: 0.3 }); for (let i = 0; i < t.dat.length; i += 4) t.dat[i + 2] = Math.max(60, t.dat[i + 2]); ents.push({ id: m.getName(), ...t }); }
    A = await atlasLayer(layers, id + '_x', ents);
  }
  const res = [];
  for (const q of parts) {
    const m = q.mat, n = m.getName();
    if (isGlass(m)) { q.kind = K.Glass; q.setColor([0.01, 0.012, 0.015]); q.rough = 0.04; q.metal = 0; res.push(q); continue; }
    q.rough = 1; q.metal = 1;
    if (m === main) { q.layer = L0; q.kind = o.mask ? K.TexPaint : K.Plain; res.push(q); continue; }
    if (!A?.rects[n]) continue;
    remapUV(q, A.rects[n]); q.layer = A.layer;
    if (/decal/i.test(n)) q.kind = K.Cutout;
    if (/optic/i.test(n)) {
      const fr = q.filter((i, j, k) => q.centroid(i, j, k)[2] < -len * 0.3); fr.glow = G.Head;
      const bk = q.filter((i, j, k) => q.centroid(i, j, k)[2] > len * 0.3); bk.glow = G.Tail;
      const mid = q.filter((i, j, k) => Math.abs(q.centroid(i, j, k)[2]) <= len * 0.3);
      if (o.police) { const l = mid.filter((i, j, k) => q.centroid(i, j, k)[0] < 0), r = mid.filter((i, j, k) => q.centroid(i, j, k)[0] >= 0); l.glow = G.PoliceR; r.glow = G.PoliceB; res.push(l, r); } else res.push(mid);
      res.push(fr, bk); continue;
    }
    res.push(q);
  }
  finish(id, res, 12000, 1800);
}

const GEN = [['gsedan', 'sedan', 4.7], ['ghatch', 'hatchback', 4.2], ['gwagon', 'wagon', 4.7], ['gsuv', 'suv', 4.8], ['minivan', 'minivan', 5.0], ['coupe', 'coupe', 4.5], ];
for (const [id, f, len] of GEN) {
  if (only && !only.includes(id)) continue;
  const parts = readParts(await loadDoc(`${src}/g_${f}.glb`));
  // glass sits toward the rear on most; decide front from the cabin offset
  const gl = bounds(parts.filter((q) => /Glass/.test(q.name))), b = bounds(parts);
  const front = (gl.c[2] > b.c[2] ? '-z' : '+z');
  await textured(id, parts, len, front, { mask: true });
}

const hueShift = (from, to, sat = 1) => (alb) => {
  for (let i = 0; i < alb.length; i += 4) {
    const r = alb[i] / 255, g = alb[i + 1] / 255, b = alb[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < 0.08) continue;
    let h = (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    if (h < from[0] || h > from[1]) continue;
    const s = Math.min(1, (d / mx) * sat), v = mx, hh = to / 60, f = (n) => { const k = (n + hh) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    alb[i] = f(5) * 255; alb[i + 1] = f(3) * 255; alb[i + 2] = f(1) * 255;
  }
};
const CIV = [['bus', 'citybus', 12.2, { edit: hueShift([180, 260], 356, 1.1) }], ['taxi', 'taxi', 4.9, {}], ['police', 'police_sedan', 5.0, { police: true, noDecal: true }],
  ['ambulance', 'ambulance', 6.4, { police: true }], ['postvan', 'postvan', 4.6, {}], ['firetruck', 'fire_truck', 9.5, { police: true }]];
for (const [id, node, len, o] of CIV) {
  if (only && !only.includes(id)) continue;
  const parts = alignZ(readParts(await loadDoc(`${src}/civil.glb`), (ch) => ch.includes(node)));
  const b = bounds(parts);
  const ax = b.size[0] > b.size[2] ? 0 : 2;
  const gl = bounds(parts.filter((q) => /glass/i.test(q.name)));
  let sign = gl.c[ax] > b.c[ax] ? 1 : -1; // cab glass is at the front for trucks
  if (['taxi', 'police', 'ambulance'].includes(id)) sign = -sign;
  const front = (sign > 0 ? '+' : '-') + (ax ? 'z' : 'x');
  console.log(id, front, gl.c[ax] - b.c[ax]);
  await textured(id, parts, len, front, o);
}
if (!only || only.includes('truck')) {
  const parts = readParts(await loadDoc(`${src}/generico-caminhao.glb`), (c, n) => !/badge|Numberplate/i.test(n));
  for (const q of parts) if (/Bodymat/.test(q.name)) q.name = 'BODY';
  orient(parts, '+x', 7.2);
  const tm = [...new Set(parts.filter((q) => q.mat.getBaseColorTexture() && !/Transp/.test(q.name)).map((q) => q.mat))];
  const ents = []; for (const m of tm) ents.push({ id: m.getName(), ...(await matTex(m, { keepA: false })) });
  const A = await atlasLayer(layers, 'truck', ents);
  const res = [];
  for (const q of parts) {
    if (q.name === 'BODY') { q.kind = K.Paint; q.setColor([1, 1, 1]); q.rough = 0.35; q.metal = 0.3; }
    else if (/Transp/.test(q.name)) { const g = q.filter((i, j, k) => q.centroid(i, j, k)[1] > 1.5); g.kind = K.Glass; g.setColor([0.01, 0.012, 0.015]); g.rough = 0.05; g.metal = 0; res.push(g); continue; }
    else { remapUV(q, A.rects[q.name]); q.layer = A.layer; q.rough = 1; q.metal = 1; }
    res.push(q);
  }
  finish('truck', res, 12000, 1800);
}
pack.meta.tex = await layers.write(out, 'veh');
pack.write(`${out}/vehicles.bin`);
