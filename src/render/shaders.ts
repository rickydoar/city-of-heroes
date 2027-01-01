import { MAX_WAVES } from './fx';

export const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const COMMON = /* glsl */ `
varying vec2 vUv;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

const DEPTH = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uNearFar;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
float viewZ(float d) { float n = uNearFar.x, f = uNearFar.y; return (n * f) / (f - d * (f - n)); }
vec3 viewPos(vec2 uv, float d) {
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
vec3 viewRay(vec2 uv) {
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  return normalize(p.xyz / p.w);
}`;

export const COPY_DEPTH = /* glsl */ `${COMMON}
uniform sampler2D tDepth;
void main() { gl_FragColor = vec4(texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r, 0.0, 0.0, 1.0); }`;

const NORMAL = /* glsl */ `
uniform vec2 uTexel;
uniform mat4 uProj;
uniform float uFrame;
float tnoise(vec2 p) { return fract(ign(p) + uFrame * 0.61803398875); }
// Reconstruct at texel centers; half-res pixels otherwise sit on texel corners and yield noisy normals.
vec2 snap(vec2 uv) { return (floor(uv / uTexel + 0.01) + 0.5) * uTexel; }
vec3 posAt(vec2 uv) { uv = snap(uv); return viewPos(uv, textureLod(tDepth, uv, 0.0).r); }
vec3 normalAt(vec2 uv, vec3 P) {
  vec2 ox = vec2(uTexel.x, 0.0), oy = vec2(0.0, uTexel.y);
  vec3 r = posAt(uv + ox) - P, l = P - posAt(uv - ox);
  vec3 t = posAt(uv + oy) - P, b = P - posAt(uv - oy);
  return normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(t.z) < abs(b.z) ? t : b));
}
vec2 toUV(vec3 p) { vec4 c = uProj * vec4(p, 1.0); return c.xy / c.w * 0.5 + 0.5; }
`;

/** GTAO (r), screen-space contact shadows (g), linear depth (b). */
export const AO = /* glsl */ `${COMMON}${DEPTH}${NORMAL}
uniform float uProjScale;
uniform vec3 uSunView;
void main() {
  vec2 cuv = snap(vUv);
  float d = textureLod(tDepth, cuv, 0.0).r;
  if (d >= 0.9999999) { gl_FragColor = vec4(1.0, 1.0, 60000.0, 1.0); return; }
  vec3 P = viewPos(cuv, d);
  float z = -P.z;
  if (z > 600.0) { gl_FragColor = vec4(1.0, 1.0, z, 1.0); return; }
  vec3 N = normalAt(cuv, P);
  vec3 V = normalize(-P);
  float n1 = tnoise(gl_FragCoord.xy), n2 = tnoise(gl_FragCoord.yx + 17.0);
  float aspect = uTexel.x / uTexel.y;

  // Horizon-based GTAO with a radius that grows gently with distance.
  float radius = clamp(2.0 + max(z - 40.0, 0.0) * 0.04, 2.0, 10.0);
  float sr = min(radius * uProjScale / z, 0.15);
  float vis = 0.0;
  for (int s = 0; s < AO_SLICES; s++) {
    float phi = (float(s) + n1) / float(AO_SLICES) * 3.14159;
    vec2 dir = vec2(cos(phi), sin(phi));
    vec3 D = vec3(dir, 0.0);
    vec3 ortho = D - dot(D, V) * V;
    vec3 axis = normalize(cross(ortho, V));
    vec3 pn = N - axis * dot(N, axis);
    float pl = length(pn);
    float cosN = clamp(dot(pn, V) / max(pl, 1e-4), -1.0, 1.0);
    float n = sign(dot(ortho, pn)) * acos(cosN);
    vec2 hc;
    for (int side = 0; side < 2; side++) {
      float sg = side == 0 ? -1.0 : 1.0;
      float lowc = cos(n + sg * 1.5708);
      float h = lowc;
      for (int i = 0; i < AO_STEPS; i++) {
        float t = (float(i) + n2) / float(AO_STEPS);
        t = t * t + 0.02;
        vec2 uv = cuv + sg * dir * vec2(aspect, 1.0) * max(t * sr, uTexel.y * 1.5);
        vec3 v = posAt(uv) - P;
        float l = length(v);
        float c = dot(v, V) / max(l, 1e-4);
        float w = clamp(1.0 - (l / radius - 0.4) / 0.8, 0.0, 1.0);
        h = max(h, mix(lowc, c, w));
      }
      hc[side] = h;
    }
    float h0 = n + max(-acos(clamp(hc.x, -1.0, 1.0)) - n, -1.5708);
    float h1 = n + min(acos(clamp(hc.y, -1.0, 1.0)) - n, 1.5708);
    float sn = sin(n);
    float a0 = (cosN + 2.0 * h0 * sn - cos(2.0 * h0 - n)) * 0.25;
    float a1 = (cosN + 2.0 * h1 * sn - cos(2.0 * h1 - n)) * 0.25;
    vis += pl * (a0 + a1);
  }
  vis = clamp(vis / float(AO_SLICES), 0.0, 1.0);
  vis = pow(vis, 1.3);
  vis = mix(vis, 1.0, smoothstep(300.0, 600.0, z));

  float sh = 1.0;
  #if CS_STEPS > 0
  float nl = dot(N, uSunView);
  if (z < 80.0 && nl > 0.05) {
    float len = 0.35 + z * 0.025;
    float px = z * uTexel.y / uProjScale; // world size of one pixel
    float graze = px / max(abs(dot(N, V)), 0.1);
    vec3 o = P + N * (0.015 + px * 1.5);
    for (int i = 0; i < CS_STEPS; i++) {
      float t = (float(i) + n2) / float(CS_STEPS);
      vec3 q = o + uSunView * len * t;
      vec2 uv = toUV(q);
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      float dz = -q.z - viewZ(textureLod(tDepth, uv, 0.0).r);
      if (dz > 0.01 + graze * 1.5 && dz < 0.25 + z * 0.02) { sh = t * 0.6; break; }
    }
    sh = mix(sh, 1.0, max(smoothstep(50.0, 80.0, z), 1.0 - smoothstep(0.05, 0.2, nl)));
  }
  #endif
  gl_FragColor = vec4(vis, sh, z, 1.0);
}`;

