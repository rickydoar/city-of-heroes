/** Procedural furnished rooms traced per pixel behind window glass. Needs COMMON and the tAlb/uMat uniforms. */
export const INTERIOR_GLSL = /* glsl */ `
struct Room { vec3 day; vec3 lamp; };

// Furniture is described as a short list of boxes and traced in one loop, which keeps the shader small.
#define RBOX(a,b,c,d,e,f,k) lo=vec3(a,b,c), hi=vec3(d,e,f), bid=k
void rBox(vec3 o, vec3 inv, vec3 lo, vec3 hi, int id, inout float t, inout int hit, inout vec3 n){
  vec3 a=(lo-o)*inv, b=(hi-o)*inv, mn=min(a,b), mx=max(a,b);
  float t0=max(max(mn.x,mn.y),mn.z), t1=min(min(mx.x,mx.y),mx.z);
  if(t0<t1&&t0>0.&&t0<t){
    t=t0; hit=id;
    n=t0==mn.x?vec3(-sign(inv.x),0.,0.):(t0==mn.y?vec3(0.,-sign(inv.y),0.):vec3(0.,0.,-sign(inv.z)));
  }
}
float rTex(float L, vec2 uv, float lod){ vec4 m=uMat[int(L)]; return clamp(lum(textureLod(tAlb,vec3(uv*m.w,L),lod).rgb)/max(lum(m.rgb),.01),.6,1.4); }
vec3 rPal(float k){
  k=fract(k)*6.;
  return k<1.?vec3(.42,.4,.36):k<2.?vec3(.36,.39,.4):k<3.?vec3(.44,.39,.32):k<4.?vec3(.34,.37,.33):k<5.?vec3(.46,.45,.43):vec3(.4,.34,.31);
}
vec3 rCloth(float k){
  k=fract(k)*6.;
  return k<1.?vec3(.16,.19,.23):k<2.?vec3(.3,.27,.22):k<3.?vec3(.22,.13,.11):k<4.?vec3(.17,.21,.17):k<5.?vec3(.24,.24,.24):vec3(.32,.25,.17);
}

// o: entry point in metres (x across, y above floor, z=0 at the glass). d points into the room (-z).
// kind 0 home, 1 office, 2 industrial. px is the pixel footprint in metres at the glass.
Room traceRoom(vec3 o, vec3 d, vec3 dim, float id, float kind, float px){
  float W=dim.x*.5, H=dim.y, D=dim.z;
  float s1=h11(id*3.17+.5), s2=h11(id*7.31+1.7), s3=h11(id*11.9+4.1), s4=h11(id*5.53+8.3);
  if(s4>.5){ o.x=-o.x; d.x=-d.x; }
  vec3 dd=d+vec3(equal(d,vec3(0.)))*1e-4; vec3 inv=1./dd;
  vec3 lim=vec3(dd.x>0.?W:-W,dd.y>0.?H:0.,-D), tt=(lim-o)*inv;
  float t=max(min(min(tt.x,tt.y),tt.z),0.);
  int hit=t==tt.z?0:(t==tt.y?(dd.y>0.?2:1):3);
  vec3 n=hit==0?vec3(0.,0.,1.):hit==1?vec3(0.,1.,0.):hit==2?vec3(0.,-1.,0.):vec3(-sign(dd.x),0.,0.);
  bool office=kind>.5&&kind<1.5, ind=kind>1.5;
  int lay=int(s1*3.);
  vec3 lampP=vec3((s2-.5)*W*.6,H-.5,-D*(.4+.25*s3));
  float fx=(s3-.5)*W*.8;
  bool full=GD<45.;
  if(!office&&!ind&&lay==2) lampP=vec3(fx,1.75,-D*.6);
  if(!full){ // one block stands in for the furniture at a distance
    if(office) rBox(o,inv,vec3(-1.7,0.,-2.1),vec3(.5,.9,-1.3),14,t,hit,n);
    else if(!ind) rBox(o,inv,vec3(fx-1.,0.,-D),vec3(fx+1.,.7,-D+1.2),30,t,hit,n);
  } else {
    int cnt=office?13:ind?6:14;
    vec2 lp=vec2(W-.45,-D+1.4+s1), pp=vec2(-W*.55,-.7);
    for(int i=0;i<cnt;i++){
      vec3 lo=vec3(0.),hi=vec3(0.); int bid=-1;
      if(office){ switch(i){
        case 0: RBOX((-0.6+fx*.4)-1.1,.71,(-1.3-0.0)-.8,(-0.6+fx*.4)+1.1,.75,(-1.3-0.0),10); break;
        case 1: RBOX((-0.6+fx*.4)-1.1,.75,(-1.3-0.0)-.82,(-0.6+fx*.4)+1.1,1.2,(-1.3-0.0)-.78,11); break;
        case 2: RBOX((-0.6+fx*.4)-.3,.8,(-1.3-0.0)-.7,(-0.6+fx*.4)+.3,1.22,(-1.3-0.0)-.67,12); break;
        case 3: RBOX((-0.6+fx*.4)-.25,.45,(-1.3-0.0)+.1,(-0.6+fx*.4)+.25,.52,(-1.3-0.0)+.55,13); break;
        case 4: RBOX((-0.6+fx*.4)-.22,.52,(-1.3-0.0)+.5,(-0.6+fx*.4)+.22,1.05,(-1.3-0.0)+.56,13); break;
        case 5: RBOX((-0.6+fx*.4)+.6,0.,(-1.3-0.0)-.7,(-0.6+fx*.4)+1.,.71,(-1.3-0.0)-.1,14); break;
        case 6: RBOX((0.5+fx*.4)-1.1,.71,(-1.3-2.6)-.8,(0.5+fx*.4)+1.1,.75,(-1.3-2.6),10); break;
        case 7: RBOX((0.5+fx*.4)-1.1,.75,(-1.3-2.6)-.82,(0.5+fx*.4)+1.1,1.2,(-1.3-2.6)-.78,11); break;
        case 8: RBOX((0.5+fx*.4)-.3,.8,(-1.3-2.6)-.7,(0.5+fx*.4)+.3,1.22,(-1.3-2.6)-.67,12); break;
        case 9: RBOX((0.5+fx*.4)-.25,.45,(-1.3-2.6)+.1,(0.5+fx*.4)+.25,.52,(-1.3-2.6)+.55,13); break;
        case 10: RBOX((0.5+fx*.4)-.22,.52,(-1.3-2.6)+.5,(0.5+fx*.4)+.22,1.05,(-1.3-2.6)+.56,13); break;
        case 11: RBOX((0.5+fx*.4)+.6,0.,(-1.3-2.6)-.7,(0.5+fx*.4)+1.,.71,(-1.3-2.6)-.1,14); break;
        case 12: RBOX(-W,0.,-D,-W+.5,1.3,-D+2.2,14); break;
        } }
      else if(ind){ switch(i){
        case 0: RBOX(-W,0.,-D,W*.3,2.6,-D+.8,20); break;
        case 1: RBOX(fx-.6,0.,-D*.55-.6,fx+.6,.9+s2*.6,-D*.55+.5,21); break;
        case 2: RBOX(W-1.2,0.,-D*.8,W-.1,1.1,-D*.8+1.2,21); break;
        case 3: RBOX(-W,H-.35,-1.6,W,H,-1.4,13); break;
        case 4: RBOX(-W,H-.35,-4.1,W,H,-3.9,13); break;
        case 5: RBOX(-W,H-.35,-6.6,W,H,-6.4,13); break;
        } }
      else if(i>=10){
        if(i==10){ if(s2>.45) RBOX(pp.x-.14,0.,pp.y-.14,pp.x+.14,.7,pp.y+.14,32); }
        else if(i==11){ if(s2>.45) RBOX(pp.x-.12,.7,pp.y-.12,pp.x+.12,.92,pp.y+.12,39); }
        else if(lay!=1){ if(i==12) RBOX(lampP.x-.2,lampP.y-.12,lampP.z-.2,lampP.x+.2,lampP.y+.1,lampP.z+.2,36);
          else RBOX(lampP.x-.008,lampP.y,lampP.z-.008,lampP.x+.008,H,lampP.z+.008,13); }
      }
      else if(lay==0){ switch(i){
        case 0: RBOX(fx-1.1,.08,-D+.25,fx+1.1,.45,-D+1.1,30); break;
        case 1: RBOX(fx-1.1,.08,-D+.05,fx+1.1,.88,-D+.3,30); break;
        case 2: RBOX(fx-1.25,.08,-D+.05,fx-1.05,.62,-D+1.1,30); break;
        case 3: RBOX(fx+1.05,.08,-D+.05,fx+1.25,.62,-D+1.1,30); break;
        case 4: RBOX(fx-.8,.45,-D+.3,fx-.4,.8,-D+.42,31); break;
        case 5: RBOX(fx-.5,.38,-D+1.5,fx+.5,.42,-D+2.05,32); break;
        case 6: RBOX(fx-.4,0.,-D+1.6,fx+.4,.38,-D+1.95,13); break;
        case 7: RBOX(-W,0.,-D*.75,-W+.35,2.,-D*.75+1.1,33); break;
        case 8: RBOX(lp.x-.015,0.,lp.y-.015,lp.x+.015,1.35,lp.y+.015,13); break;
        case 9: RBOX(lp.x-.17,1.3,lp.y-.17,lp.x+.17,1.58,lp.y+.17,36); break;
        } }
      else if(lay==1){ switch(i){
        case 0: RBOX(fx-.85,.1,-D,fx+.85,.55,-D+2.1,34); break;
        case 1: RBOX(fx-.87,.3,-D+1.2,fx+.87,.57,-D+2.12,30); break;
        case 2: RBOX(fx-.95,0.,-D,fx+.95,1.15,-D+.08,32); break;
        case 3: RBOX(fx-.7,.55,-D+.12,fx-.1,.7,-D+.5,35); break;
        case 4: RBOX(fx+.1,.55,-D+.12,fx+.7,.7,-D+.5,35); break;
        case 5: RBOX(fx+1.05,0.,-D,fx+1.5,.55,-D+.4,32); break;
        case 6: RBOX(fx+1.17,.55,-D+.1,fx+1.38,.95,-D+.32,36); break;
        case 7: RBOX(W-.6,0.,-D*.6,W,2.1,-D*.6+1.3,37); break;
        } }
      else { switch(i){
        case 0: RBOX(fx-.7,.72,-D*.6-.45,fx+.7,.76,-D*.6+.45,32); break;
        case 1: RBOX(fx-.63,0.,-D*.6-.38,fx-.57,.72,-D*.6+.38,32); break;
        case 2: RBOX(fx+.57,0.,-D*.6-.38,fx+.63,.72,-D*.6+.38,32); break;
        case 3: RBOX(fx-.55,.43,-D*.6-.8,fx-.15,.47,-D*.6-.4,13); break;
        case 4: RBOX(fx-.55,.47,-D*.6-.82,fx-.15,.9,-D*.6-.78,13); break;
        case 5: RBOX(fx+.15,.43,-D*.6-.8,fx+.55,.47,-D*.6-.4,13); break;
        case 6: RBOX(fx+.15,.47,-D*.6-.82,fx+.55,.9,-D*.6-.78,13); break;
        case 7: RBOX(-W,0.,-D,W*.4,.88,-D+.6,37); break;
        case 8: RBOX(-W,.88,-D,W*.4,.92,-D+.63,35); break;
        case 9: RBOX(-W,1.5,-D,W*.4,2.25,-D+.35,37); break;
        } }
      if(bid>=0) rBox(o,inv,lo,hi,bid,t,hit,n);
    }
    if(!office&&!ind&&s2>.45){ // plant
      vec3 pc=vec3(pp.x,1.15,pp.y), oc=o-pc; float bq=dot(oc,dd), cq=dot(oc,oc)-.09, hq=bq*bq-cq;
      if(hq>0.){ float ts=-bq-sqrt(hq); vec3 pn=normalize(oc+dd*ts);
        float leaf=textureLod(tNoise,pn.xy*1.7+s1,1.).g+textureLod(tNoise,pn.zy*3.1,1.).b*.5;
        if(ts>0.&&ts<t&&leaf>.72){ t=ts; hit=38; n=pn; } }
    }
  }

  vec3 h=o+dd*t;
  float fp=px*(1.+t/max(GD,2.));
  float lod=clamp(log2(fp*400.),0.,7.);
  float aa=max(fp,.002);
  float sharp=1.-smoothstep(.01,.05,fp);
  vec2 su=abs(n.x)>.5?h.zy:(abs(n.y)>.5?h.xz:h.xy);
  vec3 wallC=office?vec3(.42,.42,.41):(ind?vec3(.3,.29,.27):rPal(s2*1.37));
  vec3 alb; float emit=0., ao=1.;
  if(hit==1){
    if(office||ind){
      alb=office?vec3(.16,.17,.18)*(.85+.3*h21(floor(h.xz/.5))):vec3(.2,.2,.19)*rTex(2.,h.xz,lod);
    } else {
      vec2 pl=vec2(h.x/.16,h.z/1.3); pl.y+=h11(floor(pl.x))*3.;
      vec2 pf=fract(pl);
      alb=mix(vec3(.2,.13,.08),vec3(.3,.22,.15),s3)*(.8+.35*h21(floor(pl)))*mix(1.,rTex(30.,h.zx*.7,lod),.6);
      alb*=1.-.35*sharp*(1.-smoothstep(0.,.06,min(pf.x,1.-pf.x)));
      vec2 rg=abs(h.xz-vec2(fx,-D+2.3))-vec2(1.3,.9);
      if(lay<2&&max(rg.x,rg.y)<0.) alb=rCloth(s1*2.3+s3)*.9*(max(rg.x,rg.y)>-.1?1.3:1.)*(.9+.2*rTex(29.,h.xz,lod));
    }
    ao=.55+.45*smoothstep(0.,.8,min(W-abs(h.x),h.z+D));
  } else if(hit==2){
    alb=vec3(.5,.5,.48);
    if(office||ind){
      vec2 g=fract(h.xz/vec2(2.4,2.4))-.5;
      emit=step(abs(g.x),.25)*step(abs(g.y),ind?.04:.12);
      vec2 tl=abs(fract(h.xz/.6)-.5); alb*=1.-.15*sharp*step(.47,max(tl.x,tl.y));
    } else {
      vec2 g=h.xz-vec2(0.,-D*.5); emit=lay==1?1.-smoothstep(.22,.25,length(g)):0.;
    }
    ao=.6+.4*smoothstep(0.,.6,min(W-abs(h.x),h.z+D));
  } else if(hit==0||hit==3){
    alb=wallC*mix(1.,rTex(11.,su,lod),.5);
    if(ind) alb*=rTex(34.,su,lod);
    float u=hit==0?h.x:h.z+D*.5, span=hit==0?W:D*.5;
    if(!office&&!ind){
      if(h.y<.12) alb=vec3(.5,.49,.46)*(h.y>.1?.7:1.);
      if(h.y>H-.08) alb=vec3(.5);
      float doorU=hit==0?(fx>0.?-W+.7:W-.7):(s2-.5)*D*.4;
      vec2 dq=vec2(u-doorU,h.y);
      if((hit==0)==(s3>.4)&&abs(dq.x)<.52&&dq.y<2.18){
        if(abs(dq.x)<.44&&dq.y<2.1){
          if(s1>.5){ alb=vec3(.1,.09,.08)*(.6+.8*smoothstep(2.,0.,dq.y)); } // open doorway
          else { alb=mix(vec3(.46,.45,.42),vec3(.25,.17,.11),step(.6,fract(s4*1.6)));
            vec2 pq=abs(vec2(abs(dq.x)-.19,abs(dq.y-1.05)-.48))-vec2(.13,.38);
            alb*=1.-.25*(1.-smoothstep(0.,.015+aa,abs(max(pq.x,pq.y))));
            if(length(dq-vec2(.36,1.))<.035) alb=vec3(.08); }
        } else alb=vec3(.52,.51,.48);
      } else {
        // framed picture
        vec2 c=vec2(hit==0?fx:(s1-.5)*D*.3,1.6), hs=vec2(.35+.3*s3,.28+.15*s2);
        vec2 q=(vec2(u,h.y)-c)/hs;
        if(max(abs(q.x),abs(q.y))<1.&&!(lay==2&&hit==0)){
          float e=max(abs(q.x),abs(q.y));
          if(e>.93) alb=vec3(.05);
          else if(e>.72) alb=vec3(.55);
          else { vec4 a=textureLod(tNoise,q*.08+s1*7.+float(hit)*.3,1.);
            alb=mix(rCloth(s2*3.1),rCloth(s3*5.7+q.y*.1)*1.6,smoothstep(.45,.55,a.r+q.y*.2)); }
        }
      }
    } else if(office&&hit==0){
      vec2 q=vec2(u-fx*.5,h.y-1.5);
      if(abs(q.x)<1.1&&abs(q.y)<.55) alb=max(abs(q.x)/1.1,abs(q.y)/.55)>.95?vec3(.2):vec3(.6)*(.9+.1*step(.6,textureLod(tNoise,q*vec2(.3,1.5),1.).g));
      if(h.y<.1) alb=vec3(.1);
    } else if(office){
      // glazed meeting room along the side
      if(h.y>.1&&h.y<2.5&&s1>.4){ float m=step(abs(fract(h.z/1.4)-.5),.48); alb=mix(vec3(.06),vec3(.14,.16,.17)+(abs(h.y-1.3)<.2?.15:0.),m); }
    }
    ao=.6+.4*smoothstep(0.,.7,min(min(h.y,H-h.y),span-abs(u)));
  } else {
    float grain=rTex(29.,su*2.,lod);
    if(hit==10) alb=vec3(.4,.37,.32);
    else if(hit==11) alb=vec3(.2,.22,.24)*grain;
    else if(hit==12){ alb=vec3(.03); emit=n.z>.5&&s2>.3?.5:0.; }
    else if(hit==13) alb=vec3(.05);
    else if(hit==14) alb=vec3(.32,.32,.31)*(.8+.2*step(.04,fract(h.y/.33)));
    else if(hit==20){ vec2 g=vec2(h.x/1.2,h.y/.65), f=fract(g);
      alb=f.y<.1||f.x<.04?vec3(.12,.14,.2):(f.y<.3+.6*h21(floor(g))?vec3(.3,.22,.14)*(.7+.5*h21(floor(g*vec2(3.,1.)))):vec3(.04)); }
    else if(hit==21) alb=vec3(.32,.24,.15)*rTex(30.,su,lod);
    else if(hit==30){ alb=rCloth(s3*1.9+s1)*grain; alb*=1.-.3*sharp*(1.-smoothstep(0.,.02,abs(fract((h.x-fx)/.7+.5)-.5)*.7)); }
    else if(hit==31) alb=rCloth(s2*4.3)*1.3*grain;
    else if(hit==32) alb=mix(vec3(.14,.09,.06),vec3(.3,.2,.12),s2)*rTex(30.,su,lod);
    else if(hit==33){
      if(n.x>.5){ float row=floor(h.y/.38), fy=fract(h.y/.38); float bk=floor(h.z/.045+h11(row)*9.); float bh=.55+.35*h11(bk+row*31.);
        alb=fy<.08?vec3(.2,.14,.09):(fy<bh?rCloth(h11(bk*1.7+row))*(.6+.8*h11(bk+3.)):vec3(.04));
        alb=mix(vec3(.16,.13,.1),alb,.4+.6*sharp); }
      else alb=vec3(.2,.14,.09);
    }
    else if(hit==34) alb=vec3(.5,.49,.46)*grain;
    else if(hit==35) alb=vec3(.55,.54,.52);
    else if(hit==36){ alb=vec3(.6,.55,.45); emit=1.6; }
    else if(hit==37){ alb=mix(vec3(.42,.41,.38),rCloth(s1*3.3),step(.5,s3)); float g=abs(fract(su.x/.5)-.5); alb*=1.-.4*(1.-smoothstep(0.,.02+aa*2.,.5-g)); }
    else if(hit==39) alb=vec3(.3,.17,.11);
    else alb=vec3(.07,.13,.05)*(.6+.8*textureLod(tNoise,h.xy*4.,1.).g);
    ao=.75+.25*smoothstep(0.,.5,h.y);
  }
  float depth=clamp(-h.z/D,0.,1.);
  // daylight enters through the window and falls off with depth
  vec3 toWin=normalize(vec3(0.,1.6,.5)-h);
  float facing=.35+.75*max(dot(n,toWin),0.);
  if(hit==1) facing=.8; if(hit==2) facing=.5; if(hit==0) facing=.85;
  Room r;
  r.day=alb*facing*ao*mix(1.3,.45,smoothstep(0.,1.,depth));
  // artificial light
  float L;
  if(office||ind) L=.75+.25*n.y;
  else { vec3 tl=lampP-h; float dl=length(tl); L=.3+1.3*max(dot(n,tl/dl)*.7+.3,0.)/(1.+dl*dl*.35); }
  r.lamp=alb*L*ao+vec3(emit);
  return r;
}

// Goods on shelves: rows of boxes and bottles with gaps.
vec3 rGoods(vec2 q, float id, float trade, float sharp){
  float rowH=trade>3.5?.36:.45, row=floor(q.y/rowH), fy=fract(q.y/rowH);
  float wdt=trade>3.5?.09:.12+.1*h11(row+id);
  float col=floor(q.x/wdt), fx=fract(q.x/wdt), k=h21(vec2(floor(col/3.),row)+id);
  float ht=.45+.4*h21(vec2(col,row)+id*1.3);
  vec3 c=mix(rCloth(k*3.7)*1.5,vec3(.45,.42,.38),step(.75,fract(k*7.)));
  c=mix(vec3(lum(c)),c,.8);
  vec3 g=fy<.07?vec3(.3,.28,.25):(fy<ht&&fx>.1?c*(.75+.35*fx)*(abs(fy-ht*.5)<.1?1.3:1.):vec3(.05));
  return mix(vec3(.2,.18,.16),g,.35+.65*sharp);
}

// Shop floor behind a storefront. trade: 0 cafe 1 restaurant 2 retail 3 market 4 bar 5 lobby.
vec3 traceShop(vec3 o, vec3 d, vec3 dim, float id, float trade, float layer, float px){
  float W=dim.x*.5, H=dim.y, D=dim.z;
  float s1=h11(id*3.17+.5), s2=h11(id*7.31+1.7);
  vec3 dd=d+vec3(equal(d,vec3(0.)))*1e-4, inv=1./dd;
  vec3 lim=vec3(dd.x>0.?W:-W,dd.y>0.?H:0.,-D), tt=(lim-o)*inv;
  float t=max(min(min(tt.x,tt.y),tt.z),0.);
  int hit=t==tt.z?0:(t==tt.y?(dd.y>0.?2:1):3);
  vec3 n=hit==0?vec3(0.,0.,1.):hit==1?vec3(0.,1.,0.):hit==2?vec3(0.,-1.,0.):vec3(-sign(dd.x),0.,0.);
  bool food=trade<1.5||(trade>3.5&&trade<4.5), retail=trade>1.5&&trade<3.5, lobby=trade>4.5;
  float cx=(s1-.5)*W*.5;
  if(GD<50.){
    for(int i=0;i<16;i++){
      vec3 lo=vec3(0.),hi=vec3(0.); int bid=-1;
      if(retail){
        float x=(i&1)==0?-min(W*.45,1.6):min(W*.45,1.6);
        if(trade>2.5){ if(i>1) break; RBOX(x-.4,0.,-D+1.6,x+.4,1.6,-2.2,20); }
        else { switch(i>>1){
          case 0: RBOX(x-.6,.7,-3.4,x+.6,.76,-2.4,32); break;
          case 1: RBOX(x-.5,0.,-3.3,x+.5,.7,-2.5,13); break;
          case 2: RBOX(x-.4,.76,-3.2,x-.05,.95,-2.8,30); break;
          case 3: RBOX(x+.1,.76,-3.1,x+.45,.88,-2.7,31); break;
          case 4: RBOX(x-.8,.6,-D+1.4,x+.8,1.5,-D+1.8,33); break;
          case 5: RBOX(x-.8,1.5,-D+1.58,x+.8,1.53,-D+1.62,13); break;
        } if(i>11) break; }
      } else if(lobby){
        if(i>2) break;
        switch(i){
        case 0: RBOX(-1.6,0.,-D+2.5,1.6,1.1,-D+3.2,40); break;
        case 1: RBOX(-W+.6,0.,-3.5,-W+1.4,.45,-1.5,30); break;
        case 2: RBOX(-W+.5,0.,-3.5,-W+.7,.85,-1.5,30); break;
        }
      } else if(i<2){
        if(i==0) RBOX(cx-W*.6,0.,-D+1.3,cx+W*.6,1.02,-D+1.9,41); else RBOX(cx-W*.6-.05,1.02,-D+1.25,cx+W*.6+.05,1.07,-D+2.,35);
      } else {
        int j=(i-2)%7; vec2 p=vec2((i<9?-1.:1.)*min(W*.5,1.8),i<9?-1.6:-2.6);
        switch(j){
          case 0: RBOX(p.x-.4,.72,p.y-.4,p.x+.4,.76,p.y+.4,32); break;
          case 1: RBOX(p.x-.04,0.,p.y-.04,p.x+.04,.72,p.y+.04,13); break;
          case 2: RBOX(p.x-.85,.43,p.y-.2,p.x-.45,.47,p.y+.2,30); break;
          case 3: RBOX(p.x-.88,.47,p.y-.2,p.x-.83,.9,p.y+.2,30); break;
          case 4: RBOX(p.x+.45,.43,p.y-.2,p.x+.85,.47,p.y+.2,30); break;
          case 5: RBOX(p.x+.83,.47,p.y-.2,p.x+.88,.9,p.y+.2,30); break;
          case 6: RBOX(p.x-.15,2.2,p.y-.15,p.x+.15,2.4,p.y+.15,36); break;
        }
      }
      if(bid>=0) rBox(o,inv,lo,hi,bid,t,hit,n);
    }
  }
  vec3 h=o+dd*t;
  float fp=px*(1.+t/max(GD,2.)), lod=clamp(log2(fp*400.),0.,7.), sharp=1.-smoothstep(.015,.08,fp);
  vec2 su=abs(n.x)>.5?h.zy:(abs(n.y)>.5?h.xz:h.xy);
  vec3 wallC=lobby?vec3(.34,.33,.31):trade>3.5?vec3(.16,.12,.1):retail?vec3(.36,.35,.33):rPal(s2)*.8;
  vec3 alb; float L=.8, emit=0.;
  if(hit==1){
    if(food){ vec2 pl=vec2(h.x/.18,h.z/1.4); pl.y+=h11(floor(pl.x))*3.; alb=vec3(.2,.14,.1)*(.8+.35*h21(floor(pl)))*mix(1.,rTex(30.,h.zx*.7,lod),.5); }
    else { vec2 tl=h.xz/(lobby?1.2:.6), f=abs(fract(tl)-.5); alb=(lobby?vec3(.32,.31,.3):vec3(.28,.28,.27))*(.9+.15*h21(floor(tl)))*(1.-.2*sharp*step(.48,max(f.x,f.y))); }
    L=.7;
  } else if(hit==2){
    alb=food?vec3(.16,.14,.12):vec3(.4);
    vec2 g=fract(h.xz/vec2(1.8,2.))-.5;
    emit=food?0.:step(abs(g.x),.25)*step(abs(g.y),.05)*1.2;
    L=.6;
  } else if(hit==0||hit==3){
    float u=hit==0?h.x:h.z;
    alb=wallC*mix(1.,rTex(11.,su,lod),.5);
    L=hit==0?1.:.75;
    if(retail&&h.y>.3&&h.y<2.4){
      float bay=fract(u/2.4);
      if(trade>2.5||hit==3) alb=bay<.04?wallC*.6:rGoods(vec2(u,h.y-.3),id+float(hit),trade,sharp);
      else if(h.y<1.9) alb=rGoods(vec2(u*.6,h.y*.75),id,trade,sharp);
    } else if(food){
      if(h.y<1.) alb=vec3(.14,.1,.07)*rTex(30.,su,lod)*(.85+.15*step(.05,fract(u/.6)));
      if(hit==0&&h.y>1.2&&h.y<2.5&&abs(u-cx)<W*.6){
        if(trade>.5) alb=rGoods(vec2(u,h.y-1.2),id,4.,sharp);
        else { vec2 q=vec2(fract((u-cx)/1.),(h.y-1.5)/.8); if(q.y>0.&&q.y<1.&&q.x>.06) alb=vec3(.04)+.25*step(.6,fract(q.y*8.))*step(.3,h21(floor(vec2(q.x*6.,q.y*8.))))*step(.15,q.x)*step(q.x,.85); }
      } else if(hit==3){
        vec2 q=vec2(fract(u/2.5)-.5,(h.y-1.7)/.8);
        if(abs(q.x)<.16&&abs(q.y)<.5){ vec3 ph=textureLod(tRoom,vec3(.5+q.x,.5-q.y*.15,layer),1.).rgb; alb=max(abs(q.x)/.16,abs(q.y)*2.)>.9?vec3(.05):mix(vec3(lum(ph)),ph,.5)*.8; }
      }
    } else {
      vec2 f=abs(fract(vec2(u/1.2,h.y/1.5))-.5); alb*=(1.-.2*step(.49,max(f.x,f.y)))*rTex(35.,su*.5,lod);
      if(hit==0){ float e=fract((u+.9)/1.8)-.5; if(abs(u)<2.7&&h.y<2.4) alb=abs(e)<.3?vec3(.3,.3,.31)*(.8+.3*e)*(abs(e)<.005?.3:1.):vec3(.12); 
        if(abs(u)<2.7&&h.y>2.6&&h.y<2.7) emit=.8; }
    }
    L*=.65+.35*smoothstep(0.,.8,min(h.y,H-h.y));
  } else {
    L=.55+.5*max(n.y,0.)+.3*max(n.z,0.);
    if(hit==20) alb=abs(n.y)>.5?vec3(.3):rGoods(vec2(su.x,h.y),id+5.,trade,sharp);
    else if(hit==13) alb=vec3(.05);
    else if(hit==30) alb=rCloth(s1*2.7)*1.2;
    else if(hit==31) alb=rCloth(s2*3.1)*1.4;
    else if(hit==32) alb=vec3(.26,.18,.12)*rTex(30.,su,lod);
    else if(hit==33){ float c=floor(h.x/.07); alb=h.y<.6+.4*h11(c)?wallC*.4:rCloth(h11(floor(c/4.)+id))*1.3*(.7+.4*fract(h.x/.07)); }
    else if(hit==35) alb=vec3(.45,.44,.42);
    else if(hit==36){ alb=vec3(.3); emit=n.y<-.5?1.5:.5; }
    else if(hit==40) alb=h.y>1.05?vec3(.5):vec3(.22,.2,.18)*(.85+.15*step(.1,fract(h.x/.2)));
    else alb=vec3(.16,.11,.08)*(.8+.2*step(.08,fract(h.x/.15)))*rTex(30.,su,lod);
  }
  return alb*L*mix(1.,.7,clamp(-h.z/D,0.,1.))+vec3(1.,.92,.8)*emit;
}
#undef RBOX
`;
