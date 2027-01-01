import * as THREE from 'three';
import { WorldData, RF, RK, CurbTile } from './data';

import { Geo, MODE } from './mesh';
import { Gfx, patch, U } from './gfx';
import { CRATER_GLSL, PAVING_GLSL } from './terrain';
import { M } from './styles';

const WALK_H = 0.16;
const LIFT = 0.04; // clearance that keeps draped surfaces above the terrain

export function roadMaterial(g: Gfx, craters: U, craterN: U) {
  return patch(g, {
    key: 'road', uniforms: { uCraters: craters, uCraterN: craterN },
    params: { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 },
    vHead: `attribute vec4 aA; attribute vec4 aB; attribute vec4 aC; attribute vec4 aD; varying vec4 vA; varying vec4 vC; flat varying vec4 vB;`,
    vMain: `vA=aA; vB=aB; vC=aC;`,
    fHead: `uniform sampler2DArray tAlb, tNrm; uniform vec4 uMat[44]; uniform sampler2D tDecal, tGrime;
      varying vec4 vA; varying vec4 vC; flat varying vec4 vB; ${CRATER_GLSL}
      ${PAVING_GLSL}
      vec2 gdx,gdy; vec3 gAlb; vec4 gNm;
      void samp(float L, vec2 uv, float k){ float s=uMat[int(L)].w*k; gAlb=textureGrad(tAlb,vec3(uv*s,L),gdx*s,gdy*s).rgb; gNm=textureGrad(tNrm,vec3(uv*s,L),gdx*s,gdy*s); }
      // paint keeps >=1.5px width, fading coverage instead of aliasing
      float line(float x, float c, float w, float fw){ float ww=max(w,fw*.75); return (1.-smoothstep(ww-fw*.5,ww+fw*.5,abs(x-c)))*(w/ww); }
      float dashI(float t, float d){ return floor(t)*d+min(fract(t),d); }
      float dash(float y, float per, float duty, float fw){ float t=y/per, f=max(fw/per,1e-3); return (dashI(t+f*.5,duty)-dashI(t-f*.5,duty))/f; }`,
    surf: `
    // vA: x across (m from centre), y along (m), z half width, w length
    int kind=int(vB.x+.5); int fl=int(vB.y+.5); int lanes=int(vB.z+.5); int jn=int(vB.w+.5);
    float x=vA.x, y=vA.y, hw=vA.z, len=vA.w;
    float age=vC.r, rseed=vC.g*97.;
    vec2 uv=vec2(x,y); gdx=dFdx(uv); gdy=dFdy(uv); vec2 wdx=dFdx(vW.xz), wdy=dFdy(vW.xz);
    float fw=max(fwidth(x),.005);
    vec4 nz=texture(tNoise,vW.xz*.02), nz2=texture(tNoise,vW.xz*.21), nz3=texture(tNoise,vW.xz*.9);
    float wear=texture(tGrime,vW.xz*.35).b*.4+nz2.b*.6; float fwy=max(fwidth(y),.005);
    float fine=1.-smoothstep(25.,90.,camD);
    vec3 paint=vec3(0.); float pm=0.;
    if(kind==20||kind==23){ // sidewalk
      sAlb=paving(uv,gdx,gdy,vW.xz,wdx,wdy,camD,1.5,gNm,sRough);
      if(kind==20){ float ed=min(abs(x),hw-abs(x))+(nz2.g-.5)*.5; sAlb*=mix(.72,1.,smoothstep(0.,.9,ed)); }
      sSpec=.4;
    } else if(kind==21){ // curb
      samp(2.,uv,1.); float wn=clamp(lum(textureGrad(tAlb,vec3(uv*.3,39.),gdx*.3,gdy*.3).rgb)/lum(uMat[39].rgb),.5,1.6);
      sAlb=vec3(.135,.133,.13)*clamp(lum(gAlb)/uMat[2].g,.7,1.3)*mix(1.,wn,.5)*(.85+.25*nz2.g)*(.9+.2*h21(vec2(floor(x/3.),1.)));
      if((fl&1)!=0) sAlb=mix(sAlb,vec3(.2,.05,.04),.7*smoothstep(.2,.6,wear+.3));
      if(jn==1) sAlb*=.6*(.75+.4*nz2.g);
      if(jn==2) sAlb*=mix(.45,1.,smoothstep(.3,2.6,y+(nz2.g-.5))); // tide line on the seawall
      sRough=.92; sSpec=.4;
    } else if(kind==8){ // crosswalk
      samp(0.,vW.xz,1.); sAlb=vec3(.08)*clamp(lum(gAlb)/uMat[0].g,.6,1.5);
      pm=dash(y,1.2,.5,fwy)*step(abs(x),hw-.2); paint=vec3(.28);
      if(pm<.5) discard; pm*=smoothstep(.25,.55,wear+.12); sAlb=mix(sAlb,paint,pm); sRough=.7;
    } else if(kind==4||kind==5){ // rails
      float r=abs(abs(x)-.72);
      if((fl&16)!=0){ samp(21.,uv,1.); sAlb=gAlb*.8; float tie=step(.6,fract(y/.6))*step(abs(x),1.3); sAlb=mix(sAlb,vec3(.09,.07,.05),tie); }
      else { if(r>.09&&!(kind==4&&abs(x)<.06)&&!(kind==4&&abs(x)<1.1)) discard; samp(3.,uv,1.); sAlb=vec3(.11,.106,.1)*(.85+.3*nz2.g); }
      if(r<.035){ sAlb=vec3(.3); sMetal=.8; gNm.b=.45; }
      else if(r<.07||(kind==4&&abs(x)<.025)) sAlb=vec3(.03);
      sRough=max(gNm.b,sMetal>0.?.4:.85);
    } else if(kind==3||kind==7){
      if((fl&16)!=0){ samp(8.,uv,1.); sAlb=vec3(.15,.125,.095)*clamp(lum(gAlb)/lum(uMat[8].rgb),.6,1.5); if(abs(x)>hw-.4*nz2.g-.1) discard; }
      else if((fl&4)!=0){ samp(26.,uv,1.); sAlb=gAlb*1.5*(.8+.35*nz.r); }
      else { sAlb=paving(uv,gdx,gdy,vW.xz,wdx,wdy,camD,1.5,gNm,sRough); sSpec=.4; }
      if(kind==7) sAlb*=.6+.4*smoothstep(0.,.3,fract(y/.35));
      sRough=.9;
    } else {
      bool brick=(fl&4)!=0, fill=kind>=22;
      vec2 wuv2=vW.xz;
      if(brick){ samp(26.,uv,.8); sAlb=gAlb*vec3(2.4,1.5,1.2); }
      else {
        // world-space asphalt so ribbons and fill meet without seams
        vec2 sdx=gdx, sdy=gdy; gdx=wdx; gdy=wdy;
        samp(0.,wuv2,1.);
        float tone=mix(.07,.095,age);
        vec3 a=vec3(tone,tone,tone*1.03)*clamp(lum(gAlb)/uMat[0].g,.6,1.5); vec4 n0=gNm;
        samp(1.,wuv2*.8+3.1,1.);
        float wm=smoothstep(.6-.2*age,.75-.2*age,nz.g*.6+nz2.r*.4)*smoothstep(.3,.8,age);
        sAlb=mix(a,vec3(tone*1.08,tone*1.06,tone)*clamp(lum(gAlb)/uMat[1].g,.6,1.4),wm*.6); gNm=mix(n0,gNm,wm*.6);
        gdx=sdx; gdy=sdy;
        sAlb*=.9+.2*nz.r;
        sAlb*=1.-.18*smoothstep(.5,.85,texture(tGrime,wuv2*.05).g);
        // utility trenches and patches with tar seams
        for(int L=0;L<2;L++){ if(fill) break;
          vec2 ps=L==0?vec2(3.2,11.):vec2(7.,5.); vec2 pu=uv+float(L)*17.3+rseed;
          vec2 pc=floor(pu/ps); float pr=h21(pc);
          if(pr>1.-(.04+.14*age)){ vec2 q=fract(pu/ps)*ps; vec2 lo=vec2(.15)+h22(pc)*.8, hi=ps-.15-h22(pc+5.)*ps*.45;
            vec2 dd=min(q-lo,hi-q); float e2=min(dd.x,dd.y)+(nz2.b-.5)*.06;
            float inP=smoothstep(-fw,fw,e2);
            sAlb*=mix(1.,h21(pc+2.)>.4?.84:1.1,inP);
            sAlb*=1.-.3*(1.-smoothstep(.015,.04+fw,abs(e2)))*fine; }
        }
        // sealed cracks
        float cr=abs(texture(tNoise,wuv2*vec2(.07,.09)).r-.5);
        float cr2=abs(texture(tNoise,wuv2*vec2(.13,.06)+.4).g-.5);
        float cm=smoothstep(.62-.12*age,.7-.12*age,texture(tNoise,wuv2*.031+.7).r);
        float crack=max(1.-smoothstep(.0015,.004+fw*.02,cr),1.-smoothstep(.001,.003+fw*.02,cr2))*cm;
        sAlb*=1.-.4*crack*fine;
        // damage decals
        vec2 dc0=floor(wuv2/9.); float dr=h21(dc0+3.3);
        if(dr<age*.3&&camD<90.){ vec2 q=(fract(wuv2/9.)*9.-1.-h22(dc0)*4.)/3.;
          if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.){ vec4 dc=textureLod(tDecal,vec2(q.x*.5,.5+q.y*.5),log2(max(fw*170.,1.))); sAlb=mix(sAlb,vec3(tone)*clamp(lum(dc.rgb)*9.,.4,1.8),dc.a*.8); } }
      }
      // unresolved slope variance widens roughness with distance
      sRough=clamp(.8+gNm.b*.12+smoothstep(20.,300.,camD)*.07,.7,1.); sSpec=.5;
      float e=hw-abs(x);
      if(kind<=2&&!brick){
        bool one=(fl&2)!=0; int nl=max(lanes,1);
        float park=kind==0?1.:(one?1.6:2.3); if(hw<4.5) park=.3;
        park=max(.3,min(park,hw-float(nl)*1.45));
        float span=2.*hw-2.*park; float lw=span/float(nl);
        float lx=(x+hw-park)/lw; int li=int(floor(lx));
        float inLane=step(0.,lx)*step(lx,float(nl));
        float f=fract(lx);
        float ends=1.;
        if((jn&1)!=0) ends*=smoothstep(9.,10.,y); if((jn&2)!=0) ends*=smoothstep(9.,10.,len-y);
        // tyre polish and oil drip
        float tr=exp(-pow((abs(f-.5)-.24)*8.,2.))*inLane;
        sAlb*=1.+.1*tr; sRough-=.1*tr;
        float oil=exp(-pow((f-.5+(nz2.r-.5)*.1)*8.,2.))*inLane;
        float stopd=(jn&2)!=0?smoothstep(len-45.,len-12.,y):0.;
        sAlb*=1.-oil*(.12+.15*stopd)*(.4+nz2.g);
        if(stopd>0.&&(one||x>0.)){ // braking marks before the stop line
          float sk=stopd*step(y,len-10.)*step(.5,h21(vec2(float(li),rseed)));
          sAlb*=1.-.2*sk*exp(-pow((abs(f-.5)-.24)*14.,2.)); }
        if(kind<=1||(kind==2&&hw>5.)){
          for(int k=1;k<8;k++){ if(k>=nl) break; float c=-hw+park+lw*float(k);
            if(!one&&k==nl/2){ float m=max(line(x,c-.12,.06,fw),line(x,c+.12,.06,fw)); if(m>pm){pm=m;paint=vec3(.4,.28,.08);} }
            else { float m=line(x,c,.06,fw)*dash(y,12.,.3,fwy); if(m>pm){pm=m;paint=vec3(.32);} } }
          if(kind==0){ float m=line(abs(x),hw-.8,.08,fw); if(m>pm){pm=m;paint=x<0.?vec3(.4,.28,.08):vec3(.4);} }
          else if(park>1.5&&kind==1){ float m=line(abs(x),hw-park,.05,fw); if(m>pm){pm=m*.8;paint=vec3(.3);} }
          if((jn&2)!=0&&(one||x>0.)){ float m=line(y,len-9.,.2,fwy)*inLane; if(m>pm){pm=m;paint=vec3(.32);} }
          if((jn&1)!=0&&!one&&x<0.){ float m=line(y,9.,.2,fwy)*inLane; if(m>pm){pm=m;paint=vec3(.32);} }
        }
        if(kind!=0) pm*=max(ends,max(step(abs(y-(len-9.)),.3),step(abs(y-9.),.3)));
        if((fl&32)!=0&&li==nl-1&&inLane>.5){ sAlb=mix(sAlb,vec3(.17,.075,.065)*(.6+lum(sAlb)*5.),.7*ends*smoothstep(.2,.5,wear+.2)); }
        else if((fl&128)!=0&&kind<=2){ float bx=hw-park-.8; float b=step(abs(x-bx),.75)*ends; if(hw>5.){ sAlb=mix(sAlb,vec3(.08,.14,.1)*(.6+lum(sAlb)*5.),.6*b); float m=max(line(x,bx-.8,.06,fw),line(x,bx+.8,.06,fw))*ends; if(m>pm){pm=m;paint=vec3(.32);} } }
        // gutter grime and parked-car drips
        if(kind>0){
          if(vC.b<.5){ float gt=1.-smoothstep(.45,.5,e); sAlb=mix(sAlb,vec3(.115,.112,.106)*(.7+.5*nz2.g),gt*.8); }
          sAlb*=mix(.78,1.,smoothstep(.2,1.6,e+(nz2.g-.5)));
          if(park>1.5){ vec2 q=vec2(e-1.2,mod(y,6.5)-3.2); sAlb*=1.-.3*exp(-dot(q*vec2(1.6,.8),q*vec2(1.6,.8)))*step(.4,h21(vec2(floor(y/6.5),sign(x)+rseed)))*nz2.g*1.5; }
        }
        // manholes
        float mh=floor(y/38.); vec2 mc=vec2((h11(mh+rseed)-.5)*hw*1.2,mh*38.+18.);
        vec2 md=(uv-mc)/.9+.5;
        if(md.x>0.&&md.x<1.&&md.y>0.&&md.y<1.&&camD<80.){ vec4 dc=textureLod(tDecal,md*.5+vec2(step(.5,h11(mh*3.+rseed))*.5,0.),1.); sAlb=mix(sAlb,dc.rgb*.7,dc.a); sMetal=dc.a*.4; pm*=1.-dc.a; }
        pm*=1.-.45*tr;
      }
      pm*=smoothstep(.3,.6,wear+.3-age*.2)*.9;
      sAlb=mix(sAlb,paint,pm); sRough=mix(sRough,.7,pm);
    }
    vec3 pn=unpackN(gNm,.8*(1.-smoothstep(30.,120.,camD)));
    sN=normalize(gN+vec3(pn.x,0.,pn.y)*.7);
    float rv=mix(texture(tVis,wuv(vW.xz)).r,1.,uExt); sAO=mix(.65,1.,rv)*vC.a; sEmis+=sAlb*vec3(.4,.34,.28)*uSunCol*(1.-rv)*.3*(1.-uNight);
    if((fl&1)==0||kind>=20) craters(vW.xz,true,sAlb,sRough);
    // pools of street light at night
    if(uNight>.01&&kind!=3&&kind<23){ float ly=mod(y,32.)-16.; float lx2=abs(x)-(kind>=20?-1.:hw); float pool=exp(-(ly*ly+lx2*lx2*.6)/60.);
      sEmis+=sAlb*vec3(1.,.7,.42)*pool*uNight*.7+sAlb*vec3(.03,.028,.025)*uNight; }
    `,
  });
}

