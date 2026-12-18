/* math.h for bellows' kernel built natively (build.rs): what the WebAssembly build's math.h
 * (bellows-embedded/tools/wasm/include/math.h) declares, with each libm function renamed to a
 * `bw_m_` symbol that src/libm.rs answers from musl's libm, as the module links it. Renamed, the
 * compiler knows none of them as builtins, so it can't fold or rewrite them (Apple clang makes
 * sin+cos one __sincos call, and pow(10, x) __exp10) as it would with the system's. The few the
 * module compiles to single instructions stay builtins here too. */
#ifndef LATCH_BELLOWS_MATH_H
#define LATCH_BELLOWS_MATH_H
#ifdef __cplusplus
extern "C" {
#endif
#define NAN __builtin_nanf("")
#define INFINITY __builtin_inff()
#define HUGE_VAL __builtin_huge_val()
#define HUGE_VALF __builtin_huge_valf()
#define isnan(x) __builtin_isnan(x)
#define isinf(x) __builtin_isinf(x)
#define isfinite(x) __builtin_isfinite(x)
#define signbit(x) __builtin_signbit(x)
#define M_PI 3.14159265358979323846
#define M_LN2 0.69314718055994530942
#define M_SQRT2 1.41421356237309504880
#define BW_MATH1(n) double bw_m_##n(double); float bw_m_##n##f(float);
#define BW_MATH2(n) double bw_m_##n(double, double); float bw_m_##n##f(float, float);
BW_MATH1(sin) BW_MATH1(cos) BW_MATH1(tan) BW_MATH1(asin) BW_MATH1(acos) BW_MATH1(atan)
BW_MATH1(sinh) BW_MATH1(cosh) BW_MATH1(tanh) BW_MATH1(exp) BW_MATH1(exp2) BW_MATH1(expm1)
BW_MATH1(log) BW_MATH1(log2) BW_MATH1(log10) BW_MATH1(log1p) BW_MATH1(cbrt)
BW_MATH1(round) BW_MATH1(rint) BW_MATH2(atan2) BW_MATH2(pow) BW_MATH2(fmod) BW_MATH2(hypot)
long bw_m_lround(double); long bw_m_lroundf(float); long bw_m_lrint(double); long bw_m_lrintf(float);
#define sin(x) bw_m_sin(x)
#define sinf(x) bw_m_sinf(x)
#define cos(x) bw_m_cos(x)
#define cosf(x) bw_m_cosf(x)
#define tan(x) bw_m_tan(x)
#define tanf(x) bw_m_tanf(x)
#define asin(x) bw_m_asin(x)
#define asinf(x) bw_m_asinf(x)
#define acos(x) bw_m_acos(x)
#define acosf(x) bw_m_acosf(x)
#define atan(x) bw_m_atan(x)
#define atanf(x) bw_m_atanf(x)
#define sinh(x) bw_m_sinh(x)
#define sinhf(x) bw_m_sinhf(x)
#define cosh(x) bw_m_cosh(x)
#define coshf(x) bw_m_coshf(x)
#define tanh(x) bw_m_tanh(x)
#define tanhf(x) bw_m_tanhf(x)
#define exp(x) bw_m_exp(x)
#define expf(x) bw_m_expf(x)
#define exp2(x) bw_m_exp2(x)
#define exp2f(x) bw_m_exp2f(x)
#define expm1(x) bw_m_expm1(x)
#define expm1f(x) bw_m_expm1f(x)
#define log(x) bw_m_log(x)
#define logf(x) bw_m_logf(x)
#define log2(x) bw_m_log2(x)
#define log2f(x) bw_m_log2f(x)
#define log10(x) bw_m_log10(x)
#define log10f(x) bw_m_log10f(x)
#define log1p(x) bw_m_log1p(x)
#define log1pf(x) bw_m_log1pf(x)
#define cbrt(x) bw_m_cbrt(x)
#define cbrtf(x) bw_m_cbrtf(x)
#define round(x) bw_m_round(x)
#define roundf(x) bw_m_roundf(x)
#define rint(x) bw_m_rint(x)
#define rintf(x) bw_m_rintf(x)
#define atan2(y, x) bw_m_atan2(y, x)
#define atan2f(y, x) bw_m_atan2f(y, x)
#define pow(x, y) bw_m_pow(x, y)
#define powf(x, y) bw_m_powf(x, y)
#define fmod(x, y) bw_m_fmod(x, y)
#define fmodf(x, y) bw_m_fmodf(x, y)
#define hypot(x, y) bw_m_hypot(x, y)
#define hypotf(x, y) bw_m_hypotf(x, y)
#define lround(x) bw_m_lround(x)
#define lroundf(x) bw_m_lroundf(x)
#define lrint(x) bw_m_lrint(x)
#define lrintf(x) bw_m_lrintf(x)
static inline double sqrt(double x) { return __builtin_sqrt(x); }
static inline float sqrtf(float x) { return __builtin_sqrtf(x); }
static inline double fabs(double x) { return __builtin_fabs(x); }
static inline float fabsf(float x) { return __builtin_fabsf(x); }
static inline double floor(double x) { return __builtin_floor(x); }
static inline float floorf(float x) { return __builtin_floorf(x); }
static inline double ceil(double x) { return __builtin_ceil(x); }
static inline float ceilf(float x) { return __builtin_ceilf(x); }
static inline double trunc(double x) { return __builtin_trunc(x); }
static inline float truncf(float x) { return __builtin_truncf(x); }
static inline double copysign(double a, double b) { return __builtin_copysign(a, b); }
static inline float copysignf(float a, float b) { return __builtin_copysignf(a, b); }
/* fmin and fmax have no wasm32 instruction with C's semantics (f64.min propagates NaN), so the
 * module calls musl's; natively they would reach the system's, whose signed zeros may differ. */
BW_MATH2(fmin) BW_MATH2(fmax)
#define fmin(a, b) bw_m_fmin(a, b)
#define fminf(a, b) bw_m_fminf(a, b)
#define fmax(a, b) bw_m_fmax(a, b)
#define fmaxf(a, b) bw_m_fmaxf(a, b)
#undef BW_MATH1
#undef BW_MATH2
#ifdef __cplusplus
}
#endif
#endif
