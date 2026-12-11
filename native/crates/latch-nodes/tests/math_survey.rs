//! Which Rust math matches V8's `Math.*`? Compares Rust's `std` (the platform libm) and the `libm`
//! crate (musl's port of FreeBSD's msun, the fdlibm lineage V8's `ieee754` also comes from)
//! against the table tests/unit/vectors/semantics.test.ts records. Prints match counts; the
//! choice it informs lives in `latch_value::math`.

// This survey compares the platform libm with libm on purpose.
#![allow(clippy::disallowed_methods)]

mod common;

use common::vectors_dir;
use latch_value::Value;
use latch_value::tagged::decode;
use serde_json::Value as J;
use std::fs;

fn nums(j: &J) -> Vec<f64> {
    j.as_array()
        .unwrap()
        .iter()
        .map(|v| match decode(v).unwrap() {
            Value::Num(n) => n,
            other => panic!("{other:?}"),
        })
        .collect()
}

fn same(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}

type Unary = fn(f64) -> f64;
type Binary = fn(f64, f64) -> f64;

#[test]
fn math_survey() {
    let Some(dir) = vectors_dir() else { return };
    let Ok(text) = fs::read_to_string(dir.join("_semantics/math.json")) else { return };
    let doc: J = serde_json::from_str(&text).unwrap();
    let xs = nums(&doc["x"]);
    let ys = nums(&doc["y"]);
    let unary: &[(&str, Unary, Unary)] = &[
        ("sin", f64::sin, libm::sin),
        ("cos", f64::cos, libm::cos),
        ("tan", f64::tan, libm::tan),
        ("asin", f64::asin, libm::asin),
        ("acos", f64::acos, libm::acos),
        ("atan", f64::atan, libm::atan),
        ("sinh", f64::sinh, libm::sinh),
        ("cosh", f64::cosh, libm::cosh),
        ("tanh", f64::tanh, libm::tanh),
        ("asinh", f64::asinh, libm::asinh),
        ("acosh", f64::acosh, libm::acosh),
        ("atanh", f64::atanh, libm::atanh),
        ("exp", f64::exp, libm::exp),
        ("expm1", f64::exp_m1, libm::expm1),
        ("log", f64::ln, libm::log),
        ("log1p", f64::ln_1p, libm::log1p),
        ("log2", f64::log2, libm::log2),
        ("log10", f64::log10, libm::log10),
        ("cbrt", f64::cbrt, libm::cbrt),
        ("sqrt", f64::sqrt, libm::sqrt),
    ];
    println!("\nV8 {} (Node {}), {} inputs; matches of std / libm:", doc["v8"], doc["node"], xs.len());
    for (name, std_f, libm_f) in unary {
        let expected = nums(&doc["fns"][name]);
        let s = xs.iter().zip(&expected).filter(|(x, e)| same(std_f(**x), **e)).count();
        let l = xs.iter().zip(&expected).filter(|(x, e)| same(libm_f(**x), **e)).count();
        println!("  {name:<6} std {s:>5}  libm {l:>5}");
    }
    let binary: &[(&str, Binary, Binary)] = &[("pow", std_pow, libm_pow), ("atan2", f64::atan2, libm::atan2)];
    for (name, std_f, libm_f) in binary {
        let expected = nums(&doc["fns"][name]);
        let s = (0..xs.len()).filter(|&i| same(std_f(xs[i], ys[i]), expected[i])).count();
        let l = (0..xs.len()).filter(|&i| same(libm_f(xs[i], ys[i]), expected[i])).count();
        println!("  {name:<6} std {s:>5}  libm {l:>5}");
    }
}

/// `Math.pow` on the platform's `pow` (Rust's `powf`).
fn std_pow(x: f64, y: f64) -> f64 {
    if y.is_nan() || ((x == 1.0 || x == -1.0) && y.is_infinite()) { f64::NAN } else { x.powf(y) }
}

/// `Math.pow`'s two JavaScript special cases around the `libm` crate's `pow`.
fn libm_pow(x: f64, y: f64) -> f64 {
    if y.is_nan() {
        return f64::NAN;
    }
    if y == 0.0 {
        return 1.0;
    }
    if (x == 1.0 || x == -1.0) && y.is_infinite() {
        return f64::NAN;
    }
    libm::pow(x, y)
}
