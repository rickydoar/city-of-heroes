import * as THREE from 'three';
import { WorldData, Deck, CV, deckContains } from './data';
import { Gfx, patch, U } from './gfx';
import { CRATER_GLSL, coverAt } from './terrain';
import { rng } from './mesh';

interface Sample { x: number; z: number; nx: number; nz: number; s: number; hard: number; room: number }
interface Lake { k: Deck; rings: Sample[][]; cx: number; cz: number; r: number; props?: THREE.Mesh }

const SHALLOW = 8, BANK = 3.6;

class Buf {
  p: number[] = []; n: number[] = []; a: number[] = []; i: number[] = [];
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, a: number, b: number, c: number, d: number) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.a.push(a, b, c, d);
    return this.p.length / 3 - 1;
  }
  /** Triangle facing along its vertex normals. */
  tri(a: number, b: number, c: number) {
    const P = this.p, A = a * 3, B = b * 3, C = c * 3;
    const ux = P[B] - P[A], uy = P[B + 1] - P[A + 1], uz = P[B + 2] - P[A + 2], vx = P[C] - P[A], vy = P[C + 1] - P[A + 1], vz = P[C + 2] - P[A + 2];
    const f = (uy * vz - uz * vy) * this.n[A] + (uz * vx - ux * vz) * this.n[A + 1] + (ux * vy - uy * vx) * this.n[A + 2];
    if (f >= 0) this.i.push(a, b, c); else this.i.push(a, c, b);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(this.a, 4));
    g.setIndex(this.i); g.computeBoundingSphere();
    return g;
  }
}

const wave = (x: number, z: number) => 0.5 + 0.25 * Math.sin(x * 0.071 + Math.sin(z * 0.05) * 2) + 0.25 * Math.sin(z * 0.113 - x * 0.047 + 1.3);

/** Resample a lake's rings with normals pointing onto land. */
function shoreline(d: WorldData, k: Deck): Sample[][] {
  const out: Sample[][] = [];
  let st = 0;
  for (const e of k.r) {
    const pts: [number, number][] = [];
    for (let i = st; i < e; i++) {
      const j = i + 1 < e ? i + 1 : st, ax = k.v[i * 2], az = k.v[i * 2 + 1], bx = k.v[j * 2], bz = k.v[j * 2 + 1];
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3));
      for (let q = 0; q < m; q++) pts.push([ax + ((bx - ax) * q) / m, az + ((bz - az) * q) / m]);
    }
    st = e;
    const n = pts.length;
    if (n < 3) continue;
    const ring: Sample[] = [];
    let s = 0, vote = 0;
    for (let i = 0; i < n; i++) {
      const [x, z] = pts[i], A = pts[(i + n - 1) % n], B = pts[(i + 1) % n];
      const tx = B[0] - A[0], tz = B[1] - A[1], l = Math.hypot(tx, tz) || 1;
      if (i) s += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
      ring.push({ x, z, nx: -tz / l, nz: tx / l, s, hard: 0, room: SHALLOW });
      if (i % 7 === 0) vote += deckContains(k, x - (tz / l) * 1.5, z + (tx / l) * 1.5) ? -1 : 1;
    }
    for (const q of ring) {
      if (vote < 0) { q.nx = -q.nx; q.nz = -q.nz; }
      const c = coverAt(d, q.x + q.nx * 7, q.z + q.nz * 7);
      q.hard = c === CV.PLAZA || c === CV.ROAD || c === CV.ASPHALT || c === CV.BLD || c === CV.URBAN ? 1 : 0;
      for (let r = 2; r <= SHALLOW * 2; r += 2) if (!deckContains(k, q.x - q.nx * r, q.z - q.nz * r)) { q.room = Math.max(0.5, r / 2 - 1); break; }
    }
    // soften the transition between built and natural banks
    const h = ring.map((q) => q.hard);
    ring.forEach((q, i) => { let a = 0; for (let o = -3; o <= 3; o++) a += h[(i + o + n) % n]; q.hard = a / 7; });
    out.push(ring);
  }
  return out;
}