interface Pt { x: number; z: number; y: number; nx: number; nz: number; s: number }

export function roadPoints(d: WorldData, i: number, step: number): Pt[] {
  const r = d.r, o = r.vstart[i], n = r.n[i], br = (r.f[i] & RF.BRIDGE) !== 0;
  const out: Pt[] = [];
  let s = 0;
  for (let k = 0; k < n - 1; k++) {
    const ax = r.v[(o + k) * 2], az = r.v[(o + k) * 2 + 1], bx = r.v[(o + k + 1) * 2], bz = r.v[(o + k + 1) * 2 + 1];
    const L = Math.hypot(bx - ax, bz - az); if (L < 1e-3) continue;
    const m = Math.max(1, Math.ceil(L / step));
    for (let q = 0; q < m + (k === n - 2 ? 1 : 0); q++) {
      const t = q / m, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      out.push({ x, z, y: br ? r.y[o + k] + (r.y[o + k + 1] - r.y[o + k]) * t : 0, nx: -(bz - az) / L, nz: (bx - ax) / L, s: s + L * t });
    }
    s += L;
  }
  for (let k = 1; k < out.length - 1; k++) {
    const a = out[k - 1], b = out[k + 1]; const tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1;
    out[k].nx = -tz / l; out[k].nz = tx / l;
  }
  return out;
}

