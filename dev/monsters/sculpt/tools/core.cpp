// Native kernels for the creature sculptor: SDF compositing, ray marching, rasterization and noise.
// Compiled on demand by sculpt.py.
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
#include <algorithm>
using namespace std;
#define API extern "C"

struct V { float x, y, z; };
static inline V v3(float x, float y, float z) { return {x, y, z}; }
static inline V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V operator-(V a, V b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V operator*(V a, float s) { return {a.x * s, a.y * s, a.z * s}; }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline float len(V a) { return sqrtf(dot(a, a)); }
static inline V nrm(V a) { float l = len(a); return l > 1e-12f ? a * (1 / l) : v3(0, 1, 0); }
static inline V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static inline float clampf(float x, float a, float b) { return x < a ? a : x > b ? b : x; }
static inline float mixf(float a, float b, float t) { return a + (b - a) * t; }
static inline V ld(const float* p) { return {p[0], p[1], p[2]}; }

// ---------- noise ----------
static inline uint32_t hsh(int x, int y, int z) {
  uint32_t h = x * 374761393u + y * 668265263u + z * 2147483647u; h = (h ^ (h >> 13)) * 1274126177u; return h ^ (h >> 16);
}
static inline float hf(int x, int y, int z) { return (hsh(x, y, z) & 0xffffff) / 16777216.f; }
static float vnoise(V p) {
  int i = floorf(p.x), j = floorf(p.y), k = floorf(p.z);
  float u = p.x - i, v = p.y - j, w = p.z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  return mixf(mixf(mixf(hf(i, j, k), hf(i + 1, j, k), u), mixf(hf(i, j + 1, k), hf(i + 1, j + 1, k), u), v),
              mixf(mixf(hf(i, j, k + 1), hf(i + 1, j, k + 1), u), mixf(hf(i, j + 1, k + 1), hf(i + 1, j + 1, k + 1), u), v), w);
}
static float fbm(V p, int o) { float s = 0, a = 0.5f, t = 0; for (int i = 0; i < o; i++) { s += a * vnoise(p); t += a; a *= 0.5f; p = v3(p.x * 1.6f + p.y * 1.2f + 17.1f, p.y * 1.6f - p.x * 1.2f + 3.3f, p.z * 2.03f + 9.7f); } return s / t; }
static void worley(V p, float& f1, float& f2, float& id) {
  int i = floorf(p.x), j = floorf(p.y), k = floorf(p.z); f1 = f2 = 9; id = 0;
  for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) for (int c = -1; c <= 1; c++) {
    uint32_t h = hsh(i + a, j + b, k + c);
    V q = v3(i + a + (h & 1023) / 1023.f, j + b + ((h >> 10) & 1023) / 1023.f, k + c + ((h >> 20) & 1023) / 1023.f);
    float d = len(q - p);
    if (d < f1) { f2 = f1; f1 = d; id = hf(i + a + 7, j + b, k + c); } else if (d < f2) f2 = d;
  }
}
// mode 0 fbm, 1 ridged, 2 worley f1, 3 worley edge, 4 worley id
API void mo_noise(int n, const float* P, float freq, int oct, int mode, float seed, float* out) {
#pragma omp parallel for
  for (int i = 0; i < n; i++) {
    V p = ld(P + i * 3) * freq + v3(seed * 13.1f, seed * 7.7f, seed * 3.3f);
    float f1, f2, id;
    if (mode == 0) out[i] = fbm(p, oct);
    else if (mode == 1) { float s = 0, a = 0.5f, t = 0; for (int o = 0; o < oct; o++) { float r = 1 - fabsf(vnoise(p) * 2 - 1); s += a * r * r; t += a; a *= 0.5f; p = p * 2.07f + v3(5.1f, 1.3f, 7.7f); } out[i] = s / t; }
    else { worley(p, f1, f2, id); out[i] = mode == 2 ? f1 : mode == 3 ? f2 - f1 : id; }
  }
}

// ---------- primitives ----------
// layout (32 floats): 0 type, 1 op, 2 k, 3 mat, 4 part, 5-7 a, 8-10 b, 11 ra, 12 rb, 13-15 ax, 16-18 ay, 19-21 az,
// 22-24 scale, 25 bulge, 26 thick, 27 noise amp, 28 noise freq, 29 group, 30 taper, 31 ramp
enum { T_CONE, T_ELL, T_BOX };
enum { O_ADD = 0, O_SUB = 1, O_SHELL = 3 };

