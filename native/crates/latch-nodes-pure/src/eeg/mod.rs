//! `services/eeg/`: EEG between nodes ([`block`]), EEG Classify's working state ([`session`]), and
//! what `@hackbuild/biosignal`'s TypeScript does around its core ([`biosignal`]). The core itself is
//! the `hackbuild-biosignal` crate, the same Rust the app runs as wasm.
//!
//! The app builds `Float32Array`s and `Float64Array`s here, so their length checks are V8's
//! ([`typed_len`]).

pub mod biosignal;
pub mod block;
pub mod session;

/// The most elements native allocates for one typed array. Past it V8 would try (and, with the
/// memory, manage); native fails as V8 does when it can't, instead of exhausting the machine. Only
/// a saved model edited by hand asks for this much (a window of days).
const MAX_ELEMENTS: f64 = (1u64 << 28) as f64;

/// The largest byte length V8 accepts for a typed array (2⁵³ − 1).
const MAX_BYTES: f64 = 9_007_199_254_740_991.0;

/// `new Float32Array(len)` (`bytes` 4) or `new Float64Array(len)` (8): the length as `ToIndex`
/// takes it, with V8's `RangeError` messages.
pub(crate) fn typed_len(len: f64, bytes: f64) -> Result<usize, String> {
    let n = if len.is_nan() { 0.0 } else { len.trunc() };
    if n < 0.0 || n * bytes > MAX_BYTES {
        return Err(format!("Invalid typed array length: {}", latch_value::number::number_to_string(len)));
    }
    if n > MAX_ELEMENTS {
        return Err("Array buffer allocation failed".to_owned());
    }
    Ok(n as usize)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_array_lengths_are_checked_as_v8_checks_them() {
        assert_eq!(typed_len(3.0, 4.0), Ok(3));
        assert_eq!(typed_len(1.5, 8.0), Ok(1));
        assert_eq!(typed_len(-0.5, 8.0), Ok(0));
        assert_eq!(typed_len(f64::NAN, 8.0), Ok(0));
        assert_eq!(typed_len(-4.5, 8.0), Err("Invalid typed array length: -4.5".into()));
        assert_eq!(typed_len(f64::INFINITY, 4.0), Err("Invalid typed array length: Infinity".into()));
        assert_eq!(typed_len((1u64 << 50) as f64, 8.0), Err("Invalid typed array length: 1125899906842624".into()));
        assert_eq!(typed_len((1u64 << 51) as f64, 4.0), Err("Invalid typed array length: 2251799813685248".into()));
        assert_eq!(typed_len((1u64 << 50) as f64, 4.0), Err("Array buffer allocation failed".into()));
    }
}
