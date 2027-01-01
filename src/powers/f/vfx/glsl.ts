import * as THREE from 'three';

/** Tileable 4-channel noise: r fbm, g ridged, b worley cells, a fine fbm. */
export function makeNoiseTexture(size = 256): THREE.DataTexture {
  let s = 1337;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const grids: Float32Array[] = [];
  for (let o = 0; o < 8; o++) {
    const g = new Float32Array(64 * 64);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    grids.push(g);
  }
  const vn = (g: Float32Array, x: number, y: number, per: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const at = (i: number, j: number) => g[(((j % per) + per) % per) * 64 + (((i % per) + per) % per)];
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (g: Float32Array, u: number, v: number, base: number, oct: number) => {
    let t = 0, amp = 0.5, n = 0, p = base;
    for (let o = 0; o < oct; o++) { t += vn(g, u * p, v * p, p) * amp; n += amp; amp *= 0.5; p *= 2; }
    return t / n;
  };
  const cells = 8;
  const pts: number[] = [];
  for (let i = 0; i < cells * cells * 2; i++) pts.push(rnd());
  const data = new Uint8Array(size * size * 4);
  const norm = (v: number) => Math.max(0, Math.min(255, ((v - 0.5) * 2.1 + 0.5) * 255));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, i = (y * size + x) * 4;
    data[i] = norm(fbm(grids[0], u, v, 4, 5));
    let r = 0, amp = 0.6, p = 4;
    for (let o = 0; o < 4; o++) { const n = 1 - Math.abs(vn(grids[1], u * p, v * p, p) * 2 - 1); r += n * n * amp; amp *= 0.5; p *= 2; }
    data[i + 1] = Math.min(255, r * 230);
    const cx = u * cells, cy = v * cells;
    let d1 = 9, d2 = 9;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const gx = Math.floor(cx) + k, gy = Math.floor(cy) + j;
      const idx = ((((gy % cells) + cells) % cells) * cells + (((gx % cells) + cells) % cells)) * 2;
      const d = Math.hypot(gx + pts[idx] - cx, gy + pts[idx + 1] - cy);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    data[i + 2] = Math.min(255, (d2 - d1) * 300);
    data[i + 3] = norm(fbm(grids[2], u, v, 8, 4));
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export const NOISE = /* glsl */`
uniform sampler2D uNoise;
uniform float uTime;
uniform float uGain; // compensates for scene exposure
uniform sampler2D uDepth; uniform vec4 uDepthP; // 1/w, 1/h, near, far (far 0 = unavailable)
float linZ(float d){ return uDepthP.z*uDepthP.w/(uDepthP.w-d*(uDepthP.w-uDepthP.z)); }
/** Fade where a sprite meets scene geometry. */
float softZ(float range){ if (uDepthP.w<=0.0) return 1.0; float s = linZ(texture2D(uDepth, gl_FragCoord.xy*uDepthP.xy).r); return clamp((s-linZ(gl_FragCoord.z))/range, 0.0, 1.0); }
float h11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec4 nz(vec2 uv){ return texture2D(uNoise, uv); }
vec4 tri(vec3 p){ return (texture2D(uNoise, p.xy) + texture2D(uNoise, p.zy+0.37) + texture2D(uNoise, p.xz+0.71)) / 3.0; }
`;

export function additive(m: THREE.ShaderMaterial) {
  m.transparent = true; m.depthWrite = false; m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return m;
}
/** Premultiplied alpha: rgb adds, alpha occludes. Lets one shader both glow and darken. */
export function premul(m: THREE.ShaderMaterial) {
  m.transparent = true; m.depthWrite = false;
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  // Leave destination alpha alone: the engine keeps material data there.
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return m;
}
