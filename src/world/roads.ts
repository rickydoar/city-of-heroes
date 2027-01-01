import * as THREE from 'three';
import { WorldData, RF, RK } from './data';
import { Geo, MODE } from './mesh';
import { Gfx, patch, U } from './gfx';
import { CRATER_GLSL } from './terrain';
import { M } from './styles';

export function roadMaterial(g: Gfx, craters: U, craterN: U) {
  return patch(g, {
    key: 'road', uniforms: { uCraters: craters, uCraterN: craterN },
    params: { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 },
    vHead: `attribute vec4 aA; attribute vec4 aB; attribute vec4 aC; attribute vec4 aD; varying vec4 vA; varying vec4 vC; flat varying vec4 vB;`,
    vMain: `vA=aA; vB=aB; vC=aC;`,
    fHead: `uniform sampler2DArray tAlb, tNrm; uniform vec4 uMat[32]; uniform sampler2D tDecal;
      varying vec4 vA; varying vec4 vC; flat varying vec4 vB; ${CRATER_GLSL}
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
    vec2 uv=vec2(x,y); gdx=dFdx(uv); gdy=dFdy(uv);
    float fw=max(fwidth(x),.005);
    vec4 nz=texture(tNoise,vW.xz*.02), nz2=texture(tNoise,vW.xz*.21);
    float wear=texture(tGrime,vW.xz*.35).b*.4+nz2.b*.6; float fwy=max(fwidth(y),.005);
    vec3 paint=vec3(0.); float pm=0.;
    if(kind==20){ // sidewalk
      samp(2.,uv,1.);
      sAlb=vec3(.27,.265,.255)*clamp(lum(gAlb)/uMat[2].g,.6,1.5)*(.82+.3*nz.r);
      vec2 gq=abs(fract(vec2(x,y)/1.5)-.5)*1.5; float joint=smoothstep(.735,.745,max(gq.x,gq.y));
      float slab=h21(floor(vec2(x,y)/1.5));
      sAlb*=(.9+.15*slab)*(1.-.45*joint*(1.-smoothstep(20.,60.,camD)));
      sAlb*=1.-.25*smoothstep(.5,.9,texture(tGrime,vW.xz*.08).g);
      sAlb*=mix(.72,1.,smoothstep(0.,.6,abs(x)));
      sRough=.85;
    } else if(kind==21){ // curb
      samp(3.,uv,1.); sAlb=vec3(.3,.29,.28)*clamp(.5+.5*lum(gAlb)/uMat[3].g,.5,1.5);
      if((fl&1)!=0) sAlb=mix(sAlb,vec3(.35,.05,.04),.8*step(.3,wear));
      sRough=.8;
    } else if(kind==22){ // junction fill
      if((fl&4)!=0){ samp(26.,uv,.8); sAlb=gAlb*vec3(2.4,1.5,1.2); }
      else { samp(0.,uv,1.); sAlb=vec3(.085,.085,.088)*clamp(lum(gAlb)/uMat[0].g,.4,2.2)*(.92+.16*nz.r); }
      sRough=.88; sSpec=.5;
    } else if(kind==8){ // crosswalk
      samp(0.,vW.xz,1.); sAlb=gAlb*3.;
      pm=dash(y,1.2,.5,fwy)*step(abs(x),hw-.2); paint=vec3(.36);
      if(pm<.5) discard; pm*=smoothstep(.2,.5,wear+.2); sAlb=mix(sAlb,paint,pm); sRough=.7;
    } else if(kind==4||kind==5){ // rails
      float r=abs(abs(x)-.72);
      if((fl&16)!=0){ samp(21.,uv,1.); sAlb=gAlb*.8; float tie=step(.6,fract(y/.6))*step(abs(x),1.3); sAlb=mix(sAlb,vec3(.09,.07,.05),tie); }
      else { if(r>.09&&!(kind==4&&abs(x)<.06)&&!(kind==4&&abs(x)<1.1)) discard; samp(3.,uv,1.); sAlb=vec3(.13,.125,.12)*(.85+.3*nz2.g); }
      if(r<.035){ sAlb=vec3(.3); sMetal=.8; gNm.b=.45; }
      else if(r<.07||(kind==4&&abs(x)<.025)) sAlb=vec3(.03);
      sRough=max(gNm.b,sMetal>0.?.4:.85);
    } else if(kind==3||kind==7){
      if((fl&16)!=0){ samp(8.,uv,1.); sAlb=gAlb*1.25; if(abs(x)>hw-.4*nz2.g-.1) discard; }
      else if((fl&4)!=0){ samp(26.,uv,1.); sAlb=gAlb*2.; }
      else { samp(2.,uv,1.); sAlb=gAlb*.5; }
      if(kind==7) sAlb*=.6+.4*smoothstep(0.,.3,fract(y/.35));
      sRough=.9;
    } else {
      bool brick=(fl&4)!=0;
      if(brick){ samp(26.,uv,.8); sAlb=gAlb*vec3(2.4,1.5,1.2); }
      else {
        samp(0.,uv,1.); vec3 a=vec3(.085,.085,.088)*clamp(lum(gAlb)/uMat[0].g,.4,2.2); vec4 n0=gNm;
        samp(1.,uv+3.1,1.);
        float wm=smoothstep(.45,.65,nz.g*.7+nz2.r*.3);
        sAlb=mix(a,vec3(.095,.094,.092)*clamp(lum(gAlb)/uMat[1].g,.6,1.5),wm*.35); gNm=mix(n0,gNm,wm*.5);
        sAlb*=.92+.16*nz.r;
        // utility patches with tar seams
        vec2 ps=vec2(2.6,7.); vec2 pc=floor(uv/ps); float pr=h21(pc+floor(len));
        if(pr>.88){ vec2 q=fract(uv/ps)*ps; vec2 lo=vec2(.2)+h22(pc)*.6, hi=ps-.2-h22(pc+5.)*vec2(.6,3.);
          vec2 dd=min(q-lo,hi-q); float e2=min(dd.x,dd.y)+(nz2.b-.5)*.08;
          if(e2>0.) sAlb*=pr>.94?.82:1.08;
          sAlb*=1.-.4*(1.-smoothstep(.02,.05+fw,abs(e2))); }
        // meandering cracks
        float cr=abs(texture(tNoise,uv*vec2(.09,.05)+len).r-.5);
        sAlb*=1.-.35*(1.-smoothstep(.001,.004+fw*.03,cr))*smoothstep(.5,.6,nz.b);
      }
      // unresolved slope variance widens roughness with distance
      sRough=clamp(.78+gNm.b*.15+smoothstep(20.,300.,camD)*.07,.7,1.); sSpec=.5;
      float e=hw-abs(x);
      if(kind<=2&&!brick){
        bool one=(fl&2)!=0; int nl=max(lanes,1);
        float park=kind==0?1.:(one?1.2:2.3); if(hw<4.) park=.4;
        float span=2.*hw-2.*park; float lw=span/float(nl);
        float lx=(x+hw-park)/lw; int li=int(floor(lx));
        float inLane=step(0.,lx)*step(lx,float(nl));
        float f=fract(lx);
        // tyre polish and oil
        float tr=exp(-pow((abs(f-.5)-.24)*9.,2.))*inLane;
        sAlb*=1.-.1*tr; sRough-=.06*tr;
        sAlb*=1.-.25*exp(-pow((f-.5)*7.,2.))*inLane*nz2.g;
        float ends=1.;
        if((jn&1)!=0) ends*=smoothstep(9.,10.,y); if((jn&2)!=0) ends*=smoothstep(9.,10.,len-y);
        if((jn&2)!=0&&(one||x>0.)&&inLane>.5){ // braking marks before the stop line
          float sk=smoothstep(len-40.,len-12.,y)*step(y,len-10.)*step(.55,h21(vec2(float(li),floor(len))));
          sAlb*=1.-.3*sk*exp(-pow((abs(f-.5)-.24)*14.,2.)); }
        if(kind<=1||(kind==2&&hw>5.)){
          for(int k=1;k<8;k++){ if(k>=nl) break; float c=-hw+park+lw*float(k);
            if(!one&&k==nl/2){ float m=max(line(x,c-.12,.06,fw),line(x,c+.12,.06,fw)); if(m>pm){pm=m;paint=vec3(.5,.32,.05);} }
            else { float m=line(x,c,.06,fw)*dash(y,12.,.3,fwy); if(m>pm){pm=m;paint=vec3(.42);} } }
          if(kind==0){ float m=line(abs(x),hw-.8,.08,fw); if(m>pm){pm=m;paint=x<0.?vec3(.5,.32,.05):vec3(.42);} }
          if(kind<=1&&(jn&2)!=0&&(one||x>0.)){ float m=line(y,len-9.,.2,fwidth(y))*inLane; if(m>pm){pm=m;paint=vec3(.42);} }
        }
        if(kind!=0) pm*=max(ends,step(abs(y-(len-9.)),.3));
        if((fl&32)!=0&&li==nl-1&&inLane>.5){ sAlb=mix(sAlb,vec3(.28,.07,.05)*(.6+.8*lum(sAlb)*6.),.75*ends*smoothstep(.2,.5,wear+.2)); }
        else if((fl&128)!=0&&kind<=2){ float bx=hw-park-.8; float b=step(abs(x-bx),.75)*ends; if(hw>5.){ sAlb=mix(sAlb,vec3(.08,.14,.1)*(.6+lum(sAlb)*5.),.6*b); float m=max(line(x,bx-.8,.06,fw),line(x,bx+.8,.06,fw))*ends; if(m>pm){pm=m;paint=vec3(.42);} } }
        // gutter
        if(kind>0){ float gt=1.-smoothstep(.45,.5,e); sAlb=mix(sAlb,vec3(.2,.195,.19)*(.7+.5*nz2.g),gt*.8); sAlb*=mix(.75,1.,smoothstep(.4,1.4,e)); }
        // manholes
        float mh=floor(y/45.); vec2 mc=vec2((h11(mh+len)-.5)*hw,mh*45.+20.);
        vec2 md=(uv-mc)/.9+.5;
        if(md.x>0.&&md.x<1.&&md.y>0.&&md.y<1.&&camD<80.){ vec4 dc=textureLod(tDecal,md*.5,1.); sAlb=mix(sAlb,dc.rgb*.8,dc.a); sMetal=dc.a*.5; pm*=1.-dc.a; }
      }
      pm*=smoothstep(.25,.55,wear+.25)*.9;
      sAlb=mix(sAlb,paint,pm); sRough=mix(sRough,.7,pm);
    }
    vec3 pn=unpackN(gNm,.8*(1.-smoothstep(30.,120.,camD)));
    sN=normalize(gN+vec3(pn.x,0.,pn.y)*.7);
    float rv=texture(tVis,wuv(vW.xz)).r; sAO=mix(.65,1.,rv)*vC.a; sEmis+=sAlb*vec3(.4,.34,.28)*uSunCol*(1.-rv)*.5*(1.-uNight);
    if((fl&1)==0||kind>=20) craters(vW.xz,true,sAlb,sRough);
    // pools of street light at night
    if(uNight>.01&&kind!=3){ float ly=mod(y,32.)-16.; float lx2=abs(x)-(kind>=20?-1.:hw); float pool=exp(-(ly*ly+lx2*lx2*.6)/60.);
      sEmis+=sAlb*vec3(1.,.68,.38)*pool*uNight*1.6+sAlb*vec3(.05,.045,.04)*uNight; }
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

const setRoad = (g: Geo, kind: number, fl: number, lanes: number, jn: number, hw: number, len: number) => {
  g.mode = kind; g.layer = fl; g.seed = lanes; g.aux = jn; g.w = hw; g.top = len; g.N(0, 1, 0); g.ao = 255;
};

/** Surface roads for one tile. */
export function emitRoads(g: Geo, d: WorldData, tile: number, H: GroundFn, detail: boolean, blocked: (x: number, z: number) => boolean) {
  const r = d.r;
  for (let i = r.tstart[tile]; i < r.tstart[tile + 1]; i++) {
    const f = r.f[i], kind = r.kind[i];
    if (f & RF.BRIDGE) continue;
    if (!detail && (kind === RK.CROSSING || kind === RK.STEPS || kind === RK.PATH || kind === RK.CABLE)) continue;
    const hw = r.w[i] / 2, lanes = r.lanes[i] & 15, jn = r.lanes[i] >> 4;
    const P = roadPoints(d, i, detail ? 4 : 12);
    if (P.length < 2) continue;
    const len = P[P.length - 1].s;
    const lift = kind === RK.CROSSING ? 0.1 : kind === RK.CABLE || kind === RK.RAIL ? 0.09 : kind <= 1 ? 0.07 : kind === 2 ? 0.06 : 0.05;
    setRoad(g, kind, f, lanes, jn, hw, len);
    ribbon(g, P, -hw, hw, lift, H, detail ? Math.max(1, Math.ceil(hw / 3)) : 1);
    if (kind <= 2 || kind === 6) {
      setRoad(g, 22, f, 1, 3, hw, 0);
      if (jn & 1) disc(g, P[0].x, P[0].z, hw, lift - 0.01, H);
      if (jn & 2) disc(g, P[P.length - 1].x, P[P.length - 1].z, hw, lift - 0.01, H);
    }
    if (detail && f & RF.WALK && len > 16) {
      const sw = kind === 1 ? 3.6 : 3.0, cut0 = jn & 1 ? 8 : 0, cut1 = len - (jn & 2 ? 8 : 0);
      for (const sd of [-1, 1]) {
        // split into runs that stay clear of buildings and other roads
        let run: Pt[] = [];
        const flush = () => {
          if (run.length > 1) {
            const a = sd * hw, b = sd * (hw + sw);
            setRoad(g, 20, 0, 0, 0, sw, len);
            if (sd > 0) ribbon(g, run, a, b, 0.16, H, 1, a); else ribbon(g, run, b, a, 0.16, H, 1, a);
            setRoad(g, 21, kind === 1 && (i & 3) === 0 ? 1 : 0, 0, 0, 0, len);
            for (let k = 0; k < run.length - 1; k++) {
              const p = run[k], q = run[k + 1];
              const px = p.x + p.nx * a, pz = p.z + p.nz * a, qx = q.x + q.nx * a, qz = q.z + q.nz * a;
              const py = H(px, pz), qy = H(qx, qz);
              g.N(-p.nx * sd, 0, -p.nz * sd);
              const v = g.v(px, py - 0.1, pz, p.s, 0, 150); g.v(qx, qy - 0.1, qz, q.s, 0, 150); g.v(qx, qy + 0.16, qz, q.s, 0.26); g.v(px, py + 0.16, pz, p.s, 0.26);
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
    if (k.k === 2) continue;
    const wood = k.k === 1;
    g.seed = (k.v.length * 7) & 255; g.w = g.top = 0; g.grid(0, 0, 0, 0); g.ao = 255;
    g.set(wood ? MODE.RAW : MODE.MAT, wood ? M.planks : M.concrete, wood ? 0xc0b8b0 : 0x8a867e); g.N(0, 1, 0);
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
