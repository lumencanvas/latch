//! ONNX Runtime, found in the runtime folder and loaded once a process.
//!
//! The release is pinned ([`VERSION`]) on every platform, so a model answers the same everywhere.
//! Microsoft's macOS build needs macOS 14: two pieces of libc++ it calls (`std::to_chars` for
//! floating point and `std::__libcpp_verbose_abort`) arrived in macOS 13.3. On an older macOS
//! the host loads a copy pointed at a small library that adds those two and passes everything
//! else on to the system's libc++ (`compat/macos12.c`, built by `native/fetch-runtime.sh`).
//! Checked on macOS 12.7: the sentiment model and a 4-bit Gemma answer as on 1.23.

use std::path::PathBuf;
use std::sync::OnceLock;

/// The ONNX Runtime release the host loads.
pub const VERSION: &str = "1.26.0";

static ENVIRONMENT: OnceLock<Result<ort::environment::Environment, String>> = OnceLock::new();

/// ONNX Runtime's environment, loaded the first time it's asked for.
pub fn environment() -> Result<&'static ort::environment::Environment, String> {
    ENVIRONMENT
        .get_or_init(|| {
            let path = library()?;
            ort::init_from(&path)
                .map_err(|e| format!("ONNX Runtime couldn't be loaded from {}: {e}", path.display()))?
                .with_name("latch")
                .build()
                .map_err(|e| format!("ONNX Runtime couldn't start: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// The library's path in the runtime folder: `onnxruntime/<platform>/`, or its `macos12/` copy
/// where the system's libc++ lacks what the build calls.
fn library() -> Result<PathBuf, String> {
    let file = if cfg!(target_os = "macos") {
        format!("libonnxruntime.{VERSION}.dylib")
    } else if cfg!(windows) {
        "onnxruntime.dll".to_owned()
    } else {
        format!("libonnxruntime.so.{VERSION}")
    };
    let dir = format!("onnxruntime/{}", latch_cache::platform());
    let name = if needs_compat() { format!("{dir}/macos12/{file}") } else { format!("{dir}/{file}") };
    latch_cache::runtime_file(&[&name]).ok_or_else(|| {
        format!("ONNX Runtime isn't installed ({name} wasn't found): run native/fetch-runtime.sh, or set LATCH_RUNTIME")
    })
}

/// Whether this is a macOS whose libc++ lacks `std::__libcpp_verbose_abort` (before 13.3).
fn needs_compat() -> bool {
    if !cfg!(target_os = "macos") {
        return false;
    }
    // SAFETY: the system's libc++, already loaded in every process; only a symbol is looked up.
    let Ok(lib) = (unsafe { libloading::Library::new("/usr/lib/libc++.1.dylib") }) else { return false };
    // SAFETY: the symbol is only checked for, never called.
    let found = unsafe { lib.get::<*const ()>(b"_ZNSt3__122__libcpp_verbose_abortEPKcz\0") }.is_ok();
    !found
}
