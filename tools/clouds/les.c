// A small large-eddy simulation of fair-weather cumulus: warm, moist air rising off sunlit ground, condensing where it
// cools enough, and mixing with the drier air around it. Boussinesq, periodic sideways, WENO5 advection, RK3,
// pressure by FFT. It makes the shapes the Sky view's cumulus are built from (see tools/clouds/README.md).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <omp.h>
typedef float cpx[2];
typedef struct fftwf_plan_s *fftwf_plan;
extern fftwf_plan fftwf_plan_dft_r2c_2d(int, int, float *, cpx *, unsigned);
extern fftwf_plan fftwf_plan_dft_c2r_2d(int, int, cpx *, float *, unsigned);
extern void fftwf_execute_dft_r2c(fftwf_plan, float *, cpx *);
extern void fftwf_execute_dft_c2r(fftwf_plan, cpx *, float *);
extern void *fftwf_malloc(size_t);
#define H 3
#define G 9.81f
#define CP 1004.f
#define LV 2.5e6f
#define RV 461.5f
#define RD 287.f
#define TH0 300.f
typedef struct {
  int nx, ny, nz, sx, sy, sz; long n;
  float L, Lz, dx, dz;
  float *u, *v, *w, *th, *q;            // state
  float *u0, *v0, *w0, *th0, *q0;       // at the start of the step
  float *tu, *tv, *tw, *tth, *tq;       // tendencies
  float *ql;
  float *pi, *p;                        // Exner and pressure by level
  float *spec, *dv; cpx *hat; fftwf_plan f, b; int nxc;
} Les;
#define ID(k, j, i) (((long)((k) + H) * m->sy + ((j) + H)) * m->sx + ((i) + H))
static float *al(long n) { float *p = aligned_alloc(64, (n * 4 + 127) / 64 * 64); memset(p, 0, n * 4); return p; }

static void fill(Les *m, float *a, int kind) {     // kind 0: scalar / horizontal wind (zero gradient), 1: w (zero at both lids)
  int nx = m->nx, ny = m->ny, nz = m->nz;
#pragma omp parallel for
  for (int k = 0; k < nz; k++) {
    for (int j = 0; j < ny; j++) for (int h = 1; h <= H; h++) { a[ID(k, j, -h)] = a[ID(k, j, nx - h)]; a[ID(k, j, nx - 1 + h)] = a[ID(k, j, h - 1)]; }
    for (int h = 1; h <= H; h++) {
      memcpy(&a[ID(k, -h, -H)], &a[ID(k, ny - h, -H)], m->sx * 4);
      memcpy(&a[ID(k, ny - 1 + h, -H)], &a[ID(k, h - 1, -H)], m->sx * 4);
    }
  }
  long pl = (long)m->sx * m->sy;
  if (kind == 0) for (int h = 1; h <= H; h++) {
    memcpy(&a[ID(-h, -H, -H)], &a[ID(0, -H, -H)], pl * 4);
    memcpy(&a[ID(nz - 1 + h, -H, -H)], &a[ID(nz - 1, -H, -H)], pl * 4);
  } else {
    memset(&a[ID(0, -H, -H)], 0, pl * 4);
    memset(&a[ID(nz, -H, -H)], 0, pl * 4);
    for (int h = 1; h <= H; h++) for (long i = 0; i < pl; i++) {
      a[ID(-h, -H, -H) + i] = -a[ID(h, -H, -H) + i];
      if (nz + h < nz + H) a[ID(nz + h, -H, -H) + i] = -a[ID(nz - h, -H, -H) + i];
    }
  }
}
static inline float weno(float a, float b, float c, float d, float e) {
  const float eps = 1e-6f;
  float s0 = 13.f / 12 * (a - 2 * b + c) * (a - 2 * b + c) + .25f * (a - 4 * b + 3 * c) * (a - 4 * b + 3 * c);
  float s1 = 13.f / 12 * (b - 2 * c + d) * (b - 2 * c + d) + .25f * (b - d) * (b - d);
  float s2 = 13.f / 12 * (c - 2 * d + e) * (c - 2 * d + e) + .25f * (3 * c - 4 * d + e) * (3 * c - 4 * d + e);
  float t = fabsf(s0 - s2);
  float r0 = t / (s0 + eps), r1 = t / (s1 + eps), r2 = t / (s2 + eps);
  float w0 = .1f * (1 + r0 * r0), w1 = .6f * (1 + r1 * r1), w2 = .3f * (1 + r2 * r2);
  return (w0 * (2 * a - 7 * b + 11 * c) + w1 * (-b + 5 * c + 2 * d) + w2 * (2 * c + 5 * d - e)) / (6 * (w0 + w1 + w2));
}
static inline float up5(float a, float b, float c, float d, float e) { return (2 * a - 13 * b + 47 * c + 27 * d - 3 * e) / 60; }

