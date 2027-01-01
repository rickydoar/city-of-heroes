import * as THREE from 'three';
import { v3, rnd, TAU, clamp, easeOut, easeIn, fbm3, noise3, stoneMaterial, textures, PAL, uEmit, KEEP_ALPHA, type Fx, type V3, type Palette } from './fx';

let coneGeo: THREE.BufferGeometry | null = null;
/** Cinder cone of unit radius and height, with a crater and eroded gullies. */
function volcanoGeometry() {
  if (coneGeo) return coneGeo;
  const prof: THREE.Vector2[] = [];
  const N = 28;
  for (let i = 0; i <= N; i++) { const t = i / N; prof.push(new THREE.Vector2(1.15 - 0.85 * t, Math.pow(t, 1.6))); }
  prof.push(new THREE.Vector2(0.26, 1.0), new THREE.Vector2(0.2, 0.9), new THREE.Vector2(0.12, 0.8), new THREE.Vector2(0.001, 0.78));
  const g = new THREE.LatheGeometry(prof, 96); const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const r = Math.hypot(x, z); const a = Math.atan2(z, x);
    const cx = Math.cos(a), cz = Math.sin(a);
    const gully = 1 - Math.abs(fbm3(cx * 3 + 5, y * 0.8, cz * 3, 4) * 2 - 1);
    const big = fbm3(cx * 1.2 + 9, y * 1.5, cz * 1.2, 3) - 0.5;
    const k = 1 + big * 0.35 + (gully - 0.7) * 0.18 + (noise3(x * 14, y * 14, z * 14) - 0.5) * 0.05;
    const rim = (noise3(cx * 4, 2, cz * 4) - 0.5) * 0.12 * y;
    p.setXYZ(i, r * k * cx, y - 0.04 + rim + (gully - 0.7) * 0.06, r * k * cz);
  }
  g.computeVertexNormals();
  return (coneGeo = g);
}

