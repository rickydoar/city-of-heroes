import * as THREE from 'three';
import { WorldData, CV } from './data';
import { Gfx, patch, loadTex } from './gfx';

export const MAX_CRATERS = 24;

export class TerrainView {
  group = new THREE.Group();
  mat: THREE.MeshStandardMaterial;
  chunks = new Map<number, { mesh: THREE.Mesh; lod: number }>();
  craters = { value: Array.from({ length: MAX_CRATERS }, () => new THREE.Vector4(0, 0, 0, 0)) };
  craterN = { value: 0 };
  readonly C = 512;

  constructor(private d: WorldData, private g: Gfx) {
    const cov = new THREE.DataTexture(d.cover, d.coverN, d.coverN, THREE.RedFormat, THREE.UnsignedByteType);
    cov.magFilter = cov.minFilter = THREE.NearestFilter; cov.needsUpdate = true;
    this.mat = patch(g, {
      key: 'terrain',
      uniforms: { tCover: { value: cov }, uCoverN: { value: d.coverN }, uCraters: this.craters, uCraterN: this.craterN },
      fHead: TERRAIN_HEAD, surf: TERRAIN_SURF,
    });
  }

  async init() {
    const far = await loadTex('far.webp', true);
    const T = this.d.terrain, [x0, z0, x1, z1] = this.d.m.bounds;
    const n = T.farN, st = T.farStep;
    const pos = new Float32Array(n * n * 3), idx: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = T.farMinX + i * st, z = T.farMinZ + j * st, o = (j * n + i) * 3;
      let y = T.far[j * n + i];
      if (x > x0 + 1 && x < x1 - 1 && z > z0 + 1 && z < z1 - 1) y = -80;
      else if (x >= x0 - st && x <= x1 + st && z >= z0 - st && z <= z1 + st) y = Math.min(y, T.height(Math.min(x1 - 1, Math.max(x0, x)), Math.min(z1 - 1, Math.max(z0, z)))) - 2;
      pos[o] = x; pos[o + 1] = Math.max(y, -30); pos[o + 2] = z;
      if (i < n - 1 && j < n - 1) {
        const a = j * n + i;
        const inside = x >= x0 && x + st <= x1 && z >= z0 && z + st <= z1;
        if (!inside) idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    const mat = patch(this.g, {
      key: 'far', uniforms: { tFar: { value: far }, uFar: { value: new THREE.Vector3(T.farMinX, T.farMinZ, 1 / ((n - 1) * st)) } },
      fHead: 'uniform sampler2D tFar; uniform vec3 uFar;',
      surf: `vec3 c=texture(tFar,(vW.xz-uFar.xy)*uFar.z).rgb;
        float nz=texture(tNoise,vW.xz*.002).g;
        sAlb=c*(.8+.4*nz)*1.15; sRough=.95;
        sEmis=sAlb*uAmb*.25;
        float urban=smoothstep(.02,.0,abs(c.g-c.r)-.03)*smoothstep(.08,.16,lum(c))*step(vW.y,120.);
        vec2 cell=floor(vW.xz/40.);
        float l=step(.72,h21(cell))*urban;
        sEmis+=vec3(1.,.7,.4)*l*uNight*(.6+h21(cell+3.)*1.5)*smoothstep(.5,.1,length(fract(vW.xz/40.)-.5))*2.;`,
    });
    const m = new THREE.Mesh(geo, mat); m.matrixAutoUpdate = false; m.name = 'horizon';
    this.group.add(m);
  }

  private build(ci: number, cj: number, lod: number) {
    const T = this.d.terrain, stride = [1, 2, 4, 8][lod];
    const cells = this.C / T.step, n = cells / stride + 1;
    const cnt = n * n + n * 4;
    const pos = new Float32Array(cnt * 3), nor = new Float32Array(cnt * 3);
    const i0 = ci * cells, j0 = cj * cells;
    let maxY = -1e9;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const gi = i0 + i * stride, gj = j0 + j * stride, o = (j * n + i) * 3, y = T.at(gi, gj);
      if (y > maxY) maxY = y;
      pos[o] = T.minX + gi * T.step; pos[o + 1] = y; pos[o + 2] = T.minZ + gj * T.step;
      const dx = T.at(gi + stride, gj) - T.at(gi - stride, gj), dz = T.at(gi, gj + stride) - T.at(gi, gj - stride), s = 2 * T.step * stride;
      const l = Math.hypot(dx, s, dz); nor[o] = -dx / l; nor[o + 1] = s / l; nor[o + 2] = -dz / l;
    }
    const idx: number[] = [];
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
    // skirts hide LOD cracks
    let k = n * n;
    const edge = (f: (t: number) => number, flip: boolean) => {
      for (let t = 0; t < n; t++, k++) {
        const a = f(t);
        pos.set([pos[a * 3], pos[a * 3 + 1] - 6 * stride, pos[a * 3 + 2]], k * 3); nor.set(nor.subarray(a * 3, a * 3 + 3), k * 3);
        if (t < n - 1) { const b = f(t + 1); if (flip) idx.push(a, k, b, b, k, k + 1); else idx.push(a, b, k, b, k + 1, k); }
      }
    };
    edge((t) => t, false); edge((t) => (n - 1) * n + t, true); edge((t) => t * n, true); edge((t) => t * n + n - 1, false);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(idx); geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, this.mat); m.receiveShadow = true; m.matrixAutoUpdate = false; m.visible = maxY > -12;
    return m;
  }

  update(cam: THREE.Vector3, budget = 4) {
    const T = this.d.terrain, N = (T.n - 1) * T.step / this.C;
    const alt = Math.max(0, cam.y - T.height(cam.x, cam.z));
    const sc = this.g.q.mid / 1600;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const cx = T.minX + (i + 0.5) * this.C, cz = T.minZ + (j + 0.5) * this.C;
      const dist = Math.hypot(Math.max(0, Math.abs(cam.x - cx) - 256), Math.max(0, Math.abs(cam.z - cz) - 256), alt * 0.7) / Math.max(0.6, sc);
      let lod = dist < 700 ? 0 : dist < 1800 ? 1 : dist < 4500 ? 2 : 3;
      const key = j * N + i, c = this.chunks.get(key);
      if (c && c.lod === lod) continue;
      if (c && budget-- <= 0) continue;
      if (!c && lod < 3 && budget-- <= 0) lod = 3;
      if (c) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); }
      const mesh = this.build(i, j, lod);
      this.group.add(mesh); this.chunks.set(key, { mesh, lod });
    }
  }
}