static float prim(const float* q, V p, float* tt = nullptr) {
  int t = (int)q[0]; V a = ld(q + 5); V d = p - a; float r;
  V ax = ld(q + 13), ay = ld(q + 16), az = ld(q + 19); V s = ld(q + 22);
  float lx = dot(d, ax), ly = dot(d, ay), lz = dot(d, az);
  if (t == T_CONE) {
    float L = len(ld(q + 8) - a);
    float h = clampf(lx / L, 0, 1);
    float rad = mixf(q[11], q[12], h) + q[25] * sinf(3.14159265f * powf(h, q[30]));
    float cy = ly / s.y, cz = lz / s.z, cx = lx - h * L;
    float m = min(s.y, s.z);
    r = (sqrtf(cx * cx + cy * cy + cz * cz) - rad) * m;
    if (tt) *tt = h;
  } else if (t == T_ELL) {
    V e = v3(lx / s.x, ly / s.y, lz / s.z);
    float k0 = len(e), k1 = len(v3(e.x / s.x, e.y / s.y, e.z / s.z));
    r = k1 > 1e-9f ? k0 * (k0 - 1) / k1 : -min(s.x, min(s.y, s.z));
    if (tt) *tt = clampf(e.x * 0.5f + 0.5f, 0, 1);
  } else {
    float rr = q[11];
    V e = v3(fabsf(lx) - s.x + rr, fabsf(ly) - s.y + rr, fabsf(lz) - s.z + rr);
    V o = v3(max(e.x, 0.f), max(e.y, 0.f), max(e.z, 0.f));
    r = len(o) + min(max(e.x, max(e.y, e.z)), 0.f) - rr;
    if (tt) *tt = clampf(lx / s.x * 0.5f + 0.5f, 0, 1);
  }
  if (q[27] > 0) r += (fbm(p * q[28] + v3(q[29], 0, 0), 3) - 0.5f) * 2 * q[27];
  return r;
}
static inline float smin(float a, float b, float k) { if (k <= 1e-6f) return min(a, b); float h = max(k - fabsf(a - b), 0.f) / k; return min(a, b) - h * h * k * 0.25f; }
static inline float smax(float a, float b, float k) { return -smin(-a, -b, k); }

struct Grid { int nx, ny, nz; float h; V o; float* D; float* B; uint8_t* M; uint16_t* I; };

static void bounds(const float* q, V& lo, V& hi) {
  V a = ld(q + 5), b = ld(q + 8), s = ld(q + 22); float R;
  if ((int)q[0] == T_CONE) R = (max(q[11], q[12]) + max(q[25], 0.f)) * max(1.f, max(s.y, s.z));
  else { R = len(s); b = a; }
  R += q[2] + q[27] + 0.03f;
  lo = v3(min(a.x, b.x) - R, min(a.y, b.y) - R, min(a.z, b.z) - R); hi = v3(max(a.x, b.x) + R, max(a.y, b.y) + R, max(a.z, b.z) + R);
}

// Composites primitives in order. Consecutive primitives sharing a nonzero group are hard-unioned first.
// B holds the base body (snapshot) used by shell ops.
API void mo_composite(int nx, int ny, int nz, float h, const float* org, float* D, const float* B, uint8_t* M, uint16_t* I, const float* Q, int nq, int idoff) {
  V o = ld(org);
  for (int g0 = 0; g0 < nq;) {
    int g1 = g0 + 1; const float* q0 = Q + g0 * 32;
    if (q0[29] > 0) while (g1 < nq && Q[g1 * 32 + 29] == q0[29]) g1++;
    V lo, hi; bounds(q0, lo, hi);
    for (int g = g0 + 1; g < g1; g++) { V l2, h2; bounds(Q + g * 32, l2, h2); lo = v3(min(lo.x, l2.x), min(lo.y, l2.y), min(lo.z, l2.z)); hi = v3(max(hi.x, h2.x), max(hi.y, h2.y), max(hi.z, h2.z)); }
    int x0 = max(0, (int)floorf((lo.x - o.x) / h)), y0 = max(0, (int)floorf((lo.y - o.y) / h)), z0 = max(0, (int)floorf((lo.z - o.z) / h));
    int x1 = min(nx - 1, (int)ceilf((hi.x - o.x) / h)), y1 = min(ny - 1, (int)ceilf((hi.y - o.y) / h)), z1 = min(nz - 1, (int)ceilf((hi.z - o.z) / h));
    int op = (int)q0[1]; float k = q0[2];
#pragma omp parallel for schedule(dynamic)
    for (int x = x0; x <= x1; x++) for (int y = y0; y <= y1; y++) for (int z = z0; z <= z1; z++) {
      size_t id = ((size_t)x * ny + y) * nz + z;
      V p = o + v3(x, y, z) * h; float d = 1e9f, tt = 0; int best = g0;
      for (int g = g0; g < g1; g++) { float t2; float e = prim(Q + g * 32, p, &t2); if (e < d) { d = e; best = g; tt = t2; } }
      const float* q = Q + best * 32; float cur = D[id];
      if (op == O_ADD) {
        if (d < cur) { M[id] = (uint8_t)q[3]; I[id] = idoff + best; }
        D[id] = smin(cur, d, k);
      } else if (op == O_SUB) {
        if (-d > cur && q[3] < 255) M[id] = (uint8_t)q[3];
        D[id] = smax(cur, -d, k);
      } else if (op == O_SHELL) {
        // Plate hugging the base body. q[31] ramps thickness along the primitive's axis.
        float th = q[26] * mixf(1.f, q[31], tt);
        float e = smax(B[id] - th, d, q[25] > 0 && (int)q[0] != T_CONE ? q[25] : 0.008f);
        e = max(e, -(B[id] + 0.05f));
        if (e < cur) { M[id] = (uint8_t)q[3]; I[id] = idoff + best; }
        D[id] = smin(cur, e, k);
      }
    }
    g0 = g1;
  }
}