export const AO_BLUR = /* glsl */ `${COMMON}
uniform sampler2D tAO;
uniform vec2 uDir;
void main() {
  vec4 c = texture2D(tAO, vUv);
  vec2 sum = c.rg; float wsum = 1.0;
  for (int i = -3; i <= 3; i++) {
    if (i == 0) continue;
    vec4 v = texture2D(tAO, vUv + uDir * float(i));
    float w = (1.0 - abs(float(i)) * 0.22) * max(0.0, 1.0 - abs(v.b - c.b) / (c.b * 0.03 + 0.03));
    sum += v.rg * w; wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, c.b, 1.0);
}`;

/** Screen-space reflections, output premultiplied by confidence. */
export const SSR = /* glsl */ `${COMMON}${DEPTH}${NORMAL}
uniform sampler2D tColor;
uniform sampler2D tHist;
uniform mat4 uReproj;
void main() {
  vec4 src = textureLod(tColor, vUv, 0.0);
  float rough = src.a - 2.0;
  if (rough < -0.01 || rough > 0.6) { gl_FragColor = vec4(0.0); return; }
  vec2 cuv = snap(vUv);
  float d = textureLod(tDepth, cuv, 0.0).r;
  vec3 P = viewPos(cuv, d);
  float z = -P.z;
  if (z > 360.0) { gl_FragColor = vec4(0.0); return; }
  vec3 N = normalAt(cuv, P);
  vec3 V = normalize(P);
  float n1 = tnoise(gl_FragCoord.xy), n2 = tnoise(gl_FragCoord.yx * 1.3 + 31.0);
  float a = rough * rough;
  vec3 j = vec3(cos(n1 * 6.2832), sin(n1 * 6.2832), (n2 - 0.5) * 2.0) * a * 1.2;
  vec3 R = reflect(V, normalize(N + j));
  if (dot(R, N) < 0.02) R = reflect(V, N);

  float maxD = 50.0 + z * 2.0;
  if (R.z > 0.0) maxD = min(maxD, (z - uNearFar.x * 1.5) / R.z);
  vec3 o = P + N * (0.03 + z * 0.004);
  float prevT = 0.0, hitT = -1.0;
  for (int i = 0; i < SSR_STEPS; i++) {
    float u = (float(i) + n2) / float(SSR_STEPS);
    float t = maxD * u * u + 0.05;
    vec3 q = o + R * t;
    vec2 uv = toUV(q);
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
    float sd = textureLod(tDepth, uv, 0.0).r;
    float dz = -q.z - viewZ(sd);
    if (dz > 0.02 + t * 0.01 && sd < 0.9999999) {
      float thick = max(0.3 + z * 0.02, abs(R.z) * (t - prevT) * 1.2 + 0.2);
      if (dz < thick) {
        float lo = prevT, hi = t;
        for (int k = 0; k < 5; k++) {
          float m = (lo + hi) * 0.5; vec3 qm = o + R * m;
          if (-qm.z > viewZ(textureLod(tDepth, toUV(qm), 0.0).r)) hi = m; else lo = m;
        }
        vec3 qh = o + R * hi;
        float err = -qh.z - viewZ(textureLod(tDepth, toUV(qh), 0.0).r);
        vec3 H = o + R * hi;
        // Reject self-hits on the same plane and grazing back faces.
        if (err < 0.2 + (-qh.z) * 0.015 && dot(H - P, N) > 0.05 + hi * 0.03) { hitT = hi; break; }
      }
    }
    prevT = t;
  }
  vec4 res = vec4(0.0);
  if (hitT > 0.0) {
    vec2 uv = toUV(o + R * hitT);
    vec2 e = smoothstep(0.0, 0.08, uv) * smoothstep(1.0, 0.92, uv);
    float conf = e.x * e.y * (1.0 - smoothstep(0.7, 1.0, hitT / maxD)) * (1.0 - smoothstep(0.2, 0.7, R.z)) * (1.0 - smoothstep(260.0, 360.0, z));
    vec3 c = textureLod(tColor, uv, 0.0).rgb;
    if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
    c = min(c, vec3(16.0));
    res = vec4(c * conf, conf);
  }
  vec4 pc = uReproj * vec4(P, 1.0);
  vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
  if (pc.w > 0.0 && all(greaterThan(puv, vec2(0.0))) && all(lessThan(puv, vec2(1.0)))) {
    vec4 h = textureLod(tHist, puv, 0.0);
    res = mix(h, res, mix(0.5, 0.15, smoothstep(0.05, 0.4, rough)));
  }
  gl_FragColor = res;
}`;