/** Lakes with a muddy, stony bank, shallows and marginal plants. */
export function createLakes(d: WorldData, g: Gfx, water: THREE.Material, craters: U, craterN: U) {
  const group = new THREE.Group(), H = (x: number, z: number) => d.terrain.height(x, z);
  const lakes: Lake[] = [];
  const bank = new Buf(), pool = new Buf();
  for (const k of d.decks) {
    if (k.k !== 2) continue;
    const s0 = pool.p.length / 3;
    for (let i = 0; i < k.v.length; i += 2) pool.v(k.v[i], k.y, k.v[i + 1], 0, 1, 0, 1, 0, 0, 0);
    for (let t = 0; t < k.t.length; t += 3) pool.tri(s0 + k.t[t], s0 + k.t[t + 1], s0 + k.t[t + 2]);
    const rings = shoreline(d, k);
    lakes.push({ k, rings, cx: (k.minX + k.maxX) / 2, cz: (k.minZ + k.maxZ) / 2, r: Math.hypot(k.maxX - k.minX, k.maxZ - k.minZ) / 2 });
    for (const ring of rings) {
      const base = bank.p.length / 3, sb = pool.p.length / 3, n = ring.length, ROWS = 5;
      for (let i = 0; i <= n; i++) {
        const q = ring[i % n], s = i === n ? ring[n - 1].s + 3 : q.s;
        const wob = wave(q.x * 3, q.z * 3), edge = (wob - 0.5) * 1.6 * (1 - q.hard);
        const at = (o: number) => [q.x + q.nx * o, q.z + q.nz * o];
        const wide = BANK * (0.8 + 0.5 * wave(q.x, q.z)) * (1 - 0.5 * q.hard);
        const lip = k.y + 0.12 + 0.2 * q.hard;
        const row = (o: number, y: number, dist: number, tilt: number) => {
          const [x, z] = at(o), l = Math.hypot(tilt, 1);
          bank.v(x, y, z, (-q.nx * tilt) / l, 1 / l, (-q.nz * tilt) / l, dist, s, q.hard, 0);
        };
        const sh = Math.min(SHALLOW, q.room);
        const [sx, sz] = at(-sh), [ex, ez] = at(edge + 0.1);
        pool.v(sx, k.y + 0.03, sz, 0, 1, 0, 1, s, q.hard, 0); pool.v(ex, k.y + 0.03, ez, 0, 1, 0, 0, s, q.hard, 0);
        row(edge - 0.05, k.y - 0.05, 0, 0.5);
        const [x1, z1] = at(edge + 0.7), [x2, z2] = at(edge + wide * 0.55), [x3, z3] = at(edge + wide);
        const y3 = H(x3, z3) + 0.06, y2 = Math.max(H(x2, z2) + 0.1, Math.min(y3, lip + 0.3), lip), y1 = Math.max(H(x1, z1) + 0.1, lip);
        row(edge + 0.25, Math.max(k.y + 0.08, (k.y + y1) / 2), 0.25, 0.8);
        row(edge + 0.7, y1, 0.7, 0.3);
        row(edge + wide * 0.55, Math.max(y2, Math.min(y1, y3 + 0.5)), wide * 0.55, 0.1);
        row(edge + wide, y3 - 0.04, BANK, 0);
      }
      for (let i = 0; i < n; i++) { const a = sb + i * 2; pool.tri(a, a + 2, a + 3); pool.tri(a, a + 3, a + 1); }
      for (let i = 0; i < n; i++) for (let r = 0; r < ROWS - 1; r++) {
        const a = base + i * ROWS + r, b = a + ROWS;
        bank.tri(a, b, b + 1); bank.tri(a, b + 1, a + 1);
      }
    }
  }
  const surface = new THREE.Mesh(pool.geo(), water); surface.receiveShadow = true; surface.matrixAutoUpdate = false; group.add(surface);

  const mat = patch(g, {
    key: 'bank', uniforms: { uCraters: craters, uCraterN: craterN },
    params: { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 },
    vHead: 'attribute vec4 aS; varying vec4 vS;', vMain: 'vS=aS;',
    vBegin: 'if(aS.w>1.5){ float sw=aS.x; transformed.x+=sin(uTime*1.7+position.x*.3+position.z*.2)*.06*sw; transformed.z+=cos(uTime*1.3+position.z*.4)*.04*sw; }',
    fHead: `uniform sampler2DArray tAlb, tNrm; uniform vec4 uMat[44]; varying vec4 vS; ${CRATER_GLSL}
      float tx(float L, vec2 uv){ vec4 m=uMat[int(L)]; return clamp(lum(texture(tAlb,vec3(uv*m.w,L)).rgb)/max(lum(m.rgb),.01),.4,2.); }`,
    surf: `
    vec2 p=vW.xz; float dist=vS.x, hard=vS.z, kind=vS.w;
    vec4 n1=texture(tNoise,p*.03), n2=texture(tNoise,p*.23), n3=texture(tNoise,p*1.3);
    if(kind>1.5){ // reeds
      sAlb=mix(vec3(.035,.05,.02),mix(vec3(.11,.13,.05),vec3(.2,.17,.09),vS.z),dist); sRough=.8; sSpec=.4; sN=normalize(vec3(gN.x*.4,1.,gN.z*.4)); sAO=.6+.4*dist;
    } else if(kind>.5){ // stones
      sAlb=mix(vec3(.13,.12,.105),vec3(.2,.185,.16),vS.z)*tx(6.,p*1.7+vW.y); sRough=.85;
      float wet=1.-smoothstep(.05,.3,dist); sAlb*=1.-.5*wet; sRough=mix(sRough,.35,wet);
    } else {
      float mud=tx(8.,p), grit=tx(21.,p*1.5), grass=tx(4.,p);
      float dd=dist+(n2.r-.5)*1.2+(n1.g-.5)*.8;
      vec3 wetMud=vec3(.06,.05,.038)*mud, dryMud=vec3(.11,.095,.07)*mix(mud,grit,.5), turf=vec3(.075,.1,.038)*grass;
      float edge=smoothstep(${(BANK * 0.4).toFixed(2)},${(BANK * 0.95).toFixed(2)},dist+(n2.r-.5)*1.5+(n3.g-.5)*.6);
      if((edge>n3.r*.5+n2.g*.5&&dist>1.)||dist>${(BANK * 0.97).toFixed(2)}) discard;
      float wet=1.-smoothstep(.1,.9,dd);
      vec3 a=mix(dryMud,wetMud,wet);
      a=mix(a,turf,smoothstep(.5,1.8,dd+(n1.r-.5)*1.6));
      // built edges get a stone coping
      vec3 cope=vec3(.17,.165,.155)*tx(2.,p)*(.85+.15*step(.04,fract(vS.y/1.2)))*mix(1.,.6,wet);
      sAlb=mix(a,cope,smoothstep(.4,.6,hard));
      sRough=mix(.92,.4,wet); sSpec=.6;
      vec4 tn=texture(tNrm,vec3(p*uMat[8].w,8.)); vec3 pn=unpackN(tn,1.);
      sN=normalize(gN+vec3(pn.x,0.,-pn.y)*.8);
    }
    craters(p,true,sAlb,sRough);`,
  });
  const banks = new THREE.Mesh(bank.geo(), mat); banks.receiveShadow = true; banks.matrixAutoUpdate = false; group.add(banks);

  const props = (L: Lake) => {
    const b = new Buf(), r = rng(Math.floor(L.cx * 7 + L.cz * 13)), y0 = L.k.y;
    const dens = g.q.near < 150 ? 0.4 : g.q.near < 200 ? 0.7 : 1;
    for (const ring of L.rings) for (const q of ring) {
      if (q.hard > 0.5) continue;
      const tx = -q.nz, tz = q.nx, zone = wave(q.x * 1.7 + 40, q.z * 1.7);
      const place = (o: number) => { const a = (r() - 0.5) * 3; return [q.x + q.nx * o + tx * a, q.z + q.nz * o + tz * a]; };
      if (zone < 0.55) for (let i = 0; i < 3 * dens; i++) {
        const o = -0.8 + r() * 2.2, [x, z] = place(o), rad = 0.15 + r() * r() * 0.5, y = Math.max(y0 - 0.05, o > 0.5 ? H(x, z) + 0.05 : y0 - 0.08);
        stone(b, x, y, z, rad, y0, r);
      }
      if (zone > 0.55) for (let i = 0; i < 4 * dens; i++) {
        const o = -Math.min(1.6, q.room) + r() * 2.6, [x, z] = place(o);
        reeds(b, x, Math.max(y0 - 0.1, o > 0.3 ? H(x, z) : y0 - 0.1), z, 0.6 + r() * 0.9, r);
      }
    }
    const m = new THREE.Mesh(b.geo(), mat); m.receiveShadow = true; m.matrixAutoUpdate = false;
    return m;
  };
  const range = 250 * Math.max(0.6, g.q.mid / 1600);
  return {
    group,
    update(c: THREE.Vector3) {
      for (const L of lakes) {
        const dist = Math.hypot(c.x - L.cx, c.z - L.cz) - L.r + Math.max(0, c.y - L.k.y - 100);
        if (dist < range && !L.props) group.add((L.props = props(L)));
        else if (dist > range + 150 && L.props) { group.remove(L.props); L.props.geometry.dispose(); L.props = undefined; }
      }
    },
  };
}

