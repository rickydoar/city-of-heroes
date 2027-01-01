import * as THREE from 'three';
import { FIELD_GLSL, LOOK_GLSL, type FieldUniforms } from './field';
import { LAYERS, type Assets } from './assets';

export interface Shared {
  assets: Assets;
  time: { value: number };
  night: { value: number };
  /** Approximate ambient radiance, for fill light inside buildings. */
  amb: { value: THREE.Color };
  /** Scales emissive output against scene exposure. */
  emit: { value: number };
}

const VERT_HEAD = /* glsl */ `
uniform mat4 dxToLocal;
varying vec3 vDxP; varying vec3 vDxW; varying vec3 vDxN;
`;
const VERT_MAIN = /* glsl */ `
{
  vec4 dxp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  dxp = instanceMatrix * dxp;
  #endif
  #ifdef USE_BATCHING
  dxp = batchingMatrix * dxp;
  #endif
  vDxP = (dxToLocal * dxp).xyz;
  vDxW = (modelMatrix * dxp).xyz;
  vDxN = normalize(mat3(dxToLocal) * objectNormal + vec3(0., 1e-5, 0.));
}`;

const FRAG_HEAD = /* glsl */ `
varying vec3 vDxP; varying vec3 vDxW; varying vec3 vDxN;
uniform vec4 dxGrid; uniform vec4 dxCore; uniform vec4 dxInner; uniform vec4 dxFace[4]; uniform float dxEmit;
${FIELD_GLSL}
${LOOK_GLSL}
float dxSoot = 0.;
float dxFbm(vec3 p){ return dxNoise(p)*.55+dxNoise(p*2.3+7.)*.3+dxNoise(p*5.1+3.)*.15; }
// Distance to the nearest border of a 2D Voronoi pattern, plus the cell id.
vec2 dxCells(vec2 p){
  vec2 i=floor(p), f=p-i; float d1=8., d2=8., id=0.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g=vec2(x,y); ivec3 c=ivec3(ivec2(i+g)+4096, 17);
    vec2 o=vec2(dxHash(c),dxHash(c+ivec3(0,0,5)));
    float d=length(g+o-f);
    if(d<d1){d2=d1;d1=d;id=o.x;} else if(d<d2) d2=d;
  }
  return vec2(d2-d1,id);
}
`;

