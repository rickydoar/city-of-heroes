import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import meta from './assets/terrain.json';

const files = import.meta.glob('./assets/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
export const asset = (f: string) => files[`./assets/${f}`];

interface Grid { x0: number; z0: number; step: number; nx: number; nz: number; h: Float32Array }
export async function loadTerrain() {
  const grids: Record<string, Grid> = {};
  await Promise.all(Object.entries(meta).map(async ([k, m]) => {
    const b = new Int16Array(await (await fetch(asset(k + '.bin'))).arrayBuffer());
    grids[k] = { ...m, h: Float32Array.from(b, (v) => v / 10) };
  }));
  const at = (g: Grid, x: number, z: number) => {
    const fx = Math.min(g.nx - 1.001, Math.max(0, (x - g.x0) / g.step)), fz = Math.min(g.nz - 1.001, Math.max(0, (z - g.z0) / g.step));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, o = j * g.nx + i;
    return (g.h[o] * (1 - u) + g.h[o + 1] * u) * (1 - v) + (g.h[o + g.nx] * (1 - u) + g.h[o + g.nx + 1] * u) * v;
  };
  const inside = (g: Grid, x: number, z: number) => x >= g.x0 && z >= g.z0 && x <= g.x0 + (g.nx - 1) * g.step && z <= g.z0 + (g.nz - 1) * g.step;
  const height = (x: number, z: number) => (inside(grids.gg, x, z) ? at(grids.gg, x, z) : inside(grids.bb, x, z) ? at(grids.bb, x, z) : at(grids.far, x, z));
  return { grids, height, inside };
}

const tex = (f: string, srgb = true) => { const t = new THREE.TextureLoader().load(asset(f)); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };

export function terrainMeshes(T: Awaited<ReturnType<typeof loadTerrain>>, night: { value: number }) {
  const macro = new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'landmarks2/macro.webp'); macro.wrapS = macro.wrapT = THREE.RepeatWrapping;
  const U = { tA: { value: tex('aerial.jpg') }, tD: { value: tex('dry.jpg') }, tC: { value: tex('cliff.jpg') }, tS: { value: tex('sand.jpg') }, tM: { value: macro }, uNight: night };
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position; vN=normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vW; varying vec3 vN; uniform sampler2D tA,tD,tC,tS,tM; uniform float uNight;
float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}`)
      .replace('#include <map_fragment>', `
vec3 n=normalize(vN); vec2 p=vW.xz;
vec3 m1=texture2D(tM,p/2900.).rgb, m2=texture2D(tM,p/430.).rgb, m3=texture2D(tM,p/70.).rgb;
vec3 a=texture2D(tA,p/90.).rgb*0.5+texture2D(tA,p/610.).rgb*0.5;
vec3 d=texture2D(tD,p/23.).rgb*0.5+texture2D(tD,p/170.).rgb*0.5;
float la=dot(a,vec3(.33)), ld=dot(d,vec3(.33));
vec3 grass=mix(vec3(.20,.15,.075),vec3(.11,.10,.05),m1.r)*(0.55+ld*1.6);
vec3 scrub=vec3(.035,.045,.022)*(0.5+la*3.0+m3.b*0.6);
float veg=smoothstep(0.42,0.58,m1.b*0.5+m2.r*0.5+(n.z<0.?0.06:-0.03));
// Yerba Buena and the Presidio are wooded
float wood=max(1.-smoothstep(500.,800.,distance(p,vec2(3700.,-2450.))),1.-smoothstep(900.,1500.,distance(p,vec2(-5300.,-1300.))));
veg=max(veg,wood*smoothstep(0.3,0.5,m2.b));
vec3 c=mix(grass,scrub,veg);
vec2 cp=vec2(p.x+p.y,vW.y);
vec3 rock=texture2D(tC,cp/40.).rgb*0.6+texture2D(tC,cp/190.).rgb*0.4; rock=mix(vec3(dot(rock,vec3(.33))),rock,0.6)*0.9;
float slope=1.-n.y;
c=mix(c,rock,smoothstep(0.28,0.45,slope+(m2.b-.5)*.3));
c=mix(c,texture2D(tS,p/15.).rgb*0.5,1.-smoothstep(1.,4.,vW.y+(m3.r-.5)*4.));
// muted urban ground in the city and East Bay
float city=max(step(-5600.,p.x)*step(p.x,2600.)*step(-2400.,p.y)*(1.-wood), step(7000.,p.x));
vec2 blk=mat2(.7,.7,-.7,.7)*p/vec2(90.,130.);
float bh=hs(floor(blk)); vec2 bf=fract(blk);
float st=step(.08,bf.x)*step(.06,bf.y);
vec3 urb=mix(vec3(.05),vec3(.16,.15,.14)*(0.6+bh*0.8)*(0.7+m3.b*0.6),st);
c=mix(c,urb,city*0.85);
diffuseColor.rgb=c;`)
      .replace('#include <emissivemap_fragment>', `
