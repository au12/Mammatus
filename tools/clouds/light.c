// Path tracing of light through one cumulus-shaped cloud, for the numbers the quick lighting in the app is held to.
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <omp.h>
typedef struct { double x, y, z; } V;
static inline V v(double x, double y, double z) { V a = {x, y, z}; return a; }
static inline V add(V a, V b, double t) { return v(a.x + b.x * t, a.y + b.y * t, a.z + b.z * t); }
static inline double dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static double R = .45, Hh = .7, SIG = 70, G = .85; static int bump = 1;
static inline double rnd(unsigned long long *s) { *s ^= *s << 13; *s ^= *s >> 7; *s ^= *s << 17; return (*s >> 11) * (1.0 / 9007199254740992.0); }
// a dome on a flat base (km), with knobs on it: extinction at a point
static double ext(V p) {
  if (p.z < 0 || p.z > Hh * 1.3) return 0;
  double r = sqrt(p.x * p.x + p.y * p.y), a = r / R, b = p.z / Hh;
  double d = 1 - sqrt(a * a * a * a * .5 + a * a * .5 + b * b);
  if (bump) d += .10 * sin(p.x * 21 + 1) * sin(p.y * 19 + 2) * sin(p.z * 23 + .5) * (p.z > .05 ? 1 : p.z / .05) + .05 * sin(p.x * 47) * sin(p.y * 43 + 1) * sin(p.z * 51 + 2) * (p.z > .05 ? 1 : p.z / .05);
  d *= fmin(R, Hh); double w = .03;
  if (d <= 0) return 0; d = d < w ? d / w : 1;
  double dens = .4 + .8 * fmin(1, p.z / .5);
  return SIG * d * dens;
}
static double tau(V p, V d) { double t = 0, s = 0; double h = .008; while (s < 2.5) { V q = add(p, d, s + h * .5); if (q.z > Hh * 1.4 || q.z < -.02 || q.x * q.x + q.y * q.y > R * R * 3) { if (s > .05 && (dot(q, d) > 0)) break; } t += ext(q) * h; s += h; h *= 1.02; } return t; }
static double hg(double c, double g) { return (1 - g * g) / (4 * M_PI * pow(1 + g * g - 2 * g * c, 1.5)); }
static double phase(double c) { return .42 * hg(c, .90) + .46 * hg(c, .55 + .3) + .12 * hg(c, -.25); }
static V scatter(V d, unsigned long long *s) {
  double u = rnd(s), g = u < .42 ? .90 : u < .88 ? .85 : -.25, x = rnd(s), t = (1 - g * g) / (1 - g + 2 * g * x), c = (1 + g * g - t * t) / (2 * g), sn = sqrt(fmax(0, 1 - c * c)), ph = 2 * M_PI * rnd(s);
  V a = fabs(d.z) < .9 ? v(0, 0, 1) : v(1, 0, 0), e = v(d.y * a.z - d.z * a.y, d.z * a.x - d.x * a.z, d.x * a.y - d.y * a.x); double l = sqrt(dot(e, e)); e = v(e.x / l, e.y / l, e.z / l);
  V f = v(d.y * e.z - d.z * e.y, d.z * e.x - d.x * e.z, d.x * e.y - d.y * e.x);
  return v(d.x * c + sn * (cos(ph) * e.x + sin(ph) * f.x), d.y * c + sn * (cos(ph) * e.y + sin(ph) * f.y), d.z * c + sn * (cos(ph) * e.z + sin(ph) * f.z));
}
int main(int argc, char **argv) {
  if (argc > 1) SIG = atof(argv[1]); if (argc > 2) R = atof(argv[2]); if (argc > 3) Hh = atof(argv[3]); double el = (argc > 4 ? atof(argv[4]) : 42) * M_PI / 180;
  V sun = v(cos(el), 0, sin(el)); double M = SIG * 1.25;
  struct { const char *n; V o, d; } view[] = {
    {"base, from right below", v(0, 0, -1), v(0, 0, 1)}, {"base, off centre", v(-.2, .1, -1), v(0, 0, 1)}, {"base, sunward part", v(.25, 0, -1), v(0, 0, 1)},
    {"sunlit side", v(2, .05, .3), v(-1, 0, 0)}, {"sunlit side, high", v(2, .05, .5), v(-1, 0, 0)}, {"across the light", v(.05, 2, .3), v(0, -1, 0)}, {"across, sunward third", v(.25, 2, .3), v(0, -1, 0)}, {"across, far third", v(-.25, 2, .3), v(0, -1, 0)},
    {"shaded side", v(-2, .05, .3), v(1, 0, 0)}, {"shaded side, high", v(-2, .05, .5), v(1, 0, 0)}, {"top, from above", v(0, 0, 3), v(0, 0, -1)}};
  printf("sigma %.0f  R %.2f  H %.2f  sun %.0f\n%-24s %7s %7s %7s   depth: %6s %6s %6s %6s\n", SIG, R, Hh, el * 180 / M_PI, "view", "sun/E", "sky", "ground", "sunS", "sunB", "up", "down");
  for (int k = 0; k < 11; k++) {
    double S = 0, K = 0, B = 0; int N = 24000;
    // where the ray has gone one mean free path in: the spot the quick lighting would be asked about
    double tt = 0, s = 0; V p0 = view[k].o; while (s < 5 && tt < 1) { p0 = add(view[k].o, view[k].d, s); tt += ext(p0) * .002; s += .002; }
#pragma omp parallel for reduction(+ : S, K, B) schedule(dynamic, 256)
    for (int i = 0; i < N; i++) {
      unsigned long long r = 88172645463325252ull ^ (i * 6364136223846793005ull + 1442695040888963407ull); for (int q = 0; q < 5; q++) rnd(&r);
      V p = view[k].o, d = view[k].d; int hit = 0;
      for (int n = 0; n < 4000;) {
        p = add(p, d, -log(1 - rnd(&r)) / M);
        if (p.z > Hh * 1.4 || p.z < -1.01 || fabs(p.x) > 3.2 || fabs(p.y) > 3.2 || (hit && p.z < -.02)) break;
        if (rnd(&r) * M > ext(p)) continue;
        hit = 1; n++;
        S += phase(dot(d, sun)) * exp(-tau(p, sun));
        d = scatter(d, &r);
      }
      if (hit) { if (d.z > 0) K += 1; else B += 1; }
    }
    printf("%-24s %7.4f %7.3f %7.3f   %13.1f %6.1f %6.1f %6.1f\n", view[k].n, S / N, K / N, B / N, tau(p0, sun), tau(p0, v(-sun.x, 0, -sun.z)), tau(p0, v(0, 0, 1)), tau(p0, v(0, 0, -1)));
  }
  return 0;
}
