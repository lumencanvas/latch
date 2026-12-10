//! SPIKE: bellows' C++ engines and effects, compiled natively, driven from Rust through the same
//! C ABI the wasm build exports, with the score ref.mjs plays. usage: bellows-ffi <manifest> <out>
use std::{ffi::c_void, fs};

/// With `--features musl`, bellows' C math calls resolve to Rust's libm (a port of musl's, which
/// is what the wasm build links through compiler-builtins) instead of Apple's. Apple clang also
/// rewrites sinf+cosf pairs to __sincosf_stret and powf(10, x) to __exp10f; the wasm target never
/// does, so those go back to the separate calls the wasm build makes.
#[cfg(feature = "musl")]
mod musl_math {
    macro_rules! f1 { ($($n:ident: $t:ty),*) => { $( #[no_mangle] pub extern "C" fn $n(x: $t) -> $t { libm::$n(x) } )* } }
    f1!(sinf: f32, cosf: f32, tanf: f32, expf: f32, exp2f: f32, logf: f32, log2f: f32, tanhf: f32, sin: f64, cos: f64, exp2: f64, log2: f64);
    #[no_mangle] pub extern "C" fn powf(x: f32, y: f32) -> f32 { libm::powf(x, y) }
    #[no_mangle] pub extern "C" fn atan2f(y: f32, x: f32) -> f32 { libm::atan2f(y, x) }
    #[no_mangle] pub extern "C" fn __exp10f(x: f32) -> f32 { libm::powf(10.0, x) }
    #[repr(C)] pub struct SinCos { s: f32, c: f32 }
    #[no_mangle] pub extern "C" fn __sincosf_stret(x: f32) -> SinCos { SinCos { s: libm::sinf(x), c: libm::cosf(x) } }
}
extern "C" {
    fn bw_io() -> *mut f32;
    fn bw_io_frames() -> i32;
    fn bw_voice_new(unit: i32, sr: f32, label: *const u8, vals: *const f32, variant: i32) -> *mut c_void;
    fn bw_voice_on(v: *mut c_void, hz: f32, vel: f32);
    fn bw_voice_off(v: *mut c_void);
    fn bw_voice_run(v: *mut c_void, n: i32) -> i32;
    fn bw_voice_free(v: *mut c_void);
    fn bw_fx_new(unit: i32, sr: f32, vals: *const f32, aux: f32) -> *mut c_void;
    fn bw_fx_run(f: *mut c_void, n: i32);
    fn bw_fx_free(f: *mut c_void);
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let manifest: Vec<serde_json::Value> = serde_json::from_str(&fs::read_to_string(&a[1]).unwrap()).unwrap();
    let (sr, blocks, off) = (48000.0f32, 300usize, 200usize);
    let n = unsafe { bw_io_frames() } as usize;
    let io = unsafe { std::slice::from_raw_parts_mut(bw_io(), 2 * n) };
    let label = b"spike::v0\0";
    for (unit, u) in manifest.iter().enumerate() {
        if u["bankOnly"].as_bool() == Some(true) { continue }
        let vals: Vec<f32> = u["params"].as_array().unwrap().iter().map(|p| p["default"].as_f64().unwrap() as f32).collect();
        let mut res: Vec<f32> = Vec::with_capacity(2 * n * blocks);
        unsafe {
            if u["kind"] == "engine" {
                let v = bw_voice_new(unit as i32, sr, label.as_ptr(), vals.as_ptr(), 0);
                if v.is_null() { println!("no voice {}", u["id"]); continue }
                bw_voice_on(v, 220.0, 0.8);
                for b in 0..blocks { if b == off { bw_voice_off(v) } bw_voice_run(v, n as i32); res.extend_from_slice(io) }
                bw_voice_free(v);
            } else {
                let fx = bw_fx_new(unit as i32, sr, vals.as_ptr(), 0.0);
                if fx.is_null() { println!("no fx {}", u["id"]); continue }
                let mut seed: u32 = 12345;
                for b in 0..blocks {
                    for i in 0..n {
                        let f = (b * n + i) as f64;
                        seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
                        // as ref.mjs, in f64 then stored as f32
                        let x = ((f * 110.0 / sr as f64) % 1.0) * 0.5 - 0.25 + (((seed >> 8) as f64) / 16777216.0 - 0.5) * 0.1 + if (b * n + i) % 4800 == 0 { 0.8 } else { 0.0 };
                        io[i] = x as f32; io[n + i] = (x * 0.9) as f32;
                    }
                    bw_fx_run(fx, n as i32);
                    res.extend_from_slice(io);
                }
                bw_fx_free(fx);
            }
        }
        let bytes: Vec<u8> = res.iter().flat_map(|x| x.to_le_bytes()).collect();
        fs::write(format!("{}/{}-{}.f32", a[2], unit, u["id"].as_str().unwrap()), bytes).unwrap();
    }
}