/** Raymarched marine fog banks. */
export const FOG = /* glsl */ `${COMMON}${DEPTH}
uniform vec3 uLightDir;
uniform samplerCube tSky;
uniform sampler2D tNoise;
uniform vec4 uBank; // front x, top height, density, coverage boost
uniform vec4 uTongue; // golden gate channel: z center, half width, reach, unused
uniform vec2 uWind;
uniform vec3 uFogLit;
uniform vec3 uFogAmb;
uniform float uTime;
uniform float uFrame;

float bankMask(vec2 p) {
  float warp = textureLod(tNoise, p / 9000.0 + 0.3, 0.0).r - 0.5;
  float x = p.x + warp * 2600.0;
  float m = smoothstep(uBank.x + 900.0, uBank.x - 1400.0, x);
  float ch = 1.0 - smoothstep(uTongue.y * 0.4, uTongue.y * 1.3, abs(p.y - uTongue.x + warp * 900.0));
  m = max(m, ch * smoothstep(uBank.x + uTongue.z, uBank.x + uTongue.z - 2500.0, x));
  return clamp(m + uBank.w, 0.0, 1.0);
}
float density(vec3 p, bool detail) {
  float m = bankMask(p.xz);
  if (m <= 0.001) return 0.0;
  vec2 q = p.xz + uWind;
  float n = textureLod(tNoise, q / 3200.0, 0.0).r;
  float n2 = textureLod(tNoise, q / 1100.0 + 0.37, 0.0).g;
  float top = uBank.y * (0.35 + 0.9 * n) * mix(0.35, 1.0, m) + (n2 - 0.5) * uBank.y * 0.35;
  float h = (top - p.y) / (uBank.y * 0.45);
  if (h <= 0.0) return 0.0;
  float d = smoothstep(0.0, 1.0, h) * m;
  if (detail) {
    float e = textureLod(tNoise, (q + p.y * vec2(0.7, 0.4)) / 380.0 + uTime * 0.004, 0.0).b;
    d = clamp(d * 1.3 - e * 0.55 * (1.0 - d * 0.6), 0.0, 1.0);
  }
  return d * smoothstep(0.25, 0.6, n + m * 0.45);
}

void main() {
  float d = texture2D(tDepth, vUv).r;
  vec3 vr = viewRay(vUv);
  float z = d >= 0.9999999 ? 30000.0 : viewZ(d);
  float maxT = min(z / max(-vr.z, 1e-3), 16000.0);
  vec3 rd = normalize(mat3(uCamWorld) * vr);
  float topY = uBank.y * 1.5;
  float t0 = 0.0, t1 = maxT;
  if (abs(rd.y) > 1e-4) {
    float ta = (topY - uCamPos.y) / rd.y;
    float tb = (-20.0 - uCamPos.y) / rd.y;
    t0 = max(0.0, min(ta, tb));
    t1 = min(maxT, max(ta, tb));
  } else if (uCamPos.y > topY) t1 = -1.0;
  vec3 acc = vec3(0.0);
  float T = 1.0;
  if (t1 > t0 && uBank.z > 0.0) {
    t1 = min(t1, t0 + 9000.0);
    float j = fract(ign(gl_FragCoord.xy) + uFrame * 0.618);
    float c = dot(rd, uLightDir);
    float g = 0.6;
    float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) * 0.25;
    float prev = t0;
    vec3 skyC = min(textureLod(tSky, normalize(vec3(rd.x, max(rd.y, 0.015), rd.z)), 2.0).rgb, vec3(8.0));
    for (int i = 0; i < FOG_STEPS; i++) {
      float u = (float(i) + j) / float(FOG_STEPS);
      float t = mix(t0, t1, u * u * 0.6 + u * 0.4);
      float u2 = (float(i) + 1.0) / float(FOG_STEPS);
      float tn = mix(t0, t1, u2 * u2 * 0.6 + u2 * 0.4);
      float dt = tn - prev; prev = tn;
      vec3 p = uCamPos + rd * t;
      float den = density(p, true);
      if (den > 0.002) {
        float sh = density(p + uLightDir * 70.0, false) + density(p + uLightDir * 200.0, false);
        float lit = exp(-sh * 1.6);
        float hgt = clamp(p.y / uBank.y, 0.0, 1.0);
        vec3 L = uFogAmb * (0.55 + 0.6 * hgt) + uFogLit * lit * (0.55 + phase * 1.6);
        float ft = t * 0.00024; L = mix(L, skyC, 1.0 - exp(-ft * ft));
        float a = exp(-den * uBank.z * dt);
        acc += T * (1.0 - a) * L;
        T *= a;
        if (T < 0.02) break;
      }
    }
  }
  gl_FragColor = vec4(acc, 1.0 - T);
}`;