// tend -= div(vel q). (ou,ov,ow: offsets, in cells, of the quantity's own staggering, so the winds are averaged to its faces)
static void advect(Les *m, const float *q, float *t, int own, int lin) {
  int nx = m->nx, ny = m->ny, nz = m->nz; long X = 1, Y = m->sx, Z = (long)m->sx * m->sy;
  const float *u = m->u, *v = m->v, *w = m->w;
  float rdx = 1 / m->dx, rdz = 1 / m->dz;
  long O = own == 1 ? X : own == 2 ? Y : own == 3 ? Z : 0;
  float hf = own ? .5f : 1.f; float hg = own ? .5f : 0.f;
  int k0 = own == 3 ? 1 : 0;
#define FLUX(vel, S) \
  float a_ = hf * vel[c] + hg * vel[c - O]; \
  int s_ = a_ > 0; \
  float A = s_ ? q[c - 3 * S] : q[c + 2 * S], B = s_ ? q[c - 2 * S] : q[c + S], C = s_ ? q[c - S] : q[c], D = s_ ? q[c] : q[c - S], E = s_ ? q[c + S] : q[c - 2 * S];
#pragma omp parallel
  {
    float *f = al(nx + 8);
#pragma omp for schedule(static)
    for (int k = k0; k < nz; k++) {
      for (int j = 0; j < ny; j++) {
        long r = ID(k, j, 0);
        if (lin) { _Pragma("omp simd") for (int i = 0; i <= nx; i++) { long c = r + i; FLUX(u, X) f[i] = a_ * up5(A, B, C, D, E); } }
        else { _Pragma("omp simd") for (int i = 0; i <= nx; i++) { long c = r + i; FLUX(u, X) f[i] = a_ * weno(A, B, C, D, E); } }
        for (int i = 0; i < nx; i++) t[r + i] -= (f[i + 1] - f[i]) * rdx;
      }
      for (int j = 0; j <= ny; j++) {
        long r = ID(k, j, 0);
        if (lin) { _Pragma("omp simd") for (int i = 0; i < nx; i++) { long c = r + i; FLUX(v, Y) f[i] = a_ * up5(A, B, C, D, E); } }
        else { _Pragma("omp simd") for (int i = 0; i < nx; i++) { long c = r + i; FLUX(v, Y) f[i] = a_ * weno(A, B, C, D, E); } }
        if (j < ny) for (int i = 0; i < nx; i++) t[r + i] += f[i] * rdx;
        if (j > 0) for (int i = 0; i < nx; i++) t[r + i - Y] -= f[i] * rdx;
      }
    }
#pragma omp for schedule(static)
    for (int j = 0; j < ny; j++) for (int k = k0; k <= nz; k++) {
      long r = ID(k, j, 0);
      if (lin) { _Pragma("omp simd") for (int i = 0; i < nx; i++) { long c = r + i; FLUX(w, Z) f[i] = a_ * up5(A, B, C, D, E); } }
      else { _Pragma("omp simd") for (int i = 0; i < nx; i++) { long c = r + i; FLUX(w, Z) f[i] = a_ * weno(A, B, C, D, E); } }
      if (k < nz) for (int i = 0; i < nx; i++) t[r + i] += f[i] * rdz;
      if (k > k0) for (int i = 0; i < nx; i++) t[r + i - Z] -= f[i] * rdz;
    }
    free(f);
  }
}
static inline float qsat(float T, float p) { float es = 611.2f * expf(17.67f * (T - 273.15f) / (T - 29.65f)); return .622f * es / (p - .378f * es); }

