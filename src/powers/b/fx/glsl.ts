import * as THREE from 'three';

/** Tileable 4-channel noise: r fbm, g fine fbm, b ridged, a cellular. */
export function makeNoise(size = 256): THREE.DataTexture {
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lattice = (n: number) => Float32Array.from({ length: n * n }, rnd);
  const octs = [4, 8, 16, 32, 64].map((n) => ({ n, l: lattice(n) }));
  const octs2 = [4, 8, 16, 32, 64].map((n) => ({ n, l: lattice(n) }));
  const val = (o: { n: number; l: Float32Array }, u: number, v: number) => {
    const x = u * o.n, y = v * o.n;
    const xi = Math.floor(x), yi = Math.floor(y);
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const x0 = xi % o.n, x1 = (xi + 1) % o.n, y0 = (yi % o.n) * o.n, y1 = ((yi + 1) % o.n) * o.n;
    const a = o.l[y0 + x0], b = o.l[y0 + x1], c = o.l[y1 + x0], d = o.l[y1 + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (os: typeof octs, u: number, v: number, s = 0) => {
    let t = 0, w = 0, a = 1;
    for (let i = s; i < os.length; i++) { t += val(os[i], u, v) * a; w += a; a *= 0.55; }
    return t / w;
  };
  const cells = 8;
  const pts = Array.from({ length: cells * cells }, () => [rnd(), rnd()]);
  const data = new Uint8Array(size * size * 4);
  const norm = (x: number) => Math.max(0, Math.min(1, (x - 0.5) * 2.1 + 0.5));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, i = (y * size + x) * 4;
    data[i] = norm(fbm(octs, u, v)) * 255;
    data[i + 1] = norm(fbm(octs2, u, v, 1)) * 255;
    let r = 0, a = 0.6, w = 0;
    for (let k = 1; k < 5; k++) { const q = 1 - Math.abs(val(octs2[k], v, u) * 2 - 1); r += q * q * a; w += a; a *= 0.6; }
    data[i + 2] = Math.min(1, (r / w) * 1.5) * 255;
    const cx = u * cells, cy = v * cells;
    let d1 = 9, d2 = 9;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const gx = Math.floor(cx) + k, gy = Math.floor(cy) + j;
      const p = pts[((gy + cells) % cells) * cells + ((gx + cells) % cells)];
      const d = Math.hypot(gx + p[0] - cx, gy + p[1] - cy);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    data[i + 3] = Math.min(1, (d2 - d1) * 1.6) * 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export const COMMON = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
#define PI 3.14159265
#define TAU 6.2831853
float sat(float x){ return clamp(x,0.,1.); }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
float hash(float n){ return fract(sin(n*127.1)*43758.5453); }
float hash2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
vec4 nz(vec2 p){ return texture2D(uNoise,p); }
float sq(float x){ return x*x; }
float line(float d, float w){ return 1.-smoothstep(w*.4,w,abs(d)); }
`;

export const MESH_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL; varying vec3 vW;
uniform float uTime; uniform float uWobble; uniform sampler2D uNoise;
void main(){
  vUv=uv; vec3 p=position;
  if(uWobble>0.){
    float n=texture2D(uNoise, p.xy*.35+p.z*.21+vec2(uTime*.11,-uTime*.17)).r;
    p+=normal*(n-.5)*uWobble;
  }
  vL=p;
  vec4 w=modelMatrix*vec4(p,1.); vW=w.xyz;
  vN=normalize(mat3(modelMatrix)*normal); vV=cameraPosition-w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;

export const MESH_HEAD = /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL; varying vec3 vW;
uniform vec3 uA; uniform vec3 uB; uniform float uAlpha; uniform float uT; uniform float uLife; uniform float uSeed; uniform float uPower; uniform float uParam;
${COMMON}
float fres(float p){ return pow(1.-sat(abs(dot(normalize(vN),normalize(vV)))),p); }
`;

export const DEPTH = /* glsl */ `
uniform sampler2D uDepth; uniform float uHasDepth; uniform vec2 uNearFar; uniform vec2 uRes; uniform float uGain;
/** View depth of the opaque scene at uv. */
float sceneZ(vec2 uv){ float d=texture2D(uDepth,uv).r; return uNearFar.x*uNearFar.y/(uNearFar.y-d*(uNearFar.y-uNearFar.x)); }
/** Fade where a sprite meets geometry. */
float softZ(float w){ if(uHasDepth<.5) return 1.; return sat((sceneZ(gl_FragCoord.xy/uRes)-1./gl_FragCoord.w)/w); }
`;

export const FLIP = /* glsl */ `
${DEPTH}uniform sampler2D uSmoke; uniform sampler2D uWisp; uniform sampler2D uBurst; uniform sampler2D uExpl; uniform sampler2D uPlasma; uniform sampler2D uPlasma2;
vec2 cell(vec2 uv, float f, float n){ f=mod(f,n*n); vec2 c=vec2(mod(f,n), n-1.-floor(f/n)); return (c+clamp(uv,.01,.99))/n; }
vec3 flip(sampler2D s, vec2 uv, float f, float n){ float i=floor(f); return mix(texture2D(s,cell(uv,i,n)).rgb, texture2D(s,cell(uv,i+1.,n)).rgb, fract(f)); }
vec3 flip1(sampler2D s, vec2 uv, float f, float n){ f=clamp(f,0.,n*n-1.001); float i=floor(f); return mix(texture2D(s,cell(uv,i,n)).rgb, texture2D(s,cell(uv,min(i+1.,n*n-1.),n)).rgb, fract(f)); }
/** Incandescence ramp: dim -> tint -> white hot. */
vec3 heat(float t, vec3 lo, vec3 hi){ vec3 c=mix(lo*.25,lo,smoothstep(0.,.35,t)); c=mix(c,hi,smoothstep(.3,.75,t)); return mix(c,vec3(1.,.97,.93)*1.3,smoothstep(.8,1.3,t)); }
`;