export type GroundFn = (x: number, z: number) => number;

function ribbon(g: Geo, P: Pt[], o0: number, o1: number, lift: number, H: GroundFn | null, cols: number, uOff = 0, s0 = -1, s1 = 1e9) {
  let prev = -1;
  for (const p of P) {
    if (p.s < s0 || p.s > s1) continue;
    const i0 = g.n;
    for (let c = 0; c <= cols; c++) {
      const off = o0 + ((o1 - o0) * c) / cols, x = p.x + p.nx * off, z = p.z + p.nz * off;
      g.v(x, (H ? H(x, z) : p.y) + lift, z, off - uOff, p.s);
    }
    if (prev >= 0) for (let c = 0; c < cols; c++) { g.tri(prev + c, prev + c + 1, i0 + c + 1); g.tri(prev + c, i0 + c + 1, i0 + c); }
    prev = i0;
  }
}

function disc(g: Geo, x: number, z: number, r: number, lift: number, H: GroundFn) {
  const c = g.v(x, H(x, z) + lift, z, 0, 0);
  const seg = 12;
  for (let k = 0; k <= seg; k++) {
    const a = (k / seg) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    g.v(px, H(px, pz) + lift, pz, px - x, pz - z);
    if (k < seg) g.tri(c, c + 2 + k, c + 1 + k);
  }
}

