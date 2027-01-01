import * as THREE from 'three';
import { Gfx, patch } from './gfx';
import { INTERIOR_GLSL } from './interior';

/** Height-field tracing shared by glass and water reflections. */
export const TRACE = /* glsl */ `
uniform sampler2D tHeight;
float cityH(vec2 p){ vec4 t=textureLod(tHeight,wuv(p),0.); return (t.r*255.*256.+t.g*255.)/64.-64.; }
float cityB(vec2 p){ return textureLod(tHeight,wuv(p),0.).b; }
vec3 skyCol(vec3 r){
  float y=max(r.y,0.);
  vec3 zen=mix(uFogCol*vec3(.42,.62,1.1),uFogCol,.15);
  vec3 c=mix(uFogCol,zen,pow(y,.4));
  float s=max(dot(r,uSunDir),0.);
  c+=uSunCol*(pow(s,12.)*.2+pow(s,400.)*1.5)*(1.-uNight);
  return c;
}
// March the city height field; returns rgb and hit mask.
vec4 traceCity(vec3 o, vec3 r, int steps){
  float t=3.;
  for(int i=0;i<24;i++){
    if(i>=steps) break;
    vec3 p=o+r*t;
    float h=cityH(p.xz);
    if(p.y<h){
      float b=cityB(p.xz);
      vec2 cell=floor(vec2(p.x+p.z,p.y)/vec2(3.,3.8));
      vec2 f=fract(vec2(p.x+p.z,p.y)/vec2(3.,3.8));
      float win=step(.25,f.x)*step(.3,f.y)*step(f.y,.8);
      float tone=.18+.2*h21(floor(p.xz/30.));
      float lit=.45+.55*max(dot(normalize(vec3(-r.x,.3,-r.z)),uSunDir),0.);
      vec3 c=vec3(tone,tone*.95,tone*.9)*uAmb*lit*1.4;
      c=mix(c,c*.35+skyCol(reflect(r,normalize(vec3(-r.x,0.,-r.z))))*.25,win*b);
      c=mix(vec3(.12,.11,.1)*uAmb,c,step(.1,b));
      c+=win*b*step(.7,h21(cell))*vec3(1.,.7,.4)*uNight*1.2;
      return vec4(mix(c,uFogCol,clamp(t/1500.,0.,.6)),1.);
    }
    t=t*1.28+2.;
  }
  return vec4(0.);
}
`;

const vHead = /* glsl */ `
attribute vec4 aA; attribute vec4 aB; attribute vec4 aC; attribute vec4 aD;
varying vec4 vA; varying vec4 vC; flat varying vec4 vB; flat varying vec4 vD;
`;