/** Molten flows running down the cone's flanks. */
function flowMaterial() {
  const T = textures();
  return new THREE.ShaderMaterial({
    uniforms: { uEmit, tLava: { value: T.lava }, tN: { value: T.noise }, uT: { value: 0 }, uFlow: { value: 0 }, uA: { value: 1 } },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * 0.012, 1.0); }`,
    fragmentShader: `uniform sampler2D tLava, tN; uniform float uT, uFlow, uA, uEmit; varying vec3 vP;
void main(){
  float r = length(vP.xz); float a = atan(vP.z, vP.x) / 6.2832;
  float ch = texture2D(tN, vec2(a * 3.0, r * 0.25)).r;
  float ch2 = texture2D(tN, vec2(a * 7.0 + 0.3, r * 0.6)).r;
  float mask = smoothstep(0.6, 0.68, ch * 0.75 + ch2 * 0.35) * smoothstep(0.3 + uFlow, 0.2 + uFlow, r + (ch2 - 0.5) * 0.3);
  float crater = smoothstep(0.34, 0.2, r);
  vec3 lv = texture2D(tLava, vec2(a * 6.0, r * 2.0 - uT * 0.08)).rgb + texture2D(tLava, vP.xz * 3.0 + uT * 0.02).rgb * crater;
  float heat = clamp(lv.r * 1.3 + 0.08, 0.0, 1.3);
  vec3 c = mix(vec3(0.9, 0.12, 0.01), vec3(1.0, 0.55, 0.15), smoothstep(0.4, 1.3, heat)) * heat * 2.2;
  float m = max(mask, crater) * uA;
  gl_FragColor = vec4(c * m * uEmit, m * 0.8);
}`,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...KEEP_ALPHA,
  });
}

export function volcano(fx: Fx, at: V3, R: number, H: number, dur: number, onBomb: (from: V3) => void) {
  const g = fx.ground(at); const pal = PAL.fire;
  const mat = stoneMaterial({ surface: 'rock', scale: 0.22, char: 0.8, glow: pal.mid, glowAmt: 0.15 });
  const fm = flowMaterial();
  const root = new THREE.Group(); const body = new THREE.Mesh(volcanoGeometry(), mat); const flow = new THREE.Mesh(volcanoGeometry(), fm);
  body.castShadow = body.receiveShadow = true; flow.renderOrder = 7; root.add(body, flow); root.scale.set(R, H, R); root.position.copy(g); root.position.y -= H; fx.root.add(root);
  const vent = v3(g.x, g.y + H * 0.85, g.z);
  fx.quake(g, R, { heat: pal, slabs: 18, debris: 50, dust: 0.25 });
  for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; fx.rocks.erupt(fx.ground(v3(g.x + Math.cos(a) * R, g.y, g.z + Math.sin(a) * R)), { shape: 'roadslab', width: R * 0.22, height: R * 0.2, dir: v3(Math.cos(a), 1, Math.sin(a)), hold: dur, glow: pal.mid }); }
  const light = fx.light(v3(vent.x, vent.y + 8, vent.z), pal.mid, 20, R * 3, Infinity);
  const haze = fx.distort('haze', v3(vent.x, vent.y + H * 0.6, vent.z), { size: R, life: dur + 1, strength: 0.7 });
  let bomb = 0.6, ended = false; const total = dur + 2.5;
  const end = () => { if (ended) return; ended = true; stop(); root.removeFromParent(); mat.dispose(); fm.dispose(); light?.release(); haze.end(); };
  const stop = fx.during(total, (dt, _f, t) => {
    const rise = easeOut(t / 1.2), sink = easeIn((t - dur - 0.5) / 2);
    root.position.y = g.y - H * (1 - rise) - H * 1.1 * sink;
    fm.uniforms.uT.value = t; fm.uniforms.uFlow.value = clamp(t / dur) * 0.9; fm.uniforms.uA.value = 1 - sink;
    if (light) light.intensity = (1.0 + Math.sin(t * 23) * 0.3 + Math.sin(t * 7) * 0.3) * rise * (1 - sink);
    if (t < 0.8 || t > dur) return;
    for (let i = fx.n(dt * 40); i > 0; i--) {
      const a = rnd(0, TAU), s = rnd(0, 6);
      fx.p({ x: vent.x + Math.cos(a) * R * 0.1, y: vent.y, z: vent.z + Math.sin(a) * R * 0.1, vx: Math.cos(a) * s, vy: rnd(14, 30), vz: Math.sin(a) * s, grav: 14, drag: 0.3, life: rnd(0.7, 1.4), size: R * rnd(0.08, 0.16), size1: R * 0.22, spr: i % 2 ? 'fire' : 'flame', color: pal.mid, color1: pal.edge, hdr: 1.8, spin: 2 });
      fx.p({ x: vent.x, y: vent.y + 1, z: vent.z, vx: Math.cos(a) * s * 2, vy: rnd(15, 35), vz: Math.sin(a) * s * 2, grav: 16, drag: 0.2, life: rnd(1.2, 2.4), size: 0.07, size1: 0.04, stretch: 0.04, spr: 'streak', color: pal.core, color1: pal.edge, hdr: 8 });
    }
    for (let i = fx.n(dt * 14); i > 0; i--) {
      fx.s({ x: vent.x + rnd(-2, 2), y: vent.y + 4, z: vent.z + rnd(-2, 2), vx: rnd(-3, 5), vy: rnd(12, 24), vz: rnd(-3, 3), drag: 0.6, grav: -2, life: rnd(3.5, 6), size: R * 0.25, size1: R * rnd(0.8, 1.3), color: 0x3a3430, color1: 0x5a544e, alpha: 0.75, spr: 'billow', spin: rnd(-0.3, 0.3), turb: 1 });
    }
    fx.u.uGlowP.value.set(vent.x, vent.y + 4, vent.z, R * 1.4); fx.u.uGlowC.value.setRGB(1.5, 0.5, 0.12);
    if ((bomb -= dt) <= 0) { bomb = 0.35; onBomb(vent.clone()); fx.fireball(vent, R * 0.18); fx.rocks.debris(vent, 6, 24, 0.4, { glow: pal.mid, glowAmt: 3, trail: 0.5, spread: 0.5, up: 1.2 }); }
  }, () => { fx.u.uGlowP.value.w = 0; end(); });
  return { vent, end: () => { fx.u.uGlowP.value.w = 0; end(); } };
}

/** Strike from the sky. */
export function skyBolt(fx: Fx, at: V3, s = 1, pal: Palette = PAL.volt) {
  const g = fx.ground(at); const top = v3(g.x + rnd(-8, 8), g.y + 60, g.z + rnd(-8, 8));
  fx.bolt(top, g, { color: pal.mid, width: 0.7 * s, life: 0.4, branches: 5, jag: 0.12, hdr: 6 });
  fx.flash(v3(g.x, g.y + 1, g.z), pal.mid, 4 * s, 0.25, 3);
  fx.sparks(g, pal, 30 * s, 16, { up: 0.8 });
  fx.light(v3(g.x, g.y + 3, g.z), pal.mid, 100, 30, 0.35);
  fx.decal(g, { kind: 'scorch', size: 2.5 * s, life: 8 });
  fx.smoke(g, 4, 3, 1.2);
  fx.sound('thunder', g, 0.6, rnd(0.9, 1.2));
}

export function ink(fx: Fx, at: V3, n = 8, size = 1, speed = 3) {
  fx.burst(at, { n, speed, size, smoke: true, spr: 'wisp', color: 0x0c0a10, alpha: 0.75, life: [0.6, 1.4], drag: 2.5, grow: 2.4, grav: -0.5, radius: size * 0.5 });
}
