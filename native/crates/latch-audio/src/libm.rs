//! The math the kernel's C++ calls, by the names `include/math.h` gives it (`sin` → `bw_m_sin`),
//! answered by the `libm` crate, a port of musl's libm: what the WebAssembly module links (Rust's
//! wasm32 compiler-builtins carries the same port), so a sine here is the module's sine.
#![allow(clippy::missing_safety_doc)]

use core::ffi::c_long;

macro_rules! math {
    ($($name:ident($($arg:ident),+) -> $t:ty = $f:path;)*) => {
        $(
            #[unsafe(no_mangle)]
            pub extern "C" fn $name($($arg: $t),+) -> $t {
                $f($($arg),+)
            }
        )*
    };
}

math! {
    bw_m_sin(x) -> f64 = libm::sin;
    bw_m_sinf(x) -> f32 = libm::sinf;
    bw_m_cos(x) -> f64 = libm::cos;
    bw_m_cosf(x) -> f32 = libm::cosf;
    bw_m_tan(x) -> f64 = libm::tan;
    bw_m_tanf(x) -> f32 = libm::tanf;
    bw_m_asin(x) -> f64 = libm::asin;
    bw_m_asinf(x) -> f32 = libm::asinf;
    bw_m_acos(x) -> f64 = libm::acos;
    bw_m_acosf(x) -> f32 = libm::acosf;
    bw_m_atan(x) -> f64 = libm::atan;
    bw_m_atanf(x) -> f32 = libm::atanf;
    bw_m_sinh(x) -> f64 = libm::sinh;
    bw_m_sinhf(x) -> f32 = libm::sinhf;
    bw_m_cosh(x) -> f64 = libm::cosh;
    bw_m_coshf(x) -> f32 = libm::coshf;
    bw_m_tanh(x) -> f64 = libm::tanh;
    bw_m_tanhf(x) -> f32 = libm::tanhf;
    bw_m_exp(x) -> f64 = libm::exp;
    bw_m_expf(x) -> f32 = libm::expf;
    bw_m_exp2(x) -> f64 = libm::exp2;
    bw_m_exp2f(x) -> f32 = libm::exp2f;
    bw_m_expm1(x) -> f64 = libm::expm1;
    bw_m_expm1f(x) -> f32 = libm::expm1f;
    bw_m_log(x) -> f64 = libm::log;
    bw_m_logf(x) -> f32 = libm::logf;
    bw_m_log2(x) -> f64 = libm::log2;
    bw_m_log2f(x) -> f32 = libm::log2f;
    bw_m_log10(x) -> f64 = libm::log10;
    bw_m_log10f(x) -> f32 = libm::log10f;
    bw_m_log1p(x) -> f64 = libm::log1p;
    bw_m_log1pf(x) -> f32 = libm::log1pf;
    bw_m_cbrt(x) -> f64 = libm::cbrt;
    bw_m_cbrtf(x) -> f32 = libm::cbrtf;
    bw_m_round(x) -> f64 = libm::round;
    bw_m_roundf(x) -> f32 = libm::roundf;
    bw_m_rint(x) -> f64 = libm::rint;
    bw_m_rintf(x) -> f32 = libm::rintf;
    bw_m_atan2(y, x) -> f64 = libm::atan2;
    bw_m_atan2f(y, x) -> f32 = libm::atan2f;
    bw_m_pow(x, y) -> f64 = libm::pow;
    bw_m_powf(x, y) -> f32 = libm::powf;
    bw_m_fmod(x, y) -> f64 = libm::fmod;
    bw_m_fmodf(x, y) -> f32 = libm::fmodf;
    bw_m_hypot(x, y) -> f64 = libm::hypot;
    bw_m_hypotf(x, y) -> f32 = libm::hypotf;
    bw_m_fmin(x, y) -> f64 = libm::fmin;
    bw_m_fminf(x, y) -> f32 = libm::fminf;
    bw_m_fmax(x, y) -> f64 = libm::fmax;
    bw_m_fmaxf(x, y) -> f32 = libm::fmaxf;
}

// musl's lround and lrint are the rounding then a conversion (C's `long` is 32 bits in the module:
// no value the kernel rounds comes near either edge).
#[unsafe(no_mangle)]
pub extern "C" fn bw_m_lround(x: f64) -> c_long {
    libm::round(x) as c_long
}
#[unsafe(no_mangle)]
pub extern "C" fn bw_m_lroundf(x: f32) -> c_long {
    libm::roundf(x) as c_long
}
#[unsafe(no_mangle)]
pub extern "C" fn bw_m_lrint(x: f64) -> c_long {
    libm::rint(x) as c_long
}
#[unsafe(no_mangle)]
pub extern "C" fn bw_m_lrintf(x: f32) -> c_long {
    libm::rintf(x) as c_long
}
