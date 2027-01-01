import * as THREE from 'three';
import coreUrl from './assets/core.bin?url';
import cityUrl from './assets/city.bin?url';

// Harness-only downtown backdrop from real footprints and terrain (see tools/bake_backdrop.py).
const X0 = -1000, Z0 = -2300, S = 5, N = 640, W = N * S;
const bin = async (u: string) => new Int16Array(await (await fetch(u)).arrayBuffer());
const tex = async (n: string, srgb = true, rep = true) => {
  const t = await new THREE.TextureLoader().loadAsync(new URL(`./assets/${n}.jpg`, import.meta.url).href);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
};

export async function loadCore() {
  const d = await bin(coreUrl);
  const inside = (x: number, z: number) => x > X0 && z > Z0 && x < X0 + W && z < Z0 + W;
  const at = (x: number, z: number) => {
    const fx = (x - X0) / S, fz = (z - Z0) / S, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * (N + 1) + i;
    return ((d[k] * (1 - u) + d[k + 1] * u) * (1 - v) + (d[k + N + 1] * (1 - u) + d[k + N + 2] * u) * v) / 10;
  };
  return { d, inside, at, box: [X0, Z0, X0 + W, Z0 + W] };
}

export async function buildBackdrop(core: Awaited<ReturnType<typeof loadCore>>, night: { value: number }) {
  const group = new THREE.Group();
  const [mask, asph, walk, grass, fac, aux, city] = await Promise.all([tex('coremask', false, false), tex('asphalt'), tex('walk'), tex('grass'), tex('facades', true, false), tex('facades_aux', false, false), bin(cityUrl)]);
  mask.flipY = false;
  const tg = new THREE.PlaneGeometry(W, W, N, N).rotateX(-Math.PI / 2).translate(X0 + W / 2, 0, Z0 + W / 2);
  const p = tg.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, core.d[i] / 10); tg.computeVertexNormals();
  const gm = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  gm.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { mask: { value: mask }, asph: { value: asph }, walk: { value: walk }, grass: { value: grass } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D mask, asph, walk, grass;')
      .replace('#include <map_fragment>', `vec3 m=texture2D(mask,(vW.xz-vec2(${X0}.0,${Z0}.0))/${W}.0).rgb;
      vec3 a=texture2D(asph,vW.xz/6.0).rgb*1.3, w=texture2D(walk,vW.xz/5.0).rgb*1.5, gr=texture2D(grass,vW.xz/4.0).rgb; gr=mix(gr,vec3(dot(gr,vec3(0.33))),0.4)*0.8;
      float mac=texture2D(walk,vW.xz/90.0).g*6.0;
      diffuseColor.rgb=mix(mix(w,a,smoothstep(0.3,0.7,m.r)),gr,smoothstep(0.3,0.7,m.g))*clamp(0.6+mac*0.5,0.7,1.3);`);
  };
  const ground = new THREE.Mesh(tg, gm); ground.receiveShadow = true; group.add(ground);

  // buildings
  const P: number[] = [], Nn: number[] = [], U: number[] = [], C: number[] = [];
  let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const TILE = [30, 26, 22, 16];
  for (let i = 0; i < city.length;) {
    const n = city[i], st = city[i + 1], y0 = city[i + 2] / 10, y1 = city[i + 3] / 10; i += 4;
    const pts: THREE.Vector2[] = []; for (let k = 0; k < n; k++, i += 2) pts.push(new THREE.Vector2(city[i] / 8, city[i + 1] / 8));
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const t = 0.7 + rnd() * 0.45, warm = rnd() * 0.12, off = Math.floor(rnd() * 8) / 8, tile = TILE[st];
    const v = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, s: number, ao = 1) => { P.push(x, y, z); Nn.push(nx, ny, nz); U.push(u, w, s); C.push(t * ao * (1 + warm), t * ao, t * ao * (1 - warm)); };
    let acc = off;
    for (let k = 0; k < n; k++) {
      const a = pts[k], b = pts[(k + 1) % n], dx = b.x - a.x, dz = b.y - a.y, L = Math.hypot(dx, dz) || 1, nx = dz / L, nz = -dx / L;
      const u0 = acc, u1 = acc + L / tile, v1 = (y1 - y0) / tile; acc = u1;
      const q = (pp: THREE.Vector2, top: boolean) => v(pp.x, top ? y1 : y0 - 3, pp.y, nx, 0, nz, pp === a ? u0 : u1, top ? v1 : -3 / tile, st, top ? 1 : 0.6);
      q(a, false); q(b, true); q(b, false); q(a, false); q(a, true); q(b, true);
    }
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) for (const k of [f[0], f[2], f[1]]) v(pts[k].x, y1, pts[k].y, 0, 1, 0, pts[k].x / 10, pts[k].y / 10, 9);
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); cg.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  cg.setAttribute('aU', new THREE.Float32BufferAttribute(U, 3)); cg.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  const cm = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide });
  cm.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { fac: { value: fac }, aux: { value: aux }, walk: { value: walk }, uNight: night });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aU; varying vec3 vU;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvU=aU;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vU; uniform sampler2D fac, aux, walk; uniform float uNight;')
      .replace('#include <map_fragment>', `float st=floor(vU.z+0.5); vec2 o=vec2(mod(st,2.0),1.0-floor(st/2.0))*0.5; vec2 au=o+0.004+fract(vU.xy)*0.492;
      vec2 gx=dFdx(vU.xy)*0.5, gy=dFdy(vU.xy)*0.5; vec3 fc=textureGrad(fac,au,gx,gy).rgb; vec3 fa=textureGrad(aux,au,gx,gy).rgb;
      if(st>8.0){ fc=vec3(dot(texture2D(walk,vU.xy).rgb,vec3(0.33)))*1.6; fa=vec3(0.0,0.9,0.0);} 
      fc=mix(fc,vec3(dot(fc,vec3(0.33))),0.35)*0.8; diffuseColor.rgb*=fc;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(0.9,fa.g,0.8);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=fa.b*0.7;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=vec3(1.0,0.75,0.48)*fa.r*uNight*0.9;');
  };
  const cmsh = new THREE.Mesh(cg, cm); cmsh.castShadow = cmsh.receiveShadow = true; group.add(cmsh);

  return { group, city: cmsh };
}
