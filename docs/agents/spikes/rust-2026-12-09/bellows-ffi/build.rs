// Compiles bellows-wasm's C ABI and bellows-embedded natively, as the wasm build does (-O2, no
// exceptions or RTTI). BELLOWS_FP_CONTRACT=off keeps clang from fusing a*b+c into one FMA, which
// arm64 has and wasm32 doesn't.
fn main() {
    let root = std::env::var("BELLOWS").expect("BELLOWS=<bellowsjs>/packages");
    let fp = std::env::var("BELLOWS_FP_CONTRACT").unwrap_or_else(|_| "on".into());
    println!("cargo:rerun-if-env-changed=BELLOWS_FP_CONTRACT");
    let mut b = cc::Build::new();
    b.cpp(true).std("c++17").opt_level(2).flag("-fno-exceptions").flag("-fno-rtti")
        .flag(format!("-ffp-contract={fp}")).flag("-Wno-unknown-attributes").warnings(false)
        // As tools/build.mjs: its generated 2048-point wavetable header (build/include) ahead of the
        // embedded 512-point one, then bellows-embedded, then the wasm sources.
        .include(format!("{root}/bellows-wasm/build/include")).include(format!("{root}/bellows-embedded/src")).include(format!("{root}/bellows-wasm/src"));
    for f in ["abi.cpp", "voices.cpp", "effects.cpp", "banks.cpp"] { b.file(format!("{root}/bellows-wasm/src/{f}")); }
    b.compile("bellows");
    cc::Build::new().file("shim.c").compile("shim");
}