const setRoad = (g: Geo, kind: number, fl: number, lanes: number, jn: number, hw: number, len: number, wear = 128, seed = 0, curbed = 0) => {
  g.cr = wear; g.cg = seed; g.cb = curbed ? 255 : 0;
  g.mode = kind; g.layer = fl; g.seed = lanes; g.aux = jn; g.w = hw; g.top = len; g.N(0, 1, 0); g.ao = 255;
};

/** Surveyed curbs: asphalt between blocks, raised sidewalks, curb faces and seawalls. */
function emitCurbs(g: Geo, c: CurbTile, H: GroundFn, detail: boolean) {
  const V = c.v, n = V.length / 2, s0 = g.n;
  const lift = (walk: boolean) => LIFT + (walk ? WALK_H : 0.02);
  for (let k = 0; k < n; k++) {
    const x = V[k * 2], z = V[k * 2 + 1], kk = c.k[k], walk = (kk & 3) === 1;
    if (walk) {
      setRoad(g, 23, 0, 0, 0, 0, 0);
      const th = ((kk >> 2) / 63) * (Math.PI / 2), co = Math.cos(th), si = Math.sin(th);
      g.v(x, H(x, z) + lift(true), z, x * co + z * si, -x * si + z * co);
    } else { setRoad(g, 24, 0, 0, 0, 0, 0, 110); g.v(x, H(x, z) + lift(false), z, x, z); }
  }
  // Split edges that stray from the terrain. The test depends only on the edge, so neighbours agree.
  const mids = new Map<number, number>(), tol = detail ? 0.04 : 0.12;
  const mid = (a: number, b: number) => {
    const key = a < b ? (a - s0) * 1e6 + (b - s0) : (b - s0) * 1e6 + (a - s0);
    let m = mids.get(key);
    if (m !== undefined) return m;
    const P = g.pos, ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2];
    const l = Math.hypot(bx - ax, bz - az), walk = g.b[a * 4] === 23, up = lift(walk);
    m = -1;
    if (l > 3) {
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, my = H(mx, mz) + up;
      let err = Math.abs(my - (ay + by) / 2);
      if (err < tol && l > 8) for (let f = 0.25; f < 1; f += 0.5) err = Math.max(err, Math.abs(H(ax + (bx - ax) * f, az + (bz - az) * f) + up - (ay + (by - ay) * f)));
      if (err > tol) {
        if (walk) setRoad(g, 23, 0, 0, 0, 0, 0); else setRoad(g, 24, 0, 0, 0, 0, 0, 110);
        const A = g.a;
        m = g.v(mx, my, mz, (A[a * 4] + A[b * 4]) / 2, (A[a * 4 + 1] + A[b * 4 + 1]) / 2);
      }
    }
    mids.set(key, m);
    return m;
  };
  const tri = (a: number, b: number, d: number, depth: number): void => {
    if (depth > 0) {
      const ab = mid(a, b), bd = mid(b, d), da = mid(d, a), k = depth - 1;
      const cnt = (ab >= 0 ? 1 : 0) + (bd >= 0 ? 1 : 0) + (da >= 0 ? 1 : 0);
      if (cnt === 3) { tri(a, ab, da, k); tri(ab, b, bd, k); tri(da, bd, d, k); tri(ab, bd, da, k); return; }
      if (cnt === 1) {
        const [p, q, r, m] = ab >= 0 ? [a, b, d, ab] : bd >= 0 ? [b, d, a, bd] : [d, a, b, da];
        tri(p, m, r, k); tri(m, q, r, k); return;
      }
      if (cnt === 2) {
        const [p, q, r, pq, qr] = da < 0 ? [a, b, d, ab, bd] : ab < 0 ? [b, d, a, bd, da] : [d, a, b, da, ab];
        tri(pq, q, qr, k); tri(p, pq, qr, k); tri(p, qr, r, k); return;
      }
    }
    g.tri(a, b, d);
  };
  for (let t = 0; t < c.i.length; t += 3) {
    const a = c.i[t], b = c.i[t + 1], d = c.i[t + 2];
    const cr = (V[b * 2] - V[a * 2]) * (V[d * 2 + 1] - V[a * 2 + 1]) - (V[b * 2 + 1] - V[a * 2 + 1]) * (V[d * 2] - V[a * 2]);
    const depth = detail ? 3 : 1;
    if (cr < 0) tri(s0 + a, s0 + b, s0 + d, depth); else tri(s0 + a, s0 + d, s0 + b, depth);
  }
  const top = lift(true);
  c.lines.forEach((L, li) => {
    const wall = c.walls[li] === 1;
    if (!detail && !wall) return;
    let s = 0;
    for (let k = 0; k + 3 < L.length; k += 2) {
      const ax = L[k], az = L[k + 1], bx = L[k + 2], bz = L[k + 3], l = Math.hypot(bx - ax, bz - az);
      if (l < 1e-3) continue;
      const nx = (bz - az) / l, nz = -(bx - ax) / l;
      const ins = wall ? 1 : 0, ay = H(ax - nx * ins, az - nz * ins), by = H(bx - nx * ins, bz - nz * ins);
      const red = !wall && l < 4 && (Math.floor(ax / 40 + az / 40) & 1) === 0 ? 1 : 0;
      setRoad(g, 21, red, 0, wall ? 2 : 0, 0, 0); g.N(nx, 0, nz);
      if (wall) {
        const v = g.v(bx, -3, bz, s + l, -3, 120); g.v(ax, -3, az, s, -3, 120); g.v(ax, ay + top, az, s, ay + top); g.v(bx, by + top, bz, s + l, by + top);
        g.quad(v);
      } else {
        const v = g.v(bx, by - 0.15, bz, s + l, 0, 150); g.v(ax, ay - 0.15, az, s, 0, 150); g.v(ax, ay + top, az, s, 0.3); g.v(bx, by + top, bz, s + l, 0.3);
        g.quad(v);
      }
      // curb top and gutter
      const strip = (o0: number, o1: number, h: number, ao0: number, ao1: number) => {
        g.N(0, 1, 0);
        const q = g.v(ax + nx * o0, ay + h, az + nz * o0, s, o0, ao0); g.v(ax + nx * o1, ay + h, az + nz * o1, s, o1, ao1);
        g.v(bx + nx * o1, by + h, bz + nz * o1, s + l, o1, ao1); g.v(bx + nx * o0, by + h, bz + nz * o0, s + l, o0, ao0);
        g.tri(q, q + 2, q + 1); g.tri(q, q + 3, q + 2);
      };
      if (detail) {
        g.aux = 0;
        strip(wall ? -0.5 : -0.2, 0, top + 0.012, 255, 255);
        if (!wall) { setRoad(g, 21, 0, 0, 1, 0, 0); strip(0, 0.45, LIFT + 0.085, 140, 220); }
      }
      s += l;
    }
  });
}

