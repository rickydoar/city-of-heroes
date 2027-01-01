import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

export function createSkyUniforms() {
  const c = () => ({ value: new THREE.Color() });
  return {
    uSkyGain: { value: 0.25 },
    uDusk: { value: 0 },
    uNight: { value: 0 },
    uStars: { value: 0 },
    uGlowZenith: c(),
    uGlowHorizon: c(),
    uOvercast: { value: 0 },
    uStorm: { value: 0 },
    uHaze: { value: 0 },
    uHazeColor: c(),
    uTint: { value: new THREE.Color(1, 1, 1) },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uBolt: { value: 0 },
    uGround: c(),
  };
}
export type SkyUniforms = ReturnType<typeof createSkyUniforms>;

export function createSky(shared: SkyUniforms, env: boolean) {
  const sky = new Sky();
  sky.scale.setScalar(1000);
  sky.frustumCulled = false;
  sky.renderOrder = 10000; // after opaque geometry so early-z rejects covered pixels
  const m = sky.material;
  Object.assign(m.uniforms, shared, { uEnv: { value: env ? 1 : 0 } });
  m.uniforms.showSunDisc.value = env ? 0 : 1;
  m.uniforms.rayleigh.value = 3;
  m.uniforms.mieDirectionalG.value = 0.7;
  m.uniforms.cloudScale.value = 0.00018;
  m.uniforms.cloudSpeed.value = 0.000015;
  m.uniforms.cloudElevation.value = 0.52;

  m.fragmentShader = m.fragmentShader
    .replace('void main() {', `
uniform float uDusk, uSkyGain, uNight, uStars, uOvercast, uStorm, uHaze, uBolt, uEnv;
uniform vec3 uGlowZenith, uGlowHorizon, uHazeColor, uTint, uMoonDir, uGround;
float cohCloud = 0.0;
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main() {`)
    .replace('texColor = mix( texColor, aerialCloud, alpha );', 'texColor = mix( texColor, aerialCloud, alpha ); cohCloud = alpha;')
    .replace('gl_FragColor = vec4( texColor, 1.0 );', /* glsl */ `
      float up = max(direction.y, 0.0);
      float down = 1.0 - up; down *= down; down *= down;
      // Multiply scattered light that single scattering misses; keeps the sky blue away from a low sun.
      vec3 glow = mix(uGlowZenith, uGlowHorizon, down);
      vec3 sc = min(texColor * uSkyGain, vec3(200.0));
      // After sunset the single-scattered sky turns magenta; pull it toward a muted blue hour.
      float sl = dot(sc, vec3(0.2126, 0.7152, 0.0722));
      vec3 dusk = sl * mix(vec3(1.25, 0.95, 0.8), vec3(0.75, 0.92, 1.35), smoothstep(0.0, 0.25, up));
      sc = mix(sc, dusk, uDusk * (0.6 + 0.3 * cohCloud));
      vec3 col = sc * (1.0 - uNight) + glow;

      if (uStars > 0.001) {
        float md = max(dot(direction, uMoonDir), 0.0);
        vec3 n = vec3(0.2, 0.28, 0.45) * (pow(md, 40.0) * 0.05 + pow(md, 600.0) * 0.3);
        if (uEnv < 0.5 && direction.y > 0.0) {
          vec3 sp = direction * 260.0; vec3 cell = floor(sp); float h = h31(cell);
          if (h > 0.993) {
            vec3 o = vec3(h31(cell + 7.1), h31(cell + 3.3), h31(cell + 1.7)) * 0.5 + 0.25;
            n += vec3(0.8, 0.9, 1.0) * smoothstep(0.3, 0.0, length(fract(sp) - o)) * (h - 0.993) * 60.0 * smoothstep(0.1, 0.5, direction.y);
          }
          float disc = smoothstep(0.99985, 0.9999, md);
          if (disc > 0.0) {
            vec3 t1 = normalize(cross(uMoonDir, vec3(0, 1, 0))); vec3 t2 = cross(t1, uMoonDir);
            vec2 mp = vec2(dot(direction, t1), dot(direction, t2)) * 60.0;
            n += vec3(4.0, 4.1, 4.4) * disc * (0.8 + 0.3 * noise(mp * 3.0, 0.0));
          }
        }
        col += n * uStars * (1.0 - cohCloud);
      }
      if (uOvercast > 0.001) {
        float l2 = dot(min(col, vec3(4.0)), vec3(0.2126, 0.7152, 0.0722));
        vec2 op = direction.xz / (up + 0.12);
        float on = noise(op * 1.5 + time * 0.01, 0.0) * 0.5 + noise(op * 4.0 + time * 0.02, 0.0) * 0.3 + noise(op * 11.0, 1.0) * 0.15;
        vec3 grey = mix(vec3(l2), uHazeColor * (1.0 + 0.4 * up), 0.6) * vec3(0.96, 0.99, 1.04);
        grey *= mix(1.0, 0.5, uStorm) * (1.0 + on * 0.9 * smoothstep(0.0, 0.3, up));
        col = mix(col, grey, uOvercast * 0.9);
      }
      col += vec3(0.6, 0.7, 1.0) * uBolt * (0.3 + cohCloud);
      col = mix(col, uHazeColor, clamp(uHaze * (0.4 + 0.6 * exp(-up * 4.0)), 0.0, 1.0));
      if (uEnv > 0.5 && direction.y < 0.0) col = mix(col, uGround, smoothstep(0.0, 0.3, -direction.y));
      gl_FragColor = vec4( col * uTint, 1.0 );`);
  return sky;
}