static void buoyancy(Les *m, float *t) {
  int nx = m->nx, ny = m->ny, nz = m->nz; long Z = (long)m->sx * m->sy;
  static float *b = 0; static long bn = 0;
  if (bn != m->n) { free(b); b = al(m->n); bn = m->n; }
#pragma omp parallel for
  for (int k = 0; k < nz; k++) {
    float P = m->pi[k], p = m->p[k]; double s = 0;
    for (int j = 0; j < ny; j++) {
      long r = ID(k, j, 0);
#pragma omp simd reduction(+ : s)
      for (int i = 0; i < nx; i++) {
        long c = r + i; float T = P * m->th[c], qs = qsat(T, p), ql = m->q[c] - qs;
        ql = ql > 0 ? ql / (1 + LV * LV * qs / (CP * RV * T * T)) : 0;
        m->ql[c] = ql;
        float tv = (m->th[c] + LV / (CP * P) * ql) * (1 + .608f * (m->q[c] - ql) - ql);
        b[c] = tv; s += tv;
      }
    }
    float mean = s / ((double)nx * ny);
    for (int j = 0; j < ny; j++) { long r = ID(k, j, 0); for (int i = 0; i < nx; i++) b[r + i] = G / TH0 * (b[r + i] - mean); }
  }
#pragma omp parallel for
  for (int k = 1; k < nz; k++) for (int j = 0; j < ny; j++) { long r = ID(k, j, 0); for (int i = 0; i < nx; i++) t[r + i] += .5f * (b[r + i] + b[r + i - Z]); }
}