/** Whether a road surface of this kind is solid underfoot. Crosswalk paint and street rails are mostly cut away. */
export const solidRoad = (kind: number, f: number) => kind !== RK.CROSSING && ((kind !== RK.CABLE && kind !== RK.RAIL) || (f & RF.DIRT) !== 0);

/** Surface roads for one tile, or only the `part` of it given. */
export function emitRoads(g: Geo, d: WorldData, tile: number, H: GroundFn, detail: boolean, blocked: (x: number, z: number) => boolean, part?: { curbs?: CurbTile; roads: number[] }) {
  const r = d.r;
  const ct = d.curbs.get(tile);
  const curbs = part ? part.curbs : ct;
  if (curbs) emitCurbs(g, curbs, H, detail);
  const count = part ? part.roads.length : r.tstart[tile + 1] - r.tstart[tile];
  for (let n = 0; n < count; n++) {
    const i = part ? part.roads[n] : r.tstart[tile] + n;
    const f = r.f[i], curbed = r.curb[i], wear = r.wear[i], seed = (i * 37) & 255;
    let kind = r.kind[i];
    if (f & RF.BRIDGE) continue;
    if (ct && kind === RK.PATH && !(f & (RF.DIRT | RF.BRICK)) && (r.w[i] < 3 || curbed)) continue;
    if (!detail && (kind === RK.CROSSING || kind === RK.STEPS || kind === RK.PATH || kind === RK.CABLE)) continue;
    let hw = r.w[i] / 2;
    const lanes = r.lanes[i] & 15, jn = r.lanes[i] >> 4;
    const P = roadPoints(d, i, detail ? 4 : 12);
    if (P.length < 2) continue;
    // Alcatraz's service roads are narrow concrete lanes
    const D = d.terrain.detail;
    if (D && kind === RK.SERVICE && P[0].x > D.x0 && P[0].x < D.x1 && P[0].z > D.z0 && P[0].z < D.z1) { kind = RK.PATH; hw = Math.min(hw, 1.8); }
    const len = P[P.length - 1].s;
    const lift = LIFT + (curbed && (kind === RK.CABLE || kind === RK.RAIL) ? WALK_H + 0.03 : kind === RK.CROSSING ? 0.1 : kind === RK.CABLE || kind === RK.RAIL ? 0.09 : kind <= 1 ? 0.07 : kind === 2 ? 0.06 : ct && kind === 3 ? WALK_H + 0.03 : 0.05);
    setRoad(g, kind, f, lanes, jn, hw, len, wear, seed, curbed);
    ribbon(g, P, -hw, hw, lift, H, detail ? Math.max(1, Math.ceil(hw / 2)) : 1);
    if ((kind <= 2 || kind === 6) && !curbed) {
      setRoad(g, 22, f, 1, 3, hw, 0, wear, seed);
      if (jn & 1) disc(g, P[0].x, P[0].z, hw, lift - 0.01, H);
      if (jn & 2) disc(g, P[P.length - 1].x, P[P.length - 1].z, hw, lift - 0.01, H);
    }
    if (detail && f & RF.WALK && len > 16 && !curbed) {
      const sw = kind === 1 ? 3.6 : 3.0, cut0 = jn & 1 ? 8 : 0, cut1 = len - (jn & 2 ? 8 : 0);
      for (const sd of [-1, 1]) {
        // split into runs that stay clear of buildings and other roads
        let run: Pt[] = [];
        const flush = () => {
          if (run.length > 1) {
            const a = sd * hw, b = sd * (hw + sw);
            setRoad(g, 20, 0, 0, 0, sw, len);
            if (sd > 0) ribbon(g, run, a, b, LIFT + WALK_H, H, 1, a); else ribbon(g, run, b, a, LIFT + WALK_H, H, 1, a);
            setRoad(g, 21, kind === 1 && (i & 3) === 0 ? 1 : 0, 0, 0, 0, len);
            for (let k = 0; k < run.length - 1; k++) {
              const p = run[k], q = run[k + 1];
              const px = p.x + p.nx * a, pz = p.z + p.nz * a, qx = q.x + q.nx * a, qz = q.z + q.nz * a;
              const py = H(px, pz), qy = H(qx, qz);
              g.N(-p.nx * sd, 0, -p.nz * sd);
              const v = g.v(px, py - 0.1, pz, p.s, 0, 150); g.v(qx, qy - 0.1, qz, q.s, 0, 150); g.v(qx, qy + LIFT + WALK_H, qz, q.s, 0.26); g.v(px, py + LIFT + WALK_H, pz, p.s, 0.26);
              if (sd > 0) { g.tri(v, v + 2, v + 1); g.tri(v, v + 3, v + 2); } else g.quad(v);
            }
          }
          run = [];
        };
        for (const p of P) {
          if (p.s < cut0 || p.s > cut1) continue;
          const m = sd * (hw + 1.2);
          if (blocked(p.x + p.nx * m, p.z + p.nz * m)) flush(); else run.push(p);
        }
        flush();
      }
    }
  }
}