export const CRATER_GLSL = /* glsl */ `
uniform vec4 uCraters[${MAX_CRATERS}]; uniform int uCraterN;
// returns scorch amount; discards inside crater bowls (w>0) when cut
float craters(vec2 p, bool cut, inout vec3 alb, inout float rough){
  float s=0.;
  for(int i=0;i<${MAX_CRATERS};i++){ if(i>=uCraterN) break;
    vec4 c=uCraters[i]; float r=abs(c.z); float d=length(p-c.xy)/r;
    if(d>1.8) continue;
    float n=texture(tNoise,p*.15).g;
    if(cut&&c.w>0.&&d<.92) discard;
    s=max(s,(1.-smoothstep(.6,1.7,d+(n-.5)*.8))*abs(c.w));
  }
  alb=mix(alb,alb*.12+vec3(.012,.01,.009),s); rough=mix(rough,1.,s);
  return s;
}`;

const TERRAIN_HEAD = /* glsl */ `
uniform sampler2DArray tAlb, tNrm; uniform vec4 uMat[44]; uniform sampler2D tCover, tGround; uniform float uCoverN;
${CRATER_GLSL}
// cover class -> material layer, tint
void coverMat(int c, float nz, out float L, out vec3 t){
  if(c==0) {L=7.; t=vec3(.12,.11,.09);}
  else if(c==1) {L=2.; t=vec3(.22,.215,.205);}
  else if(c==2) {if(nz>.6){L=5.;t=vec3(.16,.15,.07);}else{L=4.; t=vec3(.075,.11,.035);}}
  else if(c==3) {L=9.; t=vec3(.08,.07,.045);}
  else if(c==4) {L=5.; t=vec3(.24,.19,.10);}
  else if(c==5) {L=7.; t=vec3(.36,.31,.24);}
  else if(c==6) {L=6.; t=vec3(.17,.15,.13);}
  else if(c==7||c==12) {L=1.; t=vec3(.07);}
  else if(c==8) {L=41.; t=vec3(.25,.24,.225);}
  else if(c==9) {L=8.; t=vec3(.16,.12,.08);}
  else if(c==10) {L=4.; t=vec3(.07,.13,.04);}
  else if(c==11) {if(nz>.5){L=4.;t=vec3(.08,.1,.04);}else{L=8.;t=vec3(.14,.11,.08);}}
  else if(c==13) {L=2.; t=vec3(.2,.195,.185);}
  else if(c==14) {L=9.; t=vec3(.08,.09,.05);}
  else {L=4.; t=vec3(.06,.1,.035);}
}
int coverAt(vec2 p){ ivec2 q=clamp(ivec2(wuv(p)*uCoverN),ivec2(0),ivec2(int(uCoverN)-1)); return int(texelFetch(tCover,q,0).r*255.+.5); }
`;