static void project(Les *m, float dt) {
  int nx = m->nx, ny = m->ny, nz = m->nz, nc = m->nxc; long Y = m->sx, Z = (long)m->sx * m->sy;
  float rdx = 1 / m->dx, rdz = 1 / m->dz;
  long pc = (long)ny * nc, pr = (long)ny * nx;
#pragma omp parallel for
  for (int k = 0; k < nz; k++) {
    float *d = m->dv + k * pr;
    for (int j = 0; j < ny; j++) { long r = ID(k, j, 0); for (int i = 0; i < nx; i++) { long c = r + i;
      d[j * nx + i] = ((m->u[c + 1] - m->u[c] + m->v[c + Y] - m->v[c]) * rdx + (m->w[c + Z] - m->w[c]) * rdz) / dt; } }
    fftwf_execute_dft_r2c(m->f, d, m->hat + k * pc);
  }
  // one tridiagonal system in height for each wave
#pragma omp parallel for
  for (int j = 0; j < ny; j++) {
    float ly = 2 * (cosf(2 * M_PI * j / ny) - 1) * rdx * rdx;
    float *cp = al((long)nz * nc);
    float a = rdz * rdz;
    for (int k = 0; k < nz; k++) for (int i = 0; i < nc; i++) {
      float l = 2 * (cosf(2 * M_PI * i / nx) - 1) * rdx * rdx + ly;
      float diag = l - (k > 0 ? a : 0) - (k < nz - 1 ? a : 0);
      if (i == 0 && j == 0 && k == 0) diag -= a;                      // (the mean pressure is anyone's choice)
      long c = k * pc + j * (long)nc + i;
      float den = diag - (k > 0 ? a * cp[(k - 1) * (long)nc + i] : 0);
      cp[k * (long)nc + i] = a / den;
      for (int z = 0; z < 2; z++) m->hat[c][z] = (m->hat[c][z] - (k > 0 ? a * m->hat[c - pc][z] : 0)) / den;
    }
    for (int k = nz - 2; k >= 0; k--) for (int i = 0; i < nc; i++) { long c = k * pc + j * (long)nc + i;
      for (int z = 0; z < 2; z++) m->hat[c][z] -= cp[k * (long)nc + i] * m->hat[c + pc][z]; }
    free(cp);
  }
  float s = 1.f / (nx * (float)ny);
#pragma omp parallel for
  for (int k = 0; k < nz; k++) {
    float *d = m->dv + k * pr;
    fftwf_execute_dft_c2r(m->b, m->hat + k * pc, d);
    for (long i = 0; i < pr; i++) d[i] *= s;
  }
#pragma omp parallel for
  for (int k = 0; k < nz; k++) for (int j = 0; j < ny; j++) {
    long r = ID(k, j, 0); float *d = m->dv + k * pr + j * nx, *dy = m->dv + k * pr + ((j + ny - 1) % ny) * nx, *dz = k ? m->dv + (k - 1) * pr + j * nx : 0;
    for (int i = 0; i < nx; i++) {
      m->u[r + i] -= dt * (d[i] - d[(i + nx - 1) % nx]) * rdx;
      m->v[r + i] -= dt * (d[i] - dy[i]) * rdx;
      if (k) m->w[r + i] -= dt * (d[i] - dz[i]) * rdz;
    }
  }
}
static float frad = 0;
static void radiate(Les *m) {
  int nx = m->nx, ny = m->ny, nz = m->nz; const float rho = 1.1f, ka = 85, F1 = .32f * frad;
#pragma omp parallel for
  for (int j = 0; j < ny; j++) {
    float *Q = al(nx), *q = al(nx), *Fu = al(nx);
    for (int k = 0; k < nz; k++) { long r = ID(k, j, 0); for (int i = 0; i < nx; i++) Q[i] += m->ql[r + i] * rho * m->dz; }
    for (int i = 0; i < nx; i++) Fu[i] = frad + F1 * expf(-ka * Q[i]);
    for (int k = nz - 1; k >= 0; k--) { long r = ID(k, j, 0); for (int i = 0; i < nx; i++) {
      q[i] += m->ql[r + i] * rho * m->dz; float Fd = frad * expf(-ka * q[i]) + F1 * expf(-ka * (Q[i] - q[i]));
      m->tth[r + i] -= (Fu[i] - Fd) / (rho * CP * m->dz * m->pi[k]); Fu[i] = Fd; } }
    free(Q); free(q); free(Fu);
  }
}
static float fth = .07f, fqt = 1.0e-4f, zlcl = 900;
static void step(Les *m, float dt) {
  int nx = m->nx, ny = m->ny, nz = m->nz;
  float *S[5] = {m->u, m->v, m->w, m->th, m->q}, *S0[5] = {m->u0, m->v0, m->w0, m->th0, m->q0}, *T[5] = {m->tu, m->tv, m->tw, m->tth, m->tq};
  for (int s = 0; s < 5; s++) memcpy(S0[s], S[s], m->n * 4);
  for (int rk = 0; rk < 3; rk++) {
    float h = rk == 0 ? dt / 3 : rk == 1 ? dt / 2 : dt;
    for (int s = 0; s < 5; s++) { fill(m, S[s], s == 2); memset(T[s], 0, m->n * 4); }
    advect(m, m->u, m->tu, 1, 1); advect(m, m->v, m->tv, 2, 1); advect(m, m->w, m->tw, 3, 1);
    advect(m, m->th, m->tth, 0, 0); advect(m, m->q, m->tq, 0, 0);
    buoyancy(m, m->tw);
    if (frad > 0) radiate(m);
    // the sunlit ground: heat, vapour and drag into the lowest level
#pragma omp parallel for
    for (int j = 0; j < ny; j++) { long r = ID(0, j, 0); for (int i = 0; i < nx; i++) { long c = r + i;
      m->tth[c] += fth / m->dz; m->tq[c] += fqt / m->dz;
      float sp = sqrtf(m->u[c] * m->u[c] + m->v[c] * m->v[c]) + .1f;
      m->tu[c] -= .003f * sp * m->u[c] / m->dz; m->tv[c] -= .003f * sp * m->v[c] / m->dz; } }
    // a calm layer under the lid, so waves are not thrown back
#pragma omp parallel for
    for (int k = 0; k < nz; k++) { float z = (k + .5f) * m->dz, f = (z - .86f * m->Lz) / (.14f * m->Lz); if (f <= 0) continue; f = f * f / 60;
      for (int j = 0; j < ny; j++) { long r = ID(k, j, 0); for (int i = 0; i < nx; i++) m->tw[r + i] -= f * m->w[r + i]; } }
#pragma omp parallel for collapse(2)
    for (int s = 0; s < 5; s++) for (int k = 0; k < nz; k++) { if (s == 2 && k == 0) continue;
      for (int j = 0; j < ny; j++) { long r = ID(k, j, 0); for (int i = 0; i < nx; i++) S[s][r + i] = S0[s][r + i] + h * T[s][r + i]; } }
    fill(m, m->u, 0); fill(m, m->v, 0); fill(m, m->w, 1);
    project(m, h);
  }
}
static Les *make(int nx, int nz, float L, float Lz) {
  Les *m = calloc(1, sizeof *m); m->nx = m->ny = nx; m->nz = nz; m->L = L; m->Lz = Lz; m->dx = L / nx; m->dz = Lz / nz;
  m->sx = nx + 2 * H; m->sy = nx + 2 * H; m->sz = nz + 2 * H; m->n = (long)m->sx * m->sy * m->sz;
  float **a[] = {&m->u, &m->v, &m->w, &m->th, &m->q, &m->u0, &m->v0, &m->w0, &m->th0, &m->q0, &m->tu, &m->tv, &m->tw, &m->tth, &m->tq, &m->ql};
  for (int i = 0; i < 16; i++) *a[i] = al(m->n);
  m->pi = al(nz + 2 * H); m->p = al(nz + 2 * H);
  for (int k = 0; k < nz; k++) { float z = (k + .5f) * m->dz; m->pi[k] = 1 - G * z / (CP * (TH0 + 1.6f * z / 1000)); m->p[k] = 1e5f * powf(m->pi[k], CP / RD); }
  m->nxc = nx / 2 + 1;
  m->dv = fftwf_malloc((size_t)nx * nx * nz * 4); m->hat = fftwf_malloc((size_t)m->nxc * nx * nz * 8);
  m->f = fftwf_plan_dft_r2c_2d(nx, nx, m->dv, m->hat, 0); m->b = fftwf_plan_dft_c2r_2d(nx, nx, m->hat, m->dv, 0);
  return m;
}
static void drop(Les *m) { float *a[] = {m->u, m->v, m->w, m->th, m->q, m->u0, m->v0, m->w0, m->th0, m->q0, m->tu, m->tv, m->tw, m->tth, m->tq, m->ql, m->pi, m->p}; for (int i = 0; i < 18; i++) free(a[i]); free(m); }
static float lin(const float *z, const float *v, int n, float x) { for (int i = 1; i < n; i++) if (x <= z[i]) return v[i - 1] + (v[i] - v[i - 1]) * (x - z[i - 1]) / (z[i] - z[i - 1]); return v[n - 1]; }
static void start_deck(Les *m) {
  // a layer of cloud with clear, stable air above and below it
  float b = 550, t = 1000, q0 = atof(getenv("DECKQ") ? getenv("DECKQ") : "11.2") * 1e-3f; unsigned r = 777;
  for (int k = 0; k < m->nz; k++) for (int j = 0; j < m->ny; j++) for (int i = 0; i < m->nx; i++) {
    float z = (k + .5f) * m->dz; long c = ID(k, j, i);
    r = r * 1664525u + 1013904223u; float a = (r >> 8) / 16777216.f - .5f;
    m->th[c] = z < b ? 296 - (b - z) * .004f : z < t ? 296 + .06f * a : 296 + fminf(2.2f, (z - t) / 60 * 2.2f) + fmaxf(0, z - t - 60) * .006f;
    m->q[c] = z < b ? q0 : z < t ? q0 : fmaxf(q0 - 3.0e-3f, q0 - (z - t) / 60 * 3.0e-3f);
    m->u[c] = 1.2f * (z / 800 - 1); m->v[c] = m->w[c] = 0;
  }
}
static void start(Les *m) {
  float zt[] = {0, 800, 2300, 2650, 3400}, th[] = {299.f, 299.2f, 303.9f, 308.5f, 312.f};
  const char *lz = getenv("LAPSE"); if (lz) { th[2] = 299.2f + 1.5f * atof(lz); th[3] = th[2] + 4.6f; th[4] = th[3] + 3.5f; }
  const char *cz = getenv("CAP"); if (cz) { float c = atof(cz); th[2] += (c - 2300) * (th[2] - th[1]) / 1500; zt[2] = c; zt[3] = c + 350; th[3] = th[2] + 4.6f; th[4] = th[3] + 3.5f; }
  float zq[] = {0, 800, 1500, 2300, 2650, 3400}, q[] = {13.7e-3f, 13.2e-3f, 9.6e-3f, 6.3e-3f, 3.2e-3f, 2.5e-3f};
  unsigned r = 12345;
  for (int k = 0; k < m->nz; k++) for (int j = 0; j < m->ny; j++) for (int i = 0; i < m->nx; i++) {
    float z = (k + .5f) * m->dz; long c = ID(k, j, i);
    r = r * 1664525u + 1013904223u; float a = (r >> 8) / 16777216.f - .5f; r = r * 1664525u + 1013904223u; float b = (r >> 8) / 16777216.f - .5f;
    float near = z < 800 ? 1 : 0;
    m->th[c] = lin(zt, th, 5, z) + .25f * a * near; m->q[c] = lin(zq, q, 6, z) + 6e-5f * b * near;
    m->u[c] = 1.6f * (z / 1600 - 1); m->v[c] = 0; m->w[c] = 0;
  }
}
// onto a finer grid (linear)
static void refine(Les *a, Les *b) {
  float *A[] = {a->u, a->v, a->w, a->th, a->q}, *B[] = {b->u, b->v, b->w, b->th, b->q};
  for (int s = 0; s < 5; s++) {
    fill(a, A[s], s == 2);
#pragma omp parallel for
    for (int k = 0; k < b->nz; k++) for (int j = 0; j < b->ny; j++) for (int i = 0; i < b->nx; i++) {
      float fx = s == 0 ? (float)i * a->nx / b->nx : (i + .5f) * a->nx / b->nx - .5f, fy = s == 1 ? (float)j * a->ny / b->ny : (j + .5f) * a->ny / b->ny - .5f;
      float fz = s == 2 ? (float)k * a->nz / b->nz : (k + .5f) * a->nz / b->nz - .5f;
      int x = floorf(fx), y = floorf(fy), z = floorf(fz); fx -= x; fy -= y; fz -= z;
      float v = 0;
      for (int c = 0; c < 8; c++) { Les *m = a; v += A[s][ID(z + (c >> 2), y + ((c >> 1) & 1), x + (c & 1))] * ((c & 1) ? fx : 1 - fx) * ((c & 2) ? fy : 1 - fy) * ((c & 4) ? fz : 1 - fz); }
      { Les *m = b; B[s][ID(k, j, i)] = v; }
    }
  }
}
static int only_s = 0;
static void save(Les *m, const char *name) {
  char fn[256]; long nn = (long)m->nx * m->ny; float *o = al(nn);
  const char *nm[] = {"s", "ql", "w"};
  for (int f = 0; f < (only_s ? 1 : 3); f++) {
    snprintf(fn, 256, "%s_%s_%d_%d.f32", name, nm[f], m->nx, m->nz); FILE *fp = fopen(fn, "wb");
    for (int k = 0; k < m->nz; k++) {
      for (int j = 0; j < m->ny; j++) for (int i = 0; i < m->nx; i++) { long c = ID(k, j, i);
        o[(long)j * m->nx + i] = f == 0 ? (m->q[c] - qsat(m->pi[k] * m->th[c], m->p[k])) * 1000 : f == 1 ? m->ql[c] * 1000 : m->w[c]; }
      fwrite(o, 4, nn, fp);
    }
    fclose(fp);
  }
  free(o); printf("saved %s\n", name); fflush(stdout);
}
static void run(Les *m, float T, float cap, const char *tag, float every) {
  float t = 0, next = every; int n = 0; double w0 = omp_get_wtime();
  while (t < T) {
    float mx = 0;
#pragma omp parallel for reduction(max : mx)
    for (int k = 0; k < m->nz; k++) for (int j = 0; j < m->ny; j++) { long r = ID(k, j, 0); for (int i = 0; i < m->nx; i++) { float c = fabsf(m->u[r + i]) / m->dx + fabsf(m->v[r + i]) / m->dx + fabsf(m->w[r + i]) / m->dz; if (c > mx) mx = c; } }
    float dt = fminf(cap, 1.05f / (mx + 1e-6f)); if (t + dt > T) dt = T - t + 1e-3f;
    step(m, dt); t += dt; n++;
    if (n % 40 == 0 || t >= T) {
      float wm = 0, qm = 0; double cov = 0; int top = 0;
      for (int j = 0; j < m->ny; j++) for (int i = 0; i < m->nx; i++) { int any = 0; for (int k = 0; k < m->nz; k++) { long c = ID(k, j, i); if (m->w[c] > wm) wm = m->w[c]; if (m->ql[c] > qm) qm = m->ql[c]; if (m->ql[c] > 1e-5f) { any = 1; if (k > top) top = k; } } cov += any; }
      printf("%s t=%.0f dt=%.2f w=%.1f ql=%.2f cover=%.3f top=%.0f  %.2f s/step\n", tag, t, dt, wm, qm * 1000, cov / (m->nx * (double)m->ny), top * m->dz, (omp_get_wtime() - w0) / n); fflush(stdout);
      if (!(wm < 100)) { printf("blew up\n"); exit(1); }
    }
    if (every > 0 && t >= next) { char nm[64]; snprintf(nm, 64, "%s_t%.0f", tag, t); save(m, nm); next += every; }
  }
}
int main(int argc, char **argv) {
  float L = 10240, Lz = 3200; if (getenv("FTH")) fth = atof(getenv("FTH")); if (getenv("FQT")) fqt = atof(getenv("FQT"));
  if (getenv("DECK")) {
    frad = atof(getenv("DECK")); fth = fqt = 0;
    Les *d = make(256, 64, atof(getenv("DECKL") ? getenv("DECKL") : "7680"), 1600); start_deck(d); run(d, atof(getenv("DECKT") ? getenv("DECKT") : "5400"), 8, "d", 900); save(d, "d"); return 0;
  }
  Les *a = make(128, 48, L, Lz); start(a); run(a, 3900, 10, "c", 0); save(a, "c");
  Les *b = make(256, 96, L, Lz); refine(a, b); drop(a); run(b, 1500, 6, "m", 500);
  if (getenv("LIVE")) { only_s = 1; run(b, atof(getenv("LIVE")), 6, "live", 30); return 0; }
  if (argc > 1) { Les *c = make(512, 160, L, Lz); refine(b, c); drop(b); run(c, 600, 4, "f", 200); }
  return 0;
}
