//! The math functions nodes use, from the `libm` crate (musl's port of FreeBSD msun, pure Rust).
//!
//! Not `f64::sin` and friends: those call the platform's libm, so a flow would compute different
//! last bits on macOS, Linux and Windows. These give the same bits everywhere, and across
//! ~2,000 inputs per function they match V8's `Math.*` more often than the platform libm in most
//! functions: 21 of 22 against Apple's (Node 22), 15 of 22 against glibc (Node 24), behind glibc
//! only in `tanh`, `log10` and `pow` (`tests/math_survey.rs` prints the counts). V8 isn't correctly rounded either, and changes between versions
//! (Node 22 and Node 24 differ in `sin`), so replays allow a few ulps where a node uses these.

pub use libm::{
    acos, acosh, asin, asinh, atan, atan2, atanh, cbrt, cos, cosh, exp, expm1, log, log1p, log2, log10, sin, sinh, tan,
    tanh,
};

/// `pow` without JavaScript's special cases; use [`crate::number::js_pow`] for `Math.pow`.
pub use libm::pow;