/** Surface damage applied to any facade after its own shading. */
const FACADE_SURF = /* glsl */ `
{
  vec3 dN = normalize(vDxN);
  bool wall = abs(dN.y) < 0.6;
  vec2 tdir = wall ? normalize(vec2(-dN.z, dN.x)) : vec2(1., 0.);
  vec2 tuv = wall ? vec2(dot(vDxP.xz, tdir), vDxP.y) : vDxP.xz;
  float lumA = dot(diffuseColor.rgb, vec3(.3,.59,.11));
  bool glassy = roughnessFactor < 0.16 && lumA < 0.25;
  float px = dxPx;
  vec4 stain = DX_STAIN[dxType]; vec4 glow = DX_GLOW[dxType]; vec4 kind = DX_KIND[dxType];
  float heat = glow.r+glow.g+glow.b > 0. ? exp(-max(dxAge,0.)/glow.a) : 0.;

  if (glassy && dxGlassD > 0. && wall) {
    vec4 face = abs(dN.x) > abs(dN.z) ? (dN.x > 0. ? dxFace[0] : dxFace[1]) : (dN.z > 0. ? dxFace[2] : dxFace[3]);
    vec2 gs = vec2(max(face.y, 1.), max(dxGrid.y, 2.5));
    vec2 gc = vec2(tuv.x - face.x, tuv.y - dxGrid.x) / gs;
    vec2 gi = floor(gc), gf = gc - gi;
    ivec3 gid = ivec3(ivec2(gi) + 2048, int(dN.x*3.+dN.z*7.+20.));
    float rnd = dxHash(gid), rnd2 = dxHash(gid + ivec3(0,0,40)), rnd3 = dxHash(gid + ivec3(0,0,80)), rnd4 = dxHash(gid + ivec3(0,0,120));
    // Breakage comes in loose clusters, with survivors and outliers mixed in.
    float cluster = dxNoise(vec3(gi * .45, 7.));
    float br = dxGlassD * 1.9 - rnd * 1.0 + (cluster - .5) * .7;
    if (br > 0.) {
      vec2 wf = vec2(dxInner.z, dxInner.w);
      vec2 half_ = max(wf * gs * .5, vec2(.2));
      vec2 pc = (gf - vec2(.5, dxClip.w)) / max(wf * .5, vec2(.05));
      // Many windows are two sashes; treat each independently.
      if (rnd3 > .45 && half_.y > .6) { float sy = step(0., pc.y); pc.y = pc.y * 2. + 1. - 2. * sy; half_.y *= .5; br += (sy - .5) * (rnd4 - .5) * 1.6; rnd2 = fract(rnd2 + sy * .37); }
      vec2 pm = pc * half_;
      vec2 o = (vec2(rnd, rnd2) - .5) * half_ * 1.5;
      vec2 q = pm - o;
      float ang = atan(q.y, q.x), rl = length(q);
      float near = 1. - smoothstep(0.03, 0.15, px);
      if (br > 0.45) {
        // Each side of the frame keeps its own run of uneven teeth.
        vec4 sd = vec4(1. + pc.x, 1. - pc.x, 1. + pc.y, 1. - pc.y) * half_.xxyy;
        float keepT = -1.;
        float amt = clamp(1.3 - br, .15, 1.) * (.3 + rnd4);
        for (int i = 0; i < 4; i++) {
          float along = i < 2 ? pm.y : pm.x;
          float hs = dxHash(gid + ivec3(i * 31, 7, int(rnd2 * 100.)));
          float fq = 2. + hs * 5.;
          float t = along * fq + hs * 10.;
          float ti = floor(t), tf = fract(t);
          float th = dxHash(ivec3(int(ti) + 512, i, gid.x + gid.y * 7));
          float skew = .2 + .6 * fract(th * 7.3);
          float tri = tf < skew ? tf / skew : (1. - tf) / (1. - skew);
          float len = (hs < .3 ? 0. : (.04 + .5 * th * th)) * amt * min(half_.x, half_.y) * 1.6;
          keepT = max(keepT, len * tri + .015 - sd[i]);
        }
        if (keepT < 0.) {
          if (dxGrid.w > 0.5 && vDxP.y > dxInner.x && vDxP.y < dxInner.y) discard;
          diffuseColor.rgb = vec3(0.01);
          totalEmissiveRadiance = totalEmissiveRadiance * 0.06 + vec3(.004);
          roughnessFactor = 0.95; metalnessFactor = 0.;
        } else {
          float glint = (1. - smoothstep(0., .012 + px, keepT)) * near;
          diffuseColor.rgb = mix(vec3(.03, .035, .04), vec3(.35,.37,.39), glint * .5);
        }
      } else if (br > 0.) {
        float spokes = 5. + floor(rnd4 * 9.);
        float sa = (ang / 6.2832 + .5) * spokes;
        sa += sin(sa * 2.3 + rnd * 20.) * .35 + (dxNoise(vec3(rl * 4., rnd * 50., 1.)) - .5) * .25;
        float sid = floor(sa + .5);
        float srnd = dxHash(ivec3(int(sid) + 64, gid.x, gid.y));
        float lw = .003 + px * .5;
        float d1 = abs(sa - sid) / spokes * 6.2832 * rl;
        float reachS = (.25 + srnd * 1.3) * (.5 + br * 2.5);
        float cr = (1. - smoothstep(lw * .5, lw * 1.5, d1)) * step(rl, reachS) * step(.2, srnd);
        float ring = abs(fract(rl * (2. + rnd3 * 4.) + srnd) - .5) / 3.;
        cr = max(cr, (1. - smoothstep(lw * .5, lw * 1.5, ring)) * step(.6, fract(srnd * 13.1)) * step(rl, .15 + rnd2 * .5));
        cr *= near;
        float haze = (1. - smoothstep(0., .06 + rnd3 * .12, rl));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.45, .48, .5), clamp(cr * .45 + haze * .35, 0., 1.));
        roughnessFactor = mix(roughnessFactor, .4, cr);
      }
    }
  }

  float dmg = max(dxHalo, dxSootUp * kind.y);
  if (!glassy && (dmg > 0.001 || dxEdge < 1.5 || dxMisc.w > 0.)) {
    float n1 = dxFbm(vDxP * 0.9);
    float n2 = dxNoise(vDxP * 6.1);
    float n3 = dxNoise(vDxP * 17.);
    float near = 1. - smoothstep(0.04, 0.25, px);
    // Spalled band of raw material around every opening.
    float band = (0.12 + 0.6 * n1 * n1 * 1.6) * dxCore.a;
    float chip = dxChips(vDxP * 3.1 + 500.);
    float chip2 = dxChips(vDxP * 9. + 700.);
    float spall = step(dxEdge + (chip - .5) * .4 + (chip2 - .5) * .12, band);
    // Freshly broken material is paler and dustier than the weathered face.
    vec3 raw = dxCore.rgb * (0.85 + 0.3 * n2 + 0.3 * (n3 - .5)) * (0.9 + 0.2 * chip2);
    raw = mix(raw, vec3(.42, .4, .37), .25 * n1);
    diffuseColor.rgb = mix(diffuseColor.rgb, raw, spall);
    roughnessFactor = mix(roughnessFactor, 0.95, spall);
    metalnessFactor *= 1. - spall;
    totalEmissiveRadiance *= 1. - spall;
    if (spall > 0.) { normal = normalize(normal + (vec3(chip2, n2, n3) - .5) * .6); totalEmissiveRadiance += raw * .06; }
    // shadow line where the render coat broke away
    float lipd = dxEdge + (chip - .5) * .45 + (chip2 - .5) * .12 - band;
    diffuseColor.rgb *= 1. - .25 * (1. - smoothstep(0., .04, abs(lipd))) * near;

    // A few jagged fractures running out from the impact.
    float cr = 0.;
    if (kind.x > 0. && dxHalo > 0.02 && near > 0.) {
      vec2 rel2 = wall ? vec2(dot(dxRel.xz, tdir), dxRel.y) : dxRel.xz;
      float rl = length(rel2);
      float ang = atan(rel2.y, rel2.x) / 6.2832;
      float N = 7.;
      float wob = (dxNoise(vec3(rl * .9, 3., 1.)) - .5) * .5 + (dxChips(vec3(rl * 2.5, 4., 1.)) - .5) * .06 + (dxNoise(vec3(rl * 7., 9., 1.)) - .5) * .06;
      float a = ang * N + wob + .5;
      float id = mod(floor(a), N);
      float h = dxHash(ivec3(int(id), 5, 9));
      float off = (h - .5) * .5;
      float dist = abs(fract(a) - .5 - off * .6) / N * 6.2832 * rl;
      float len = dxHalo * (.6 + h * .9) * kind.x;
      float wdt = .003 + .016 * len * len;
      cr = (1. - smoothstep(wdt, wdt + px + .004, dist)) * step(.3, len) * step(.4, h);
      // sparse secondary fractures
      vec2 c1 = dxCells(tuv * 1.3 + (vec2(n1, n2 * .2) - .5) * .8);
      float c2 = (1. - smoothstep(.0, .025 + px, c1.x)) * step(.72, c1.y + dxHalo * .25) * smoothstep(.55, .9, dxHalo);
      cr = max(cr, c2 * .8) * near * (1. - spall);
      diffuseColor.rgb *= 1. - cr * 0.7;
    }
    // Stain: soot, frost, char, residue.
    float src = kind.y > 0.3 ? max(dxHalo * .7, dxSootUp) : dxHalo;
    float st = 0.;
    vec3 sc = stain.rgb * (0.7 + 0.6 * n2);
    if (dxType == 4) {
      float xtal = dxNoise(vDxP * 23.) * .5 + dxNoise(vDxP * 9.) * .5;
      float fr = smoothstep(0.2, 0.9, src + (n1 - .5) * 0.7 + (xtal - .5) * 0.6) * smoothstep(0., .15, src);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * vec3(.8, .95, 1.15), sc, .35 + .5 * xtal), fr * 0.8);
      roughnessFactor = mix(roughnessFactor, 0.3, fr);
    } else if (kind.y <= 0.3) {
      st = smoothstep(0.05, 0.6, src + (n1 - .5) * 0.6) * stain.a * smoothstep(0., .1, src);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .6 + sc * .3, st);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.36,.34,.31), smoothstep(.4, 1., dxHalo + (n1-.5)*.6) * .35);
    }
    if (heat > 0.01) {
      float rim = (1. - smoothstep(0., 0.12 + n1 * 0.3, dxEdge)) * step(dxEdge, 2.);
      float emb = smoothstep(0.82, 0.97, dxNoise(vDxP * 11. + dxMisc.y * 0.2)) * (1. - smoothstep(.3, 1.5, dxEdge));
      float flick = dxType == 5 ? step(0.4, fract(sin(floor(dxMisc.y * 18.)) * 437.5)) : 0.8 + 0.2 * sin(dxMisc.y * 7. + n1 * 20.);
      float gk = dxType == 3 ? .25 : 1.;
      totalEmissiveRadiance += glow.rgb * heat * flick * gk * (cr * .5 + rim * (n2 * n2 * .8) + emb * 0.3) * dxEmit;
    }
  } else if (glassy && dmg > 0.2 && dxType == 4) {
    float st = smoothstep(0.3, 0.9, dmg) * stain.a * 0.6;
    diffuseColor.rgb = mix(diffuseColor.rgb, stain.rgb, st); roughnessFactor = mix(roughnessFactor, .5, st);
    totalEmissiveRadiance *= 1. - st * 0.7;
  }
  // Soot settles over wall, frame and glass alike, as one soft irregular plume.
  if ((kind.y > 0.3 && dmg > 0.001) || dxMisc.w > 0.) {
    vec2 w2 = vec2(dxNoise(vDxP * .35), dxNoise(vDxP * .35 + 17.)) - .5;
    vec2 sp = tuv + w2 * 3.;
    float body = dxFbm(vec3(sp * vec2(.55, .32), 1.));
    float wisp = dxNoise(vec3(sp.x * 1.8, sp.y * .45, 4.)) * .6 + dxNoise(vec3(sp * vec2(4., 1.5), 8.)) * .4;
    float src = kind.y > 0.3 ? max(dxSootUp, smoothstep(.3, 1., dxHalo) * .8) : 0.;
    float v = src * 1.7 + (body - .5) * 1.5 + (wisp - .5) * .4;
    float st = smoothstep(.15, 1.05, v) * smoothstep(0., .25, src) * stain.a;
    st = max(st, dxMisc.w * smoothstep(0.35, 0.75, body + dxMisc.w * 0.3));
    vec3 sc = mix(stain.rgb, vec3(.012, .011, .01), .4) * (0.7 + 0.9 * wisp);
    // Perceptual falloff: a half-covered wall should look half dark.
    float cov = 1. - (1. - st) * (1. - st);
    diffuseColor.rgb = mix(diffuseColor.rgb, sc + diffuseColor.rgb * 0.03, cov);
    dxSoot = cov;
    roughnessFactor = mix(roughnessFactor, 0.9, st);
    metalnessFactor *= 1. - st;
    totalEmissiveRadiance *= 1. - cov * (glassy ? .9 : .6);
  }
}
`;