const fHead = TRACE + /* glsl */ `
// Keep the sampler count low: the engine and city lighting add up to seven more.
uniform sampler2DArray tAlb, tNrm, tRoom;
uniform sampler2D tSign, tSignM;
uniform vec4 uMat[44]; uniform int uTrace;
varying vec4 vA; varying vec4 vC; flat varying vec4 vB; flat varying vec4 vD;
vec3 GV, GN, gT, gB; float GD;

vec3 room(vec2 p, vec3 d, float layer, float aspect){
  d.x/=aspect;
  vec3 o=vec3(p,0.), inv=1./(d+1e-5);
  vec3 t3=max((vec3(1.,1.,0.)-o)*inv,(vec3(-1.,-1.,-2.)-o)*inv);
  vec3 h=o+d*min(min(t3.x,t3.y),t3.z);
  vec2 q=h.xy/(1.-h.z);
  return textureLod(tRoom, vec3(q.x*.5+.5, .5-q.y*.5, layer), clamp(log2(GD/40.),0.,5.)).rgb;
}
vec3 envRefl(vec3 r, bool trace){
  vec3 sky=skyCol(r);
  if(trace&&uTrace>0){
    vec4 c=traceCity(vW+GN*2.5,r,uTrace);
    if(c.a>0.) return c.rgb;
    return r.y<0.?mix(sky,uAmb*.12,smoothstep(0.,-.2,r.y)):sky;
  }
  float az=atan(r.z,r.x)*9.; float blk=floor(az), top=.1+.5*h11(blk+3.);
  vec3 city=vec3(.16,.15,.14)*(.6+.8*h11(blk*1.7))*uAmb*(.7+.3*step(.5,fract(r.y*40.)));
  return mix(sky,city,smoothstep(top+.03,top-.03,r.y)*.85);
}
float aaBox(vec2 p, vec2 lo, vec2 hi, vec2 fw){ vec2 a=smoothstep(lo-fw,lo+fw,p)*(1.-smoothstep(hi-fw,hi+fw,p)); return a.x*a.y; }
vec3 tinted(vec3 tc, vec3 mean, vec3 tint){
  float l=lum(tc)/max(lum(mean),.005);
  return mix(vec3(lum(tint)),tint,.8)*vec3(.97,1.,1.04)*.85*clamp(mix(vec3(l),tc/max(mean,vec3(.005)),.15),.55,1.5);
}

vec3 rawAlb(vec3 tc, vec3 mean, vec3 tint){ // soften contrast and saturation of scanned masonry
  vec3 c=mix(mean,tc,.75); c=mix(vec3(lum(c)),c,.8);
  return c*tint*clamp(.16/max(lum(mean),.02),.8,1.5);
}
` + INTERIOR_GLSL + /* glsl */ `
bool hasSheer(float id){ return h11(id*4.41)>.7; }
struct Win { vec3 alb; float rough; vec3 emis; vec3 n; };

// kind: 0 home 1 office 2 industrial 3 curtain 4 shop. For shops, extra = trade*2+variant.
Win shadeWin(vec2 wp, vec2 sz, float id, float kind, float bseed, vec3 tint, float frame, float extra){
  Win o;
  vec3 d=vec3(dot(-GV,gT),dot(-GV,gB),min(dot(-GV,GN),-.08));
  float r1=h11(id*91.7+bseed), r2=h11(id*17.3+3.1), r3=h11(id*53.9+bseed*.7);
  float layer, lit; vec3 lc;
  bool curtain=kind>2.5&&kind<3.5, shop=kind>3.5;
  if(kind<.5){ layer=floor(r1*7.); lit=step(r2,.3); lc=mix(vec3(1.,.6,.3),vec3(1.,.8,.58),r3*r3); }
  else if(kind<1.5||curtain){ layer=8.+floor(r1*4.); lit=step(r2,extra); lc=mix(vec3(1.,.82,.6),vec3(.82,.9,1.),step(.6,h11(bseed))); }
  else if(kind<2.5){ layer=r1<.5?7.:10.; lit=step(r2,.12); lc=vec3(1.,.8,.55); }
  else { layer=12.+extra; lit=1.; lc=extra>=10.?vec3(1.,.95,.9):(extra>=8.?vec3(1.,.78,.58):vec3(1.,.88,.75)); }
  vec3 inside=vec3(0.); Room rm=Room(vec3(0.),vec3(0.));
  if(shop){
    float trade=floor(extra/2.);
    vec3 dim=vec3(max(sz.x,4.4)+1.4,max(sz.y+.6,3.5),trade>4.5?9.:6.5);
    vec3 so=vec3((wp.x-.5)*sz.x,wp.y*sz.y+max(0.,3.1-sz.y)*.7,0.);
    inside=traceShop(so,normalize(vec3(d.x,d.y*.85,min(d.z,-.3))),dim,frame>4.5?vD.x*1.37+bseed:id+bseed,trade,layer,max(GD*.0011,.0015));
  }
  float glow=smoothstep(.45,1.3,uGlow);
  vec3 inner;
  if(shop) inner=inside*mix(vec3(1.),lc,.5)*(.16+.36*uGlow);
  else {
    float px=max(GD*.0011,.0015);
    vec3 dim=kind<.5?vec3(max(sz.x+1.6,3.4+r1*1.4),max(2.8,sz.y+1.2),3.2+r3*1.2)
      :kind>1.5&&!curtain?vec3(max(sz.x+2.,7.),max(4.,sz.y+2.4),8.)
      :vec3(max(sz.x+1.,5.),max(2.9,sz.y+.9),7.);
    float sill=clamp(dim.y-sz.y-.35,.1,kind>1.5&&!curtain?1.8:.9);
    vec3 ro=vec3((wp.x-.5)*sz.x+(r3-.5)*max(dim.x-sz.x-.4,0.)*.8,wp.y*sz.y+sill,0.);
    vec3 rd=normalize(vec3(d.x,d.y,min(d.z,-.2)));
    float rk=curtain?1.:kind;
    if(GD<80.) rm=traceRoom(ro,rd,dim,id+bseed*3.1,rk,px);
    float fade=smoothstep(55.,80.,GD);
    rm.day=mix(rm.day,vec3(.14),fade); rm.lamp=mix(rm.lamp,vec3(.22),fade);
    inner=rm.day*uAmb*(curtain?.3:.5)*(1.-uNight)+min(rm.lamp,vec3(1.2))*lc*lit*(glow*1.1)+rm.day*.012;
    // window dressing hangs a hand's width behind the glass
    float bl=h11(id*7.77+1.3);
    vec2 m=(wp*sz+rd.xy/-rd.z*.12);
    float cover=0.; vec3 cc=vec3(.6);
    if(kind<.5&&bl<.42){
      float cw=(.1+.28*r3)*sz.x;
      float e=min(m.x,sz.x-m.x)+(h11(id*2.1)-.5)*.1;
      float fold=sin(m.x*38.+sin(m.x*13.+id)*1.5+m.y*.6)*.5+.5;
      fold=mix(fold,sin(m.x*71.+id)*.5+.5,.3);
      cover=1.-smoothstep(cw-px,cw+px,e);
      cc=mix(mix(vec3(.62,.58,.5),vec3(.36,.33,.3),step(.6,r1)),rCloth(r2*3.)+.12,step(.8,r1))*(.62+.45*fold);
      // sheer across the gap on some windows
      if(hasSheer(id)) inner=mix(inner,vec3(.5,.49,.46)*uAmb*.2*(1.-uNight)+vec3(.5)*lc*lit*glow*.25,.55);
    } else if(bl<.72){
      float drop=(.15+fract(bl*13.7)*.75)*sz.y, y=sz.y-m.y;
      cover=1.-smoothstep(drop-px,drop+px,y);
      if(fract(bl*7.3)<.6){ // venetian slats
        float s=fract(y/.05), open=.15+.4*r1;
        float slat=smoothstep(open-px*20.,open+px*20.,s);
        float res=1.-smoothstep(.01,.04,px);
        cc=vec3(.6,.59,.56)*mix(.9,.65+.4*s,res);
        cover*=mix(1.-open*.6,slat,res);
        cover=max(cover,step(abs(y-drop+.02),.025));
        if(abs(abs(m.x-sz.x*.5)-sz.x*.3)<.006) cc*=.7;
      } else { // roller shade
        cc=mix(vec3(.58,.55,.5),vec3(.4,.4,.4),r1)*(.92+.08*rTex(29.,m*2.,1.))*(y>drop-.04?.7:1.);
      }
    }
    vec3 dress=cc*uAmb*.2*(1.-uNight)*(.7+.3*smoothstep(1.,.6,wp.y))+cc*lc*(lit*.3*glow+.004);
    inner=mix(inner,dress,cover*.96);
    // the reveal shades the top and sides of the opening
    vec2 ed=min(wp,1.-wp)*sz;
    inner*=mix(.6,1.,smoothstep(0.,.25,min(ed.x,(1.-wp.y)*sz.y)));
  }
  vec2 jit=(h22(vec2(id,bseed))-.5)*(curtain?.03:.012);
  vec3 n=normalize(GN+gT*jit.x+gB*jit.y);
  float fr=.04+.96*pow(1.-max(dot(n,GV),0.),5.);
  vec3 R=reflect(-GV,n);
  vec3 refl=envRefl(R,curtain||shop||GD<60.);
  float k=curtain?.28+.7*fr:(shop?min(.7,fr*.8+.1):min(.6,fr+.06));
  vec3 rt=curtain?tint*3.:vec3(1.);
  o.emis=inner*(1.-k)*(curtain?mix(vec3(1.),tint*3.,.6):vec3(1.))+refl*k*rt*(curtain?mix(1.,.35,uNight):1.);
  o.alb=vec3(.012); o.rough=.05; o.n=n;
  if(frame>4.5){ // geometric mullions; only a thin perimeter and, for doors, a transom
    vec2 m=wp*sz; float f=max(step(min(m.x,sz.x-m.x),.05),step(min(m.y,sz.y-m.y),.05));
    o.alb=mix(o.alb,vec3(.03),f); o.emis*=1.-f; o.rough=mix(o.rough,.5,f);
  } else if(frame>0.){
    vec2 m=wp*sz; float fw=max(.05,GD*.0012);
    float f=max(max(step(m.x,fw),step(sz.x-fw,m.x)),max(step(m.y,fw),step(sz.y-fw,m.y)));
    if(frame<1.5) f=max(f,step(abs(m.y-sz.y*.5),.035));
    else if(frame<2.5){ if(sz.x>1.) f=max(f,step(abs(m.x-sz.x*.5),.035)); f=max(f,step(abs(m.y-sz.y*.72),.03)); }
    else if(frame<3.5){ vec2 g=abs(fract(m/vec2(.6,.7)+.5)-.5)*vec2(.6,.7); f=max(f,max(step(g.x,.025),step(g.y,.025))); }
    else { float nb=max(1.,floor(sz.x/1.7+.5)), bw=sz.x/nb; f=max(f,step(abs(fract(m.x/bw+.5)-.5)*bw,.045)); f=max(f,step(abs(m.y-(sz.y-.6)),.05)); }
    f*=1.-smoothstep(60.,160.,GD)*.7;
    vec3 fc=frame>3.5?vec3(.04,.04,.045):(frame>1.5?vec3(.07,.075,.08):mix(vec3(.45,.44,.41),vec3(.1,.1,.1),step(.65,h11(bseed*3.3))));
    o.alb=mix(o.alb,fc,f); o.rough=mix(o.rough,.45,f); o.emis*=1.-f;
  }
  return o;
}
vec2 signUv(float i, vec2 q){ return (vec2(mod(i,2.),floor(i/2.))+vec2(q.x,1.-q.y))*vec2(.5,96./2048.); }
`;

