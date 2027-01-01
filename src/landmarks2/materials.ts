import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { engineAtmos } from './atmos';

export const MAX_DMG = 24;
export const MAX_SEG = 512;

const base = () => import.meta.env.BASE_URL + 'landmarks2/';

async function bitmap(name: string, size: number): Promise<ImageBitmap | null> {
  try {
    const r = await fetch(base() + name + '.webp');
    if (!r.ok) return null;
    return await createImageBitmap(await r.blob(), { resizeWidth: size, resizeHeight: size, resizeQuality: 'high', imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch { return null; }
}

async function arrayTex(names: (string | [number, number, number])[], size: number, srgb: boolean, aniso: number) {
  const data = new Uint8Array(size * size * 4 * names.length);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const bmps = await Promise.all(names.map((n) => (typeof n === 'string' ? bitmap(n, size) : null)));
  names.forEach((n, i) => {
    const b = bmps[i];
    if (b) { g.drawImage(b, 0, 0); data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4); b.close(); return; }
    const c = typeof n === 'string' ? [128, 128, 128] : n;
    const o = i * size * size * 4;
    for (let k = 0; k < size * size; k++) { data[o + k * 4] = c[0]; data[o + k * 4 + 1] = c[1]; data[o + k * 4 + 2] = c[2]; data[o + k * 4 + 3] = 255; }
  });
  const t = new THREE.DataArrayTexture(data, size, size, names.length);
  t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}

export function loadTex(name: string, srgb = false, repeat = true) {
  const t = new THREE.TextureLoader().load(base() + name + '.webp');
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const COMMON = /* glsl */`
uniform highp sampler2D uSeg;
uniform vec4 uDmg[${MAX_DMG}];
uniform vec4 uDmgB[${MAX_DMG}];
uniform int uDmgN;
uniform float uNight;
uniform float uTime;
vec3 glowColor(float id){
  if(id<0.5) return vec3(1.0,0.56,0.24);
  if(id<1.5) return vec3(1.0,0.78,0.55);
  if(id<2.5) return vec3(0.82,0.9,1.0);
  if(id<3.5) return vec3(1.0,0.08,0.04);
  if(id<4.5) return vec3(0.1,1.0,0.4);
  return vec3(1.0,0.42,0.16);
}
`;

const SEG_V = /* glsl */`
attribute float aSeg;
vec3 rotAxis(vec3 v, vec3 k, float a){ float c=cos(a), s=sin(a); return v*c+cross(k,v)*s+k*dot(k,v)*(1.0-c); }
// returns false when the segment is gone
bool segXform(inout vec3 p, inout vec3 n){
  int i=int(aSeg+0.5);
  if(i==0) return true;
  vec4 A=texelFetch(uSeg,ivec2(i,0),0);
  if(A.w<0.5) return true;
  if(A.w>1.5) return false;
  vec4 B=texelFetch(uSeg,ivec2(i,1),0);
  vec4 C=texelFetch(uSeg,ivec2(i,2),0);
  p=A.xyz+rotAxis(p-A.xyz,B.xyz,B.w)+C.xyz;
  n=rotAxis(n,B.xyz,B.w);
  return true;
}
`;

const SURF_V_PARS = /* glsl */`
${COMMON}
${SEG_V}
attribute vec4 aCol; attribute vec4 aAux;
varying vec4 vCol; varying vec4 vAux; varying vec3 vW; varying vec3 vWN; varying vec2 vT; varying float vHole;
`;
const SURF_V_MAIN = /* glsl */`
vec3 transformed=position; vec3 bN=normal;
vW=position; vWN=normal; vT=uv; vCol=vec4(aCol.rgb*aCol.rgb,aCol.a); vAux=aAux;
vHole=aAux.x>15.5?1.0:0.0; vAux.x=mod(aAux.x,16.0);
if(!segXform(transformed,bN)) transformed=vec3(0.0,-5000.0,0.0);
else if(uDmgN>0){
  for(int i=0;i<${MAX_DMG};i++){ if(i>=uDmgN) break;
    vec3 d=position-uDmg[i].xyz; float r=uDmg[i].w; float l=length(d);
    if(l<r){ float f=1.0-l/r; float dent=uDmgB[i].w;
      float j=sin(position.x*1.7+position.z*2.3+position.y*1.1)*0.5+0.5;
      transformed-=normal*dent*f*f*(0.5+j);
      if(uDmgB[i].x>0.0) transformed.y-=dent*1.5*f*f;
    }
  }
}
`;

const SURF_F_PARS = /* glsl */`
${COMMON}
precision highp sampler2DArray;
uniform sampler2DArray tAlb; uniform sampler2DArray tNrm; uniform sampler2DArray tMsk;
uniform sampler2D tMacro; uniform sampler2D tCrack; uniform sampler2D tRust; uniform sampler2D tBurn; uniform sampler2D tWeather;
uniform float uSea;
varying vec4 vCol; varying vec4 vAux; varying vec3 vW; varying vec3 vWN; varying vec2 vT; varying float vHole;
float bh(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float line(float x,float c,float w,float aa){ return 1.0-smoothstep(w-aa,w+aa,abs(x-c)); }
float dash(float y,float per,float duty,float aa){ float f=fract(y/per)*per; float a=aa; float v=smoothstep(0.0,a,f)*(1.0-smoothstep(per*duty-a,per*duty,f)); return mix(v,duty,smoothstep(per*0.1,per*0.5,aa)); }
`;

// Road layouts (vAux.w): 0 GG two-way 3+3, 1 BB one-way 5 lanes, 2 SAS one-way 5 lanes wide, 3 narrow ramp
const SURF_F_MAP = /* glsl */`
int lay=int(vAux.x+0.5);
vec3 wn=normalize(vWN);
float camD=length(vW-cameraPosition);
vec2 wuv=abs(wn.y)>0.7? vW.xz : vec2(vW.x*0.8+vW.z*0.6, vW.y);
vec3 mac=texture2D(tMacro,wuv/173.0).rgb;
vec3 mac2=texture2D(tMacro,wuv/23.0+0.37).rgb;
vec2 tuv=vT; float tl=float(lay);
float pool=0.0;
int rl=int(vAux.w+0.5);
if(lay==9){ tl=3.0; tuv=vT/4.0; }
if(lay>=5&&lay<=7){ tl=1.0; tuv=vT/2.0; }
if(lay==8) tl=5.0;
vec3 alb=texture(tAlb,vec3(tuv,tl)).rgb;
vec3 msk=texture(tMsk,vec3(tuv,tl)).rgb;
vec3 nrmT=texture(tNrm,vec3(tuv,tl)).xyz*2.0-1.0;
vec3 col=vCol.rgb; float rough=msk.g; float metal=0.0; float ao=msk.r*vCol.a; vec3 emis=vec3(0.0);
float glow=vAux.y/127.0;
float nStr=1.0;
if(lay<=1){
  // weathered painted steel: repaint patches, sun fade, grime runs and chipped edges
  vec3 wx=texture2D(tWeather,wuv/vec2(31.0,47.0)).rgb;
  vec3 wf=texture2D(tWeather,wuv/7.3+0.21).rgb;
  vec2 cell=floor(vec2(wuv.x/9.0+floor(wuv.y/14.0)*0.37,wuv.y/14.0));
  float patchT=bh(cell)-0.5, patchH=bh(cell+17.0)-0.5;
  float vert=1.0-abs(wn.y);
  float lumC=dot(col,vec3(0.3,0.59,0.11));
  col=mix(vec3(lumC),col,0.86);
  col*=alb/0.6;
  float tone=(mac.r-0.5)*0.55+(wx.r-0.5)*0.35+patchT*0.16+(wf.r-0.5)*0.12;
  col*=1.0+tone;
  col*=vec3(1.0+patchH*0.06,1.0,1.0-patchH*0.08);
  // chalky sun-faded areas
  float fade=smoothstep(0.5,0.8,mac.b*0.6+wx.r*0.4+patchT*0.15);
  col=mix(col,mix(col,vec3(lumC*1.25),0.45)+0.01,fade*0.6);
  float runs=clamp(wx.g*1.3+wf.g*0.5,0.0,1.0)*vert;
  float streak=smoothstep(0.55,0.85,mac2.g*0.6+mac.g*0.4)*vert;
  col*=mix(vec3(1.0),vec3(0.62,0.58,0.55),clamp(runs*0.7+streak*0.35,0.0,1.0));
  float wear=clamp(msk.b*(lay==0?1.0:0.3)*(0.5+mac.b)+smoothstep(0.78,0.9,wf.b+ (wx.b-0.5)*0.5)*0.6,0.0,1.0);
  vec3 rust=texture2D(tRust,tuv*1.7).rgb;
  col=mix(col,rust*0.55,wear*0.6);
  // grime settles on upward faces
  col=mix(col,col*0.7+vec3(0.02,0.018,0.015),smoothstep(0.6,1.0,wn.y)*0.5);
  rough=clamp(rough+0.08+0.2*(wx.r-0.5)+patchT*0.12+0.12*runs+0.1*fade+0.2*wear,0.35,0.95);
  metal=rl==1?0.3:0.0;
  if(rl==1) rough*=0.9;
  nStr=lay==0?1.0:0.5;
}else if(lay==2){
  col*=alb/0.33;
  float streak=smoothstep(0.48,0.78,mac2.g*0.5+texture2D(tMacro,vec2(wuv.x/41.0,wuv.y/120.0)).g*0.5)*(1.0-abs(wn.y));
  col*=mix(0.8,1.12,mac.r)*mix(0.9,1.06,mac2.b);
  col*=mix(vec3(1.0),vec3(0.66,0.64,0.6),streak*0.45*smoothstep(0.3,0.7,mac.b));
  col*=1.0-0.35*texture2D(tWeather,wuv/vec2(27.0,40.0)).g*(1.0-abs(wn.y));
  col*=mix(0.92,1.05,msk.b);
  // tidal band and algae at the waterline
  float h=vW.y-uSea+(mac2.b-0.5)*2.5;
  float wet=1.0-smoothstep(1.0,3.2,h);
  col=mix(col,col*vec3(0.32,0.34,0.26),wet*0.85);
  rough=mix(rough,0.35,1.0-smoothstep(0.0,1.2,h));
  nStr=1.2;
}else if(lay==3||lay==9){
  vec3 a2=texture(tAlb,vec3(tuv*0.23+0.5,3.0)).rgb;
  col*=alb/0.1*mix(0.8,1.2,clamp(a2.g/0.2,0.0,1.0));
  col*=mix(0.85,1.12,mac.r);
  rough=clamp(msk.g*1.05,0.78,1.0);
  if(lay==9){
    float x=vT.x, y=vT.y;
    float aa=max(fwidth(x),0.004), ay=max(fwidth(y),0.01);
    float lw=3.15, hw=9.45, x0=-9.45, nl=6.0, sp=45.72, lx=9.0;
    if(rl==1){ lw=3.54; hw=8.85; x0=-8.85; nl=5.0; sp=36.6; lx=8.0; }
    if(rl==2){ lw=3.66; hw=12.0; x0=-9.15; nl=5.0; sp=60.0; lx=10.0; }
    if(rl==3){ lw=3.6; hw=7.2; x0=-7.2; nl=4.0; sp=45.0; lx=6.5; }
    float u=(x-x0)/lw; float li=floor(u); float lf=fract(u)-0.5;
    float inL=step(0.0,li)*step(li,nl-0.5);
    // tyre polish and oil drip
    float tq=(abs(lf)-0.26)*9.0; float tr=exp(-tq*tq)*inL;
    float oil=exp(-lf*lf*60.0)*inL*(0.5+mac2.b);
    col*=1.0+0.16*tr; col*=1.0-0.3*oil; rough-=0.08*tr+0.06*oil;
    col*=0.93+0.14*bh(vec2(li,floor(y/90.0+li*0.37)));
    // edge grime
    col*=mix(1.0,0.72,smoothstep(hw-1.2,hw,abs(x)));
    float k=floor(u+0.5); float dl=(u-k)*lw;
    float w=max(0.075,aa*0.75); float cov=0.075/w;
    float paint=0.0; float yel=0.0;
    float inner=step(0.5,k)*step(k,nl-0.5);
    if(rl==0) inner*=step(0.5,abs(k-3.0));
    paint=line(dl,0.0,w,aa)*inner*dash(y,14.6,0.25,ay)*cov;
    float e0=line(x,x0+0.2,w,aa)*cov, e1=line(x,x0+nl*lw-0.2,w,aa)*cov;
    if(rl==0) paint=max(paint,max(e0,e1)); else { paint=max(paint,e1); yel=e0; }
    float worn=clamp(0.55+ (mac2.b-0.3)*1.6 + (alb.g-0.1)*4.0,0.15,1.0);
    col=mix(col,vec3(0.62,0.62,0.6),paint*worn);
    col=mix(col,vec3(0.6,0.38,0.06),yel*worn);
    rough=mix(rough,0.7,max(paint,yel)*worn);
    // expansion joints
    float jy=abs(fract(y/ (rl==2?160.0:228.6)+0.5)-0.5)*(rl==2?160.0:228.6);
    float jt=1.0-smoothstep(0.18,0.18+ay,jy);
    col=mix(col,vec3(0.05),jt*0.8); metal=jt*0.6; rough=mix(rough,0.45,jt);
    float dy=(fract(y/sp+0.5)-0.5)*sp;
    float dx=abs(x)-lx;
    pool=exp(-(dy*dy)/(sp*sp*0.07))*(0.35+0.65*exp(-dx*dx/90.0));
    glow=pool*glow*1.6+0.06;
  }
}else if(lay==4){
  col*=alb/0.38*mix(0.85,1.1,mac2.r); rough=0.85;
}else if(lay==5){
  // wrapped main cable
  float wr=sin(vT.y*6.2832*12.0); float fw=fwidth(vT.y)*12.0;
  nrmT=vec3(0.0,wr*0.25*(1.0-smoothstep(0.2,0.6,fw)),1.0);
  col=mix(vec3(dot(col,vec3(0.3,0.59,0.11))),col,0.86)*alb/0.64*mix(0.85,1.12,mac.r); rough=0.55; nStr=1.0;
}else if(lay==6){
  nrmT=vec3(0,0,1); rough=0.3;
  emis=glowColor(vAux.z)*glow*uNight*6.0; glow=0.0;
  col*=0.5;
}else if(lay==7){
  // far-LOD stand-in: open truss / railing pattern cut out of a flat card. vT in metres.
  vec2 q=vT; float aa=max(fwidth(q.x),fwidth(q.y));
  float m;
  if(rl==0){ // railing balusters
    float f=abs(fract(q.x/0.15)-0.5)*0.15; m=1.0-smoothstep(0.022-aa,0.022+aa,f);
    m=mix(m,0.32,smoothstep(0.03,0.12,aa));
    m=max(m,step(q.y,0.12)+step(1.1,q.y));
  }else if(rl==1){ // open rail
    float g=abs(fract(q.y/0.4)-0.5)*0.4; m=mix(1.0-smoothstep(0.012-aa,0.012+aa,g),0.08,smoothstep(0.03,0.15,aa));
  }else{ // warren truss, q.y 0..1 scaled, x in panels
    vec2 c=vec2(fract(q.x),q.y);
    float vert=min(c.x,1.0-c.x); float dg=abs(c.x-(mod(floor(q.x),2.0)<0.5?c.y:1.0-c.y))*0.7;
    float ch=min(c.y,1.0-c.y);
    m=max(max(1.0-smoothstep(0.05,0.05+aa,vert),1.0-smoothstep(0.05,0.05+aa,dg)),1.0-smoothstep(0.1,0.1+aa,ch));
    m=mix(m,0.5,smoothstep(0.15,0.6,aa));
  }
  float dth=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  if(m<(aa<0.01?0.5:mix(0.5,dth,0.85))) discard;
  nrmT=vec3(0,0,1); rough=0.6; ao=vCol.a; col=mix(vec3(dot(col,vec3(0.3,0.59,0.11))),col,0.86)*mix(0.85,1.1,mac.r);
}else if(lay==8){
  col*=alb/0.25; rough=0.9;
}

// ---- damage ----
float dmg=0.0, heat=0.0, frost=0.0, holeEdge=0.0;
if(uDmgN>0){
  for(int i=0;i<${MAX_DMG};i++){ if(i>=uDmgN) break;
    vec4 D=uDmg[i]; vec3 d=vW-D.xyz; float l=length(d);
    if(l>D.w*1.3) continue;
    vec4 B=uDmgB[i];
    vec3 cr=texture2D(tCrack,wuv/ (3.0+D.w*0.8)).rgb;
    float nz=(cr.g-0.5)*1.6+(cr.b-0.5)*0.6;
    float f=1.0-smoothstep(0.25,1.0,l/D.w+nz*0.5);
    if(B.x>0.0 && vHole<0.5){
      float hl=length(d*vec3(1.0,0.6,1.0))/B.x+nz*0.45;
      if(hl<1.0 && (lay!=5)) discard;
      holeEdge=max(holeEdge,1.0-smoothstep(1.0,1.5,hl));
    }
    if(B.z>1.5&&B.z<2.5){ frost=max(frost,f); }
    else { dmg=max(dmg,f*(0.55+0.45*cr.r)+cr.r*(1.0-smoothstep(0.6,1.25,l/D.w))*0.8); heat=max(heat,B.y*f); }
  }
}
if(dmg>0.001||holeEdge>0.0){
  vec3 cr=texture2D(tCrack,wuv/5.0).rgb;
  float k=clamp(max(dmg,holeEdge),0.0,1.0);
  vec3 burn=texture2D(tBurn,wuv/4.0).rgb;
  if(lay<=1||lay==5||lay==7){
    float chip=smoothstep(0.35,0.6,k+(cr.b-0.5)*1.2);
    vec3 bare=mix(vec3(0.32,0.31,0.3),texture2D(tRust,wuv/2.0).rgb*0.8,smoothstep(0.4,0.6,cr.g));
    col=mix(col*(1.0-0.6*k),bare,chip*0.8);
    col=mix(col,burn*0.5,smoothstep(0.5,1.0,k)*0.7);
    metal=mix(metal,0.7,chip*0.6); rough=mix(rough,0.55,chip);
  }else{
    vec3 rub=texture(tAlb,vec3(wuv/2.5,5.0)).rgb;
    float core=smoothstep(0.4,0.7,k+(cr.b-0.5));
    col=mix(col,col*0.25,clamp(k*1.2,0.0,0.85));
    col=mix(col,rub*0.75,core);
    col=mix(col,burn*0.6,smoothstep(0.2,0.6,k)*(1.0-core)*0.6);
    nrmT=mix(nrmT,texture(tNrm,vec3(wuv/2.5,5.0)).xyz*2.0-1.0,core);
    rough=mix(rough,0.95,k);
  }
  nrmT.xy+=(cr.gb-0.5)*1.5*k;
  emis+=vec3(1.0,0.28,0.05)*heat*smoothstep(0.55,0.9,k+cr.r*0.5+(cr.b-0.5))*3.0;
  glow*=1.0-k;
}
if(frost>0.0){ col=mix(col,vec3(0.7,0.82,0.92),frost*0.8); rough=mix(rough,0.25,frost); metal*=1.0-frost; }
diffuseColor.rgb=col;
`;

export interface Shared {
  uSeg: { value: THREE.DataTexture };
  uDmg: { value: THREE.Vector4[] };
  uDmgB: { value: THREE.Vector4[] };
  uDmgN: { value: number };
  uNight: { value: number };
  uTime: { value: number };
  uSea: { value: number };
  uPx: { value: number };
  uGlow: { value: number };
}

export async function createMaterials(ctx: GameContext) {
  const q = ctx.quality;
  const size = q === 'low' ? 512 : 1024;
  const aniso = Math.min(q === 'low' ? 2 : 8, ctx.render?.renderer?.capabilities.getMaxAnisotropy() ?? 4);
  const [tAlb, tNrm, tMsk] = await Promise.all([
    arrayTex(['steel_d', 'paint_d', 'concrete_d', 'asphalt_d', 'walk_d', 'rubble_d'], size, true, aniso),
    arrayTex(['steel_n', 'paint_n', 'concrete_n', 'asphalt_n', 'walk_n', 'rubble_n'], size, false, aniso),
    arrayTex(['steel_m', 'paint_m', 'concrete_m', 'asphalt_m', [255, 215, 0], [230, 230, 0]], size / 2, false, aniso),
  ]);
  const segData = new Float32Array(MAX_SEG * 3 * 4);
  const segTex = new THREE.DataTexture(segData, MAX_SEG, 3, THREE.RGBAFormat, THREE.FloatType);
  segTex.needsUpdate = true;
  const U = ctx.render?.uniforms;
  const S: Shared = {
    uSeg: { value: segTex },
    uDmg: { value: Array.from({ length: MAX_DMG }, () => new THREE.Vector4()) },
    uDmgB: { value: Array.from({ length: MAX_DMG }, () => new THREE.Vector4()) },
    uDmgN: { value: 0 },
    uNight: U?.night ?? { value: 0 },
    uTime: U?.time ?? { value: 0 },
    uSea: { value: ctx.world?.seaLevel ?? 0 },
    uPx: { value: 0.001 },
    uGlow: { value: 1 },
  };
  const tex = { tAlb: { value: tAlb }, tNrm: { value: tNrm }, tMsk: { value: tMsk }, tMacro: { value: loadTex('macro') }, tCrack: { value: loadTex('crack') }, tRust: { value: loadTex('rust_d', true) }, tBurn: { value: loadTex('burn_d', true) }, tWeather: { value: loadTex('weather') } };

  const dummyN = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); dummyN.needsUpdate = true;
  const surf = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, normalMap: dummyN });
  surf.name = 'bridgeSurface';
  surf.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, S, tex);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + SURF_V_PARS)
      .replace('#include <begin_vertex>', SURF_V_MAIN)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n{ vec3 tp=position; segXform(tp,objectNormal); }');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;\n' + SURF_F_PARS)
      .replace('#include <map_fragment>', SURF_F_MAP)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(rough,0.08,1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=metal;')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('vNormalMapUv', 'tuv'))
      .replace('#include <normal_fragment_maps>', 'nrmT.xy*=nStr; normal=normalize(tbn*normalize(nrmT));')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance=emis+glowColor(vAux.z)*glow*uNight*uGlow*(col+0.02)*ao*2.2;')
      
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
{
        reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=ao*ao;
        reflectedLight.directDiffuse*=mix(1.0,ao,0.45); reflectedLight.directSpecular*=mix(1.0,ao,0.6);
      }`);
  };
  surf.customProgramCacheKey = () => 'bridgeSurface1';

  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, S);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + COMMON + SEG_V)
      .replace('#include <begin_vertex>', 'vec3 transformed=position; vec3 bN=vec3(0,1,0); if(!segXform(transformed,bN)) transformed=vec3(0.0,-5000.0,0.0);');
  };
  depth.customProgramCacheKey = () => 'bridgeDepth1';

  // Thin members: camera-facing ribbons, never thinner than ~1px, coverage carried in alpha.
  const atmos = engineAtmos(ctx.render);
  const wire = (glowId: number) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.0, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    m.name = 'bridgeWire'; m.forceSinglePass = true;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, S, atmos.uniforms, { uWireGlow: { value: glowId } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${COMMON}${SEG_V}
${atmos.glsl}
uniform float uPx; attribute vec3 aDir; attribute vec4 aPar; attribute vec4 aCol;
varying vec4 vWC; varying vec4 vWP; varying vec3 vSide; varying vec3 vFace; varying float vLen; varying vec4 vAtm;`)
        .replace('#include <beginnormal_vertex>', `
vec3 wp=position; vec3 wd=normalize(aDir); bool alive=segXform(wp,wd);
vec3 toC=cameraPosition-wp; float cd=length(toC); toC/=cd;
vec3 sd=normalize(cross(wd,toC)+vec3(1e-5));
vec3 objectNormal=normalize(toC-wd*dot(toC,wd)+vec3(0,0.15,0));
#ifdef USE_TANGENT
vec3 objectTangent=vec3(tangent.xyz);
#endif`)
        .replace('#include <begin_vertex>', `
float minR=cd*uPx*0.75; float R=max(aPar.y,minR);
float cover=aPar.y/R;
vWP=vec4(aPar.x,cover,aPar.z,aPar.y/(cd*uPx));
vWC=vec4(aCol.rgb*aCol.rgb,aCol.a); vSide=mat3(viewMatrix)*sd;
vFace=mat3(viewMatrix)*objectNormal; vLen=aPar.w*length(aDir); vAtm=bridgeAtmos(wp);
vec3 transformed=wp+sd*aPar.x*R;
if(!alive) transformed=vec3(0.0,-5000.0,0.0);
for(int i=0;i<${MAX_DMG};i++){ if(i>=uDmgN) break;
  if(uDmgB[i].x>0.0 && length(aDir)>0.0){ float sl=length(aDir); vec3 dn=aDir/sl; if(abs(dn.y)<0.8) continue; vec3 d=uDmg[i].xyz-(position-aDir*aPar.w);
    float al=clamp(dot(d,dn),-6.0,sl); if(length(d-dn*al)<uDmgB[i].x*1.4) vWP.y=-1.0; }
}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${COMMON} uniform float uWireGlow; uniform float uGlow;
varying vec4 vWC; varying vec4 vWP; varying vec3 vSide; varying vec3 vFace; varying float vLen; varying vec4 vAtm;`)
        .replace('#include <map_fragment>', `
if(vWP.y<0.0) discard;
float sx=vWP.x; float a=vWP.y; float cx=sx;
if(vWP.z>1.5){
  float n=vWP.z; float f=(sx*0.5+0.5)*n; float c=fract(f)*2.0-1.0;
  float near=smoothstep(1.5,3.5,vWP.w);
  float rw=n>3.0?0.36:0.4; float rope=1.0-smoothstep(rw-0.12,rw+0.08,abs(c));
  a=mix(min(1.0,a*rw*1.3),rope,near); cx=mix(sx*0.6,c/rw*0.8,near);
}else { a=min(1.0,a*1.25); cx=sx*0.7; }
float lay=vLen*9.0+cx*0.8; float tw=sin(lay*6.2832)*(1.0-smoothstep(0.15,0.5,fwidth(lay)));
vec3 wc=mix(vec3(dot(vWC.rgb,vec3(0.3,0.59,0.11))),vWC.rgb,0.86);
diffuseColor=vec4(wc*(0.85+0.2*tw)*(1.0-0.35*cx*cx),a);`)
        .replace('#include <normal_fragment_maps>', 'normal=normalize(normalize(vFace)+vSide*clamp(cx,-1.0,1.0)*0.9);')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance=glowColor(uWireGlow)*vWC.a*uNight*uGlow*(vWC.rgb*1.5+0.08);')
        .replace('#include <opaque_fragment>', 'outgoingLight=outgoingLight*vAtm.a+vAtm.rgb;\n#include <opaque_fragment>');
    };
    m.customProgramCacheKey = () => 'bridgeWire1';
    return m;
  };

  return { S, surf, depth, wire, atmos, segData, segTex, dispose() { surf.dispose(); depth.dispose(); segTex.dispose(); dummyN.dispose(); for (const t of Object.values(tex)) t.value.dispose(); } };
}
export type Materials = Awaited<ReturnType<typeof createMaterials>>;