vec2 lc=floor(p/14.); float lh=hs(lc); vec2 lf=fract(p/14.)-.5;
totalEmissiveRadiance=vec3(1.,.65,.35)*step(.93,lh)*smoothstep(.35,.0,length(lf))*city*uNight*3.;`);
  };
  const grp = new THREE.Group();
  for (const [k, g] of Object.entries(T.grids)) {
    const pos = new Float32Array(g.nx * g.nz * 3), idx: number[] = [];
    for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
      const o = j * g.nx + i, x = g.x0 + i * g.step, z = g.z0 + j * g.step;
      let h = g.h[o];
      if (k === 'far' && (T.inside(T.grids.gg, x, z) || T.inside(T.grids.bb, x, z))) h -= 60;
      pos.set([x, Math.max(h, -20), z], o * 3);
      if (i < g.nx - 1 && j < g.nz - 1) {
        if (Math.max(g.h[o], g.h[o + 1], g.h[o + g.nx], g.h[o + g.nx + 1]) < -3) continue;
        idx.push(o, o + g.nx, o + 1, o + 1, o + g.nx, o + g.nx + 1);
      }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, m); mesh.receiveShadow = true; grp.add(mesh);
  }
  return grp;
}

export interface Look { hdr: string; exposure: number; env: number; sun: number; sunI: number; elev: number; az: number; fog: number; fogD: number; night: number; sky: number; water: number; tint: [number, number, number] }
export const LOOKS: Record<string, Look> = {
  golden: { hdr: 'golden.hdr', exposure: 0.95, env: 0.75, sun: 0xffb878, sunI: 5.0, elev: 12, az: 250, fog: 0xa89c94, fogD: 0.00012, night: 0, sky: 0.85, water: 0x16262a, tint: [1.08, 0.98, 0.9] },
  day: { hdr: 'golden.hdr', exposure: 0.9, env: 1.0, sun: 0xfff0dc, sunI: 4.0, elev: 35, az: 220, fog: 0xa9b6c4, fogD: 0.00009, night: 0, sky: 1.0, water: 0x1a2c30, tint: [0.9, 1, 1.15] },
  dusk: { hdr: 'dusk.hdr', exposure: 1.2, env: 0.3, sun: 0xff9a70, sunI: 0.35, elev: 6, az: 260, fog: 0x3a3c58, fogD: 0.00012, night: 1, sky: 0.3, water: 0x0a0e16, tint: [0.7, 0.75, 1.2] },
  night: { hdr: 'dusk.hdr', exposure: 1.3, env: 0.08, sun: 0x8aa0d0, sunI: 0.25, elev: 40, az: 120, fog: 0x0b1020, fogD: 0.00012, night: 1, sky: 0.05, water: 0x030508, tint: [0.5, 0.7, 1.3] },
};

const cache = new Map<string, Promise<THREE.DataTexture>>();
export async function loadSky(f: string) {
  if (!cache.has(f)) cache.set(f, new HDRLoader().setDataType(THREE.FloatType).loadAsync(asset(f)));
  const src = await cache.get(f)!;
  const { data, width, height } = src.image as unknown as { data: Float32Array; width: number; height: number };
  let best = 0, bi = 0;
  for (let i = 0; i < width * height / 2; i++) { const l = data[i * 4] + data[i * 4 + 1]; if (l > best) { best = l; bi = i; } }
  return { data, width, height, u: (bi % width) / width };
}

/** Sky dome sampling an equirect HDR, rotated so its sun sits at azimuth `az`. */
export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: { map: { value: null as THREE.Texture | null }, rot: { value: 0 }, gain: { value: new THREE.Color() }, fogC: { value: new THREE.Color() }, clampV: { value: 50 }, sunD: { value: new THREE.Vector3() }, sunC: { value: new THREE.Color() } },
    vertexShader: `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }`,
    fragmentShader: `uniform sampler2D map; uniform float rot,clampV; uniform vec3 gain,fogC,sunD,sunC; varying vec3 vD;
