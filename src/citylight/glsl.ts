import * as THREE from 'three';
import type { CityLightSettings } from './quality';

export const VOLUME_TOP = 400;

/** Uniforms shared by every patched material and by the module's own passes. */
export function createUniforms() {
  return {
    /** Single atlas: near and far height maps side by side, light volume above them. One sampler in materials. */
    clAtlas: { value: null as THREE.Texture | null },
    /** xy = min corner, z = 1 / extent, w = metres per texel */
    clNear: { value: new THREE.Vector4(0, 0, 1, 4) },
    clFar: { value: new THREE.Vector4(0, 0, 1, 16) },
    /** xyz towards the light, w = shadow strength */
    clSun: { value: new THREE.Vector4(0, 1, 0, 0) },
    /** x = shadow-map reach (<0 auto), y = near fill, z = sky-visibility strength, w = overall fade */
    clParams: { value: new THREE.Vector4(-1, 0, 1, 0) },
    /** xy = volume centre, z = 1 / extent, w = volume weight */
    clVol: { value: new THREE.Vector4(0, 0, 1, 0) },
    /** rgb = bounced sunlight (light colour * intensity * city albedo), a = far bounce amount */
    clBounce: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** rgb = cool sky-fill tint (luminance ~1), a = strength */
    clTint: { value: new THREE.Vector4(0.72, 1.01, 1.5, 0) },
  };
}
export type CityLightUniforms = ReturnType<typeof createUniforms>;

/** Height-map lookup. `yScale` maps the map's rows into the bound texture. */
export function mapGlsl(sampler: string, yScale = 1) {
  return /* glsl */ `
uniform highp sampler2D ${sampler};
uniform vec4 clNear;
uniform vec4 clFar;
uniform vec4 clSun;
vec2 clMapUv(vec2 xz, out float cell) {
  vec2 n = (xz - clNear.xy) * clNear.z;
  vec2 e = min(n, 1.0 - n);
  if (min(e.x, e.y) > 0.01) { cell = clNear.w; return vec2(n.x * 0.5, n.y * ${yScale.toFixed(8)}); }
  vec2 f = clamp((xz - clFar.xy) * clFar.z, 0.002, 0.998);
  cell = clFar.w;
  return vec2(0.5 + f.x * 0.5, f.y * ${yScale.toFixed(8)});
}
vec4 clMapAt(vec2 xz) { float c; vec2 uv = clMapUv(xz, c); return textureLod(${sampler}, uv, 0.0); }
float clCellAt(vec2 xz) { float c; clMapUv(xz, c); return c; }
`;
}
/** For the module's own passes, which read the staging map. */
export const MAP_GLSL = mapGlsl('clMap');

export function volumeLayout(s: CityLightSettings) {
  const tiles = s.volLevels * 2;
  const cols = Math.max(1, Math.min(tiles, Math.floor((s.mapSize * 2) / s.volSize)));
  const rows = Math.ceil(tiles / cols);
  return { cols, rows, width: cols * s.volSize, height: rows * s.volSize };
}
export function atlasLayout(s: CityLightSettings) {
  const v = volumeLayout(s);
  return { ...v, W: s.mapSize * 2, H: s.mapSize + v.height, mapScale: s.mapSize / (s.mapSize + v.height) };
}

export function atlasGlsl(s: CityLightSettings) {
  const { cols, W, H, mapScale } = atlasLayout(s);
  const L = s.volLevels.toFixed(1), N = s.volSize.toFixed(1);
  return /* glsl */ `
${mapGlsl('clAtlas', mapScale)}
uniform vec4 clVol;
vec4 clTile(vec2 uv, float t) {
  vec2 tile = vec2(mod(t, ${cols}.0), floor(t / ${cols}.0));
  vec2 px = (tile + clamp(uv, 0.5 / ${N}, 1.0 - 0.5 / ${N})) * ${N} + vec2(0.0, ${s.mapSize}.0);
  return textureLod(clAtlas, px / vec2(${W}.0, ${H}.0), 0.0);
}
vec4 clVolumeAt(vec2 uv, float level, float half_) {
  float l0 = floor(level);
  float l1 = min(l0 + 1.0, ${L} - 1.0);
  return mix(clTile(uv, l0 + half_ * ${L}), clTile(uv, l1 + half_ * ${L}), level - l0);
}
`;
}

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** What the engine's render.addPostHook hands over. */
export interface PostContext {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  target: THREE.WebGLRenderTarget;
  depth: THREE.Texture;
  width: number;
  height: number;
  frame: number;
  pass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void;
}

/** Draws one full-screen material into a target, restoring the renderer's state. */
export class PassRunner {
  private mesh: THREE.Mesh;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  constructor(private renderer: THREE.WebGLRenderer) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new THREE.Mesh(g);
    this.mesh.frustumCulled = false;
  }
  run(mat: THREE.Material, target: THREE.WebGLRenderTarget) {
    const r = this.renderer;
    const prev = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    const autoClear = r.autoClear, xr = r.xr.enabled;
    const info = r.info.render, reset = r.info.autoReset;
    const calls = info.calls, tris = info.triangles;
    this.mesh.material = mat;
    try {
      r.autoClear = false;
      r.xr.enabled = false;
      r.info.autoReset = false;
      r.setRenderTarget(target);
      r.render(this.mesh, this.cam);
    } finally {
      r.info.autoReset = reset;
      info.calls = calls; info.triangles = tris;
      r.autoClear = autoClear;
      r.xr.enabled = xr;
      r.setRenderTarget(prev, face, mip);
    }
  }
  dispose() { this.mesh.geometry.dispose(); }
}

export function shaderFailed(renderer: THREE.WebGLRenderer, mat: THREE.Material) {
  const p = (renderer.properties.get(mat) as any)?.currentProgram;
  return !!p?.diagnostics && p.diagnostics.runnable === false;
}