static inline float samp(const float* D, int nx, int ny, int nz, V g) {
  float x = clampf(g.x, 0, nx - 1.001f), y = clampf(g.y, 0, ny - 1.001f), z = clampf(g.z, 0, nz - 1.001f);
  int i = x, j = y, k = z; float u = x - i, v = y - j, w = z - k;
  const float* p = D + ((size_t)i * ny + j) * nz + k; size_t sy = nz, sx = (size_t)ny * nz;
  return mixf(mixf(mixf(p[0], p[1], w), mixf(p[sy], p[sy + 1], w), v), mixf(mixf(p[sx], p[sx + 1], w), mixf(p[sx + sy], p[sx + sy + 1], w), v), u);
}
API void mo_sample(int nx, int ny, int nz, float h, const float* org, const float* D, int n, const float* P, float* out) {
  V o = ld(org);
#pragma omp parallel for
  for (int i = 0; i < n; i++) out[i] = samp(D, nx, ny, nz, (ld(P + i * 3) - o) * (1 / h));
}
// Marches from inside outward (or outside inward when dir sign of start is positive) to the first crossing.
API void mo_march(int nx, int ny, int nz, float h, const float* org, const float* D, int n, const float* P, const float* R, float maxd, float* out) {
  V o = ld(org);
#pragma omp parallel for
  for (int i = 0; i < n; i++) {
    V p = ld(P + i * 3), r = nrm(ld(R + i * 3)); float s0 = samp(D, nx, ny, nz, (p - o) * (1 / h)) < 0 ? -1 : 1; float t = 0, res = -1;
    while (t < maxd) {
      float d = samp(D, nx, ny, nz, (p + r * t - o) * (1 / h)) * s0;
      if (d < 0) { res = t; break; }
      t += max(d * 0.7f, h * 0.3f);
    }
    out[i] = res;
  }
}
API void mo_ao(int nx, int ny, int nz, float h, const float* org, const float* D, int n, const float* P, const float* N, float reach, float* out, float* thin) {
  V o = ld(org); const int R = 20; V dirs[R];
  for (int i = 0; i < R; i++) { float k = i + 0.5f, ph = acosf(1 - 2 * k / R), th = 3.14159f * (1 + sqrtf(5)) * k; dirs[i] = v3(cosf(th) * sinf(ph), cosf(ph), sinf(th) * sinf(ph)); }
#pragma omp parallel for
  for (int i = 0; i < n; i++) {
    V p = ld(P + i * 3), nn = ld(N + i * 3); V s = p + nn * (h * 2.5f); float acc = 0, ws = 0;
    for (int r = 0; r < R; r++) {
      float w = dot(dirs[r], nn); if (w <= 0.05f) continue; float t = h, vis = 1;
      for (int st = 0; st < 24 && t < reach; st++) { float d = samp(D, nx, ny, nz, (s + dirs[r] * t - o) * (1 / h)); if (d < 0) { vis = t / reach; vis *= vis; break; } vis = min(vis, 0.5f + 4 * d / (t + 0.01f)); t += max(d, h); }
      acc += w * vis; ws += w;
    }
    out[i] = ws > 0 ? acc / ws : 1;
    float th = 0; for (int st = 1; st <= 20; st++) { float t = st * 0.006f; if (samp(D, nx, ny, nz, (p - nn * (t + h) - o) * (1 / h)) > 0) break; th = t; }
    thin[i] = th;
  }
}