function inject(src: string, anchor: string, code: string, before = false) {
  return src.includes(anchor) ? src.replace(anchor, before ? `${code}\n${anchor}` : `${anchor}\n${code}`) : src;
}

const MAIN = /void\s+main\s*\(\s*(void)?\s*\)\s*\{/;

/** Clone a world material, keeping its shader hooks, and cut the damage field out of it. */
export function facadeMaterial(src: THREE.Material, f: FieldUniforms, toLocal: THREE.Matrix4, sh: Shared): THREE.Material {
  const m = src.clone();
  const uni = { ...f.u, dxToLocal: { value: toLocal }, dxEmit: sh.emit };
  const std = (src as THREE.MeshStandardMaterial).isMeshStandardMaterial;
  // Keep anything other modules hung on the original.
  for (const k of Object.keys(src)) if (!(k in m) || k === 'defines') (m as any)[k] = (src as any)[k];
  m.userData = { ...src.userData };
  if ((src as THREE.ShaderMaterial).isShaderMaterial) (m as THREE.ShaderMaterial).uniforms = { ...(src as THREE.ShaderMaterial).uniforms };

  m.onBeforeCompile = (s, r) => {
    // Read the hooks live: lighting modules may wrap the shared material later.
    src.onBeforeCompile.call(src, s, r);
    Object.assign(s.uniforms, uni);
    let vs = s.vertexShader, fs = s.fragmentShader;
    if (vs.includes('#include <common>') && vs.includes('#include <project_vertex>')) {
      vs = inject(vs, '#include <common>', VERT_HEAD);
      const hasN = vs.includes('beginnormal_vertex');
      vs = inject(vs, '#include <project_vertex>', hasN ? VERT_MAIN : VERT_MAIN.replace('objectNormal', 'vec3(0.,0.,1.)'));
    } else {
      vs = VERT_HEAD + vs.replace(MAIN, (x) => `${x}\nvDxP=(dxToLocal*vec4(position,1.)).xyz; vDxW=(modelMatrix*vec4(position,1.)).xyz; vDxN=vec3(0.,0.,1.);`);
    }
    const cut = 'float dxPx = length(fwidth(vDxP));\nif (vDxW.y < dxMisc.x) discard;\nif (dxField(vDxP, true) < 0.) discard;';
    if (std && fs.includes('#include <lights_physical_fragment>') && fs.includes('#include <clipping_planes_fragment>')) {
      fs = inject(fs, '#include <common>', FRAG_HEAD);
      fs = inject(fs, '#include <clipping_planes_fragment>', cut);
      fs = inject(fs, '#include <lights_physical_fragment>', FACADE_SURF, true);
      fs = inject(fs, '#include <aomap_fragment>', 'reflectedLight.indirectSpecular *= 1. - dxSoot * .9; reflectedLight.directSpecular *= 1. - dxSoot * .9;');
    } else if (fs.includes('#include <clipping_planes_fragment>')) {
      fs = inject(fs, '#include <common>', FRAG_HEAD);
      fs = inject(fs, '#include <clipping_planes_fragment>', cut);
    } else {
      // Unknown custom shader: declarations must follow any #version / extension lines, which three prepends later.
      fs = FRAG_HEAD + fs.replace(MAIN, (x) => `${x}\n${cut}`);
    }
    s.vertexShader = vs; s.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => src.customProgramCacheKey.call(src) + '|dx1';
  return m;
}

export function depthMaterial(f: FieldUniforms, toLocal: THREE.Matrix4) {
  const m = new THREE.MeshDepthMaterial();
  const uni = { ...f.u, dxToLocal: { value: toLocal } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uni);
    s.vertexShader = inject(inject(s.vertexShader, '#include <common>', VERT_HEAD), '#include <project_vertex>', VERT_MAIN.replace('objectNormal', 'vec3(0.,0.,1.)'));
    s.fragmentShader = inject(inject(s.fragmentShader, '#include <common>', `varying vec3 vDxP; varying vec3 vDxW; varying vec3 vDxN;\n${FIELD_GLSL}`),
      '#include <clipping_planes_fragment>', 'if (vDxW.y < dxMisc.x) discard;\nif (dxField(vDxP, false) < 0.) discard;');
  };
  m.customProgramCacheKey = () => 'dx-depth';
  return m;
}

// ---------------------------------------------------------------- generated surfaces

const SURF_HEAD = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray dxAlb; uniform sampler2DArray dxNrm; uniform sampler2D dxRooms; uniform sampler2D dxNoiseT;
uniform vec4 dxMeta[${LAYERS.length}];
uniform float dxTime; uniform float dxNight; uniform vec3 dxAmb;
varying vec3 vSP; varying vec3 vSN; varying vec4 vSA; varying vec4 vSB; varying vec3 vSC; varying vec2 vSU;
`;

/**
 * One PBR material for all generated geometry. Attributes:
 * aS (layer, ao, char, glow), aT (stain rgb, amount) packed via color + aS/aT.
 * layer >= 100 selects a room photo.
 */
const SURF_BODY = /* glsl */ `
vec3 gN = normalize(vSN); if (!gl_FrontFacing) gN = -gN;
float layer = floor(vSA.x + .5);
vec3 sA; float sR = .9; vec3 sNw = gN; float sH = .5; vec3 sE = vec3(0.); float sM = 0.;
vec3 an = abs(gN);
vec2 uv; vec3 T, B;
if (an.y > an.x && an.y > an.z) { uv = vSP.xz; T = vec3(1,0,0); B = vec3(0,0,1); }
else { T = normalize(vec3(-gN.z, 0., gN.x) + vec3(1e-5,0,0)); B = vec3(0,1,0); uv = vec2(dot(vSP, T), -vSP.y); B = -B; }
vec4 nz = texture(dxNoiseT, uv * 0.071 + vSP.y * 0.013);
vec4 nz2 = texture(dxNoiseT, uv * 0.43);
if (layer >= 100.) {
  float ri = layer - 100.;
  vec2 q = clamp(vSU, 0.01, 0.99);
  vec2 cell = vec2(mod(ri, 2.), floor(ri / 2.));
  sA = texture(dxRooms, (cell + vec2(q.x, 1. - q.y)) * .5).rgb * vSC;
  sA *= 0.75 + 0.4 * nz2.r;
  sR = .85;
} else if (layer >= 50.) {
  // lamp panel / emissive fitting
  sA = vec3(.5); sE = vSC * vSB.w * (0.6 + dxNight);
} else {
  vec4 mm = dxMeta[int(layer)];
  vec3 tc = vec3(uv * mm.w, layer);
  vec3 a = texture(dxAlb, tc).rgb;
  vec4 n = texture(dxNrm, tc);
  #ifdef DX_MACRO
  vec3 a2 = texture(dxAlb, vec3(mat2(.8,.6,-.6,.8) * uv * mm.w * .37 + .31, layer)).rgb;
  a = mix(a, a2, smoothstep(.35, .65, nz.r) * .6);
  #endif
  // vSC tints toward a target colour while keeping texture detail.
  float l = dot(a, vec3(.3,.59,.11)) / max(dot(mm.rgb, vec3(.3,.59,.11)), .01);
  sA = mix(a * vSC, vSC * clamp(l, .25, 2.4), vSB.x);
  sR = clamp(n.b, .35, 1.);
  if (layer == 13.) sR = .25;
  if (layer == 7.) sM = .35;
  sH = n.a;
  vec2 pn = (n.xy * 2. - 1.) * 1.3;
  sNw = normalize(gN + T * pn.x - B * pn.y);
  sA *= .78 + .44 * nz.r;
}
float ao = vSA.y;
float chr = clamp(vSA.z * (0.55 + nz.r * 0.9 + (nz2.r - .5) * .5), 0., 1.);
sA = mix(sA, sA * .1 + vec3(.012,.011,.01), chr);
sR = mix(sR, 1., chr);
float glw = (layer >= 50. && layer < 100.) ? 0. : vSA.w;
`;

const SURF_END = /* glsl */ `
if (glw > 0.001) {
  float cr = (1. - smoothstep(0.0, 0.35, nz2.b)) * smoothstep(.35, .7, nz.r + nz2.r * .3);
  float pit = smoothstep(.55, .2, sH) * smoothstep(.5, .75, nz2.r);
  float fl = .7 + .3 * sin(dxTime * 3. + nz.g * 40.);
  sE += vSB.yzw * glw * (cr + pit * .8) * fl * dxEmit;
}
diffuseColor.rgb = sA;
`;

export interface SurfOpts { fill?: number; field?: FieldUniforms; toLocal?: THREE.Matrix4; macro?: boolean; instanced?: boolean; side?: THREE.Side; interior?: boolean; key?: string }

export function surfaceMaterial(sh: Shared, o: SurfOpts = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, side: o.side ?? THREE.FrontSide });
  const A = sh.assets;
  const uni: Record<string, THREE.IUniform> = {
    dxAlb: { value: A.albedo }, dxNrm: { value: A.normal }, dxRooms: { value: A.rooms }, dxNoiseT: { value: A.noise }, dxMeta: { value: A.meta },
    dxTime: sh.time, dxNight: sh.night, dxAmb: sh.amb, dxEmit: sh.emit,
  };
  if (o.field) Object.assign(uni, o.field.u, { dxToLocal: { value: o.toLocal ?? new THREE.Matrix4() } });
  const key = `dx-surf-${o.fill ?? 0}-${o.field ? 1 : 0}${o.macro ? 1 : 0}${o.instanced ? 1 : 0}${o.interior ? 1 : 0}`;
  m.customProgramCacheKey = () => key;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uni);
    let vs = inject(s.vertexShader, '#include <common>', `
attribute vec4 aS; attribute vec4 aT; attribute vec3 aCol;
varying vec3 vSP; varying vec3 vSN; varying vec4 vSA; varying vec4 vSB; varying vec3 vSC; varying vec2 vSU;
${o.field ? VERT_HEAD : ''}`);
    vs = inject(vs, '#include <project_vertex>', `
vSA = aS; vSB = aT; vSC = aCol; vSU = uv;
#ifdef USE_INSTANCING
  vSP = position * vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)) + float(gl_InstanceID % 64) * 1.37;
  vSN = objectNormal;
