//! Builds bellows' kernel (bellows-wasm's C ABI over bellows-embedded) as bellowsjs 1.0.0 builds
//! its WebAssembly module (`packages/bellows-wasm/tools/module.mjs`), so the two play the same
//! samples:
//! - double (`BELLOWS_REAL=double`), the bounded high frequency path on, the wavetable table built
//!   on first use; `-O2`, no exceptions or RTTI;
//! - `-fno-builtin-pow` (the module's own flag) and no FMA fusion (`-ffp-contract=off`: wasm32 has
//!   no fused multiply-add, arm64 and x86-64 do);
//! - musl's libm: `include/math.h` renames each function it declares (`sin` → `bw_m_sin`), and
//!   `src/libm.rs` answers them from the `libm` crate, a port of musl's. The system's libm is never
//!   reached, and nothing else in the process is interposed.
use std::path::PathBuf;

/// C++ built with the flags above. Windows takes clang-cl (LLVM's, which Visual Studio can install):
/// its own compiler has no such flags, and none of the clang attributes bellows is written with.
fn kernel() -> cc::Build {
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|env| env == "msvc");
    let mut b = cc::Build::new();
    b.cpp(true).std("c++17").opt_level(2).warnings(false).define("BELLOWS_REAL", "double");
    if msvc {
        b.compiler("clang-cl");
    }
    for flag in ["-fno-exceptions", "-fno-rtti", "-fno-builtin-pow", "-ffp-contract=off"] {
        b.flag(if msvc { format!("/clang:{flag}") } else { flag.to_owned() });
    }
    b
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets it"));
    let packages = manifest.join("../../third_party/bellowsjs/packages");
    let wasm = packages.join("bellows-wasm/src");
    let embedded = packages.join("bellows-embedded/src");
    assert!(
        wasm.join("kernel.cpp").exists(),
        "bellows' C++ is missing: run `git submodule update --init native/third_party/bellowsjs`"
    );
    println!("cargo:rerun-if-changed=include/math.h");
    println!("cargo:rerun-if-changed={}", wasm.display());
    println!("cargo:rerun-if-changed={}", embedded.display());

    let mut b = kernel();
    b.define("BELLOWS_BOUNDED_HIGH_FREQ", "1")
        .define("BELLOWS_WT_RUNTIME", "1")
        // Ours first, so `<math.h>` is the renaming one; then bellows-embedded, then the module's.
        .include(manifest.join("include"))
        .include(&embedded)
        .include(&wasm)
        // The module's export and import attributes mean nothing natively.
        .flag_if_supported("-Wno-unknown-attributes")
        .flag_if_supported("-Wno-attributes");
    for f in ["abi.cpp", "voices.cpp", "effects.cpp", "kernel.cpp", "banks.cpp"] {
        b.file(wasm.join(f));
    }
    b.compile("bellows");

    // bellows-voice's vocal engine (its C++, the double build its WebAssembly plugin ships), behind
    // `cpp/vocal.cpp`'s C ABI: the voices a vocal channel's pool holds. Built as the plugin's module
    // is (`cpp/wasm/module.mjs`): double, voices for rates up to 192 kHz, the same flags and libm.
    let voice = manifest.join("../../third_party/bellows-voice/cpp/src");
    assert!(
        voice.join("bellows_voice/engines/vocal.h").exists(),
        "bellows-voice's C++ is missing: run `git submodule update --init native/third_party/bellows-voice`"
    );
    println!("cargo:rerun-if-changed=cpp/vocal.cpp");
    println!("cargo:rerun-if-changed={}", voice.display());
    let mut v = kernel();
    v.define("BELLOWS_VOICE_MAX_RATE", "192000")
        .include(manifest.join("include"))
        .include(&embedded)
        .include(&voice)
        .file(manifest.join("cpp/vocal.cpp"));
    v.compile("bellows_voice");
}