// Mesh -> SDF on the grid (narrow band exact, sign from the pseudo normal of the nearest triangle).
API void mo_meshsdf(int nx, int ny, int nz, float h, const float* org, int nv, const float* P, const float* N, int nt, const int* T, float band, float* D) {
  V o = ld(org); size_t tot = (size_t)nx * ny * nz; vector<float> best(tot, 1e9f);
  for (size_t i = 0; i < tot; i++) D[i] = band;
  for (int t = 0; t < nt; t++) {
    V a = ld(P + T[t * 3] * 3), b = ld(P + T[t * 3 + 1] * 3), c = ld(P + T[t * 3 + 2] * 3);
    V na = ld(N + T[t * 3] * 3), nb = ld(N + T[t * 3 + 1] * 3), nc = ld(N + T[t * 3 + 2] * 3);
    V fn = nrm(cross(b - a, c - a));
    int x0 = max(0, (int)((min(a.x, min(b.x, c.x)) - band - o.x) / h)), x1 = min(nx - 1, (int)((max(a.x, max(b.x, c.x)) + band - o.x) / h) + 1);
    int y0 = max(0, (int)((min(a.y, min(b.y, c.y)) - band - o.y) / h)), y1 = min(ny - 1, (int)((max(a.y, max(b.y, c.y)) + band - o.y) / h) + 1);
    int z0 = max(0, (int)((min(a.z, min(b.z, c.z)) - band - o.z) / h)), z1 = min(nz - 1, (int)((max(a.z, max(b.z, c.z)) + band - o.z) / h) + 1);
    V ab = b - a, ac = c - a, bc = c - b;
#pragma omp parallel for if (x1 - x0 > 8)
    for (int x = x0; x <= x1; x++) for (int y = y0; y <= y1; y++) for (int z = z0; z <= z1; z++) {
      V p = o + v3(x, y, z) * h; V ap = p - a; float u, v, w;
      float d1 = dot(ab, ap), d2 = dot(ac, ap);
      V bp = p - b; float d3 = dot(ab, bp), d4 = dot(ac, bp); V cp = p - c; float d5 = dot(ab, cp), d6 = dot(ac, cp);
      float vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
      if (d1 <= 0 && d2 <= 0) { u = 1; v = w = 0; } else if (d3 >= 0 && d4 <= d3) { u = 0; v = 1; w = 0; } else if (d6 >= 0 && d5 <= d6) { u = v = 0; w = 1; }
      else if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3); u = 1 - v; w = 0; } else if (vb <= 0 && d2 >= 0 && d6 <= 0) { w = d2 / (d2 - d6); u = 1 - w; v = 0; }
      else if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); v = 1 - w; u = 0; }
      else { float den = 1 / (va + vb + vc); v = vb * den; w = vc * den; u = 1 - v - w; }
      V q = a * u + b * v + c * w; V dv = p - q; float d = len(dv);
      size_t id = ((size_t)x * ny + y) * nz + z;
      if (d < best[id] && d < band) {
        V pn = (u > 0 && v > 0 && w > 0) ? fn : na * u + nb * v + nc * w;
        best[id] = d; D[id] = dot(dv, pn) < 0 ? -d : d;
      }
    }
  }
}

// ---------- rasterizer ----------
// Screen-space triangles S (x, y, depth). Writes triangle id and barycentrics.
API void mo_raster(int W, int H, int nv, const float* S, int nt, const int* T, int* tid, float* bary, int ztest) {
  vector<float> zb((size_t)W * H, 1e30f);
  for (size_t i = 0; i < (size_t)W * H; i++) tid[i] = -1;
  for (int t = 0; t < nt; t++) {
    V a = ld(S + T[t * 3] * 3), b = ld(S + T[t * 3 + 1] * 3), c = ld(S + T[t * 3 + 2] * 3);
    float area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); if (fabsf(area) < 1e-12f) continue;
    int x0 = max(0, (int)floorf(min(a.x, min(b.x, c.x)))), x1 = min(W - 1, (int)ceilf(max(a.x, max(b.x, c.x))));
    int y0 = max(0, (int)floorf(min(a.y, min(b.y, c.y)))), y1 = min(H - 1, (int)ceilf(max(a.y, max(b.y, c.y))));
    float eps = ztest ? 0 : -0.02f;
    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) {
      float px = x + 0.5f, py = y + 0.5f;
      float w0 = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area, w1 = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area, w2 = 1 - w0 - w1;
      if (w0 < eps || w1 < eps || w2 < eps) continue;
      size_t id = (size_t)y * W + x; float z = ztest ? w0 * a.z + w1 * b.z + w2 * c.z : -min(w0, min(w1, w2));
      if (z < zb[id]) { zb[id] = z; tid[id] = t; bary[id * 3] = w0; bary[id * 3 + 1] = w1; bary[id * 3 + 2] = w2; }
    }
  }
}