export const BLUR4 = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform vec2 uTexel;
void main() {
  vec4 s = texture2D(tSrc, vUv) * 0.2;
  s += texture2D(tSrc, vUv + uTexel * vec2(1.2, 0.4)) * 0.2;
  s += texture2D(tSrc, vUv + uTexel * vec2(-0.4, 1.2)) * 0.2;
  s += texture2D(tSrc, vUv + uTexel * vec2(-1.2, -0.4)) * 0.2;
  s += texture2D(tSrc, vUv + uTexel * vec2(0.4, -1.2)) * 0.2;
  gl_FragColor = s;
}`;

/** Blended over the opaque scene: dst * (1 - a) + rgb. */
export const ATMOS = /* glsl */ `${COMMON}${DEPTH}
uniform sampler2D tFog;
uniform samplerCube tSky;
uniform vec4 uFog; // aerial density (exp2), height, extra weather density, weather height
uniform vec3 uHazeColor;
uniform float uUnder;
uniform vec4 uLightPos[8];
uniform vec3 uLightCol[8];
uniform int uLights;
uniform float uAirGlow;
void main() {
  float d = texture2D(tDepth, vUv).r;
  vec3 vr = viewRay(vUv);
  vec3 rd = normalize(mat3(uCamWorld) * vr);
  bool sky = d >= 0.9999999;
  float dist = sky ? 1e5 : viewZ(d) / max(-vr.z, 1e-3);
  float T = 1.0;
  vec3 L = vec3(0.0);
  if (uUnder > 0.5) {
    T = exp(-min(dist, 200.0) * 0.06);
    gl_FragColor = vec4(vec3(0.02, 0.12, 0.14) * (luma(uHazeColor) + 0.1) * 2.0 * (1.0 - T), 1.0 - T);
    return;
  }
  if (!sky) {
    // Aerial perspective: fade into the baked sky just above the horizon in this direction.
    float ya = max(uCamPos.y + rd.y * dist, 0.0), yb = max(uCamPos.y, 0.0), dy = yb - ya;
    float H = uFog.y, ea = exp(-ya / H), eb = exp(-yb / H);
    float tau = uFog.x * dist * (abs(dy) > 1.0 ? (ea - eb) * H / dy : ea);
    float H2 = uFog.w, fa = exp(-ya / H2), fb = exp(-yb / H2);
    float tau2 = uFog.z * dist * (abs(dy) > 1.0 ? (fa - fb) * H2 / dy : fa);
    T = exp(-tau * tau - tau2);
    vec3 skyC = min(textureLod(tSky, normalize(vec3(rd.x, max(rd.y, 0.015), rd.z)), 1.0).rgb, vec3(8.0));
    L = skyC * (1.0 - T);
  }
  vec4 f = texture2D(tFog, vUv);
  L = L * (1.0 - f.a) + f.rgb;
  T *= 1.0 - f.a;
  // Pooled effect lights scattering in the air (closed-form integral of 1/d^2 along the ray).
  for (int i = 0; i < 8; i++) {
    if (i >= uLights) break;
    vec3 lp = uLightPos[i].xyz - uCamPos;
    float r = uLightPos[i].w;
    float tc = dot(lp, rd);
    float h = max(length(lp - rd * tc), r * 0.15);
    if (h > r) continue;
    float t1 = min(dist, tc + r), t0 = max(0.0, tc - r);
    if (t1 <= t0) continue;
    float I = (atan((t1 - tc) / h) - atan((t0 - tc) / h)) / h;
    L += uLightCol[i] * I * r * uAirGlow * (1.0 - smoothstep(0.3, 1.0, h / r));
  }
  gl_FragColor = vec4(L, 1.0 - T);
}`;

const SAFE = /* glsl */ `
vec3 safe(vec3 c) { return (any(isnan(c)) || any(isinf(c))) ? vec3(0.0) : clamp(c, 0.0, 2000.0); }`;

export const TAA = /* glsl */ `${COMMON}${DEPTH}${SAFE}
uniform sampler2D tSrc;
uniform sampler2D tHist;
uniform mat4 uPrevVP;
uniform mat4 uInvProjU; // unjittered
uniform vec2 uTexel;
uniform float uReset;
uniform vec4 uMover; // player center, radius
uniform vec3 uMoverDelta;
vec3 tm(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 itm(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
vec3 ycc(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 rgb(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
vec3 hist(vec2 uv) {
  // 5-tap Catmull-Rom keeps history sharp.
  vec2 sz = 1.0 / uTexel, p = uv * sz, t1 = floor(p - 0.5) + 0.5, f = p - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t12 = (t1 + w2 / w12) * uTexel, t0 = (t1 - 1.0) * uTexel, t3 = (t1 + 2.0) * uTexel;
  vec3 r = textureLod(tHist, vec2(t12.x, t0.y), 0.0).rgb * w12.x * w0.y + textureLod(tHist, vec2(t0.x, t12.y), 0.0).rgb * w0.x * w12.y
    + textureLod(tHist, t12, 0.0).rgb * w12.x * w12.y + textureLod(tHist, vec2(t3.x, t12.y), 0.0).rgb * w3.x * w12.y + textureLod(tHist, vec2(t12.x, t3.y), 0.0).rgb * w12.x * w3.y;
  return max(r / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y), 0.0);
}
void main() {
  vec3 cur = safe((textureLod(tSrc, vUv, 0.0).rgb));
  if (uReset > 0.5) { gl_FragColor = vec4(cur, 1.0); return; }
  vec3 m1 = vec3(0.0), m2 = vec3(0.0);
  float dmin = 1.0; vec2 duv = vUv;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 uv = vUv + vec2(x, y) * uTexel;
    vec3 c = ycc(tm(safe((textureLod(tSrc, uv, 0.0).rgb))));
    m1 += c; m2 += c * c;
    float d = textureLod(tDepth, uv, 0.0).r;
    if (d < dmin) { dmin = d; duv = uv; }
  }
  m1 /= 9.0; m2 /= 9.0;
  vec3 sig = sqrt(max(m2 - m1 * m1, 0.0));
  vec4 hp = uInvProjU * vec4(duv * 2.0 - 1.0, min(dmin, 0.9999999) * 2.0 - 1.0, 1.0);
  vec3 vp = hp.xyz / hp.w;
  if (dmin >= 0.9999999) vp = normalize(vp) * 50000.0;
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  vec3 rel = wp - uMover.xyz;
  bool mover = length(rel.xz) < uMover.w && abs(rel.y) < uMover.w * 1.6;
  if (mover) wp -= uMoverDelta;
  vec4 pc = uPrevVP * vec4(wp, 1.0);
  vec2 puv = pc.xy / pc.w * 0.5 + 0.5 + (vUv - duv);
  if (pc.w <= 0.0 || any(lessThan(puv, vec2(0.0))) || any(greaterThan(puv, vec2(1.0)))) { gl_FragColor = vec4(cur, 1.0); return; }
  float motion = length((puv - vUv) / uTexel);
  if (motion < 0.02) { puv = vUv; motion = 0.0; }
  vec3 c = ycc(tm(cur));
  vec3 h = ycc(tm(safe(hist(puv))));
  float gam = mix(1.25, 0.85, clamp(motion / 8.0, 0.0, 1.0)) * (mover ? 0.7 : 1.0);
  vec3 ext = sig * gam + 0.002;
  vec3 dv = h - m1;
  vec3 un = abs(dv / ext);
  float mx = max(un.x, max(un.y, un.z));
  if (mx > 1.0) h = m1 + dv / mx;
  float a = mix(0.1, 0.25, clamp(motion / 16.0, 0.0, 1.0));
  gl_FragColor = vec4(itm(max(rgb(mix(h, c, a)), 0.0)), 1.0);
}`;

export const RESOLVE = /* glsl */ `${COMMON}${SAFE}
uniform sampler2D tSrc;
void main() { gl_FragColor = vec4(safe((texture2D(tSrc, vUv).rgb)), 1.0); }`;

/** Center-weighted log luminance into a small target. */
export const LUM = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform float uExposure;
void main() {
  float s = 0.0, hi = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = (vec2(i & 1, i >> 1) - 0.5) / 64.0;
    float l = luma(texture2D(tSrc, vUv + o).rgb) * uExposure;
    s += log2(clamp(l, 0.002, 2.0));
    hi = max(hi, min(l, 1.5));
  }
  vec2 c = vUv - 0.5;
  float w = 1.0 - length(c) * 0.9;
  // Highlight metering favors the lower frame, where sunlit pavement sits.
  gl_FragColor = vec4(s * 0.25 * w, w, hi * (vUv.y < 0.6 ? 1.0 : 0.5), 1.0);
}`;

export const ADAPT = /* glsl */ `${COMMON}
uniform sampler2D tLum;
uniform sampler2D tPrev;
uniform vec4 uAdapt; // key, min, max, rate
void main() {
  vec2 s = vec2(0.0); float hi = 0.0;
  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) { vec3 v = texture2D(tLum, (vec2(x, y) + 0.5) / 8.0).rgb; s += v.rg; hi += v.b * v.b; }
  float avg = exp2(s.x / max(s.y, 1e-4));
  float target = clamp(log2(uAdapt.x / avg) * 0.45, uAdapt.y, uAdapt.z);
  // Don't brighten a shaded frame so far that its sunlit areas wash out.
  target = min(target, max(0.0, log2(0.32 / max(sqrt(hi / 64.0), 1e-3))));
  float prev = texture2D(tPrev, vec2(0.5)).r;
  if (!(abs(prev) < 4.0)) prev = 0.0;
  gl_FragColor = vec4(mix(prev, target, uAdapt.w), 0.0, 0.0, 1.0);
}`;

export const BLOOM_PRE = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform sampler2D tAdapt;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uExposure;
void main() {
  float ex = uExposure * exp2(texture2D(tAdapt, vec2(0.5)).r);
  vec3 c[4];
  c[0] = texture2D(tSrc, vUv + uTexel * vec2(-1, -1)).rgb; c[1] = texture2D(tSrc, vUv + uTexel * vec2(1, -1)).rgb;
  c[2] = texture2D(tSrc, vUv + uTexel * vec2(-1, 1)).rgb; c[3] = texture2D(tSrc, vUv + uTexel * vec2(1, 1)).rgb;
  vec3 col = vec3(0.0); float ws = 0.0;
  for (int i = 0; i < 4; i++) {
    vec3 v = c[i] * ex; v *= 8.0 / max(max(v.r, max(v.g, v.b)), 8.0);
    float w = 1.0 / (1.0 + luma(v) * 0.25); col += v * w; ws += w;
  }
  col /= ws;
  gl_FragColor = vec4(col * smoothstep(uThreshold, uThreshold + 0.3, luma(col)), 1.0);
}`;

export const BLOOM_DOWN = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform vec2 uTexel;
vec3 s(float x, float y) { return texture2D(tSrc, vUv + uTexel * vec2(x, y)).rgb; }
void main() {
  vec3 c = s(0., 0.) * 0.125 + (s(-1., -1.) + s(1., -1.) + s(-1., 1.) + s(1., 1.)) * 0.125
    + (s(-2., 0.) + s(2., 0.) + s(0., -2.) + s(0., 2.)) * 0.0625 + (s(-2., -2.) + s(2., -2.) + s(-2., 2.) + s(2., 2.)) * 0.03125;
  gl_FragColor = vec4(c, 1.0);
}`;

export const BLOOM_UP = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform sampler2D tBase;
uniform vec2 uTexel;
uniform float uMix;
vec3 s(float x, float y) { return texture2D(tSrc, vUv + uTexel * vec2(x, y)).rgb; }
void main() {
  vec3 c = (s(0., 0.) * 4.0 + (s(-1., 0.) + s(1., 0.) + s(0., -1.) + s(0., 1.)) * 2.0 + s(-1., -1.) + s(1., -1.) + s(-1., 1.) + s(1., 1.)) / 16.0;
  gl_FragColor = vec4(mix(texture2D(tBase, vUv).rgb, c, uMix), 1.0);
}`;

export const FINAL = /* glsl */ `${COMMON}${DEPTH}
uniform sampler2D tSrc;
uniform sampler2D tBloom;
uniform sampler2D tNoise;
uniform sampler2D tAdapt;
uniform mat4 uPrevVP;
uniform float uExposure, uBloom, uAspect, uTime, uMotionBlur;
uniform float uChroma, uSpeed, uDesat, uHurt, uVignette;
uniform vec4 uFlash;
uniform vec4 uTintFx;
uniform vec4 uSunScreen; // xy uv, z visibility
uniform vec3 uSunCol;
uniform vec4 uMover;
uniform vec3 uBalance;
uniform vec2 uGrade; // contrast, saturation
uniform vec4 uWaveA[${MAX_WAVES}];
uniform vec4 uWaveB[${MAX_WAVES}];
uniform int uWaves;

// AgX (Sobotka), as in three.js.
vec3 agx(vec3 c) {
  const mat3 toRec2020 = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956);
  const mat3 inset = mat3(0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859);
  const mat3 outset = mat3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834257, -0.01649393871783429, 1.2519364065950405);
  const mat3 toSRGB = mat3(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187);
  c = inset * (toRec2020 * c);
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  c = outset * c;
  return clamp(toSRGB * pow(max(c, 0.0), vec3(2.2)), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

void main() {
  vec2 uv = vUv;
  vec2 asp = vec2(uAspect, 1.0);
  float waveChroma = 0.0;
  for (int i = 0; i < ${MAX_WAVES}; i++) {
    if (i >= uWaves) break;
    vec4 w = uWaveA[i];
    float th = uWaveB[i].x;
    vec2 dv = (vUv - w.xy) * asp;
    float r = length(dv);
    float x = (r - w.z) / th;
    float ring = exp(-x * x);
    float wob = texture2D(tNoise, vUv * 2.0 + uTime * 0.2).r - 0.5;
    uv -= dv / max(r, 1e-4) / asp * (ring * (-x + 0.5 + wob)) * 0.03 * w.w;
    waveChroma += ring * w.w;
  }
  vec2 cc = vUv - 0.5;
  float rad = length(cc * asp);

  float ca = uChroma * 0.006 + waveChroma * 0.005 + uSpeed * 0.003;
  vec2 off = cc * ca * rad * rad * 2.0;
  vec3 col = vec3(texture2D(tSrc, uv + off).r, texture2D(tSrc, uv).g, texture2D(tSrc, uv - off).b);

  #ifdef MOTION_BLUR
  if (uMotionBlur > 0.0) {
    float d = texture2D(tDepth, vUv).r;
    vec3 wp = (uCamWorld * vec4(d >= 0.9999999 ? viewRay(vUv) * 50000.0 : viewPos(vUv, d), 1.0)).xyz;
    vec3 rel = wp - uMover.xyz;
    if (!(length(rel.xz) < uMover.w * 1.3 && abs(rel.y) < uMover.w * 1.8)) {
      vec4 pc = uPrevVP * vec4(wp, 1.0);
      vec2 vel = (vUv - (pc.xy / pc.w * 0.5 + 0.5)) * uMotionBlur;
      float vl = length(vel);
      if (vl > 0.0015 && pc.w > 0.0) {
        vel *= min(1.0, 0.025 / vl);
        float j = ign(gl_FragCoord.xy) - 0.5;
        vec3 acc = col;
        for (int i = 0; i < 6; i++) acc += texture2D(tSrc, uv + vel * ((float(i) + j) / 6.0 - 0.5)).rgb;
        col = acc / 7.0;
      }
    }
  }
  #endif

  float lines = 0.0;
  if (uSpeed > 0.01) {
    float edge = smoothstep(0.3, 0.9, rad);
    vec3 acc = col;
    float j = ign(gl_FragCoord.xy);
    for (int i = 1; i <= 6; i++) acc += texture2D(tSrc, uv - cc * (float(i) + j) * 0.007 * uSpeed * edge).rgb;
    col = acc / 7.0;
    float ang = atan(cc.y, cc.x) / 6.2831;
    float n = texture2D(tNoise, vec2(ang * 9.0, uTime * 0.35)).a;
    float n2 = texture2D(tNoise, vec2(ang * 23.0, rad * 0.15 - uTime * 1.7)).a;
    lines = smoothstep(0.7, 1.0, n * 0.6 + n2 * 0.55) * smoothstep(0.45, 1.0, rad) * min(uSpeed, 1.5);
  }

  col *= uExposure * exp2(texture2D(tAdapt, vec2(0.5)).r);
  vec3 bloom = texture2D(tBloom, uv).rgb;
  float dirt = smoothstep(0.45, 0.9, texture2D(tNoise, vUv * vec2(0.8, 0.5)).g) * 0.6 + smoothstep(0.7, 0.95, texture2D(tNoise, vUv * 3.0).b) * 0.4;
  col += bloom * uBloom * (1.0 + dirt * 0.3);
  col += vec3(0.85, 0.9, 1.0) * lines * 0.12;

  // Subtle lens ghosts opposite the sun.
  if (uSunScreen.z > 0.0) {
    float vis = 0.0;
    for (int i = 0; i < 5; i++) {
      vec2 o = vec2(cos(float(i) * 1.256), sin(float(i) * 1.256)) * 0.006;
      vis += step(0.9999999, texture2D(tDepth, uSunScreen.xy + o).r) * 0.2;
    }
    vis *= uSunScreen.z;
    if (vis > 0.0) {
      vec2 axis = vec2(0.5) - uSunScreen.xy;
      vec3 fl = vec3(0.0);
      for (int i = 0; i < 4; i++) {
        float k = 0.6 + float(i) * 0.45;
        float sz = 0.03 + 0.035 * fract(float(i) * 0.618 + 0.3);
        float g = length((vUv - (uSunScreen.xy + axis * k)) * asp);
        vec3 tint = i == 0 ? vec3(1.0, 0.7, 0.4) : i == 1 ? vec3(0.5, 0.8, 1.0) : i == 2 ? vec3(0.8, 1.0, 0.7) : vec3(1.0, 0.6, 0.8);
        fl += tint * smoothstep(sz, sz * 0.6, g) * (0.5 + 0.5 * smoothstep(0.0, sz, g));
      }
      float sd = length((vUv - uSunScreen.xy) * asp);
      col += uSunCol * vis * (fl * 0.02 + exp(-sd * 5.0) * 0.1);
    }
  }

  col *= uBalance;
  float l = luma(col);
  col = mix(col, l * uTintFx.rgb * 1.6 + col * uTintFx.rgb * 0.3, uTintFx.a);
  // Grade after slop-newyork (MIT): split tone, contrast about mid grey, saturation + vibrance.
  col *= mix(vec3(0.965, 1.005, 1.045), vec3(1.0), smoothstep(0.02, 0.6, l)) * mix(vec3(1.0), vec3(1.035, 1.005, 0.965), smoothstep(0.6, 3.0, l));
  // Contrast in the shadows and mids; above mid grey roll off so sunlit concrete keeps its texture.
  if (l < 0.18) col *= pow(max(l, 1e-4) / 0.18, uGrade.x - 1.0);
  else { float o = l - 0.18; col *= (0.18 + o * 0.55 + (o * 0.6) / (1.0 + o * 1.2)) / l; }
  float mx = max(col.r, max(col.g, col.b)), chroma = mx - min(col.r, min(col.g, col.b));
  col = max(mix(vec3(luma(col)), col, uGrade.y + 0.08 * (1.0 - chroma / max(mx, 1e-4))), 0.0);
  float vr = rad / length(asp * 0.5);
  col *= 1.0 - smoothstep(0.35, 1.0, vr) * uVignette;
  col = agx(col);
  // Restore what AgX removes, easing off on colors that are already strong.
  float sat = (max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b))) / max(max(col.r, max(col.g, col.b)), 1e-3);
  col = clamp(mix(vec3(luma(col)), col, mix(1.35, 1.1, smoothstep(0.5, 0.95, sat))), 0.0, 1.0);
  col = mix(col, vec3(luma(col)), uDesat);
  col = toSRGB(col);
  col = mix(col, vec3(0.45, 0.03, 0.02), uHurt * smoothstep(0.4, 1.05, rad) * 0.6);
  col = mix(col, uFlash.rgb, clamp(uFlash.a, 0.0, 1.0) * (0.75 + 0.25 * (1.0 - rad)));
  float grain = ign(gl_FragCoord.xy + fract(uTime * 7.13) * 97.0) - 0.5;
  col += grain * 0.006 * (1.0 - luma(col) * 0.6);
  gl_FragColor = vec4(col, dot(col, vec3(0.299, 0.587, 0.114)));
}`;

/** AMD FidelityFX FSR 1 EASU upscaler (MIT), compact 12-tap form. */
export const EASU = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform vec2 uInSize;
vec3 F(ivec2 p) { return texelFetch(tSrc, clamp(p, ivec2(0), ivec2(uInSize) - 1), 0).rgb; }
float Lm(vec3 c) { return c.b * 0.5 + c.r * 0.5 + c.g; }
void tap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len;
  float d2 = min(dot(v, v), clp);
  float wB = 0.4 * d2 - 1.0, wA = lob * d2 - 1.0;
  wB *= wB; wA *= wA; wB = 1.5625 * wB - 0.5625;
  float w = wB * wA; aC += c * w; aW += w;
}
void setf(inout vec2 dir, inout float len, float w, float lA, float lB, float lC, float lD, float lE) {
  float dc = lD - lC, cb = lC - lB;
  float lenX = 1.0 / max(max(abs(dc), abs(cb)), 1e-5); float dirX = lD - lB;
  dir.x += dirX * w; lenX = clamp(abs(dirX) * lenX, 0.0, 1.0); len += lenX * lenX * w;
  float ec = lE - lC, ca = lC - lA;
  float lenY = 1.0 / max(max(abs(ec), abs(ca)), 1e-5); float dirY = lE - lA;
  dir.y += dirY * w; lenY = clamp(abs(dirY) * lenY, 0.0, 1.0); len += lenY * lenY * w;
}
void main() {
  vec2 pp = vUv * uInSize - 0.5; vec2 fp = floor(pp); pp -= fp; ivec2 o = ivec2(fp);
  vec3 b = F(o + ivec2(0, -1)), c = F(o + ivec2(1, -1)), e = F(o + ivec2(-1, 0)), f = F(o), g = F(o + ivec2(1, 0)), h = F(o + ivec2(2, 0));
  vec3 i = F(o + ivec2(-1, 1)), j = F(o + ivec2(0, 1)), k = F(o + ivec2(1, 1)), l = F(o + ivec2(2, 1)), n = F(o + ivec2(0, 2)), q = F(o + ivec2(1, 2));
  float bL = Lm(b), cL = Lm(c), eL = Lm(e), fL = Lm(f), gL = Lm(g), hL = Lm(h), iL = Lm(i), jL = Lm(j), kL = Lm(k), lL = Lm(l), nL = Lm(n), oL = Lm(q);
  vec2 dir = vec2(0.0); float len = 0.0;
  setf(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
  setf(dir, len, pp.x * (1.0 - pp.y), cL, fL, gL, hL, kL);
  setf(dir, len, (1.0 - pp.x) * pp.y, fL, iL, jL, kL, nL);
  setf(dir, len, pp.x * pp.y, gL, jL, kL, lL, oL);
  float dirR = dot(dir, dir);
  if (dirR < 1.0 / 32768.0) dir = vec2(1.0, 0.0); else dir *= inversesqrt(dirR);
  len *= 0.5; len *= len;
  float stretch = 1.0 / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 - 0.29 * len, clp = 1.0 / lob;
  vec3 aC = vec3(0.0); float aW = 0.0;
  tap(aC, aW, vec2(0, -1) - pp, dir, len2, lob, clp, b); tap(aC, aW, vec2(1, -1) - pp, dir, len2, lob, clp, c);
  tap(aC, aW, vec2(-1, 1) - pp, dir, len2, lob, clp, i); tap(aC, aW, vec2(0, 1) - pp, dir, len2, lob, clp, j);
  tap(aC, aW, vec2(0, 0) - pp, dir, len2, lob, clp, f); tap(aC, aW, vec2(-1, 0) - pp, dir, len2, lob, clp, e);
  tap(aC, aW, vec2(1, 1) - pp, dir, len2, lob, clp, k); tap(aC, aW, vec2(2, 1) - pp, dir, len2, lob, clp, l);
  tap(aC, aW, vec2(2, 0) - pp, dir, len2, lob, clp, h); tap(aC, aW, vec2(1, 0) - pp, dir, len2, lob, clp, g);
  tap(aC, aW, vec2(1, 2) - pp, dir, len2, lob, clp, q); tap(aC, aW, vec2(0, 2) - pp, dir, len2, lob, clp, n);
  gl_FragColor = vec4(clamp(aC / aW, min(min(f, g), min(j, k)), max(max(f, g), max(j, k))), 1.0);
}`;