/** Elevated road decks with parapets and piers, in the city material. */
export function emitBridge(g: Geo, road: Geo, d: WorldData, i: number) {
  const r = d.r, kind = r.kind[i], hw = r.w[i] / 2 + 0.4;
  const P = roadPoints(d, i, 10);
  if (P.length < 2) return;
  const len = P[P.length - 1].s;
  setRoad(road, kind, r.f[i], r.lanes[i] & 15, 0, hw - 0.4, len);
  ribbon(road, P, -hw + 0.4, hw - 0.4, 0.05, null, 1);
  const th = kind === 0 ? 1.6 : kind <= 2 ? 1.0 : 0.5, wall = kind <= 2 ? 0.9 : 1.1;
  g.seed = i & 255; g.w = g.top = 0; g.grid(0, 0, 0, 0);
  const at = (p: Pt, o: number, y: number) => [p.x + p.nx * o, p.y + y, p.z + p.nz * o];
  let acc = 15;
  for (let k = 0; k < P.length - 1; k++) {
    const p = P[k], q = P[k + 1];
    g.set(MODE.MAT, M.concrete, 0x8f8b84);
    g.face([...at(p, -hw, -th), ...at(q, -hw, -th), ...at(q, hw, -th), ...at(p, hw, -th)], 120);
    g.face([...at(p, -hw, 0), ...at(p, hw, 0), ...at(q, hw, 0), ...at(q, -hw, 0)]);
    for (const s of [-1, 1]) {
      const o = s * hw, n = s * (hw - 0.35);
      const A = s > 0 ? p : q, B = s > 0 ? q : p;
      g.face([...at(A, o, -th), ...at(B, o, -th), ...at(B, o, wall), ...at(A, o, wall)]);
      g.face([...at(B, n, 0), ...at(A, n, 0), ...at(A, n, wall), ...at(B, n, wall)], 200);
      g.face([...at(A, o, wall), ...at(B, o, wall), ...at(B, n, wall), ...at(A, n, wall)]);
    }
    acc += q.s - p.s;
    if (acc > (kind === 0 ? 32 : 24)) {
      acc = 0;
      const gy = d.terrain.height(p.x, p.z);
      if (p.y - gy > 3) {
        const tx = p.nz, tz = -p.nx;
        if (kind === 0) {
          g.box(p.x, p.z, p.nx, p.nz, hw * 0.8, 1, p.y - th - 1.5, p.y - th, 0);
          const nc = hw > 7 ? 2 : 1;
          for (let c = 0; c < nc; c++) { const o = nc === 1 ? 0 : (c ? 1 : -1) * hw * 0.5; g.cyl(p.x + p.nx * o, p.z + p.nz * o, 1.1, 1.1, gy - 2, p.y - th - 1.5, 10, false); }
        } else g.box(p.x, p.z, tx, tz, 0.5, hw * 0.6, gy - 2, p.y - th);
      }
    }
  }
}

