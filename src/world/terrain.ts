import * as THREE from 'three';
import { WorldData, CV, Detail } from './data';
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
    const uniforms = { tCover: { value: cov }, uCoverN: { value: d.coverN }, uCraters: this.craters, uCraterN: this.craterN };
    this.mat = patch(g, { key: 'terrain', uniforms, fHead: TERRAIN_HEAD, surf: TERRAIN_SURF });
    if (d.terrain.detail) {
      const mat = patch(g, { key: 'island', uniforms, vHead: 'attribute float aRock; varying float vRock;', vMain: 'vRock=aRock;',
        fHead: TERRAIN_HEAD + ISLAND_HEAD, surf: TERRAIN_SURF + ISLAND_SURF });
      this.island = [1, 2, 4].map((s) => { const m = new THREE.Mesh(islandGeo(d.terrain.detail!, s), mat); m.receiveShadow = true; m.castShadow = g.q.shadows && s < 4; m.matrixAutoUpdate = false; m.visible = false; m.name = 'island'; return m; });
      this.group.add(...this.island);
    }
  }
  private island: THREE.Mesh[] = [];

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
      if (y < 4 && y > -30) y -= 6 * (1 - Math.max(0, y) / 4); // keep tidal flats under the sea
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
        sAlb=min(mix(vec3(lum(c)),c,.75)*(.8+.4*nz),vec3(.3)); sRough=.95; sSpec=.3;
        sEmis=sAlb*uAmb*.2;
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
    const idx: number[] = [], D = T.detail;
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      if (D) { const x = pos[a * 3], z = pos[a * 3 + 2], s = T.step * stride; if (x >= D.x0 && z >= D.z0 && x + s <= D.x1 && z + s <= D.z1) continue; }
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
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
    const D = T.detail;
    if (D) {
      const dist = Math.hypot(Math.max(D.x0 - cam.x, 0, cam.x - D.x1), Math.max(D.z0 - cam.z, 0, cam.z - D.z1), alt * 0.5) / Math.max(0.6, sc);
      const l = dist < 900 ? 0 : dist < 2500 ? 1 : 2;
      this.island.forEach((m, i) => (m.visible = i === l));
    }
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