void main(){ vec3 d=normalize(vD); float u=atan(d.z,d.x)/6.28318+0.5+rot; float v=asin(clamp(d.y,-1.,1.))/3.14159+0.5;
vec3 c=min(texture2D(map,vec2(u,max(v,0.503))).rgb,vec3(clampV))*gain;
float s=max(dot(d,sunD),0.); c+=sunC*(pow(s,8.)*0.12+pow(s,64.)*0.3+smoothstep(0.99985,0.99995,s)*20.);
c=mix(c,fogC,(1.-smoothstep(-0.02,0.08,d.y))*0.6);
if(d.y<0.) c=mix(fogC,fogC*0.25,smoothstep(0.,-0.3,d.y));
gl_FragColor=vec4(c,1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat);
  mesh.frustumCulled = false; mesh.renderOrder = -10;
  return mesh;
}

export function makeWater(res: number) {
  const waves = tex('waves.png', false);
  const r = new Reflector(new THREE.PlaneGeometry(90000, 90000), {
    textureWidth: res, textureHeight: res, clipBias: 0.003, multisample: 0,
    shader: {
      name: 'baywater',
      uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tW: { value: null }, time: { value: 0 }, body: { value: new THREE.Color() }, sunD: { value: new THREE.Vector3() }, sunC: { value: new THREE.Color() }, fogC: { value: new THREE.Color() }, fogD: { value: 0.0001 }, night: { value: 0 } },
      vertexShader: `uniform mat4 textureMatrix; varying vec4 vR; varying vec3 vW; void main(){ vR=textureMatrix*vec4(position,1.); vW=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);} `,
      fragmentShader: `uniform sampler2D tDiffuse,tW; uniform float time,fogD,night; uniform vec3 body,sunD,sunC,fogC; varying vec4 vR; varying vec3 vW;
vec2 w(vec2 uv){ return texture2D(tW,uv).xy*2.-1.; }
void main(){
 vec3 V=cameraPosition-vW; float d=length(V); V/=d; vec2 p=vW.xz;
 mat2 R=mat2(.8,.6,-.6,.8);
 float gust=w(p/3100.+time*0.002).x*3.+0.6;
 mat2 R2=mat2(.28,-.96,.96,.28); vec2 s=w(p/29.+vec2(time*.02,time*.013))*0.7+w(R*p/71.-vec2(time*.011,-time*.007))*0.7+w(R2*p/233.+time*.004)*0.5+w(R2*p/13.+time*.03)*0.5*(1.-smoothstep(50.,400.,d));
 s*=clamp(gust,0.6,1.1)*mix(0.4,0.22,smoothstep(200.,4000.,d));
 vec3 n=normalize(vec3(s.x,1.,s.y));
 float ndv=max(dot(n,V),0.); float F=min(0.02+0.98*pow(1.-ndv,5.),0.8);
 vec2 uv=vR.xy/vR.w; vec2 off=vec2(s.x*0.03,s.y*0.08)*clamp(150./d+0.35,0.35,1.2);
 vec3 refl=vec3(0.);
 for(int i=0;i<6;i++){ float k=(float(i)-2.5)/2.5; refl+=texture2D(tDiffuse,clamp(uv+off+vec2(0.,k*(0.012+night*0.03)),0.001,0.999)).rgb; }
 refl/=6.;
 vec3 H=normalize(V+sunD); float sp=pow(max(dot(n,H),0.),1500.)*12.+pow(max(dot(n,H),0.),200.)*0.15;
 vec3 c=mix(body*(0.6+0.4*max(sunD.y,0.)),refl,F)+sunC*sp;
 float f=1.-exp(-fogD*fogD*d*d);
 gl_FragColor=vec4(mix(c,fogC,f),1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`,
    },
  });
  (r.material as THREE.ShaderMaterial).uniforms.tW.value = waves;
  r.rotation.x = -Math.PI / 2;
  return r;
}