export function emitDecks(g: Geo, d: WorldData) {
  for (const k of d.decks) {
    if (k.k >= 2) continue; // lakes and collision-only quay edges
    const wood = k.k === 1;
    g.seed = (k.v.length * 7) & 255; g.w = g.top = 0; g.grid(0, 0, 0, 0); g.ao = 255;
    g.set(wood ? MODE.RAW : MODE.MAT, wood ? M.planks : M.concrete, wood ? 0xc0b8b0 : 0x5e5c58); g.N(0, 1, 0);
    const s = g.n, n = k.v.length / 2;
    for (let i = 0; i < n; i++) g.v(k.v[i * 2], k.y, k.v[i * 2 + 1], k.v[i * 2], -k.v[i * 2 + 1]);
    for (let t = 0; t < k.t.length; t += 3) {
      const a = k.t[t], b = k.t[t + 1], c = k.t[t + 2];
      const cr = (k.v[b * 2] - k.v[a * 2]) * (k.v[c * 2 + 1] - k.v[a * 2 + 1]) - (k.v[b * 2 + 1] - k.v[a * 2 + 1]) * (k.v[c * 2] - k.v[a * 2]);
      if (cr < 0) g.tri(s + a, s + b, s + c); else g.tri(s + a, s + c, s + b);
    }
    let st = 0;
    for (const e of k.r) {
      for (let i = st; i < e; i++) {
        const j = i + 1 < e ? i + 1 : st;
        const ax = k.v[i * 2], az = k.v[i * 2 + 1], bx = k.v[j * 2], bz = k.v[j * 2 + 1];
        const L = Math.hypot(bx - ax, bz - az); if (L < 0.1) continue;
        const th = wood ? 0.35 : 1.2;
        g.set(wood ? MODE.RAW : MODE.MAT, wood ? M.planks : M.concrete, wood ? 0x908070 : 0x6e6a64);
        g.face([bx, k.y - th, bz, ax, k.y - th, az, ax, k.y, az, bx, k.y, bz], 200);
        if (!wood) { g.set(MODE.MAT, M.concrete, 0x1e1c1a); const ox = (-(bz - az) / L) * 1.5, oz = ((bx - ax) / L) * 1.5;
          g.face([bx + ox, -3, bz + oz, ax + ox, -3, az + oz, ax + ox, k.y - th, az + oz, bx + ox, k.y - th, bz + oz], 80); }
        if (L > 3) {
          g.set(MODE.RAW, M.planks, 0x5a5048);
          const m = Math.floor(L / (wood ? 5 : 6));
          for (let q = 0; q < m; q++) { const t = (q + 0.5) / m; g.box(ax + (bx - ax) * t, az + (bz - az) * t, 1, 0, 0.2, 0.2, -3, k.y - th + 0.05, 3); }
        }
      }
      st = e;
    }
  }
}