#else
  vSP = position; vSN = objectNormal;
#endif
${o.field ? VERT_MAIN : ''}`);
    let fs = inject(s.fragmentShader, '#include <common>', (o.macro ? '#define DX_MACRO\n' : '') + SURF_HEAD + (o.field ? FRAG_HEAD : 'uniform float dxEmit;'));
    let body = SURF_BODY;
    if (o.field) {
      fs = inject(fs, '#include <clipping_planes_fragment>', 'if (vDxW.y < dxMisc.x) discard;\ndxSkin = vSA.w < -.5 ? 1. : 0.;\nif (dxField(vDxP, true) < 0.) discard;');
      body += `
{
  vec4 stain = DX_STAIN[dxType]; vec4 glow = DX_GLOW[dxType]; vec4 kind = DX_KIND[dxType];
  float h = max(dxHalo, dxSootUp * kind.y);
  float st = smoothstep(.2, .9, h + (nz.r - .5) * .6) * stain.a;
  // broken edges show raw aggregate
  float edge = 1. - smoothstep(.05, .5 + nz2.r * .4, dxEdge);
  if (layer < 50. || layer >= 100.) {
    vec3 raw = texture(dxAlb, vec3(uv * .6, 1.)).rgb;
    sA = mix(sA, vec3(.3, .285, .265) * clamp(dot(raw, vec3(.33)) / max(dot(dxMeta[1].rgb, vec3(.33)), .01), .5, 1.6), edge);
  }
  sE *= 1. - smoothstep(.0, .3, h);
  chr = max(chr, dxMisc.w * (.5 + nz.r));
  sA = mix(sA, sA * .1 + .01, dxMisc.w * (.5 + nz.r * .6));
  if (dxType == 4) sA = mix(sA, stain.rgb * (.6 + .4 * nz2.r), st * (.25 + .5 * step(.5, gN.y)));
  else sA = mix(sA, stain.rgb + sA * .15, st * (kind.y > .3 ? .6 : .3));
  // dust over everything near damage
  sA = mix(sA, vec3(.32,.3,.27) * (.7 + .6 * nz2.r), h * .35 * step(.5, gN.y));
  float heat = exp(-max(dxAge, 0.) / glow.a);
  float cr = 1. - smoothstep(0., .25, nz2.b);
  float lipG = (1. - smoothstep(0., .18, dxEdge)) * smoothstep(.4, .7, nz2.r);
  sE += glow.rgb * heat * (lipG * (dxType == 3 ? .12 : .4) + cr * smoothstep(.6, 1., h) * smoothstep(.55, .75, nz.r) * (dxType == 3 ? .15 : .5)) * dxEmit;
  ao = mix(ao, max(ao, .75), smoothstep(0., .8, h));
}`;
    }
    fs = inject(fs, '#include <color_fragment>', body + SURF_END);
    fs = fs.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sR;');
    fs = fs.replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sM;');
    fs = fs.replace('#include <normal_fragment_maps>', o.instanced
      ? `{
  // Instances rotate, so carry the perturbation over in view space.
  vec3 pert = sNw - gN;
  normal = normalize(normal + pert * .8);
}`
      : 'normal = normalize((viewMatrix * vec4(mat3(dxRot) * sNw, 0.)).xyz);');
    if (!o.instanced) {
      vs = inject(vs, '#include <common>', 'varying mat3 dxRot;');
      vs = inject(vs, '#include <project_vertex>', 'dxRot = mat3(modelMatrix);');
      fs = inject(fs, '#include <common>', 'varying mat3 dxRot;');
    }
    fs = fs.replace('#include <emissivemap_fragment>', o.interior
      ? 'totalEmissiveRadiance = sE + sA * dxAmb * (0.35 + 0.9 * ao);'
      : o.fill ? `totalEmissiveRadiance = sE + sA * dxAmb * ${o.fill.toFixed(2)};` : 'totalEmissiveRadiance = sE;');
    fs = inject(fs, '#include <aomap_fragment>', `
reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= ao * ao * .6;
${o.interior ? 'reflectedLight.directDiffuse *= mix(.55, 1., ao); reflectedLight.directSpecular *= ao;' : 'reflectedLight.directDiffuse *= mix(1., ao, .4);'}`, true);
    s.vertexShader = vs; s.fragmentShader = fs;
  };
  return m;
}