/** FSR 1 RCAS sharpening. */
export const RCAS = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform float uSharpen;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), mx = textureSize(tSrc, 0) - 1;
  vec3 b = texelFetch(tSrc, clamp(p + ivec2(0, -1), ivec2(0), mx), 0).rgb, d = texelFetch(tSrc, clamp(p + ivec2(-1, 0), ivec2(0), mx), 0).rgb;
  vec3 e = texelFetch(tSrc, p, 0).rgb;
  vec3 f = texelFetch(tSrc, clamp(p + ivec2(1, 0), ivec2(0), mx), 0).rgb, h = texelFetch(tSrc, clamp(p + ivec2(0, 1), ivec2(0), mx), 0).rgb;
  vec3 mn4 = min(min(b, d), min(f, h)), mx4 = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn4, e) / max(4.0 * mx4, 1e-4), hitMax = (1.0 - max(mx4, e)) / min(4.0 * mn4 - 4.0, -1e-4);
  vec3 lobeRGB = max(-hitMin, hitMax);
  float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * uSharpen;
  gl_FragColor = vec4((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 1.0);
}`;

export const FXAA = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uSharpen;
void main() {
  vec4 M = texture2D(tSrc, vUv);
  float N = texture2D(tSrc, vUv + vec2(0, uTexel.y)).a, S = texture2D(tSrc, vUv - vec2(0, uTexel.y)).a;
  float E = texture2D(tSrc, vUv + vec2(uTexel.x, 0)).a, W = texture2D(tSrc, vUv - vec2(uTexel.x, 0)).a;
  float hi = max(max(max(N, S), max(E, W)), M.a), lo = min(min(min(N, S), min(E, W)), M.a);
  float range = hi - lo;
  if (range < max(0.0312, hi * 0.1)) {
    vec3 avg = (texture2D(tSrc, vUv + vec2(0, uTexel.y)).rgb + texture2D(tSrc, vUv - vec2(0, uTexel.y)).rgb + texture2D(tSrc, vUv + vec2(uTexel.x, 0)).rgb + texture2D(tSrc, vUv - vec2(uTexel.x, 0)).rgb) * 0.25;
    gl_FragColor = vec4(clamp(M.rgb + (M.rgb - avg) * uSharpen, 0.0, 1.0), 1.0);
    return;
  }
  float NE = texture2D(tSrc, vUv + uTexel).a, SW = texture2D(tSrc, vUv - uTexel).a;
  float NW = texture2D(tSrc, vUv + vec2(-uTexel.x, uTexel.y)).a, SE = texture2D(tSrc, vUv + vec2(uTexel.x, -uTexel.y)).a;
  float f = (2.0 * (N + S + E + W) + NE + NW + SE + SW) / 12.0;
  f = smoothstep(0.0, 1.0, clamp(abs(f - M.a) / range, 0.0, 1.0));
  float blend = f * f * 0.75;
  float hor = abs(N + S - 2.0 * M.a) * 2.0 + abs(NE + SE - 2.0 * E) + abs(NW + SW - 2.0 * W);
  float ver = abs(E + W - 2.0 * M.a) * 2.0 + abs(NE + NW - 2.0 * N) + abs(SE + SW - 2.0 * S);
  bool isH = hor >= ver;
  float pL = isH ? N : E, nL = isH ? S : W;
  float pG = abs(pL - M.a), nG = abs(nL - M.a);
  float stp = isH ? uTexel.y : uTexel.x;
  float opp = pL, grad = pG;
  if (pG < nG) { stp = -stp; opp = nL; grad = nG; }
  vec2 e = vUv, es;
  if (isH) { e.y += stp * 0.5; es = vec2(uTexel.x, 0); } else { e.x += stp * 0.5; es = vec2(0, uTexel.y); }
  float el = (M.a + opp) * 0.5, gt = grad * 0.25;
  vec2 pu = e + es, nu = e - es;
  float pd = texture2D(tSrc, pu).a - el, nd = texture2D(tSrc, nu).a - el;
  bool pe = abs(pd) >= gt, ne = abs(nd) >= gt;
  for (int i = 0; i < 8 && !(pe && ne); i++) {
    float s = i < 3 ? 1.5 : 2.5;
    if (!pe) { pu += es * s; pd = texture2D(tSrc, pu).a - el; pe = abs(pd) >= gt; }
    if (!ne) { nu -= es * s; nd = texture2D(tSrc, nu).a - el; ne = abs(nd) >= gt; }
  }
  if (!pe) pu += es * 6.0;
  if (!ne) nu -= es * 6.0;
  float pD = isH ? pu.x - vUv.x : pu.y - vUv.y, nD = isH ? vUv.x - nu.x : vUv.y - nu.y;
  float sd = min(pD, nD);
  bool sg = (pD <= nD ? pd : nd) >= 0.0;
  float eb = sg == (M.a - el >= 0.0) ? 0.0 : 0.5 - sd / (pD + nD);
  vec2 uv = vUv;
  float o = max(blend, eb) * stp;
  if (isH) uv.y += o; else uv.x += o;
  gl_FragColor = vec4(texture2D(tSrc, uv).rgb, 1.0);
}`;

export const COPY = /* glsl */ `${COMMON}
uniform sampler2D tSrc;
uniform sampler2D tFallback;
void main() { vec4 a = texture2D(tSrc, vUv); gl_FragColor = a + texture2D(tFallback, vUv) * (1.0 - a.a); }`;
