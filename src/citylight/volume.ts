// Street-canyon sky visibility and bounced sunlight, ported from slop-newyork js/street-light.js
// (MIT, (c) 2026 Mr.doob). The compute pass becomes a fragment pass into a 2D atlas of slices,
// and slice heights follow the terrain.
import * as THREE from 'three';
import type { CityLightSettings } from './quality';
import { FULLSCREEN_VERT, MAP_GLSL, VOLUME_TOP, atlasLayout, shaderFailed, type CityLightUniforms, type PassRunner } from './glsl';

/** Owns the shared atlas and bakes the light volume into it. */
export class LightVolume {
  readonly extent: number;
  readonly center = new THREE.Vector2();
  ready = false;
  private atlas: THREE.WebGLRenderTarget;
  private copy: THREE.ShaderMaterial;
  private back: THREE.WebGLRenderTarget;
  private mat: THREE.ShaderMaterial;
  private band = -1;
  private bakeCenter = new THREE.Vector2();
  private bakeSun = new THREE.Vector3();
  private bakeVersion = -1;
  private height: number;

  constructor(private renderer: THREE.WebGLRenderer, private runner: PassRunner, private u: CityLightUniforms, private s: CityLightSettings, private map: { value: THREE.Texture | null }) {
    const { cols, width, height, W, H } = atlasLayout(s);
    this.height = height;
    this.extent = s.volSize * s.volCell;
    const make = (w: number, h: number) => new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    });
    this.atlas = make(W, H);
    this.back = make(width, height);
    this.copy = new THREE.ShaderMaterial({
      uniforms: { uSrc: { value: null }, uOff: { value: new THREE.Vector2() } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: 'precision highp float; uniform highp sampler2D uSrc; uniform vec2 uOff; void main(){ gl_FragColor = texelFetch(uSrc, ivec2(gl_FragCoord.xy - uOff), 0); }',
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    const first = 5;
    const growth = Math.pow(250 / first, 1 / (s.steps - 1));
    const C = s.volCell.toFixed(2), L = s.volLevels.toFixed(1), N = s.volSize.toFixed(1);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        clMap: map, clNear: u.clNear, clFar: u.clFar, clSun: u.clSun,
        uOrigin: { value: new THREE.Vector2() },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
precision highp float;
${MAP_GLSL}
uniform vec2 uOrigin;
uniform vec3 uSun;
float litAt(float dark, float y) { return smoothstep(dark - 2.0, dark + 2.0, y + 2.0); }
void main() {
  vec2 px = floor(gl_FragCoord.xy);
  vec2 tile = floor(px / ${N});
  float t = tile.y * ${cols}.0 + tile.x;
  if (t >= ${L} * 2.0) { gl_FragColor = vec4(0.0); return; }
  bool wantBounce = t >= ${L};
  float level = wantBounce ? t - ${L} : t;
  vec2 cell = px - tile * ${N};
  vec2 from = uOrigin + (cell + 0.5) * ${C};
  vec4 here = clMapAt(from);
  float rel = (level + 0.5) / ${L};
  float y = here.b + rel * rel * ${VOLUME_TOP}.0;
  // Cells inside a building take the light beside it, which filtering mixes into its walls.
  if (here.r > y) {
    bool found = false;
    for (int r = 0; r < 3; r++) {
      float d = ${C} * (0.6 + 0.6 * float(r));
      for (int k = 0; k < 4; k++) {
        vec2 o = k == 0 ? vec2(1, 0) : k == 1 ? vec2(-1, 0) : k == 2 ? vec2(0, 1) : vec2(0, -1);
        vec2 beside = from + o * d;
        if (!found && clMapAt(beside).r <= y) { from = beside; found = true; }
      }
      if (found) break;
    }
    // Deep inside, or under a slope: lift onto the surface.
    if (!found) y = here.r + 1.0;
  }
  vec3 origin = vec3(from.x, y, from.y);
  vec4 acc = vec4(0.0);
  const float W = 4.0 / ${s.rays}.0;
  for (int i = 0; i < ${s.rays}; i++) {
    float up = 1.0 - (float(i) + 0.5) * (2.0 / ${s.rays}.0);
    if (!wantBounce && up <= 0.0) break;
    float a = float(i) * 2.399963;
    float across = sqrt(1.0 - up * up);
    vec3 dir = vec3(cos(a) * across, up, sin(a) * across);
    vec4 w = vec4(dir * 0.5, 0.25) * W;
    float dist = ${first}.0;
    vec3 before = origin;
    float light = -1.0;
    for (int k = 0; k < ${s.steps}; k++) {
      vec3 p = origin + dir * dist;
      vec4 m = clMapAt(p.xz);
      if (m.r > p.y) {
        if (!wantBounce) { light = 0.0; break; }
        // Refine the hit so that the lit/unlit test lands near the surface.
        vec3 hit = p;
        for (int b = 0; b < 3; b++) {
          vec3 mid = 0.5 * (before + hit);
          vec4 mm = clMapAt(mid.xz);
          if (mm.r > mid.y) { hit = mid; m = mm; } else before = mid;
        }
        vec4 mb = clMapAt(before.xz);
        bool roof = before.y > m.r;
        float sy = max(uSun.y, 0.0);
        if (roof) light = litAt(m.g, m.r) * sy;
        else light = litAt(mb.g, hit.y) * max(dot(uSun.xz, -normalize(dir.xz)), 0.0);
        // Further bounces carry light from the sunlit upper canyon down into shaded streets.
        float above = roof ? litAt(m.g, m.r + 40.0) : litAt(mb.g, max(m.r - 8.0, hit.y));
        float sunk = clamp((mb.g - hit.y) / 120.0, 0.0, 1.0);
        light += 0.22 * (0.35 + 0.65 * above) * (1.0 - 0.6 * sunk) * smoothstep(0.0, 0.1, sy);
        break;
      }
      if (p.y > origin.y + ${VOLUME_TOP * 1.4}.0) break;
      before = p;
      dist *= ${growth.toFixed(4)};
    }
    if (wantBounce) {
      if (light >= 0.0) acc += w * light;
      else if (up <= 0.0) acc += w * max(uSun.y, 0.0);
    } else if (light < 0.0) acc += w;
  }
  gl_FragColor = acc;
}`,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    u.clAtlas.value = this.atlas.texture;
  }

  private blit(src: THREE.Texture | null, y: number, w: number, h: number) {
    this.copy.uniforms.uSrc.value = src;
    (this.copy.uniforms.uOff.value as THREE.Vector2).set(0, y);
    this.atlas.scissorTest = true;
    this.atlas.scissor.set(0, y, w, h);
    this.runner.run(this.copy, this.atlas);
    this.atlas.scissorTest = false;
    if (shaderFailed(this.renderer, this.copy)) throw new Error('atlas copy shader failed');
  }
  /** Copies the staged height maps into the atlas. */
  uploadMap() { this.blit(this.map.value, 0, this.s.mapSize * 2, this.s.mapSize); }

  get baking() { return this.band >= 0; }

  /** Advances baking. `immediate` finishes a whole bake now. */
  update(x: number, z: number, sun: THREE.Vector3, version: number, immediate = false) {
    const moved = Math.max(Math.abs(x - this.bakeCenter.x), Math.abs(z - this.bakeCenter.y));
    const jump = !this.ready || Math.max(Math.abs(x - this.center.x), Math.abs(z - this.center.y)) > this.extent * 0.3;
    if (this.band >= 0 && moved > this.extent * 0.3) this.band = -1;
    if (this.band < 0) {
      const stale = !this.ready || moved > this.extent * 0.08 || version !== this.bakeVersion || sun.distanceToSquared(this.bakeSun) > 0.0015;
      if (!stale) return;
      const c = this.s.volCell;
      this.bakeCenter.set(Math.round(x / c) * c, Math.round(z / c) * c);
      this.bakeSun.copy(sun);
      this.bakeVersion = version;
      (this.mat.uniforms.uOrigin.value as THREE.Vector2).set(this.bakeCenter.x - this.extent / 2, this.bakeCenter.y - this.extent / 2);
      (this.mat.uniforms.uSun.value as THREE.Vector3).copy(sun);
      this.band = 0;
    }
    const frames = this.s.bakeFrames;
    const rows = Math.ceil(this.height / frames);
    // After a jump, bake faster but still spread the cost.
    const count = immediate ? frames : jump ? Math.ceil(frames / (this.ready ? 6 : 12)) : 1;
    const y0 = this.band * rows;
    const y1 = Math.min(this.height, (this.band + count) * rows);
    this.back.scissorTest = true;
    this.back.scissor.set(0, y0, this.back.width, y1 - y0);
    this.runner.run(this.mat, this.back);
    this.back.scissorTest = false;
    if (shaderFailed(this.renderer, this.mat)) throw new Error('light volume shader failed');
    this.band += count;
    if (y1 >= this.height) {
      this.blit(this.back.texture, this.s.mapSize, this.back.width, this.back.height);
      this.center.copy(this.bakeCenter);
      this.ready = true;
      this.band = -1;
    }
  }

  dispose() {
    this.atlas.dispose();
    this.copy.dispose();
    this.back.dispose();
    this.mat.dispose();
  }
}
