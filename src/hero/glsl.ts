export const NOISE = /* glsl */`
float hHash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float hNoise(vec3 x){
  vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hHash(i),hHash(i+vec3(1,0,0)),f.x),mix(hHash(i+vec3(0,1,0)),hHash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hHash(i+vec3(0,0,1)),hHash(i+vec3(1,0,1)),f.x),mix(hHash(i+vec3(0,1,1)),hHash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float hFbm(vec3 p){ return 0.55*hNoise(p)+0.3*hNoise(p*2.03+7.1)+0.15*hNoise(p*4.01+3.7); }
float hHash2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float hNoise2(vec2 x){ vec2 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(hHash2(i),hHash2(i+vec2(1,0)),f.x),mix(hHash2(i+vec2(0,1)),hHash2(i+vec2(1,1)),f.x),f.y); }
float hFbm2(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<4;i++){ s+=a*hNoise2(p); p=p*2.03+vec2(1.7,9.2); a*=0.5;} return s; }
`;