// Bilinear wrapped texture fetch.
API void mo_fetch(int tw, int th, int ch, const float* img, int n, const float* uv, float* out) {
#pragma omp parallel for
  for (int i = 0; i < n; i++) {
    float u = uv[i * 2] * tw - 0.5f, v = uv[i * 2 + 1] * th - 0.5f; float fu = floorf(u), fv = floorf(v); float a = u - fu, b = v - fv;
    int x0 = (((int)fu % tw) + tw) % tw, y0 = (((int)fv % th) + th) % th, x1 = (x0 + 1) % tw, y1 = (y0 + 1) % th;
    for (int c = 0; c < ch; c++) out[i * ch + c] = mixf(mixf(img[(y0 * tw + x0) * ch + c], img[(y0 * tw + x1) * ch + c], a), mixf(img[(y1 * tw + x0) * ch + c], img[(y1 * tw + x1) * ch + c], a), b);
  }
}

// Displaces the narrow band of the grid with per-material noise. prm per material: amp, freq, mode, stretch.
API void mo_displace(int nx, int ny, int nz, float h, const float* org, float* D, const uint8_t* M, const uint16_t* I, const float* Q, const float* prm, int nm) {
  V o = ld(org);
#pragma omp parallel for schedule(dynamic)
  for (int x = 0; x < nx; x++) for (int y = 0; y < ny; y++) for (int z = 0; z < nz; z++) {
    size_t id = ((size_t)x * ny + y) * nz + z; float d = D[id]; if (fabsf(d) > 0.08f) continue;
    int m = min((int)M[id], nm - 1); const float* r = prm + m * 4; if (r[0] == 0) continue;
    V p = o + v3(x, y, z) * h; const float* q = Q + I[id] * 32;
    V ax = ld(q + 13), ay = ld(q + 16), az = ld(q + 19); V l = p - ld(q + 5);
    V s = r[3] == 1 ? p * r[1] : v3(dot(l, ax) * r[3], dot(l, ay), dot(l, az)) * r[1];
    float n, f1, f2, c; int mode = (int)r[2];
    if (mode == 0) n = (fbm(s, 3) - 0.5f) * 2;
    else if (mode == 1) { float a = 1 - fabsf(fbm(s, 2) * 2 - 1); n = a * a * a - 0.6f; }
    else if (mode == 2) { worley(s, f1, f2, c); n = clampf((f2 - f1) * 3, 0, 1) - 0.7f + (c - 0.5f) * 0.6f; }
    else if (mode == 3) { worley(s, f1, f2, c); n = clampf(1 - f1 * 1.6f, 0, 1) - 0.3f; }
    else if (mode == 4) { float w = fbm(s * 0.3f, 2); n = sinf((s.x + w * 3) * 3.14159f) * 0.5f; }
    else { // fractured slabs with chipped faces
      V w = s + v3(fbm(s * 1.3f, 2), fbm(s * 1.3f + v3(9, 0, 0), 2), fbm(s * 1.3f + v3(0, 9, 0), 2)) * 0.9f;
      worley(w, f1, f2, c); float e = clampf((f2 - f1) * 5, 0, 1);
      n = e * e * (3 - 2 * e) * (0.6f + c * 0.8f) - 0.7f + (fbm(s * 3, 3) - 0.5f) * 0.8f; }
    D[id] = d - n * r[0];
  }
}

// Samples the field gradient at many points.
API void mo_grad(int nx, int ny, int nz, float h, const float* org, const float* D, int n, const float* P, float e, float* out) {
  V o = ld(org);
#pragma omp parallel for
  for (int i = 0; i < n; i++) {
    V g = (ld(P + i * 3) - o) * (1 / h);
    V r = nrm(v3(samp(D, nx, ny, nz, g + v3(e, 0, 0)) - samp(D, nx, ny, nz, g - v3(e, 0, 0)), samp(D, nx, ny, nz, g + v3(0, e, 0)) - samp(D, nx, ny, nz, g - v3(0, e, 0)), samp(D, nx, ny, nz, g + v3(0, 0, e)) - samp(D, nx, ny, nz, g - v3(0, 0, e))));
    out[i * 3] = r.x; out[i * 3 + 1] = r.y; out[i * 3 + 2] = r.z;
  }
}
