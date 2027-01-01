// 2D fluid simulation of the fire used by the synergy effects. Driven by bake_fire.py.
// usage: fire_sim wing|trail|wall|plume W H frames warmup seed out.raw [key=value ...]
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#include <algorithm>
using namespace std;
typedef vector<float> F;
int W, H;
map<string, float> P;
float p(const char* k, float d) { auto i = P.find(k); return i == P.end() ? d : i->second; }
inline int I(int x, int y) { return y * W + x; }
inline float cl(float v, float a, float b) { return v < a ? a : v > b ? b : v; }
inline float ss(float a, float b, float x) { float t = cl((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
inline float mix(float a, float b, float t) { return a + (b - a) * t; }
unsigned seed = 1;
float rnd() { seed = seed * 1664525u + 1013904223u; return (seed >> 8) / 16777216.f; }
inline float hsh(int x, int y, int z) { unsigned h = x * 374761393u + y * 668265263u + z * 2147483647u; h = (h ^ (h >> 13)) * 1274126177u; return ((h ^ (h >> 16)) & 0xffff) / 65535.f; }
float vn(float x, float y, float z) {
  int i = floor(x), j = floor(y), k = floor(z); float u = x - i, v = y - j, w = z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  auto L = [&](int c) { return mix(mix(hsh(i, j, c), hsh(i + 1, j, c), u), mix(hsh(i, j + 1, c), hsh(i + 1, j + 1, c), u), v); };
  return mix(L(k), L(k + 1), w);
}
float fbm(float x, float y, float z) { return (vn(x, y, z) * 0.55f + vn(x * 2.1f + 7, y * 2.1f, z * 1.7f) * 0.3f + vn(x * 4.3f, y * 4.3f + 3, z * 2.9f) * 0.15f); }
inline float S(const F& f, float x, float y) {
  x = cl(x, 0, W - 1.001f); y = cl(y, 0, H - 1.001f); int i = x, j = y; float u = x - i, v = y - j; int k = I(i, j);
  return mix(mix(f[k], f[k + 1], u), mix(f[k + W], f[k + W + 1], u), v);
}
F Q, U, V, T, D, Pr, t1, t2, t3, GX, GY, E, C, SRC, COOL;
void adv(const F& s, F& o, float dir = 1) {
#pragma omp parallel for
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { int k = I(x, y); o[k] = S(s, x - U[k] * dir, y - V[k] * dir); }
}
void mac(F& f) {
  adv(f, t1); adv(t1, t2, -1);
#pragma omp parallel for
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
    int k = I(x, y); float bx = cl(x - U[k], 0, W - 1.001f), by = cl(y - V[k], 0, H - 1.001f); int b = I(bx, by);
    float a = f[b], c = f[b + 1], d = f[b + W], e = f[b + W + 1];
    float lo = min(min(a, c), min(d, e)), hi = max(max(a, c), max(d, e));
    t3[k] = cl(t1[k] + 0.5f * (f[k] - t2[k]), lo, hi);
  }
  f.swap(t3);
}
void project(int it) {
#pragma omp parallel for
  for (int y = 1; y < H - 1; y++) for (int x = 1; x < W - 1; x++) { int k = I(x, y); D[k] = -0.5f * (U[k + 1] - U[k - 1] + V[k + W] - V[k - W]); }
  for (int n = 0; n < it; n++) for (int c = 0; c < 2; c++) {
#pragma omp parallel for
    for (int y = 1; y < H - 1; y++) for (int x = 1 + ((y + c) & 1); x < W - 1; x += 2) { int k = I(x, y); Pr[k] += 1.8f * ((D[k] + Pr[k - 1] + Pr[k + 1] + Pr[k - W] + Pr[k + W]) * 0.25f - Pr[k]); }
  }
#pragma omp parallel for
  for (int y = 1; y < H - 1; y++) for (int x = 1; x < W - 1; x++) { int k = I(x, y); U[k] -= 0.5f * (Pr[k + 1] - Pr[k - 1]); V[k] -= 0.5f * (Pr[k + W] - Pr[k - W]); }
}
void vort(float eps) {
#pragma omp parallel for
  for (int y = 1; y < H - 1; y++) for (int x = 1; x < W - 1; x++) { int k = I(x, y); C[k] = 0.5f * ((V[k + 1] - V[k - 1]) - (U[k + W] - U[k - W])); }
#pragma omp parallel for
  for (int y = 2; y < H - 2; y++) for (int x = 2; x < W - 2; x++) {
    int k = I(x, y); float nx = 0.5f * (fabs(C[k + 1]) - fabs(C[k - 1])), ny = 0.5f * (fabs(C[k + W]) - fabs(C[k - W]));
    float l = sqrt(nx * nx + ny * ny) + 1e-5f; nx /= l; ny /= l;
    U[k] += eps * ny * C[k]; V[k] -= eps * nx * C[k];
  }
}
// Wing layout in rest space, shared with src/powers/c/syn/phoenix.ts.
const float X0 = 0.0f, X1 = 1.4f, Y0 = -0.5f, Y1 = 0.62f; // 5:4
struct V2 { float x, y; };
V2 bone(float t) {
  V2 a{0.10f, 0.00f}, b{0.14f, 0.26f}, c{0.36f, 0.46f}, d{0.66f, 0.34f}; float u = 1 - t;
  return {u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y};
}
float chordA(float t) { float k = ss(0.5f, 1, t); return (-88 + 20 * min(1.f, t / 0.6f) + 84 * pow(k, 1.4f)) * M_PI / 180; }
float chordL(float t) { float k = ss(0.45f, 1, t); return 0.16f + 0.34f * ss(0.0f, 0.6f, t) + 0.12f * sin(k * 2.6f); }
float chordB(float t) { float k = ss(0.5f, 1, t); return 0.35f - 0.95f * k; }
V2 along(float t, float v, float* ang = 0) {
  V2 q = bone(t); float a = chordA(t), L = chordL(t), b = chordB(t); int n = 16; float st = L * v / n;
  for (int i = 0; i < n; i++) { float aa = a + b * ((i + 0.5f) / n) * v; q.x += cos(aa) * st; q.y += sin(aa) * st; }
  if (ang) *ang = a + b * v; return q;
}
float wx(int x) { return X0 + (X1 - X0) * (x + 0.5f) / W; }
float wy(int y) { return Y1 - (Y1 - Y0) * (y + 0.5f) / H; }
int px(float x) { return (x - X0) / (X1 - X0) * W; }
int py(float y) { return (Y1 - y) / (Y1 - Y0) * H; }
void splat(F& f, V2 q, float r, float val, bool mx = true) {
  float s = W / (X1 - X0); int R = r * s + 1, cx = px(q.x), cy = py(q.y);
  for (int y = max(0, cy - R); y <= min(H - 1, cy + R); y++) for (int x = max(0, cx - R); x <= min(W - 1, cx + R); x++) {
    float d = hypot(wx(x) - q.x, wy(y) - q.y) / r; if (d >= 1) continue; float v = val * (1 - d * d);
    int k = I(x, y); f[k] = mx ? max(f[k], v) : f[k] + v;
  }
}
int main(int argc, char** argv) {
  string mode = argv[1]; W = atoi(argv[2]); H = atoi(argv[3]); int N = atoi(argv[4]), warm = atoi(argv[5]); seed = atoi(argv[6]);
  for (int i = 8; i < argc; i++) { char* e = strchr(argv[i], '='); *e = 0; P[argv[i]] = atof(e + 1); }
  for (F* f : {&Q, &U, &V, &T, &D, &Pr, &t1, &t2, &t3, &GX, &GY, &E, &C, &SRC, &COOL}) f->assign(W * H, 0);
  float sc = W / 527.f; if (mode == "trail") sc = H / 192.f; if (mode == "wall") sc = H / 256.f; if (mode == "plume") sc = W / 256.f;
  float speed = p("speed", 5) * sc, guide = p("guide", 0.04f), eps = p("vort", 0.35f), turb = p("turb", 0.5f) * sc, cool = p("cool", 0.02f), tf = p("tf", 0.04f) / sc;
  int sub = p("sub", 2);
  float off = rnd() * 100;
  vector<float> ft, fl, fw;
  if (mode == "wing") {
    // Guide flow: nearest chord sample.
    struct Q { V2 q; float a, t, v; }; vector<Q> qs;
    for (int i = 0; i <= 80; i++) for (int j = 0; j <= 30; j++) { float a; float t = i / 60.f, v = j / 15.f; V2 q = along(t, v, &a); qs.push_back({q, a, t, v}); }
#pragma omp parallel for
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
      float X = wx(x), Y = wy(y), gx = 0, gy = 0, ws = 0, best = 1e9; Q bq = qs[0];
      for (auto& q : qs) { float d = (q.q.x - X) * (q.q.x - X) + (q.q.y - Y) * (q.q.y - Y); if (d < best) { best = d; bq = q; } float w = 1 / (d * d * 1e5f + 0.02f); gx += cos(q.a) * w; gy += sin(q.a) * w; ws += w; }
      gx /= ws; gy /= ws; float l = hypot(gx, gy) + 1e-6f;
      int k = I(x, y); GX[k] = gx / l; GY[k] = -gy / l; E[k] = bq.v; COOL[k] = 1 + 3 * ss(p("c0", 0.9f), p("c1", 1.6f), bq.v); if (bq.v < 0.01f) {
        // Above the arm, flame licks outward and is swept back along the leading edge.
        float d = sqrt(best); V2 a = bone(max(0.f, bq.t - 0.02f)), b = bone(min(1.f, bq.t + 0.02f));
        float tx = b.x - a.x, ty = b.y - a.y, tl = hypot(tx, ty) + 1e-6f; tx /= tl; ty /= tl;
        float ox = tx * 0.75f - ty * 0.65f, oy = ty * 0.75f + tx * 0.65f;
        COOL[k] += p("lead", 30) * d; float w = ss(0.0f, 0.03f, d); GX[k] = mix(GX[k], ox, w); GY[k] = mix(GY[k], -oy, w); E[k] = 0.5f;
      }
      if (X < 0.14f) COOL[k] += 5 * ss(0.14f, 0.04f, X);
    }
    int nf = p("nf", 11);
    for (int i = 0; i < nf; i++) { ft.push_back(0.1f + 0.9f * pow(i / (nf - 1.f), 0.8f) + (rnd() - 0.5f) * 0.02f); fl.push_back(0.85f + 0.3f * rnd()); fw.push_back(0.8f + 0.4f * rnd()); }
  } else {
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
      int k = I(x, y);
      if (mode == "trail") { GX[k] = 1; GY[k] = 0; E[k] = (float)x / W; COOL[k] = 1 + 4 * ss(0.7f, 1, E[k]); float e = fabs((float)y / H - 0.5f) * 2; COOL[k] += 8 * ss(0.6f, 1, e); GY[k] = ((float)y / H - 0.5f) * p("spread", 0.3f) * (1 - ss(0.5f, 0.9f, e)) - ((float)y / H - 0.5f) * ss(0.5f, 1, e); }
      else if (mode == "plume") { float e = ((float)x / W - 0.5f) * 2; E[k] = 1 - (float)y / H; GX[k] = -e * p("pinch", 0.25f); GY[k] = -1; COOL[k] = 1 + 5 * ss(0.65f, 1, E[k]) + 6 * ss(0.55f, 1, fabs(e)); }
      else { GX[k] = 0; GY[k] = -1; E[k] = 1 - (float)y / H; COOL[k] = 1 + 4 * ss(0.7f, 1, E[k]); }
    }
  }
  for (int k = 0; k < W * H; k++) { U[k] = GX[k] * speed; V[k] = GY[k] * speed; Q[k] = 0.5f; }
  FILE* out = fopen(argv[7], "wb");
  float inj = p("inj", 0), srcg = p("src", 1), core = p("core", 1.5f), body = p("body", 0.9f);
  for (int fr = 0; fr < N + warm; fr++) {
    for (int s = 0; s < sub; s++) {
      float tm = (fr * sub + s) * p("ts", 0.05f) + off;
      fill(SRC.begin(), SRC.end(), 0);
      if (mode == "wing") {
        float cr = p("cr", 0.022f);
        for (int i = 0; i <= 240; i++) {
          float t = i / 240.f; float n = fbm(t * 7, 3.3f, tm * 1.2f), n2 = fbm(t * 12, 8.1f, tm * 1.5f);
          float r = cr * (0.6f + 0.8f * sin(min(1.f, t * 1.1f) * 3.0f)) * (0.6f + 0.9f * n2);
          float lk = fbm(t * 16 - tm * 1.5f, 5.5f, tm * 1.2f);
          splat(SRC, along(t, 0.01f), r * 1.1f, core * 0.75f * (1.1f - 0.4f * t) * ss(0.42f, 0.62f, lk) * ss(0.05f, 0.2f, t));
          splat(SRC, along(t, 0.08f + 0.1f * n), r, core * (1.1f - 0.45f * t) * (0.7f + 0.6f * n) * ss(0.0f, 0.15f, t));
          if (i % 3 == 0) for (int j = 1; j < 9; j++) { float v = j * 0.07f; float m = fbm(t * 14, v * 3 - tm, tm * 0.8f); splat(SRC, along(t, v + 0.08f), 0.04f, body * srcg * (1.0f - v * 1.2f) * (0.2f + 1.1f * ss(0.4f, 0.65f, m)) * ss(0.05f, 0.3f, t)); }
        }
        for (int i = 0; i < 11; i++) {
          float t = 0.12f + 0.8f * (i + hsh(i, 3, 9) * 0.7f) / 11; V2 a = bone(t), b = bone(t + 0.02f);
          float tx = b.x - a.x, ty = b.y - a.y, tl = hypot(tx, ty); tx /= tl; ty /= tl;
          float L = p("lick", 0.09f) * (0.3f + 1.2f * vn(i * 5.1f, 2.2f, tm * 1.6f)) * (0.6f + 0.6f * sin(t * 3.1f));
          for (int j = 0; j <= 30; j++) {
            float v = j / 30.f, o = L * v - 0.02f, f = L * v * v * 1.3f;
            splat(SRC, {a.x - ty * o + tx * f, a.y + tx * o + ty * f}, 0.03f * (1 - v * 0.75f), core * 0.65f * (1 - v * 0.6f) * (1.1f - 0.4f * t));
          }
        }
        for (size_t i = 0; i < ft.size(); i++) {
          float t = min(1.f, ft[i]); float L = fl[i] * (0.8f + 0.4f * vn(i * 3.7f, 1.1f, tm)) * p("fl", 0.8f);
          float fr0 = p("fr", 0.026f) * fw[i];
          for (int j = 0; j <= 60; j++) {
            float v = j / 60.f; float m = fbm(v * 3 - tm * 2.f + i * 9, i * 1.3f, tm * 0.5f);
            float r = fr0 * (1 - v * 0.7f) * (0.7f + 0.6f * m);
            splat(SRC, along(t, 0.1f + v * L), r, (body * 1.3f) * (1 - v * 0.6f) * (0.6f + 0.8f * ss(0.35f, 0.65f, m)));
          }
        }
      } else if (mode == "trail") {
        float cx = W * p("sx", 0.05f), cy = H * 0.5f, R = H * p("sr", 0.16f), len = W * p("sl", 0.4f);
        for (int y = 0; y < H; y++) for (int x = 0; x < cx + len; x++) {
          float u = max(0.f, (x - cx) / len), rr = R * (1 - u * 0.5f);
          float dx = min(0.f, (x - cx) / R), dy = (y - cy) / rr;
          float adv_ = (fr * sub + s) * speed * tf; float n = fbm((x * tf - adv_) * 0.45f, y * tf * 1.4f, tm * 0.6f), m = vn(x * tf * 0.4f - adv_ * 0.4f, 7.f, tm * 0.3f);
          float d = hypot(dx, dy);
          SRC[I(x, y)] = core * (1 - u * 0.6f) * ss(1.1f, 0.2f, d + (0.5f - m) * 0.8f) * (0.4f + 1.1f * ss(0.38f, 0.64f, n)) * ss(1, 0.75f, u);
        }
      } else if (mode == "plume") {
        float adv_ = (fr * sub + s) * speed * tf;
        for (int y = H * 0.3f; y < H; y++) for (int x = 0; x < W; x++) {
          float v = 1 - (float)y / H, u = v / p("sl", 0.5f), e = fabs((float)x / W - 0.5f) * 2;
          float n = fbm(x * tf * 1.3f, (y * tf + adv_) * 0.6f, tm * 0.6f), m = vn((y * tf + adv_) * 0.4f, 7.f, tm * 0.4f);
          float R = p("sr", 0.6f) * (1 - u * 0.6f);
          SRC[I(x, y)] = core * (1 - u * 0.5f) * ss(1.1f, 0.2f, e / max(R, 0.05f) + (0.5f - m) * 0.8f) * (0.4f + 1.1f * ss(0.38f, 0.64f, n)) * ss(1, 0.7f, u);
        }
      } else {
        for (int y = H * 0.6f; y < H; y++) for (int x = 0; x < W; x++) {
          float v = 1 - (float)y / H; float n = fbm(x * tf, y * tf * 0.6f + tm, tm * 1.5f), m = fbm(x * tf * 0.35f, 2, tm * 0.7f);
          float h = p("wh", 0.12f) * (0.3f + 1.6f * m);
          SRC[I(x, y)] = core * ss(h, h * 0.3f, v) * ss(0.3f, 0.65f, n + 0.1f);
        }
      }
#pragma omp parallel for
      for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        int k = I(x, y);
        if (inj > 0) { if (SRC[k] > 0.02f) T[k] += (SRC[k] - T[k]) * (SRC[k] > T[k] ? 0.5f : inj); } else T[k] = max(T[k], SRC[k]);
        Q[k] += (fbm(x * tf * 2.2f, y * tf * 2.2f, tm * 0.6f) - Q[k]) * 0.06f;
        float g = guide * (1 + 2 * (1 - ss(0, 0.6f, E[k])));
        float sp_ = speed * (E[k] == 0.5f && mode[0] == 'w' ? 0.6f : 1.f);
        U[k] += (GX[k] * sp_ - U[k]) * g; V[k] += (GY[k] * sp_ - V[k]) * g;
        float e = 0.5f, fx = x * tf - GX[k] * tm * 0.8f, fy = y * tf - GY[k] * tm * 0.8f;
        float nx = (fbm(fx, fy + e, tm) - fbm(fx, fy - e, tm)), ny = -(fbm(fx + e, fy, tm) - fbm(fx - e, fy, tm));
        float amp = turb * (p("t0", 0.2f) + min(1.5f, E[k]) * 1.2f);
        U[k] += nx * amp * 2; V[k] += ny * amp * 2;
        float c = cool * COOL[k] * (0.3f + 1.4f * fbm(x * tf * 2.5f, y * tf * 2.5f, tm));
        T[k] = max(0.f, T[k] - c * (0.6f + 0.4f * T[k]));
      }
      vort(eps);
      project(30);
      adv(U, t1); adv(V, t2); U.swap(t1); V.swap(t2);
      mac(T); mac(Q);
    }
    if (fr >= warm) {
      float dt = p("det", 0.8f);
      for (int k = 0; k < W * H; k++) t1[k] = max(0.f, T[k] * (1 + dt * (Q[k] - 0.5f) * 3) - dt * 0.25f * max(0.f, 0.5f - Q[k]) * 3);
      fwrite(t1.data(), 4, W * H, out);
    }
  }
  fclose(out);
}