const TERRAIN_SURF = /* glsl */ `
vec2 p=vW.xz; vec2 w=wuv(p);
vec3 macroC=texture(tGround,w).rgb;
vec4 nz=texture(tNoise,p*.004); vec4 nz2=texture(tNoise,p*.05);
vec4 vis=texture(tVis,w);
float near=1.-smoothstep(150.,600.,camD);
vec2 dx=dFdx(p), dy=dFdy(p);
sRough=.92;
if(near>0.){
  vec2 jit=(nz2.rg-.5)*5.+(texture(tNoise,p*.4).gb-.5)*1.5;
  int c=coverAt(p+jit);
  float L; vec3 t; coverMat(c,nz.r*.6+nz2.r*.4,L,t);
  float slope=1.-gN.y;
  if(slope>.28+(nz2.g-.5)*.2&&c!=12&&c!=1&&c!=13){L=6.;t=vec3(.17,.15,.13);}
  vec4 mm=uMat[int(L)];
  vec2 uv=p*mm.w; if(L==6.) uv=vec2(p.x+p.y,-vW.y)*mm.w;
  vec3 a=textureGrad(tAlb,vec3(uv,L),dx*mm.w,dy*mm.w).rgb;
  vec4 n=textureGrad(tNrm,vec3(uv,L),dx*mm.w,dy*mm.w);
  // second scale breaks tiling
  float s2=mm.w*.23; vec3 a2=textureGrad(tAlb,vec3(p*s2+.37,L),dx*s2,dy*s2).rgb;
  if(L!=41.&&L!=2.) a=mix(a,a2,.35*smoothstep(10.,80.,camD));
  float det=clamp(lum(a)/max(lum(mm.rgb),.01),.3,2.5);
  if(L==41.) det=mix(1.,det,.45);
  a=t*mix(vec3(det),clamp(a/max(mm.rgb,vec3(.01)),.3,2.5),L==41.?0.:.4);
  if(L==4.||L==5.||L==9.||L==8.||L==6.){ a=mix(a, macroC*det, .4); }
  if(c==1||c==13){ vec2 g=abs(fract(p/2.)-.5); a*=(.85+.15*smoothstep(.5,.48,max(g.x,g.y)))*(.92+.12*h21(floor(p/2.))); }
  a*=.8+.4*nz.g;
  sAlb=mix(macroC*(.85+.3*nz2.r),a,near);
  vec3 pn=unpackN(n,L==41.?near*.4:near);
  sN=normalize(gN+vec3(pn.x,0.,-pn.y));
  sRough=mix(.92,clamp(n.b,.5,1.),near);
} else {
  // far city grain: roof-sized variation and relief from the baked height field
  float built=smoothstep(.03,.12,vis.g);
  float grain=h21(floor(p/9.));
  sAlb=macroC*(.85+.3*nz.g)*mix(1.,.8+.35*grain,built*(1.-smoothstep(3000.,7000.,camD)));
  vec2 e=vec2(1./2048.,0.);
  float hx=texture(tVis,w+e).g-texture(tVis,w-e).g, hz=texture(tVis,w+e.yx).g-texture(tVis,w-e.yx).g;
  sN=normalize(gN-vec3(hx,0.,hz)*3.);
}
if(vW.y<1.2) { float wet=smoothstep(1.2,.2,vW.y); sAlb*=1.-.5*wet; sRough=mix(sRough,.4,wet); }
sAO=mix(mix(.6,1.,vis.r),1.,uExt);
craters(p,true,sAlb,sRough);
// distant street lighting
float cityGlow=smoothstep(.95,.6,vis.r);
sEmis=sAlb*vec3(1.,.65,.35)*uNight*cityGlow*.5*smoothstep(300.,1500.,camD);
`;

export function coverAt(d: WorldData, x: number, z: number) {
  const i = Math.floor((x - d.m.bounds[0]) / d.coverStep), j = Math.floor((z - d.m.bounds[1]) / d.coverStep);
  if (i < 0 || j < 0 || i >= d.coverN || j >= d.coverN) return CV.WATER;
  return d.cover[j * d.coverN + i];
}
