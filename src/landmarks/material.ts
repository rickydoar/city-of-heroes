import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import layers from './texlayers.json';
import { T, type SignFn, type SignSlot } from './kit';

export const MAX_HOLES = 16;
export const MAX_SECTIONS = 64;

export interface Shared {
  uniforms: Record<string, THREE.IUniform>;
  sign: SignFn;
  flushSigns(): void;
  /** Loads the given texture layers into shared arrays; returns layer -> slot. */
  loadLayers(used: Set<number>): Promise<Map<number, number>>;
  dispose(): void;
}

async function loadBitmap(url: string, size: number) {
  const r = await fetch(url); if (!r.ok) throw new Error(url);
  return createImageBitmap(await r.blob(), { resizeWidth: size, resizeHeight: size, resizeQuality: 'high', imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

async function loadArray(names: string[], suffix: string, size: number, srgb: boolean, aniso: number) {
  const n = names.length, data = new Uint8Array(size * size * 4 * n);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const base = import.meta.env.BASE_URL + 'landmarks/tex/';
  const bmps = await Promise.all(names.map(l => loadBitmap(`${base}${l}_${suffix}.jpg`, size).catch(() => null)));
  bmps.forEach((b, i) => {
    if (b) { g.drawImage(b, 0, 0); b.close(); } else { g.fillStyle = srgb ? '#aaaaaa' : 'rgb(128,128,200)'; g.fillRect(0, 0, size, size); }
    data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4);
  });
  const t = new THREE.DataArrayTexture(data, size, size, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function loadTex(name: string, repeat: boolean, srgb: boolean) {
  return new Promise<THREE.Texture>(res => new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'landmarks/' + name, t => {
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4; res(t);
  }, undefined, () => { const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1); t.needsUpdate = true; res(t); }));
}

export async function createShared(ctx: GameContext): Promise<Shared> {
  const q = ctx.quality, size = q === 'low' ? 512 : 1024;
  const aniso = Math.min(q === 'low' ? 2 : 8, ctx.render?.renderer?.capabilities.getMaxAnisotropy() ?? 4);
  const [grime, dmg, rooms] = await Promise.all([loadTex('tex/grime.jpg', true, false), loadTex('fx/damage.jpg', false, false), loadTex('tex/rooms.jpg', false, true)]);
  const owned: THREE.Texture[] = [grime, dmg, rooms];

  const AW = 2048, AH = 2048, cv = document.createElement('canvas'); cv.width = AW; cv.height = AH;
  const g = cv.getContext('2d')!;
  const atlas = new THREE.CanvasTexture(cv); atlas.colorSpace = THREE.SRGBColorSpace; atlas.anisotropy = aniso; owned.push(atlas);
  const slots = new Map<string, SignSlot>(); let sx = 0, sy = 0, rowH = 0, dirty = false;
  const sign: SignFn = (key, aspect, draw) => {
    const hit = slots.get(key); if (hit) return hit;
    let h = aspect < 3 ? 256 : 128, w = Math.round(h * aspect);
    if (key.endsWith('@2x')) { h *= 2; w *= 2; }
    if (w > 2000) { w = 2000; h = Math.max(16, Math.round(w / aspect)); }
    if (sx + w + 8 > AW) { sx = 0; sy += rowH + 8; rowH = 0; }
    if (sy + h > AH) { sy = 0; sx = 0; }
    g.save(); g.translate(sx, sy); g.beginPath(); g.rect(0, 0, w, h); g.clip(); draw(g, w, h); g.restore();
    const s = { u0: (sx + 1) / AW, u1: (sx + w - 1) / AW, v0: 1 - (sy + h - 1) / AH, v1: 1 - (sy + 1) / AH };
    sx += w + 8; rowH = Math.max(rowH, h); slots.set(key, s); dirty = true;
    return s;
  };
  const ru = ctx.render?.uniforms as (GameContext['render']['uniforms'] & { skyFill?: { value: THREE.Color } }) | undefined;
  const uniforms: Record<string, THREE.IUniform> = {
    uCol: { value: null }, uNrm: { value: null }, uGrime: { value: grime }, uAtlas: { value: atlas }, uDmg: { value: dmg }, uRooms: { value: rooms }, uFill: ru?.skyFill ?? { value: new THREE.Color(0, 0, 0) },
    uNight: ru?.night ?? { value: 0 }, uTime: ru?.time ?? { value: 0 }, uSunDir: ru?.sunDir ?? { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
    uSunCol: ru?.sunColor ?? { value: new THREE.Color(1, 1, 1) },
    uScale: { value: new Array(layers.length).fill(0.3) },
  };
  return {
    uniforms, sign,
    flushSigns() { if (dirty) { atlas.needsUpdate = true; dirty = false; } },
    async loadLayers(used) {
      // slot 0 is always the broken-concrete layer used for damage
      const ids = [T.broken as number, ...[...used].filter(i => i !== T.broken).sort((a, b) => a - b)];
      const names = ids.map(i => layers[i][0] as string);
      const [col, nrm] = await Promise.all([loadArray(names, 'c', size, true, aniso), loadArray(names, 'n', q === 'ultra' || q === 'high' ? size : size / 2, false, aniso)]);
      owned.push(col, nrm); uniforms.uCol.value = col; uniforms.uNrm.value = nrm;
      ids.forEach((id, i) => { uniforms.uScale.value[i] = 1 / (layers[id][1] as number); });
      return new Map(ids.map((id, i) => [id, i]));
    },
    dispose() { owned.forEach(t => t.dispose()); },
  };
}

const VERT_PARS = /* glsl */`
attribute vec2 aUv; attribute vec4 aMat; attribute vec3 aCell;
uniform highp sampler2D uSec; uniform float uTime; uniform float uDamaged;
varying vec2 vLmUv; flat varying vec4 vLmMat; flat varying vec3 vLmCell; varying vec3 vLmPos; varying vec3 vLmNrm; varying float vLmDmg; varying vec3 vLmW;
vec3 lmRot(vec3 v, vec3 ax, float a){ float c=cos(a), s=sin(a); return v*c + cross(ax,v)*s + ax*dot(ax,v)*(1.0-c); }
`;
const VERT_MAIN = /* glsl */`
int lmKind = int(mod(aMat.x + 0.5, 64.0));
vLmUv = aUv; vLmMat = aMat; vLmCell = aCell; vLmPos = position; vLmNrm = normal; vLmDmg = 0.0;
if (lmKind == 28) { float w = sin(uTime*6.0 - aUv.x*5.0 + position.x) * 0.12 * aUv.x * aCell.x; transformed.z += w; transformed.x += w*0.5; }
#ifdef LM_DAMAGE
{
  int si = int(aCell.z + 0.5);
  vec4 s0 = texelFetch(uSec, ivec2(si,0), 0); // offset, squash
  vec4 s1 = texelFetch(uSec, ivec2(si,1), 0); // pivot, angle
  vec4 s2 = texelFetch(uSec, ivec2(si,2), 0); // axis xz, damage, progress
  vLmDmg = s2.z;
  if (s2.w > 0.0) {
    vec3 p = transformed - s1.xyz;
    float n = fract(sin(dot(floor(position*0.35), vec3(12.9898,78.233,37.719)))*43758.5453);
    if (s0.w < 0.999) { // crumble
      float k = 1.0 - s0.w;
      p.xz *= 1.0 + k*0.25*(0.5+n);
      p.y = p.y*s0.w + (n-0.5)*k*min(4.0, p.y*0.3+1.0);
    }
    p = lmRot(p, normalize(vec3(s2.x, 0.0, s2.y)+1e-5), s1.w);
    transformed = p + s1.xyz + s0.xyz;
    if (s2.w >= 2.0) transformed = vec3(0.0, -9999.0, 0.0);
  }
}
#endif
vLmW = (modelMatrix * vec4(transformed,1.0)).xyz;
`;

const FRAG_PARS = /* glsl */`
uniform highp sampler2DArray uCol; uniform highp sampler2DArray uNrm;
uniform sampler2D uGrime; uniform sampler2D uAtlas; uniform sampler2D uDmg; uniform sampler2D uRooms; uniform vec3 uFill;
uniform float uNight; uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uScale[${layers.length}];
uniform mat3 uRot; uniform vec3 uFlood; uniform float uWear; uniform vec4 uCity; uniform vec4 uWash; uniform vec3 uWash2;
uniform vec4 uHoles[${MAX_HOLES}]; uniform vec4 uHoleK[${MAX_HOLES}]; uniform int uHoleN;
varying vec2 vLmUv; flat varying vec4 vLmMat; flat varying vec3 vLmCell; varying vec3 vLmPos; varying vec3 vLmNrm; varying float vLmDmg; varying vec3 vLmW;

float lmH(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float lmN(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(lmH(i),lmH(i+vec2(1,0)),f.x), mix(lmH(i+vec2(0,1)),lmH(i+vec2(1,1)),f.x), f.y); }
float lmBox(vec2 f, vec2 lo, vec2 hi, vec2 w){ vec2 a = smoothstep(lo-w, lo+w, f) * (1.0-smoothstep(hi-w, hi+w, f)); return a.x*a.y; }
float lmLine(float x, float hw, float w){ return 1.0 - smoothstep(hw-w, hw+w, abs(x)); }
vec3 lmLightCol(float h){ return h < 0.5 ? vec3(1.0,0.70,0.40) : h < 0.85 ? vec3(1.0,0.84,0.64) : vec3(0.80,0.88,1.0); }

// Interior mapping. uv 0..1 across the opening, rd in tangent space, size in meters. Returns (albedo-ish radiance, light mask).
vec4 lmRoom(vec2 uv, vec3 rd, float seed, vec2 size, float depth, float shop){
  vec3 ext = vec3(size*0.5 + vec2(0.6,0.5)*(1.0-shop*0.7), depth*0.5);
  vec3 ro = vec3((uv-0.5)*size, ext.z);
  vec3 d = rd; d.z = min(d.z,-0.08); d.xy += vec2(1e-4);
  vec3 t3 = (sign(d)*ext - ro)/d;
  float t = min(min(t3.x,t3.y),t3.z);
  vec3 p = ro + d*t;
  float h = lmH(vec2(seed, 3.1)), h2 = lmH(vec2(seed, 7.7));
  vec3 wall = mix(vec3(0.62,0.56,0.48), vec3(0.50,0.52,0.54), h);
  vec3 c; float lm = 0.0;
  float fl = p.y + ext.y;
  if (t == t3.z) {
    c = wall;
    float colI = floor((p.x+20.0)/1.3), fx = fract((p.x+20.0)/1.3);
    float hh = lmH(vec2(colI, seed));
    if (shop > 0.5) { // shelving with goods
      float shelf = step(fl, 2.6)*step(0.3,fl);
      vec2 sc = vec2((p.x)*5.0, fl*2.2); vec2 si = floor(sc);
      vec3 goods = 0.25+0.6*vec3(lmH(si+seed), lmH(si+seed+3.0), lmH(si+seed+9.0));
      goods = mix(goods, vec3(dot(goods,vec3(0.33))), 0.45);
      c = mix(wall*0.8, goods*(0.5+0.5*step(0.15,fract(sc.y))), shelf*step(0.25,hh));
      lm = step(2.8,fl)*step(fl,3.3)*step(0.6,hh)*0.6;
    } else {
      float fur = step(fl, 0.8+0.9*hh*step(0.5,hh));
      c *= mix(1.0, 0.4, fur);
      c *= 1.0-0.5*lmBox(vec2(fx,fl), vec2(0.2,1.3), vec2(0.8,2.0), vec2(0.02))*step(0.7,hh);
    }
  } else if (t == t3.y) {
    if (d.y > 0.0) { c = vec3(0.75,0.73,0.7); vec2 g = fract(p.xz/vec2(2.4,1.8)); lm = shop>0.5 ? 1.0-smoothstep(0.05,0.12,length(g-0.5)) : lmBox(g, vec2(0.25,0.4), vec2(0.75,0.6), vec2(0.03)); }
    else { c = mix(vec3(0.20,0.18,0.16), vec3(0.36,0.30,0.24), h2); c *= 0.85+0.15*step(0.5,fract((floor(p.x/0.8)+floor(p.z/0.8))*0.5)); }
  } else { c = wall*0.75; c *= 1.0-0.4*step(fl,1.0)*step(0.5,fract(p.z/2.0)); }
  // mid-ground furniture plane
  float tm = (-ext.z*0.1 - ro.z)/d.z;
  if (tm < t) {
    vec3 m = ro + d*tm; float my = m.y+ext.y; float ci = floor(m.x/1.6+seed); float hh = lmH(vec2(ci,seed+1.0)); float fx = fract(m.x/1.6+seed);
    float top = shop>0.5 ? 0.9+0.5*hh : 0.75+0.6*step(0.7,hh);
    if (my < top && hh > 0.3 && fx > 0.1 && fx < 0.9) { c = mix(vec3(0.16,0.13,0.11), vec3(0.4,0.36,0.3), hh)*(my>top-0.08?1.6:1.0); lm = 0.0; t = tm; }
    if (shop>0.5 && hh>0.8 && abs(fx-0.5)<0.14 && my<1.75) { c = vec3(0.08,0.07,0.07); lm=0.0; t=tm; }
  }
  float fall = 1.0/(1.0+t*0.12);
  return vec4(c*fall, lm);
}

// Photographed interiors baked by dev/landmarks/tools/bake_rooms.py. Tiles 0-5 offices, 6-11 shops, 12-15 halls.
// Each tile is a box x,y in -1..1, z in -2..0 seen from (0,0,1).
vec3 lmPhoto(vec2 uv, vec3 rd, vec2 size, float tile, float lod, float flip){
  float s = max(size.x, size.y);
  vec2 o = (uv-0.5)*2.0*size/s; o.y = (uv.y)*2.0*size.y/s - 1.0 + (1.0-size.y/s)*0.6;
  vec3 d = vec3(rd.xy, min(rd.z,-0.12)); d.xy += 1e-4;
  if (flip > 0.5) { o.x = -o.x; d.x = -d.x; }
  vec3 ro = vec3(o, 0.0);
  vec3 t3 = vec3((sign(d.xy)-ro.xy)/d.xy, -2.0/d.z);
  vec3 p = ro + d*min(min(t3.x,t3.y),t3.z);
  vec2 q = clamp(p.xy/(1.0-p.z)*0.5+0.5, 0.01, 0.99);
  vec2 c = vec2(mod(tile,4.0), 3.0-floor(tile/4.0));
  return textureLod(uRooms, (c+q)*0.25, lod).rgb;
}

// Analytic surroundings for reflections: rings of neighbouring towers around the landmark.
// Returns rgb radiance and coverage in a.
vec4 lmCity(vec3 ro, vec3 rd, vec3 amb, vec3 sunL){
  vec4 res = vec4(0.0);
  float a = dot(rd.xz,rd.xz)+1e-5, b = dot(ro.xz,rd.xz);
  for (int i=0;i<3;i++){
    float R = uCity.x*(1.0+float(i)*1.3);
    float c = dot(ro.xz,ro.xz)-R*R;
    float t = (-b+sqrt(max(b*b-a*c,0.0)))/a;
    vec3 p = ro+rd*t;
    float ang = atan(p.z,p.x);
    float n = floor(6.2832*R/38.0);
    float u = (ang/6.2832+0.5)*n; float id = floor(u), f = fract(u);
    float h = lmH(vec2(id,float(i)*7.0+uCity.w)), h2 = lmH(vec2(id+3.3,float(i)+uCity.w));
    // uCity.z: bearing (local angle) of open water, where nothing tall stands
    float open = smoothstep(0.2,0.7,cos(ang-uCity.z));
    float H = uCity.y*(0.25+1.1*h*h)*(1.0+float(i)*0.25)*(1.0-open*0.95);
    float wdt = 0.55+0.4*h2;
    if (p.y < H && f < wdt && h2 > 0.15) {
      vec2 q = vec2(f*38.0, p.y);
      float side = step(wdt*0.62, f);
      vec2 nrm = -normalize(p.xz); nrm = side>0.5 ? vec2(-nrm.y,nrm.x) : nrm;
      float lit = max(dot(vec3(nrm.x,0.0,nrm.y), uSunDir),0.0);
      vec3 base = h2<0.45 ? vec3(0.42,0.39,0.35) : h2<0.7 ? vec3(0.10,0.13,0.16) : vec3(0.30,0.24,0.20);
      vec2 g = fract(q/vec2(h2<0.45?2.5:1.6, 3.8));
      float win = step(0.25,g.x)*step(0.3,g.y);
      float fade = clamp(t/500.0,0.0,1.0);
      win = mix(win,0.5,fade);
      vec3 alb = mix(base, vec3(0.05,0.06,0.07), win*0.8);
      vec3 col = alb*(amb + sunL*lit)*(0.55+0.45*smoothstep(0.0,60.0,p.y));
      float on = step(0.72, lmH(floor(q/vec2(5.0,3.8))+id));
      col += vec3(1.0,0.75,0.45)*on*win*uNight*0.5;
      return vec4(col,1.0);
    }
  }
  if (rd.y < 0.0) { // ground
    float t = -ro.y/min(rd.y,-1e-3); vec2 p = ro.xz+rd.xz*t;
    float n = lmN(p*0.02);
    vec3 col = mix(vec3(0.10,0.10,0.10),vec3(0.2,0.19,0.17),n)*(amb+sunL*max(uSunDir.y,0.0));
    col += vec3(1.0,0.7,0.4)*uNight*0.15*step(0.8,lmN(p*0.2));
    return vec4(col, 1.0-smoothstep(1500.0,5000.0,t)*0.7);
  }
  return res;
}
`;

const FRAG_MAIN = /* glsl */`
int K = int(mod(vLmMat.x + 0.5, 64.0));
int L = int((vLmMat.x + 0.5) / 64.0);
float glow = vLmMat.y, prm = vLmMat.z, seed = vLmMat.w;
vec2 cell = vLmCell.xy, uv = vLmUv;
vec3 tint = diffuseColor.rgb;
vec3 gN = normalize(vLmNrm);
vec3 dpx = dFdx(vLmPos), dpy = dFdy(vLmPos); vec2 dux = dFdx(uv), duy = dFdy(uv);
vec3 c1 = cross(dpy, gN), c2 = cross(gN, dpx);
vec3 Tg = c1*dux.x + c2*duy.x, Bt = c1*dux.y + c2*duy.y;
float tl = max(dot(Tg,Tg), dot(Bt,Bt));
if (tl < 1e-24) { Tg = normalize(cross(abs(gN.y)<0.9?vec3(0,1,0):vec3(1,0,0), gN)); Bt = cross(gN,Tg); }
else { Tg = normalize(Tg); Bt = normalize(Bt); }
vec3 Vw = normalize(cameraPosition - vLmW);
vec3 Vl = normalize(Vw*uRot);
vec3 Vt = vec3(dot(Vl,Tg), dot(Vl,Bt), dot(Vl,gN));
float night = uNight;

bool unitUv = (K==4 || K==18 || K==19 || K==28 || K==34 || K==40 || K==41);
vec2 muv = unitUv ? uv*cell : uv;
if (K==38 || K==39 || K==42) {
  // project in landmark space so courses and joints run unbroken across pieces
  vec3 an = abs(gN);
  if (an.y > 0.75) { Tg = vec3(1,0,0); Bt = vec3(0,0,-1); }
  else { Tg = normalize(vec3(gN.z,0.0,-gN.x)); Bt = normalize(cross(gN,Tg)); }
  muv = vec2(dot(vLmPos,Tg), an.y > 0.75 ? -vLmPos.z : vLmPos.y);
  dux = vec2(dot(dpx,Tg), dot(dpx,Bt)); duy = vec2(dot(dpy,Tg), dot(dpy,Bt));
  uv = muv;
}
vec2 fw = max(fwidth(uv), vec2(1e-4));
float sc = uScale[L];
vec2 tuv = muv*sc;
vec2 gx = (unitUv ? dux*cell : dux)*sc, gy = (unitUv ? duy*cell : duy)*sc;
vec3 tc = textureGrad(uCol, vec3(tuv, float(L)), gx, gy).rgb * 2.5;
vec3 tn = textureGrad(uNrm, vec3(tuv, float(L)), gx, gy).rgb;
float vert = 1.0 - smoothstep(0.5, 0.9, abs(gN.y));
vec2 wp = vert > 0.5 ? vec2(vLmPos.x*0.8 + vLmPos.z*0.6, vLmPos.y) : vLmPos.xz;
vec3 g1 = texture(uGrime, wp*0.05).rgb;
vec3 g2 = texture(uGrime, wp*0.011 + 0.37).rgb;

vec3 alb = tint*tc;
vec2 nxy = tn.xy*2.0-1.0;
float rgh = tn.z, met = 0.0, ao = 1.0, glassAmt = 0.0;
vec3 emi = vec3(0.0);
float wear = uWear, flood = glow, refl = 0.0;

float grime = g1.r*0.5 + g2.r*0.5;
float streak = texture(uGrime, vec2(wp.x*0.11, wp.y*0.014)).g;
float wAmt = wear*(0.4+0.6*vert);
if (K==38 || K==42 || K==39) wAmt *= 0.35;
alb *= mix(1.0, 0.84+0.32*grime, wAmt);
if (K<38) alb = mix(alb, alb*vec3(0.74,0.71,0.66), wAmt*vert*smoothstep(0.5,1.0,streak*0.75+g2.g*0.4));
alb *= mix(1.0, 0.72, wAmt*(1.0-smoothstep(0.0, 1.5+g1.r*2.5, vLmPos.y))*vert);
rgh = clamp(rgh + (g1.b-0.5)*0.15, 0.05, 1.0);

if (K==38 || K==42) {
  // sandstone: crisp joints, a second fine grain octave, gentle per-course tone
  vec3 fine = textureGrad(uCol, vec3(tuv*3.7+0.31, float(L)), gx*3.7, gy*3.7).rgb*2.5;
  if (K==42) alb *= 0.8+0.2*fine;
  else {
    // reinforce bed joints at mid distance where mips wash them out
    vec2 cs = vec2(1.2,0.6); vec2 q = uv/cs; q.x += 0.5*mod(floor(q.y),2.0);
    vec2 f = fract(q); vec2 e = min(f,1.0-f)*cs; float px = max(fw.x,fw.y);
    float mid = smoothstep(0.008,0.03,px)*(1.0-smoothstep(0.12,0.3,px));
    float j = lmLine(e.y, 0.012, px)*clamp(0.03/px,0.2,1.0);
    float jv = lmLine(e.x, 0.01, px)*clamp(0.025/px,0.0,1.0);
    alb *= 1.0-0.4*max(j,jv*0.6)*mid;
    alb *= 1.0+(lmH(floor(q))-0.5)*0.1*mid;
    nxy.y += (f.y<0.5?0.6:-0.6)*j*mid;
  }
  nxy *= 1.2+1.2*prm;
  rgh = clamp(rgh,0.6,0.95);
} else if (K==39) {
  vec3 coarse = textureGrad(uCol, vec3(tuv*0.31+0.17, float(L)), gx*0.31, gy*0.31).rgb*2.5;
  alb *= clamp(1.0+(coarse-1.0)*1.3, 0.6, 1.3);
  vec2 q = uv/cell; vec2 f = fract(q); vec2 e = min(f,1.0-f)*cell; float px = max(fw.x,fw.y);
  float fade = 1.0-smoothstep(0.05,0.3,px/min(cell.x,cell.y));
  float j = lmLine(min(e.x,e.y), 0.015, px)*fade*clamp(0.05/px,0.3,1.0)*prm;
  alb *= (1.0-0.65*j)*(1.0+(lmH(floor(q))-0.5)*0.16*prm);
  nxy = nxy*1.5 + vec2(f.x<0.5?1.0:-1.0, f.y<0.5?1.0:-1.0)*j*0.5;
  nxy += (vec2(lmH(floor(q)+3.0), lmH(floor(q)+8.0))-0.5)*0.1*prm;
} else if (K==43) {
  alb = vec3(0.30,0.07,0.05); emi = vec3(1.0,0.07,0.025)*2.2*night*glow; flood = 0.0; nxy = vec2(0.0); rgh = 0.4;
} else if (K==3) {
  rgh = clamp(0.42 + rgh*0.5 + (g1.b-0.5)*0.2, 0.3, 0.9); met = 0.1;
  if (prm > 0.3) { vec2 f = fract(uv/cell); vec2 e = min(f,1.0-f)*cell; float fade = 1.0-smoothstep(0.02,0.12,max(fw.x/cell.x,fw.y/cell.y)); alb *= 1.0-0.4*lmLine(min(e.x,e.y),0.012,max(fw.x,fw.y))*fade; }
} else if (K==14) {
  met = prm > 0.75 ? 1.0 : 0.7; rgh = clamp((prm>0.75?0.28:0.42) + (tn.z-0.4)*0.5 + (g1.b-0.5)*0.2, 0.15, 0.8); nxy *= 0.5;
} else if (K==29 || K==36) { // panel joints / formed concrete
  vec2 q = uv/cell; vec2 f = fract(q); vec2 e = min(f,1.0-f)*cell;
  float fade = 1.0-smoothstep(0.03,0.25,max(fw.x/cell.x,fw.y/cell.y));
  float px = max(fw.x,fw.y);
  if (K==29) { if (prm < 0.45) { q.x += 0.5*mod(floor(q.y),2.0); f = fract(q); e = min(f,1.0-f)*cell; }
    float j = lmLine(min(e.x,e.y), 0.008, px)*fade*clamp(0.02/px,0.25,1.0); alb *= (1.0-(0.15+0.5*prm)*j)*(1.0+(lmH(floor(q)+seed)-0.5)*0.16*prm); nxy += (vec2(f.x<0.5?1.0:-1.0, f.y<0.5?1.0:-1.0))*j*0.4; }
  else { float j = lmLine(e.y, 0.014, px)*fade*clamp(0.04/px,0.3,1.0); alb *= (1.0-0.22*j)*(0.97+0.06*lmH(vec2(floor(q.y),seed))); nxy.y += (f.y<0.5?0.5:-0.5)*j; float b = lmLine(fract(uv.y/0.3)-0.5,0.02,fw.y/0.3)*(1.0-smoothstep(0.05,0.2,fw.y/0.3)); alb *= 1.0-0.06*b; }
} else if (K==35) { // standing seam roof
  float f = fract(uv.x/cell.x); float w = fw.x/cell.x; float fade = 1.0-smoothstep(0.15,0.5,w);
  float s = lmLine(f-0.5, 0.04, w)*fade; nxy.x += (f<0.5?-0.8:0.8)*s; alb *= (1.0-0.3*s)*(0.94+0.12*lmH(vec2(floor(uv.x/cell.x),floor(uv.y/6.0))));
  met = 0.35; rgh = 0.5+(g1.r-0.5)*0.3;
} else if (K==37) { rgh = 0.22+0.2*g1.b; alb = tint*(0.8+0.2*tc)*(0.85+0.3*grime); nxy*=0.4; }
else if (K==24) {
  float f = fract(uv.x/cell.x); float fade = 1.0-smoothstep(0.15,0.5,fw.x/cell.x);
  float s = (f-0.5)*2.0; nxy.x += -s*0.7*fade*prm*2.0; alb *= mix(0.95, 0.86+0.16*abs(s), fade);
} else if (K==31) {
  float f = fract(uv.y/cell.y); float fade = 1.0-smoothstep(0.2,0.6,fw.y/cell.y);
  nxy.y += (0.5-f)*1.2*fade; alb *= mix(0.6, 0.25+0.75*f, fade); met = 0.4; rgh = 0.5;
} else if (K==26) { rgh = max(rgh, 0.85); alb *= 0.75+0.5*g2.g; }
else if (K==13) { rgh = max(rgh, 0.55); }
else if (K==16) { rgh = 0.9; float s = step(0.5, fract(uv.x/cell.x)); alb *= mix(1.0, 0.72, s*prm); }
else if (K==25) {
  float f = fract(uv.x/cell.x); float w = fw.x/cell.x;
  float bar = step(f, 0.16); float rail = step(cell.y-0.07, uv.y)+step(uv.y,0.06);
  if (w < 0.35) { if (bar+rail < 0.5) discard; } else if (lmH(gl_FragCoord.xy) > 0.3 && rail < 0.5) discard;
  alb = tint; met = 0.4; rgh = 0.5; nxy = vec2(0.0);
} else if (K==8) { alb = tint*0.5; emi = tint*(prm>0.75 ? 0.6+4.0*night : 0.05+4.5*night)*glow; flood = 0.0; rgh = 0.3; nxy=vec2(0); }
else if (K==9) { float ph = fract(uTime*0.6+seed*0.13); float b = smoothstep(0.0,0.1,ph)*(1.0-smoothstep(0.4,0.55,ph)); alb = tint*0.4; emi = tint*(0.4+8.0*night)*b*glow; flood=0.0; nxy=vec2(0); }
else if (K==10) { // "Day for Night" LED crown: slow drifting monochrome-cool imagery
  vec2 q = uv/cell; vec2 id = floor(q); vec2 f = fract(q); vec2 w = fw/cell;
  float fade = 1.0-smoothstep(0.3,0.8,max(w.x,w.y));
  float a = (id.x*cell.x)*0.06, y = id.y*cell.y*0.05, t = uTime*0.18;
  float n = lmN(vec2(a+t*0.6, y-t))*0.55 + lmN(vec2(a*2.3-t, y*2.1-t*1.6))*0.3 + lmN(vec2(a*6.0, y*5.0+t*2.0))*0.15;
  float v = smoothstep(0.3, 0.72, n);
  vec3 lc = mix(vec3(0.35,0.55,1.0), vec3(0.95,0.97,1.0), v);
  lc = mix(lc, vec3(1.0,0.6,0.8), 0.25*smoothstep(0.6,1.0,sin(uTime*0.04)));
  float dotm = mix(0.5, lmBox(f, vec2(0.2), vec2(0.8), w), fade);
  // daytime: pale fritted screen with floor bands
  float fy = fract(uv.y/4.5);
  float band = mix(1.0-smoothstep(0.2,0.28,fy), 0.25, smoothstep(0.2,0.6,fw.y/4.5));
  float fin = lmLine(fract(uv.x/1.5)-0.5, 0.05, fw.x/1.5)*(1.0-smoothstep(0.2,0.6,fw.x/1.5));
  float solid = max(band,fin);
  alb = mix(tint*0.12, vec3(0.62,0.64,0.67), solid); met = 0.1; rgh = mix(0.12,0.4,solid); refl = 0.42*(1.0-solid); glassAmt = 1.0-solid;
  emi = lc*(0.25+3.0*v*v)*dotm*night*glow*(0.85+0.3*lmH(id))*(1.0-0.6*band); flood = 0.0;
} else if (K==18) {
  vec2 p = uv*2.0-1.0; float r = length(p); if (r > 1.0) discard;
  float a = atan(p.x, p.y); float w = fw.x*2.0;
  float tick = lmLine((fract(a/6.2832*12.0+0.5)-0.5)*r*0.52, 0.03, w)*step(0.66,r)*step(r,0.9);
  float ink = max(tick, step(0.93,r));
  alb = mix(tint, vec3(0.03), ink); emi = tint*vec3(1.0,0.85,0.6)*(1.0-ink)*night*glow*1.6; flood=0.0; nxy=vec2(0); rgh=0.4;
} else if (K==19) {
  vec4 s = textureGrad(uAtlas, uv, dux, duy); if (s.a < 0.45) discard;
  alb = s.rgb*tint*(0.88+0.2*g1.r);
  // prm > 0.75: neon-style red night glow. prm < 0.1: carved relief from a height map. prm ~ 0.25: clock dial lit from the centre.
  emi = (prm>0.75 ? vec3(1.0,0.32,0.12)*3.0 : s.rgb*tint*2.0)*night*glow; flood=0.0; nxy=vec2(0); rgh=0.5;
  if (prm < 0.1) {
    vec2 e = vec2(3.0/2048.0, 0.0);
    float hx = textureLod(uAtlas, uv+e.xy, 1.5).r - textureLod(uAtlas, uv-e.xy, 1.5).r;
    float hy = textureLod(uAtlas, uv+e.yx, 1.5).r - textureLod(uAtlas, uv-e.yx, 1.5).r;
    nxy = -vec2(hx,hy)*5.0; alb = tint*tc*mix(0.3,1.05,s.r); emi = vec3(0.0); flood = glow; rgh = 0.85;
  } else if (prm < 0.3) {
    vec2 c = (uv-vec2(mod(seed,2048.0), floor(seed/2048.0))/2048.0)/(cell/2048.0)-0.5;
    float r = length(c)*2.0;
    emi = s.rgb*vec3(1.0,0.72,0.36)*(2.6*(1.0-smoothstep(0.5,0.62,r))+0.35)*night*glow;
  }
} else if (K==28) {
  if (seed > 2000.0) { vec2 sz = vec2(mod(seed,2048.0), floor(seed/2048.0))/2048.0; alb = textureGrad(uAtlas, vec2(prm,glow)+uv*sz, dux*sz, duy*sz).rgb*0.8; }
  else alb = tint;
  nxy=vec2(sin(uv.x*12.0-uTime*6.0)*0.4,0); rgh=0.85; flood=0.0;
  emi = alb*(0.08*(1.0-night)+0.25*night);
} else if (K==32) {
  alb = tint*tc*0.6; ao = 0.45; emi = tint*tc*uFlood*(0.04+1.6*night)*glow; flood=0.0;
}

// ---------- glazing ----------
float win = 0.0; vec2 wuv = vec2(0.5); vec2 wid = vec2(seed); vec2 wsz = cell; float lit = glow; float cover = 0.0; float farF = 0.0;
vec3 glassTint = vec3(0.8,0.9,0.95); float F0 = 0.08; float shop = 0.0; float dayIn = 0.0; vec2 pid = vec2(seed,0.0);
if (K==4) { win = 1.0; wuv = uv; wid = vec2(mod(seed,64.0), floor(seed/64.0)); pid = wid; glassTint = clamp(tint*6.0+0.5,0.0,1.2); F0 = 0.06+0.2*prm; flood = 0.0; }
else if (K==40 || K==41) { win = 1.0; wuv = uv; wid = vec2(seed, 5.0); shop = 1.0; dayIn = prm; F0 = 0.04; flood = 0.0; glassTint = vec3(0.7); }
else if (K==34) { win = 1.0; wuv = uv; wid = vec2(seed, 2.0); shop = 1.0; dayIn = prm; F0 = 0.05; flood = 0.0; }
else if (K==5 || K==17 || K==22 || K==30 || K==6) {
  vec2 q = uv/cell; vec2 id = floor(q); vec2 f = fract(q); vec2 w = fw/cell;
  farF = smoothstep(0.2, 0.6, max(w.x, w.y));
  vec2 lo, hi; float depth = 0.25;
  if (K==6) { lo = vec2(0.02, 0.27); hi = vec2(0.98, 0.99); depth = 0.05; glassTint = tint; F0 = 0.1+0.6*prm; }
  else if (K==17) { lo = vec2(0.15, 0.37); hi = vec2(0.85, 0.89); depth = 0.5; F0 = 0.13; }
  else if (K==30) { lo = vec2(0.06, 0.08); hi = vec2(0.94, 0.85); depth = 0.3; shop = 1.0; dayIn = 0.6; }
  else { float ww = clamp(prm,0.2,0.9)*0.5; lo = vec2(0.5-ww, 0.22); hi = vec2(0.5+ww, 0.84); }
  cover = (hi.x-lo.x)*(hi.y-lo.y);
  vec2 ww2 = min(w, vec2(0.25));
  float outer = lmBox(f, lo, hi, ww2);
  if (K==22) { vec2 c = (f-vec2(0.5, hi.y-(hi.x-0.5)*cell.x/cell.y))*cell; float r = (hi.x-0.5)*cell.x; if (c.y>0.0) outer *= 1.0-smoothstep(r-fw.x, r+fw.x, length(c)); }
  vec2 fi = f - Vt.xy/max(Vt.z,0.25)*depth/cell;
  float inner = lmBox(fi, lo, hi, ww2)*outer;
  if (K==6) {
    float span = 1.0-step(lo.y, f.y);
    vec3 spandrel = mix(vec3(0.10,0.12,0.15), vec3(0.70,0.72,0.74), smoothstep(0.08,0.14,f.y))*tc; // pale frit band over a dark reveal
    alb = mix(vec3(0.45,0.47,0.5), spandrel, span);
    alb = mix(alb, vec3(0.42,0.45,0.49), farF);
    met = 0.2; rgh = 0.4;
  } else {
    if (K==17) { vec2 e = min(f,1.0-f)*cell; alb *= (1.0-0.35*lmLine(min(e.x,e.y),0.03,max(fw.x,fw.y))*(1.0-farF))*(0.94+0.12*lmH(id))*(0.85+0.15*smoothstep(0.0,0.3,f.y)); }
    alb *= 1.0 - 0.4*outer*(1.0-inner)*(1.0-farF);
  }
  win = mix(inner, cover, farF);
  wuv = clamp((fi-lo)/(hi-lo), 0.0, 1.0); wid = id + seed; wsz = (hi-lo)*cell; pid = id;
  if (K==6) { wid = vec2(floor(id.x/4.0), id.y)+seed; wuv.x = (mod(id.x,4.0)+wuv.x)/4.0; wsz.x *= 4.0; }
  flood = 0.0;
}
if (K==12) {
  vec2 q = uv/cell; vec2 f = fract(q); vec2 w = fw/cell; float fade = 1.0-smoothstep(0.2,0.6,max(w.x,w.y));
  vec2 e = min(f,1.0-f)*cell; float bar = mix(0.15, lmLine(min(e.x,e.y), 0.04, max(fw.x,fw.y)), fade);
  float h = lmH(floor(q));
  alb = mix(vec3(0.04,0.05,0.055), tint, bar);
  glassAmt = 1.0-bar; rgh = mix(0.1+0.1*h, 0.5, bar); refl = glassAmt*0.12;
  nxy = (vec2(h, lmH(floor(q)+7.0))-0.5)*0.05*glassAmt;
  emi = vec3(1.0,0.8,0.55)*glassAmt*night*glow*0.8; flood = 0.0;
}
if (win > 0.001) {
  float h = lmH(wid), h2 = lmH(wid+17.3), h3 = lmH(vec2(wid.y, 3.0+floor(wid.x/6.0)));
  float on = K==6 || K==17 || K==4 ? step(mix(h,h3,0.55), lit) : step(h, lit);
  if (shop > 0.5) on = 1.0;
  vec4 room = farF < 0.99 ? lmRoom(wuv, -Vt, h*91.0, max(wsz,vec2(0.5)), shop>0.5?7.0:5.0, shop) : vec4(vec3(0.35),0.05);
  float rlod = clamp(log2(max(fw.x*(unitUv?1.0:1.0/wsz.x), 1e-5)*512.0), 0.0, 6.0);
  if (K==40 || K==41) {
    float tile = K==40 ? 6.0+floor(h*5.99) : 12.0+floor(h*3.99);
    room = vec4(lmPhoto(wuv, -Vt, wsz, tile, rlod, h2), 0.0);
  } else if (farF < 0.99 && (K==4 || K==6) && wsz.x > 0.9) {
    room.rgb = mix(room.rgb, lmPhoto(wuv, -Vt, wsz, floor(h*5.99), rlod+0.5, h2)*1.6, 0.7);
  }
  float bl = 0.0;
  if (shop < 0.5) {
    float bh = K==6 ? lmH(vec2(floor(pid.x/2.0),pid.y)) : h2;
    float drop = bh > (K==6?0.72:0.8) ? (bh-0.55)*1.6 : 0.0;
    bl = step(1.0-drop, wuv.y)*(1.0-farF);
  }
  vec3 rc = mix(room.rgb, vec3(0.62,0.60,0.56)*(0.9+0.1*step(0.5,fract(wuv.y*wsz.y*12.0))), bl);
  vec3 lc = lmLightCol(K==6||K==17 ? h3 : lmH(wid+5.1))*(0.45+0.8*h2);
  if (shop>0.5) lc = vec3(1.0,0.78,0.52)*glow;
  if (K==6) lc = mix(lc, vec3(0.85,0.92,1.0), 0.35)*0.8;
  float amb = (1.0-night*0.85);
  vec3 inside = rc*(shop>0.5 ? (0.10+0.5*dayIn)*amb : (K==6?0.05:0.09+0.16*bl)*amb) ;
  vec3 gEmi = inside*(shop>0.5?vec3(1.0,0.9,0.8):vec3(0.9,0.95,1.0));
  gEmi += (rc*1.3 + room.a*3.0*(1.0-bl))*lc*on*(shop>0.5 ? 0.25*dayIn+1.3*night : night*1.1);
  if (K==40 || K==41) gEmi = rc*tint*vec3(1.08,1.0,0.9)*((0.2+0.9*dayIn)*amb + 1.4*glow*night);
  gEmi = mix(gEmi, vec3(1.0,0.78,0.52)*0.5*lit*night*(0.4+1.2*lmN(uv/vec2(14.0,4.0))) + vec3(0.02)*amb, farF);
  vec2 jit = (vec2(lmH(pid+1.7), lmH(pid+9.2))-0.5)*(K==6?0.022:0.02)*(1.0-farF);
  if (K==6) jit += (fract(uv/cell)-0.5)*0.012*(lmH(pid)-0.3)*(1.0-farF);
  alb = mix(alb, vec3(0.0), win); emi = mix(emi, gEmi, win);
  rgh = mix(rgh, 0.05+0.05*g1.b+farF*0.1, win); met = mix(met, 0.0, win); nxy = mix(nxy, jit, win);
  glassAmt = win; refl = win*F0;
}

// architectural floodlighting: uWash = (base height, falloff height, scallop spacing, scallop depth)
if (flood > 0.0 && night > 0.0) {
  // uWash2 = (second fixture height, its falloff, residual fill)
  float hy = vLmPos.y-uWash.x;
  float e1 = hy > -0.5 ? exp(-max(hy,0.0)/max(uWash.y,1.0)) : 0.0;
  float h2y = vLmPos.y-uWash2.x;
  float e2 = uWash2.y > 0.0 && h2y > -0.5 ? exp(-max(h2y,0.0)/uWash2.y) : 0.0;
  float fall = uWash.y > 0.0 ? uWash2.z+1.5*max(e1,e2) : 1.0;
  float near = e2 > e1 ? h2y : hy;
  float sc2 = 1.0;
  if (uWash.z > 0.0) {
    float u = fract(wp.x/uWash.z)-0.5;
    float spread = 0.12+0.5*clamp(near/max(uWash.y,6.0),0.0,1.0);
    sc2 = mix(1.0, 0.25+1.3*exp(-u*u/(spread*spread)), uWash.w*(1.0-smoothstep(0.0,uWash.y*1.5,near)));
  }
  float facing = gN.y > 0.6 ? 0.2 : gN.y < -0.3 ? 1.6 : 1.0-0.6*max(gN.y,0.0);
  facing *= 1.0 + clamp(-nxy.y, -0.5, 0.5)*0.8;
  emi += alb*uFlood*flood*night*fall*sc2*facing*(1.0-glassAmt)*1.1;
}
#ifdef LM_DAMAGE
float nz = lmN(vLmPos.xy*0.9+vLmPos.z*0.7)*0.6 + lmN(vLmPos.zy*3.1+vLmPos.x)*0.4;
{
  float burn = vLmDmg;
  float crack = 0.0, hole = 0.0, ember = 0.0, cr = 0.0, soot = 0.0; vec3 hc = vec3(0.0);
  for (int i=0;i<${MAX_HOLES};i++){
    if (i>=uHoleN) break;
    vec4 H = uHoles[i]; vec4 Hk = uHoleK[i];
    vec3 rel = (vLmPos-H.xyz)/H.w;
    float d = length(rel) + (nz-0.5)*0.7;
    if (d > 2.6) continue;
    vec2 duv = vec2(dot(rel,Tg), dot(rel,Bt))/4.4;
    float an = float(i)*2.4; duv = mat2(cos(an),sin(an),-sin(an),cos(an))*duv + 0.5;
    vec3 dm = textureLod(uDmg, clamp(duv,0.0,1.0), 0.0).rgb;
    cr = max(cr, dm.r); soot = max(soot, dm.g*Hk.y); ember = max(ember, dm.b*Hk.z);
    if (Hk.x > 0.5 && d < 0.75 && vLmCell.z > 0.5) discard;
    hole = max(hole, 1.0-smoothstep(0.7,1.15,d));
    crack = max(crack, 1.0-smoothstep(1.0,1.8,d));
    if (Hk.w > 0.5) hc = max(hc, (Hk.w>1.5?vec3(0.5,0.8,1.0):vec3(0.3,1.0,0.2))*(1.0-smoothstep(0.6,1.8,d)));
  }
  if (burn+crack+hole+cr+soot > 0.01) {
    vec3 rc = textureGrad(uCol, vec3(tuv*0.7, 0.0), gx*0.7, gy*0.7).rgb*2.5;
    vec3 rn = textureGrad(uNrm, vec3(tuv*0.7, 0.0), gx*0.7, gy*0.7).rgb;
    alb *= 1.0 - cr*0.85;
    // shattered glazing
    float sh = step(0.3, crack)*glassAmt;
    alb = mix(alb, vec3(0.015), sh); emi *= 1.0-max(sh, crack); refl *= 1.0-sh;
    alb = mix(alb, rc*vec3(0.16,0.15,0.14), hole);
    nxy = mix(nxy, (rn.xy*2.0-1.0)*1.5, hole);
    rgh = mix(rgh, 0.95, max(hole,sh)); met *= 1.0-hole;
    alb *= mix(1.0, 0.15, clamp(burn*(0.5+nz)*0.85 + soot*1.2,0.0,1.0));
    emi *= 1.0-clamp(burn+soot,0.0,1.0);
    emi += vec3(1.0,0.35,0.08)*ember*5.0;
    if (hc.b > hc.g) alb = mix(alb, vec3(0.7,0.85,0.95), hc.b*0.7); else emi += hc*0.6*nz;
  }
}
if (!gl_FrontFacing && K!=20 && K!=25 && K!=28) {
  // exposed interior: floor slabs and dark rooms
  float fl = fract(vLmPos.y/3.8);
  float slab = step(fl, 0.1);
  float colm = step(fract((vLmPos.x+vLmPos.z)/7.0), 0.08);
  alb = mix(vec3(0.05,0.045,0.04)*(0.5+nz*1.5), vec3(0.3,0.29,0.27)*tc, max(slab,colm));
  emi = vec3(1.0,0.35,0.08)*0.25*smoothstep(0.6,0.9,nz)*(1.0-slab); refl = 0.0; rgh = 0.9; met = 0.0; ao = 0.5;
}
#endif
diffuseColor.rgb = min(alb, vec3(0.9));
`;

const FRAG_NORMAL = /* glsl */`
{
  vec3 nl = normalize(Tg*nxy.x + Bt*nxy.y + gN);
  vec3 nv = normalize((viewMatrix*vec4(uRot*nl,0.0)).xyz);
  #ifdef DOUBLE_SIDED
  nv *= faceDirection;
  #endif
  normal = nv; nonPerturbedNormal = nv;
}
`;
const FRAG_SPEC = /* glsl */`
#include <lights_physical_fragment>
float lmF = 0.0;
if (refl > 0.0) {
  float ndv = saturate(dot(normal, normalize(vViewPosition)));
  float f0 = refl/max(glassAmt, 0.05);
  lmF = (f0 + (1.0-f0)*pow(1.0-ndv,5.0)) * glassAmt;
  material.specularColorBlended = mix(material.specularColorBlended, vec3(f0)*glassTint, glassAmt);
}
`;
const FRAG_IBL = /* glsl */`
#include <lights_fragment_maps>
radiance *= ao; irradiance *= ao;
if (refl > 0.0) {
  vec3 nW = normalize((vec4(normal,0.0)*viewMatrix).xyz);
  vec3 rW = reflect(-Vw, nW);
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  vec3 env = getIBLRadiance(geometryViewDir, normal, material.roughness);
  vec3 amb = getIBLIrradiance(normalize((viewMatrix*vec4(0,1,0,0)).xyz))*0.3183;
  #else
  vec3 env = mix(vec3(0.5,0.6,0.75), vec3(0.02,0.03,0.05), night); vec3 amb = env*0.5;
  #endif
  amb += uFill*0.3183;
  vec3 sunL = min(uSunCol, vec3(6.0))*(1.0-night)*0.3183*1.6;
  vec4 city = uCity.y > 0.0 ? lmCity(vLmPos, rW*uRot, amb, sunL) : vec4(0.0);
  vec3 r = mix(env, city.rgb, city.a);
  #ifdef LM_SSR
  r = r*(1.0-cohRefl.a) + cohRefl.rgb;
  #endif
  totalSpecular2 = r*glassTint*lmF;
  radiance *= 1.0-glassAmt;
}
`;

export interface MatSetup {
  flood?: THREE.ColorRepresentation; wear?: number;
  /** Reflected surroundings: [distance, typical height, local angle of open side, seed]. */
  city?: [number, number, number, number];
  /** Floodlight wash: [base y, falloff, scallop spacing, scallop depth]. */
  wash?: [number, number, number, number];
  /** Second row of floodlights: [height, falloff, residual fill]. */
  wash2?: [number, number, number];
}
export interface LandmarkMaterial {
  mat: THREE.MeshStandardMaterial;
  depth: THREE.MeshDepthMaterial;
  u: { uHoles: { value: THREE.Vector4[] }; uHoleK: { value: THREE.Vector4[] }; uHoleN: { value: number }; uSec: { value: THREE.DataTexture }; uRot: { value: THREE.Matrix3 } };
  sec: Float32Array;
  setDamaged(on: boolean): void;
}

export function createMaterial(sh: Shared, o: MatSetup = {}): LandmarkMaterial {
  const sec = new Float32Array(MAX_SECTIONS * 3 * 4);
  for (let i = 0; i < MAX_SECTIONS; i++) { sec[i * 4 + 3] = 1; sec[(MAX_SECTIONS * 2 + i) * 4] = 1; }
  const tex = new THREE.DataTexture(sec, MAX_SECTIONS, 3, THREE.RGBAFormat, THREE.FloatType); tex.needsUpdate = true;
  const u = {
    uHoles: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()) }, uHoleK: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()) },
    uHoleN: { value: 0 }, uSec: { value: tex }, uFlood: { value: new THREE.Color(o.flood ?? 0xffc890) }, uWear: { value: o.wear ?? 0.6 }, uDamaged: { value: 0 }, uRot: { value: new THREE.Matrix3() },
    uCity: { value: new THREE.Vector4(...(o.city ?? [120, 60, 0, 1])) }, uWash: { value: new THREE.Vector4(...(o.wash ?? [0, 0, 0, 0])) }, uWash2: { value: new THREE.Vector3(...(o.wash2 ?? [0, 0, 0.35])) },
  };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  let damaged = false;
  mat.customProgramCacheKey = () => 'landmark' + (damaged ? 'D' : '');
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, sh.uniforms, u);
    // The engine's screen-space reflections, when its material hooks are installed.
    const ssr = THREE.ShaderChunk.lights_fragment_begin.includes('cohRefl') ? '#define LM_SSR\n' : '';
    const def = damaged ? '#define LM_DAMAGE\n' : '';
    s.vertexShader = def + s.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);
    s.fragmentShader = def + ssr + s.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 totalSpecular2 = vec3(0.0);\n' + FRAG_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rgh;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = met;')
      .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += emi;')
      .replace('#include <lights_physical_fragment>', FRAG_SPEC)
      .replace('#include <lights_fragment_maps>', FRAG_IBL)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.directDiffuse *= mix(1.0, ao, 0.6); reflectedLight.indirectSpecular += totalSpecular2;');
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.customProgramCacheKey = () => 'landmarkDepth';
  depth.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, sh.uniforms, u);
    s.vertexShader = '#define LM_DAMAGE\n' + s.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);
  };
  return {
    mat, depth, u, sec,
    setDamaged(on) { if (on === damaged) return; damaged = on; mat.side = on ? THREE.DoubleSide : THREE.FrontSide; mat.needsUpdate = true; },
  };
}