const surf = /* glsl */ `
GV=V; GN=gN; GD=camD;
int mode=int(vB.x+.5); float layer=floor(vB.y+.5); float seed=vB.z; int aux=int(vB.w+.5);
vec3 tint=pow(vC.rgb,vec3(2.2));
vec2 uv=vA.xy;
if(abs(gN.y)>.7){ gT=normalize(vec3(1.,0.,0.)-gN*gN.x); gB=cross(gN,gT); } else { gT=normalize(cross(vec3(0.,1.,0.),gN)); gB=cross(gN,gT); }
vec4 vis=texture(tVis,wuv(vW.xz+gN.xz*6.));
vec2 fw=max(fwidth(uv),vec2(1e-4)), gdx=dFdx(uv), gdy=dFdy(uv);
sAO=vC.a;
float macro=texture(tNoise,vW.xz*.013+vW.y*.02).r;
float grime=.6*smoothstep(.5,.8,texture(tNoise,vec2(uv.x*.35+seed*.37,uv.y*.025+seed*.21)).g)*smoothstep(.35,.65,texture(tNoise,uv*.05+seed).r);
float stain=clamp((texture(tNoise,uv*.04+seed*.11).r-.5)*2.2+.5,0.,1.);
#define MAT(L) vec4 mm=uMat[int(L)]; vec3 tuv=vec3(vec2(uv.x,-uv.y)*mm.w,L); vec3 tc=textureGrad(tAlb,tuv,gdx*mm.w,gdy*mm.w).rgb; vec4 tn=textureGrad(tNrm,tuv,gdx*mm.w,gdy*mm.w);
#define PERT(s) { vec3 pn=unpackN(tn,s); sN=normalize(gT*pn.x+gB*pn.y+gN*pn.z); }
#define APPLYW(W,k) sAlb=mix(sAlb,W.alb,k); sRough=mix(sRough,W.rough,k); sEmis=mix(sEmis,W.emis,k); sN=normalize(mix(sN,W.n,k)); sSpec=mix(1.,.35,k);

if(mode==0||mode==4){
  MAT(layer)
  sAlb=mode==4?rawAlb(tc,mm.rgb,tint):tinted(tc,mm.rgb,tint);
  sRough=clamp(tn.b,.3,1.);
  if(int(layer)==28){ sMetal=.6; sRough=.25+tn.b*.4; }
  if(int(layer)==27) sMetal=.35;
  PERT(1.)
  sAlb*=.85+.3*macro;
  if(gN.y<-.5) sAlb*=.6;
  if(abs(gN.y)<.5) sAlb*=(1.-.22*grime)*(.9+.18*stain); else sAlb*=.75+.4*stain;
  if(aux==4){ // weathered paint: faded, streaked and chipped
    vec2 q=abs(gN.y)>.7?vW.xz:vec2(dot(vW,gT),vW.y);
    vec4 w1=texture(tNoise,q*.35), w2=texture(tNoise,q*vec2(1.3,.12)+.3);
    float chip=smoothstep(.68,.74,w1.g*.5+w1.r*.3+texture(tNoise,q*1.7).g*.2);
    float fade=smoothstep(.35,.7,w1.r);
    sAlb=mix(sAlb,vec3(lum(sAlb))*1.2,.1+.3*fade);
    sAlb=mix(sAlb,vec3(.22,.21,.19),chip*.45);
    sAlb*=(.85+.25*w2.g)*(1.-.25*smoothstep(.55,.8,w2.r));
    sAlb*=mix(1.,clamp(lum(textureGrad(tAlb,vec3(q*.5,39.),gdx*.5,gdy*.5).rgb)/lum(uMat[39].rgb),.7,1.3),.6);
    sRough=.85; sSpec=.5;
  }
  if(aux==3){ float s=.5-abs(fract(uv.y*2.2)-.5); sAlb*=mix(.55,1.,smoothstep(0.,.08,s)); sMetal=.2; }
}
else if(mode==1){
  MAT(layer)
  bool raw=(aux&4)!=0, shop=(aux&8)!=0, bands=(aux&64)!=0, blank=(aux&128)!=0;
  float kind=float(aux&3), frame=float((aux>>4)&3);
  vec3 wall=raw?rawAlb(tc,mm.rgb,tint):tinted(tc,mm.rgb,tint);
  float bay=vD.x/20., fh=vD.y/20., ww=vD.z/255., wh=vD.w/255., L=vA.z, top=vA.w, gh=shop?4.4:0.;
  wall*=(.86+.28*macro)*(1.-.28*grime)*(.85+.25*stain)*(1.-.35*(1.-smoothstep(-.5,2.,uv.y)));
  wall*=1.-.25*smoothstep(top-3.,top,uv.y)*grime;
  sAlb=wall; sRough=clamp(tn.b,.45,1.); PERT(.9)
  float nb=max(floor(L/bay+.5),1.), bw=L/nb;
  if(!blank&&L>1.6){
    float far=smoothstep(.2,.7,max(fw.x/bw,fw.y/fh));
    if(shop&&uv.y<gh){
      float sn=max(floor(L/7.5+.5),1.), sw=L/sn, ci=floor(uv.x/sw);
      vec2 c=vec2(uv.x-ci*sw,uv.y), lo=vec2(.35,.45), hi=vec2(sw-.35,3.3);
      float id=h21(vec2(ci,seed)); float si=floor(id*20.);
      float ins=aaBox(c,lo,hi,fw);
      vec2 sq=(c-vec2(.35,3.5))/vec2(sw-.7,.65);
      if(sq.x>0.&&sq.x<1.&&sq.y>0.&&sq.y<1.){ vec2 su=signUv(si,sq); vec4 sg=textureLod(tSign,su,log2(max(fw.x*150.,1.))); sAlb=sg.rgb*.8; sEmis=sAlb*textureLod(tSignM,su,1.).r*uNight*2.; }
      if(ins>0.){ Win W=shadeWin(clamp((c-lo)/(hi-lo),0.,1.),hi-lo,id*100.,4.,seed,tint,4.,floor(h11(id*7.)*10.)); APPLYW(W,ins) }
    } else {
      float y=uv.y-gh, nf=max(floor((top-gh)/fh+.25),1.);
      vec2 cell=vec2(floor(uv.x/bw),floor(y/fh)), c=vec2(uv.x-cell.x*bw,y-cell.y*fh);
      float sill=(1.-wh)*.55;
      vec2 lo=vec2((1.-ww)*.5*bw,sill*fh), hi=vec2((.5+ww*.5)*bw,(sill+wh)*fh);
      bool valid=cell.y>=0.&&cell.y<nf&&(cell.y+1.)*fh<=top-gh+.8;
      if(bands){ float b=1.-smoothstep(.06,.06+fw.y,abs(c.y-.05)); sAlb*=1.+.15*b; }
      if(valid){
        float ins=aaBox(c,lo,hi,fw);
        float under=step(lo.x,c.x)*step(c.x,hi.x)*step(c.y,lo.y);
        sAlb*=1.-under*.3*grime;
        float sur=aaBox(c,lo-vec2(.1,.12),hi+vec2(.1,.12),fw)*(1.-far);
        sAlb=frame<1.5?mix(sAlb,vec3(.5,.48,.45),sur*.75):sAlb*(1.-.3*sur);
        vec3 avgE=mix(skyCol(reflect(-V,gN))*.1,vec3(1.,.72,.45)*.1,uNight);
        if(far>=1.){ sAlb=mix(sAlb,vec3(.04),ww*wh); sEmis=avgE*ww*wh; }
        else if(ins>0.||far>0.){
          vec2 cw=clamp((c-lo)/(hi-lo),0.,1.), sz=hi-lo;
          float fl=.05+.4*h21(vec2(cell.y,seed));
          Win W=shadeWin(cw,sz,h21(cell+seed*1.7)*100.,kind,seed,tint,frame,fl);
          vec3 d=vec3(dot(-V,gT),dot(-V,gB),dot(-V,gN));
          float rev=1.-aaBox(cw-d.xy/max(-d.z,.4)*.12/sz,vec2(0.),vec2(1.),vec2(.03));
          W.emis*=(1.-rev*.85)*(.55+.45*smoothstep(1.,.7,cw.y)); W.alb=mix(W.alb,wall*.45,rev);
          W.emis=mix(W.emis,avgE,far); W.alb=mix(W.alb,vec3(.04),far); W.rough=mix(W.rough,.6,far); W.n=normalize(mix(W.n,gN,far));
          ins=mix(ins,ww*wh,far);
          APPLYW(W,ins)
        }
      }
    }
  }
}
else if(mode==9){ // tower
  MAT(layer)
  int pat=aux&7;
  float bay=vD.x/20., fh=vD.y/20., ww=vD.z/255., wh=vD.w/255.;
  vec3 glassT=uGlass[int(vA.w/1000.)];
  float top=mod(vA.w,1000.);
  float nb=max(floor(vA.z/bay+.5),1.), bw=vA.z/nb;
  float gy=uv.y-((aux&8)!=0?4.4:0.);
  vec2 g=vec2(bw,fh), cell=floor(vec2(uv.x,gy)/g), c=vec2(uv.x,gy)-cell*g;
  vec2 lo=vec2((1.-ww)*.5*bw,(1.-wh)*.5*fh), hi=g-lo;
  float far=smoothstep(.25,.8,max(fw.x/bw,fw.y/fh));
  float ins=aaBox(c,lo,hi,fw);
  bool off=uv.y>top-1.2||gy<0.;
  if(off) ins=0.;
  vec3 wall=tinted(tc,mm.rgb,tint)*(.9+.2*macro)*(1.-.15*grime);
  sAlb=wall; sRough=.6; PERT(.5)
  if(pat==0){ sAlb=wall*.35; sMetal=.4; sRough=.4; }
  if(pat==1||pat==4){ // shaded reveals beside piers
    float e=min(c.x,bw-c.x)/max(lo.x,.01); sAlb*=.75+.3*smoothstep(1.,.3,e);
    sN=normalize(sN+gT*(c.x<bw*.5?.5:-.5)*step(.6,e)*(1.-ins));
  }
  if(pat==4&&c.x>lo.x&&c.x<hi.x) sAlb*=.7;
  if(pat==5){ sAlb*=.8+.25*step(lo.x,c.x); }
  // parallax reveal: the jambs shade one side of each opening
  vec3 td=vec3(dot(-V,gT),dot(-V,gB),max(dot(V,gN),.2));
  vec2 sh=td.xy/td.z*(pat==0?.05:.16);
  float rev=(1.-aaBox(c+sh,lo,hi,fw))*(1.-far);
  float cov=mix(ins,off?0.:ww*wh,far);
  sMetal*=1.-cov;
  if(cov>0.){
    // offices light up per floor zone
    float zone=h21(vec2(floor(cell.x/6.),cell.y)+seed);
    float fl=(zone>.82?.7:(zone>.62?.22:.02))*(.4+.9*h11(seed*1.3));
    vec2 rid=vec2(floor(uv.x/6.),cell.y);
    float id=h21(rid+seed)*100.;
    vec3 R=reflect(-V,normalize(gN+(gT*(h21(cell)-.5)+gB*(h21(cell+9.)-.5))*.04*(1.-far)));
    float fr=.04+.96*pow(1.-max(dot(gN,V),0.),5.);
    vec3 refl=envRefl(R,true);
    float k=pat==0?.3+.65*fr:.12+.75*fr;
    vec3 gt=glassT*2.4;
    vec2 rp=vec2(fract(uv.x/6.),clamp((c.y-lo.y)/(hi.y-lo.y),0.,1.));
    vec3 d=vec3(dot(-V,gT),dot(-V,gB),min(dot(-V,gN),-.1));
    float on=step(h21(rid*1.3+seed),fl);
    vec3 lc=mix(vec3(1.,.78,.55),vec3(.9,.93,1.),step(.7,h11(seed)));
    vec3 inside=vec3(.3);
    if(far<1.){
      float nearR=1.-smoothstep(30.,45.,camD);
      if(nearR<1.) inside=room(rp*2.-1.,d,8.+floor(h11(id)*4.),1.6);
      if(nearR>0.){ Room rm=traceRoom(vec3((rp.x-.5)*6.,.3+rp.y*2.4,0.),normalize(vec3(d.xy,min(d.z,-.2))),vec3(6.2,3.,7.),id+seed,1.,max(camD*.0011,.0015));
        inside=mix(inside,mix(rm.day*1.6,rm.lamp*1.3,uNight),nearR); }
    }
    float blind=step(1.-h11(id*3.1)*.7,rp.y)*step(.5,h11(id*1.7));
    inside=mix(inside,vec3(.6),blind*.8);
    vec3 e=min(refl,vec3(2.5))*k*mix(vec3(1.),gt*.8,pat==0?.85:.5)+inside*gt*uAmb*.12*(1.-uNight)+min(inside,vec3(.7))*lc*mix(on,.12,far)*smoothstep(.5,1.3,uGlow)*.6;
    e*=1.-rev*.6;
    sAlb=mix(sAlb,mix(vec3(.01),wall*.4,rev),cov); sRough=mix(sRough,mix(.06,.3,far),cov); sEmis=e*cov; sSpec=mix(1.,.3,cov);
    sN=normalize(mix(sN,gN,cov));
  }
}
else if(mode==3||mode==5){
  vec2 sz=vA.zw; float id=vD.x*1.37+vD.y*7.13;
  Win W=shadeWin(clamp(uv,0.,1.),sz,id,mode==5?4.:layer,seed,tint,float(aux),mode==5?layer:vD.w/255.);
  APPLYW(W,1.)
}
else if(mode==10){ // sign
  vec2 su=aux==1?vec2((layer+uv.x)/16.,.75+(1.-uv.y)*.25):signUv(layer,uv);
  vec4 sg=texture(tSign,su); vec3 c=sg.rgb; float m=texture(tSignM,su).r;
  sAlb=mix(vec3(lum(c)),c,.75)*.7; sRough=.5;
  sEmis=c*(m*1.6+.15)*mix(.12,1.,uNight);
}
else if(mode==6){
  if(aux==3){ sAlb=vec3(.2,0.,0.); sEmis=vec3(6.,.3,.1)*step(.5,fract(uTime*.5+seed*.1))*max(uNight,.1); }
  else { sAlb=tint; sEmis=tint*mix(.2,4.,uNight); sRough=.4; }
}
else if(mode==11){ // far masses
  if(layer<.5){
    vec2 g=vec2(3.,3.2), cell=floor(uv/g), q=fract(uv/g);
    float far=smoothstep(.3,1.,max(fw.x/g.x,fw.y/g.y));
    float win=mix(aaBox(q,vec2(.25,.3),vec2(.75,.8),fw/g),.25,far);
    sAlb=mix(tint*.8,vec3(.05),win); sRough=.8;
    sEmis=vec3(1.,.7,.42)*mix(step(.8,h21(cell+seed)),.15,far)*win*smoothstep(.4,1.3,uGlow)*.6;
  } else {
    float n=h21(floor(vW.xz/7.));
    sAlb=tint*(.7+.35*n)*(.85+.3*macro); sRough=.9;
  }
}
else if(mode==8){
  float y=fract(uv.y/3.), x=fract(uv.x/8.), open=step(.38,y)*step(y,.92)*step(.06,x);
  MAT(3.)
  sAlb=mix(tinted(tc,mm.rgb,tint),vec3(.02),open); sEmis=open*vec3(.9,1.,.9)*.3*uNight*step(.85,y); sRough=.9;
}
float canyonH=vis.b*127.;
float above=(mode==1||mode==9)?max(vA.y,0.):max(vW.y-cityH(vW.xz+gN.xz*8.),0.);
float cv=mix(mix(vis.r,1.,smoothstep(0.,canyonH*1.5+8.,above)),1.,uExt);
sAO*=mix(.6,1.,cv);
// warm bounce from sunlit neighbours
sEmis+=sAlb*vec3(.4,.34,.28)*uSunCol*(1.-cv)*.2*(1.-uNight);
`;

export function cityMaterial(g: Gfx, glass: number[]): THREE.MeshStandardMaterial {
  const arr = Array.from({ length: 32 }, (_, i) => new THREE.Color(glass[i] ?? 0x607080));
  return patch(g, { key: 'city', vHead, vMain: 'vA=aA; vB=aB; vC=aC; vD=aD;', fHead: 'uniform vec3 uGlass[32];\n' + fHead, surf, uniforms: { uGlass: { value: arr } } });
}