function islandGeo(D: Detail, s: number) {
  const nx = Math.ceil((D.nx - 1) / s) + 1, nz = Math.ceil((D.nz - 1) / s) + 1;
  const pos = new Float32Array(nx * nz * 3), nor = new Float32Array(nx * nz * 3), rock = new Float32Array(nx * nz), idx: number[] = [];
  const at = (i: number, j: number) => D.h[Math.min(D.nz - 1, Math.max(0, j)) * D.nx + Math.min(D.nx - 1, Math.max(0, i))];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const gi = Math.min(D.nx - 1, i * s), gj = Math.min(D.nz - 1, j * s), o = j * nx + i;
    pos.set([D.x0 + gi * D.step, at(gi, gj), D.z0 + gj * D.step], o * 3);
    const dx = at(gi + s, gj) - at(gi - s, gj), dz = at(gi, gj + s) - at(gi, gj - s), w = 2 * D.step * s, l = Math.hypot(dx, w, dz);
    nor.set([-dx / l, w / l, -dz / l], o * 3);
    rock[o] = D.rock[gj * D.nx + gi] / 255;
    if (i < nx - 1 && j < nz - 1 && Math.max(at(gi, gj), at(gi + s, gj), at(gi, gj + s), at(gi + s, gj + s)) > -6) idx.push(o, o + nx, o + 1, o + 1, o + nx, o + nx + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aRock', new THREE.BufferAttribute(rock, 1));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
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

export const PAVING_GLSL = /* glsl */ `
// Weathered poured concrete: scored slabs with per-slab tone, replaced panels, stains, cracks and gum.
// uv is in slab space (metres), p in world space. Returns albedo; nm is a tangent-space normal sample.
vec3 paving(vec2 uv, vec2 dx, vec2 dy, vec2 p, vec2 pdx, vec2 pdy, float camD, float slabM, out vec4 nm, out float rough){
  float fw=max(max(length(dx),length(dy)),.002);
  float fine=1.-smoothstep(.012,.06,fw), mid=1.-smoothstep(.05,.3,fw);
  vec2 cell=floor(uv/slabM), q=(uv/slabM-cell)*slabM;
  float slab=h21(cell), slab2=h21(cell+17.3);
  vec2 off=h22(cell+3.1)*7.;
  float s0=uMat[2].w;
  vec3 c0=textureGrad(tAlb,vec3((uv+off)*s0,2.),dx*s0,dy*s0).rgb;
  nm=textureGrad(tNrm,vec3((uv+off)*s0,2.),dx*s0,dy*s0);
  float det=clamp(lum(c0)/uMat[2].g,.7,1.3);
  // scanned stains and wear at two scales
  vec4 m1=uMat[39]; float s1=m1.w*1.1;
  vec2 r1=mat2(.8,.6,-.6,.8)*p;
  float w1=clamp(lum(textureGrad(tAlb,vec3(r1*s1,39.),pdx*s1,pdy*s1).rgb)/lum(m1.rgb),.6,1.35);
  float s2=m1.w*.27;
  float w2=clamp(lum(textureGrad(tAlb,vec3(p*s2+.31,39.),pdx*s2,pdy*s2).rgb)/lum(m1.rgb),.65,1.3);
  vec4 n1=textureGrad(tNoise,p*.013,pdx*.013,pdy*.013), n2=textureGrad(tNoise,p*.11+.5,pdx*.11,pdy*.11);
  // each pour of a few slabs has its own age and warmth
  float pour=h21(floor(uv/(slabM*vec2(5.,3.))));
  vec3 base=mix(vec3(.118,.117,.115),vec3(.128,.124,.118),smoothstep(.3,.7,n1.g*.8+pour*.2));
  float tone=mix(1.,.93+.13*slab,mid);
  float fresh=step(.95,slab2)*mid, old=step(slab2,.12)*mid;
  tone*=1.+.12*fresh-.1*old;
  tone*=.97+.06*pour;
  vec3 a=base*tone*det;
  float age=smoothstep(.3,.7,n1.r*.6+n2.r*.4)*(1.-fresh*.8);
  a*=mix(1.,w1,.2+.35*age)*mix(1.,w2,.35);
  // broad grime
  float dirt=smoothstep(.45,.8,n2.r*.5+n1.r*.5+(1.-w2)*.6);
  a=mix(a,a*vec3(.74,.71,.67),dirt*.8);
  // joints with dirt collecting beside them
  vec2 e2=min(q,slabM-q); float e=min(e2.x,e2.y);
  float jw=max(.008,fw*.6);
  float joint=(1.-smoothstep(jw,jw+fw*.6,e))*(.008/jw);
  a*=1.-.6*joint;
  a*=mix(1.,mix(.8,1.,smoothstep(0.,.12+.1*n2.g,e)),mid);
  // hairline cracks across some slabs
  if(slab>.9&&fine>0.){
    float ang=slab2*6.283; vec2 dir=vec2(cos(ang),sin(ang));
    float d=abs(dot(q-slabM*.5-(h22(cell+8.)-.5)*.5,dir)+(n2.g-.5)*.4+(w1-1.)*.12);
    a*=1.-.4*(1.-smoothstep(.003,.003+fw,d))*fine*smoothstep(.35,.55,n2.r);
  }
  // gum and drips
  if(fine>0.){
    vec2 g=p/.35, gc=floor(g); float gr=h21(gc+1.7);
    float dens=.12+.3*dirt;
    if(gr<dens){ vec2 o=(fract(g)-.2-.6*h22(gc))*.35; float rad=.008+.014*h21(gc+4.);
      a*=1.-.55*(1.-smoothstep(rad,rad+fw,length(o)))*fine; }
    vec2 g2=p/4., gc2=floor(g2);
    if(h21(gc2+9.1)<.3){ vec2 o=(fract(g2)-.3-.4*h22(gc2+2.))*4.; float d=length(o)/(.25+.4*h21(gc2))+(1.-w1)*1.2;
      a*=1.-.2*(1.-smoothstep(.4,1.1,d))*fine; }
  }
  nm.xy=mix(vec2(.5),nm.xy,.6);
  rough=.88+.1*dirt;
  return a;
}
`;

const TERRAIN_HEAD = /* glsl */ `
uniform sampler2DArray tAlb, tNrm; uniform vec4 uMat[44]; uniform sampler2D tCover, tGround; uniform float uCoverN;
${CRATER_GLSL}
${PAVING_GLSL}
// cover class -> material layer, tint
void coverMat(int c, float nz, out float L, out vec3 t){
  if(c==0) {L=7.; t=vec3(.12,.11,.09);}
  else if(c==1) {L=2.; t=vec3(.12,.117,.112);}
  else if(c==2) {if(nz>.6){L=5.;t=vec3(.16,.15,.07);}else{L=4.; t=vec3(.075,.11,.035);}}
  else if(c==3) {L=9.; t=vec3(.08,.07,.045);}
  else if(c==4) {L=5.; t=vec3(.24,.19,.10);}
  else if(c==5) {L=7.; t=vec3(.36,.31,.24);}
  else if(c==6) {L=6.; t=vec3(.17,.15,.13);}
  else if(c==7||c==12) {L=1.; t=vec3(.07);}
  else if(c==8) {L=41.; t=vec3(.125,.121,.115);}
  else if(c==9) {L=8.; t=vec3(.16,.12,.08);}
  else if(c==10) {L=4.; t=vec3(.07,.13,.04);}
  else if(c==11) {if(nz>.5){L=4.;t=vec3(.08,.1,.04);}else{L=8.;t=vec3(.14,.11,.08);}}
  else if(c==13) {L=2.; t=vec3(.115,.112,.108);}
  else if(c==14) {L=9.; t=vec3(.08,.09,.05);}
  else {L=4.; t=vec3(.06,.1,.035);}
}
int coverAt(vec2 p){ ivec2 q=clamp(ivec2(wuv(p)*uCoverN),ivec2(0),ivec2(int(uCoverN)-1)); return int(texelFetch(tCover,q,0).r*255.+.5); }
`;

const TERRAIN_SURF = /* glsl */ `
vec2 p=vW.xz; vec2 w=wuv(p);
vec3 macroC=texture(tGround,w).rgb;
{ int c0=coverAt(p); if(c0==1||c0==8||c0==13) macroC=mix(macroC,vec3(.115,.113,.11)*clamp(lum(macroC)*5.,.7,1.3),.7); }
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
  a*=.8+.4*nz.g;
  if(L==2.||L==41.){ vec4 pn4; float pr; a=paving(p,dx,dy,p,dx,dy,camD,L==41.?1.5:2.4,pn4,pr)*(L==41.?1.:.95); n=vec4(pn4.xy,pr,1.); sSpec=.4; }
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
sEmis=sAlb*vec3(1.,.65,.35)*uNight*cityGlow*.25*smoothstep(300.,1500.,camD);
`;

const ISLAND_HEAD = /* glsl */ `
varying float vRock;
vec3 cliffTex(vec3 p, vec3 w, float sc){
  return texture(tAlb,vec3(p.zy*sc,6.)).rgb*w.x+texture(tAlb,vec3(p.xz*sc,6.)).rgb*w.y+texture(tAlb,vec3(p.xy*sc,6.)).rgb*w.z;
}
`;
// Greywacke cliffs: triplanar rock, tilted strata, vertical joints, scrub on the ledges and a wet tide line.
const ISLAND_SURF = /* glsl */ `
{
  vec3 fn=normalize(cross(dFdx(vW),dFdy(vW))); if(dot(fn,gN)<0.) fn=-fn;
  vec3 bw=pow(abs(gN),vec3(4.)); bw/=bw.x+bw.y+bw.z;
  float ml=lum(uMat[6].rgb);
  float r1=clamp(lum(cliffTex(vW,bw,.11))/ml,.4,2.), r2=clamp(lum(cliffTex(vW+7.3,bw,.027))/ml,.5,1.8);
  vec4 m1=texture(tNoise,vW.xz*.02), m2=texture(tNoise,vW.xz*.09+vW.y*.03);
  float steep=1.-mix(gN.y,fn.y,.5);
  float rk=smoothstep(.3,.55,vRock*.8+(steep-.1)*1.8+(m2.r-.5)*.9+(r2-1.)*.3);
  rk*=smoothstep(.02,.2,vRock);
  // strata dip across the island
  float sy=vW.y*.55+vW.x*.12+vW.z*.07+(m1.r-.5)*5.+(r1-1.)*.5;
  float band=h11(floor(sy)), ledge=smoothstep(0.,.25,fract(sy));
  float joint=texture(tNoise,vec2((vW.x*.8+vW.z*.6+vW.y*.5)*.06,vW.y*.03)).g;
  vec3 stone=mix(vec3(.11,.105,.098),vec3(.17,.155,.135),band*.5+m1.g*.5);
  stone*=mix(1.,r1,.8)*mix(1.,r2,.7)*(.72+.28*ledge)*(.8+.3*smoothstep(.3,.6,joint));
  // scrub clinging to flatter ground
  float scrub=smoothstep(.45,.6,m2.g*.6+m1.g*.4)*smoothstep(.5,.15,steep);
  vec3 green=mix(vec3(.05,.065,.03),vec3(.13,.115,.07),smoothstep(.4,.6,m1.r))*(.7+.6*m2.b);
  int c0=coverAt(p);
  bool built=c0==8||c0==13;
  if(!built){ sAlb=mix(sAlb,green,.7); }
  rk*=1.-scrub*.8;
  sAlb=mix(sAlb,stone,rk);
  vec2 bump=vec2(texture(tNoise,vW.zy*.21).g-.5,texture(tNoise,vW.xy*.23+.4).r-.5);
  vec3 rn=normalize(mix(gN,fn,.45)+vec3(bump.x,(ledge-.5)*.5,bump.y)*1.1);
  sN=normalize(mix(sN,rn,rk));
  sRough=mix(sRough,.9,rk); sSpec=mix(sSpec,.5,rk);
  sAO*=mix(1.,.7+.3*ledge,rk);
  float tide=1.-smoothstep(.6,2.6,vW.y+(m2.r-.5)*1.5);
  sAlb=mix(sAlb,sAlb*vec3(.35,.37,.33),tide); sRough=mix(sRough,.55,tide);
}
`;

export function coverAt(d: WorldData, x: number, z: number) {
  const i = Math.floor((x - d.m.bounds[0]) / d.coverStep), j = Math.floor((z - d.m.bounds[1]) / d.coverStep);
  if (i < 0 || j < 0 || i >= d.coverN || j >= d.coverN) return CV.WATER;
  return d.cover[j * d.coverN + i];
}
