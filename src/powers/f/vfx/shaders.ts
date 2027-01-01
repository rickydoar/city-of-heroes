import { NOISE } from './glsl';

const HEAD = /* glsl */`${NOISE}
uniform vec3 uColor; uniform vec3 uColor2; uniform float uAlpha; uniform float uT; uniform float uSeed; uniform float uPower; uniform float uMode; uniform float uDark;
uniform vec3 uLight; uniform vec3 uSunDir; uniform vec3 uSunCol;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vDisp;
// thin bright filament where two warped noise fields cross
float filament(vec2 uv, float w){ float a = nz(uv).r; float b = nz(uv*1.7+0.31).a; return exp(-abs(a-b)*w); }
vec3 hotRamp(float h){ vec3 c = mix(uColor*0.2, uColor, smoothstep(0.0,0.5,h)); c = mix(c, uColor2*1.3, smoothstep(0.45,0.9,h)); return mix(c, vec3(2.0), smoothstep(0.9,1.4,h)); }
`;
const VARY = 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vDisp;\n';

const plainVert = /* glsl */`${VARY}
void main(){ vUv=uv; vP=position; vDisp=0.0; vec4 w=modelMatrix*vec4(position,1.0); vN=normalize(mat3(modelMatrix)*normal); vV=cameraPosition-w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;

const dispVert = /* glsl */`uniform sampler2D uNoise; uniform float uTime;
vec4 tri(vec3 p){ return (texture2D(uNoise, p.xy) + texture2D(uNoise, p.zy+0.37) + texture2D(uNoise, p.xz+0.71)) / 3.0; }
${VARY}
uniform float uDisp; uniform float uSeed; uniform float uT;
void main(){ vUv=uv; vP=position;
  vec4 n = tri(position*0.35 + uSeed*3.1 + vec3(0.0,-uTime*0.2,uTime*0.08));
  vDisp = (n.r-0.5)*2.0 + (n.a-0.5);
  vec3 p = position + normal*vDisp*uDisp;
  vec4 w=modelMatrix*vec4(p,1.0); vN=normalize(mat3(modelMatrix)*normal); vV=cameraPosition-w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;

// 0 scorch, 1 contaminated ground, 2 pressure front, 3 electrified surface, 4 light pool, 5 vortex, 6 gathering charge, 7 molten
const decalFrag = /* glsl */`${HEAD}
uniform sampler2D uScorch; uniform sampler2D uScorchGlow; uniform float uHasScorch;
void main(){
  vec2 q = vUv*2.0-1.0; float r = length(q); if (r>1.0) discard;
  float ang = atan(q.y,q.x)/6.2831;
  vec2 o = vec2(uSeed*3.7, uSeed*1.3);
  vec4 n = nz(q*0.6+o); vec4 n2 = nz(q*2.3+o*1.7); vec4 n3 = nz(q*6.0+o);
  float edge = smoothstep(1.0,0.7,r);
  vec3 c = vec3(0.0); float a = 0.0;
  if (uMode < 0.5 && uHasScorch > 0.5) {
    vec4 t = texture2D(uScorch, vUv); vec4 e = texture2D(uScorchGlow, vUv);
    a = t.a*0.9;
    float heat = pow(1.0-uT, 5.0);
    float em = max(e.r, max(e.g, e.b)) * (e.a > 0.0 ? e.a : 1.0);
    c = hotRamp(em*heat*1.4)*em*heat*1.5 + t.rgb*t.rgb*a*0.5;
  } else if (uMode < 0.5) {
    // radial blast soot with branching burn figure
    float rays = nz(vec2(ang*4.0, r*0.25)+o).r;
    float soot = smoothstep(0.95,0.15,r + (n.r-0.5)*0.6 + (rays-0.5)*0.5 + (n3.a-0.5)*0.15);
    vec2 w = vec2(ang*3.0 + (n.r-0.5)*0.3, r*0.7);
    float fig = filament(w+o, 60.0)*smoothstep(0.9,0.2,r+(n2.r-0.5)*0.4);
    a = clamp(soot*(0.75+0.3*n2.a) + fig*0.5, 0.0, 0.92);
    float heat = pow(1.0-uT, 6.0);
    float embers = smoothstep(0.62,0.8,n3.r*0.6+n2.g*0.5)*soot;
    c = hotRamp(heat*(fig+embers)*1.2)*(fig*0.8+embers)*heat;
    c += vec3(0.012)*a;
  } else if (uMode < 1.5) {
    vec2 w = q + (nz(q*0.35+o+uTime*0.015).ra-0.5)*0.7;
    vec4 m = nz(w*0.6+o-uTime*0.01);
    float body = smoothstep(1.0, 0.45, r+(n.r-0.5)*0.6);
    float stain = smoothstep(0.3,0.7,m.r+body*0.3)*body;
    float breathe = 0.75+0.25*sin(uTime*1.7 + m.a*6.0);
    float seep = smoothstep(0.5,0.85,m.r*0.7+n2.r*0.45)*breathe;
    float speck = smoothstep(0.72,0.9,n3.a*0.7+n2.g*0.5)*(0.5+0.5*sin(uTime*3.0+n3.r*40.0));
    c = (uColor*seep*seep*0.7 + uColor*seep*0.25 + uColor2*speck*0.8 + uColor*0.06)*body*stain;
    a = stain*0.5; c += uColor*0.01*a;
  } else if (uMode < 2.5) {
    float R = 0.1+0.85*(1.0-pow(1.0-uT,3.0));
    float d = r - R + (n.r-0.5)*0.25 + (n2.a-0.5)*0.08;
    float front = smoothstep(0.05,0.0,d)*smoothstep(-0.4,0.0,d);
    float breakup = smoothstep(0.3,0.8,nz(vec2(ang*5.0,r*0.5-uT)+o).r+n2.r*0.3);
    float f = (1.0-uT)*(1.0-uT);
    c = uColor*front*breakup*f*0.25;
    a = front*breakup*f*0.25; c += uLight*0.25*a;
  } else if (uMode < 3.5) {
    float fr = floor(uTime*18.0);
    vec2 j = vec2(h11(fr), h11(fr+7.0));
    vec2 w = q*0.9 + (n.ra-0.5)*0.6;
    float gate = smoothstep(0.55,0.75,nz(q*0.5+j).r);
    float l1 = filament(w+floor(fr/3.0)*0.37, 90.0)*gate;
    float l2 = filament(w*2.1+j, 110.0)*gate*0.3;
    float body = smoothstep(1.0,0.4,r+(n.r-0.5)*0.5);
    float fl = 0.6+0.4*h11(fr*1.3);
    c = (uColor*(l1*1.2+l2+gate*0.03) + vec3(1.0)*l1*l1)*body*fl;
  } else if (uMode < 4.5) {
    c = uColor*(0.08/(r*r+0.08)-0.074)*edge*0.5;
  } else if (uMode < 5.5) {
    float sw = ang + r*0.8 - uTime*0.35;
    vec4 m = nz(vec2(sw*2.0, r*0.5+uTime*0.25)+o);
    vec4 m2 = nz(vec2(sw*4.0+m.r*0.3, r*1.2+uTime*0.4)+o);
    float body = smoothstep(1.0,0.5,r+(n.r-0.5)*0.3);
    float streak = smoothstep(0.6,1.0,m.r*0.6+m2.g*0.6)*smoothstep(0.9,0.3,r);
    c = (uColor*streak*0.5 + uColor2*streak*smoothstep(0.6,0.1,r)*0.5)*body;
    a = body*uDark*smoothstep(1.0,0.0,r+(n.r-0.5)*0.4)*(0.5+0.5*m.r);
  } else if (uMode < 6.5) {
    float body = smoothstep(1.0,0.5,r+(n.r-0.5)*0.5);
    float inward = nz(vec2(ang*6.0, r*0.6+uTime*0.8)+o).g;
    float fill = smoothstep(uT+0.1,uT-0.3,r);
    c = uColor*(smoothstep(0.5,0.9,inward)*0.5*(0.4+fill) + 0.08*fill)*body*(0.5+uT);
    a = body*0.2*fill;
  } else {
    // slag: dark crust broken by sparse, irregular fissures and a few hot pockets
    float body = smoothstep(1.0,0.45,r+(n.r-0.5)*0.7);
    vec2 w = q + (n.ra-0.5)*0.35 + (n2.ra-0.5)*0.08;
    vec4 m = nz(w*1.6+o);
    float gate = smoothstep(0.42,0.68,nz(q*0.9+o*2.0).r + (0.5-r)*0.35);
    float fiss = smoothstep(0.07,0.0,m.b + (n3.r-0.5)*0.06)*gate;
    float halo = smoothstep(0.3,0.0,m.b)*gate*0.25;
    float pocket = smoothstep(0.62,0.8,nz(w*2.2+o).r*0.75+n3.a*0.35+(0.4-r)*0.4);
    float heat = max(fiss, pocket*0.8)*(0.8+0.2*sin(uTime*1.5+n.r*12.0))*(1.0-uT*0.7)*body;
    c = (hotRamp(heat*0.95)*heat + uColor*halo*0.3*body*(1.0-uT))*1.2;
    a = body*0.8; c += vec3(0.02)*a*(0.4+n3.r);
  }
  gl_FragColor = vec4(clamp(c*uPower*uAlpha*edge,0.0,40.0)*uGain, a*uAlpha*edge);
}`;

// 0 plasma core, 1 field, 2 pressure shell, 3 (unused fireball), 4 lightless core, 5 ionized haze
const shellFrag = /* glsl */`${HEAD}
void main(){
  vec3 N = normalize(vN), V = normalize(vV);
  float ndv = clamp(abs(dot(N,V)),0.0,1.0); float fr = 1.0-ndv;
  vec3 p = normalize(vP);
  vec4 n = tri(p*0.45+uSeed*2.0+vec3(uTime*0.12,-uTime*0.25,0.0));
  vec4 n2 = tri(p*1.2+uSeed+vec3(0.0,uTime*0.4,uTime*0.2));
  float soft = smoothstep(0.0,0.6,ndv);
  vec3 c = vec3(0.0); float a = 0.0;
  if (uMode < 0.5) {
    float fl = floor(uTime*20.0);
    vec4 j = tri(p*0.6+h11(fl+uSeed)*5.0);
    float arc = exp(-abs(j.r-n.r)*40.0);
    float core = pow(ndv,4.0);
    float body = pow(ndv,1.5)*(0.5+ (n.r-0.5)*2.0+0.5);
    c = hotRamp(core*1.0+body*0.3)*max(body,0.0)*0.8 + mix(uColor,vec3(1.0),0.5)*arc*soft*1.2;
  } else if (uMode < 1.5) {
    float wisp = smoothstep(0.5,0.75,n.r*0.6+n2.g*0.6);
    float fil = exp(-abs(n.r-n2.a)*50.0)*smoothstep(0.45,0.6,n.a);
    float base = smoothstep(0.3,0.0,abs(p.y)+(n.r-0.5)*0.3);
    c = uColor*(pow(fr,3.0)*0.5*(0.4+n.r) + wisp*0.12 + fil*0.5 + base*0.25)*smoothstep(0.0,0.15,ndv);
  } else if (uMode < 2.5) {
    float f = (1.0-uT)*(1.0-uT);
    float m = smoothstep(0.42+uT*0.2, 0.7+uT*0.2, n.r+ (n2.a-0.5)*0.5);
    float rim = pow(fr,2.0)*smoothstep(0.0,0.3,ndv);
    c = uColor*rim*m*f*0.5;
    a = rim*m*f*0.18; c += uLight*0.5*a;
  } else if (uMode < 3.5) {
    float heat = clamp((1.0-uT)*1.3 + (n.r-0.5)*2.5 + ndv*0.3, 0.0, 1.5);
    float body = smoothstep(0.1,0.7,ndv+(n.a-0.5)*1.2);
    c = hotRamp(heat)*smoothstep(0.2,0.7,heat)*body; a = body*uDark*(1.0-uT);
  } else if (uMode < 4.5) {
    float sw = atan(p.z,p.x)/6.2831;
    vec4 m = nz(vec2(sw*2.0+p.y*0.8-uTime*0.6, p.y*0.7+uSeed));
    float rim = pow(fr,4.0);
    float disk = smoothstep(0.55,0.9,m.g+m.r*0.3)*pow(fr,1.5);
    c = (uColor*rim*1.6 + uColor2*disk*0.8 + vec3(1.0)*pow(fr,10.0))*smoothstep(0.0,0.08,ndv);
    a = smoothstep(0.0,0.2,ndv);
  } else {
    float wisp = smoothstep(0.48,0.72,n.r*0.55+n2.g*0.55+n2.r*0.2);
    c = mix(uColor,uColor2,n2.r*0.5)*wisp*soft*(0.25+fr)*0.6;
  }
  gl_FragColor = vec4(clamp(c*uPower*uAlpha,0.0,40.0)*uGain, a*uAlpha);
}`;

// 0 beam, 1 rising column, 2 vortex column, 3 spray cone
const beamFrag = /* glsl */`${HEAD}
void main(){
  vec3 N = normalize(vN), V = normalize(vV);
  float ndv = clamp(abs(dot(N,V)),0.0,1.0);
  float y = vUv.y; float x = vUv.x;
  // mirror-free cylindrical lookup
  vec3 c; float a = 0.0;
  if (uMode < 0.5) {
    vec4 n = nz(vec2(x*2.0+uSeed, y*2.0-uTime*4.0));
    vec4 n2 = nz(vec2(x*4.0+n.r*0.2, y*5.0-uTime*7.0+uSeed));
    float ends = smoothstep(0.0,0.02,y)*smoothstep(1.0,0.98,y)*smoothstep(2.0,10.0,length(vV));
    float core = pow(ndv,10.0);
    float body = pow(ndv,3.0)*(0.35+n.r*0.9);
    float fil = exp(-abs(n2.r-n.a)*30.0)*ndv;
    float flick = 0.85+0.15*sin(uTime*60.0+y*10.0);
    c = (uColor*body*0.5 + uColor2*fil*0.4 + mix(uColor2,vec3(1.0),0.6)*core*1.2)*ends*flick;
  } else if (uMode < 1.5) {
    vec4 n = nz(vec2(x*3.0+uSeed, y*0.7-uTime*0.5));
    vec4 n2 = nz(vec2(x*5.0+n.r*0.4, y*1.5-uTime*0.9));
    float fade = pow(1.0-y,2.0)*smoothstep(0.0,0.08,y);
    c = mix(uColor,uColor2,pow(ndv,6.0)*0.5)*(0.15+smoothstep(0.4,0.9,n.r*0.6+n2.g*0.6))*fade*pow(ndv,3.0)*0.3;
  } else if (uMode < 2.5) {
    vec4 n = nz(vec2(x*2.0 - uTime*0.8 + y, y*1.0-uTime*0.4+uSeed));
    vec4 n2 = nz(vec2(x*4.0 - uTime*1.3 + y*2.0, y*2.5+uSeed+n.r*0.3));
    float m = smoothstep(0.3,0.85,n.r*0.7+n2.a*0.5);
    float fade = smoothstep(0.0,0.1,y)*smoothstep(1.0,0.6,y)*smoothstep(0.0,0.8,ndv);
    a = m*fade*uDark;
    float lit = 0.4+0.6*max(dot(N,uSunDir)*0.5+0.5,0.0);
    c = vec3(0.32,0.3,0.28)*(uLight*0.6+uSunCol*lit*0.5)*a*(0.6+n2.r*0.8) + uColor*smoothstep(0.6,0.95,n2.g)*m*fade*0.5;
    gl_FragColor = vec4((c)*uAlpha*vec3(1.0), a*uAlpha); return;
  } else {
    vec4 n = nz(vec2(x*3.0+uSeed, y*1.0-uTime*2.2));
    vec4 n2 = nz(vec2(x*6.0+n.r*0.3, y*2.0-uTime*3.2));
    float fade = smoothstep(1.0,0.3,y+(n.r-0.5)*0.6)*smoothstep(0.0,0.1,y)*pow(ndv,1.5);
    c = mix(uColor2,uColor,smoothstep(0.0,0.5,y))*smoothstep(0.3,0.9,n.r*0.6+n2.g*0.6)*fade*0.8;
  }
  gl_FragColor = vec4(clamp(c*uPower*uAlpha,0.0,40.0)*uGain, a*uAlpha);
}`;

export const SHADERS = {
  decal: { vert: plainVert, frag: decalFrag },
  shell: { vert: dispVert, frag: shellFrag },
  beam: { vert: plainVert, frag: beamFrag },
};