function stone(b: Buf, x: number, y: number, z: number, rad: number, y0: number, r: () => number) {
  const tone = r(), seg = 6, rot = r() * 6.28, sq = 0.5 + r() * 0.4, el = 0.7 + r() * 0.6;
  const top = b.v(x, y + rad * sq, z, 0, 1, 0, y + rad * sq - y0, 0, tone, 1);
  const mid: number[] = [], low: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = rot + (i / seg) * 6.283, c = Math.cos(a), s = Math.sin(a), k = rad * (0.75 + r() * 0.5);
    const ym = y + rad * sq * 0.55, yl = y - rad * 0.4;
    mid.push(b.v(x + c * k * 0.8 * el, ym, z + s * k * 0.8, c * 0.7, 0.7, s * 0.7, ym - y0, 0, tone, 1));
    low.push(b.v(x + c * k * el, yl, z + s * k, c, 0.1, s, yl - y0, 0, tone, 1));
  }
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    b.tri(top, mid[i], mid[j]); b.tri(mid[i], low[i], low[j]); b.tri(mid[i], low[j], mid[j]);
  }
}

function reeds(b: Buf, x: number, y: number, z: number, h: number, r: () => number) {
  const tone = r();
  for (let i = 0; i < 9; i++) {
    const a = r() * 6.283, c = Math.cos(a), s = Math.sin(a), o = r() * 0.35, hh = h * (0.6 + r() * 0.6), lean = hh * (0.1 + r() * 0.3), w = 0.035;
    const bx = x + c * o, bz = z + s * o, t = Math.min(1, tone * 0.7 + r() * 0.4);
    const v0 = b.v(bx - s * w, y, bz + c * w, c, 0.2, s, 0, 0, t, 2), v1 = b.v(bx + s * w, y, bz - c * w, c, 0.2, s, 0, 0, t, 2);
    const v2 = b.v(bx + c * lean, y + hh, bz + s * lean, c, 0.2, s, 1, 0, t, 2);
    b.tri(v0, v1, v2);
  }
}
