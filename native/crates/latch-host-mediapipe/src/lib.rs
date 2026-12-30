//! MediaPipe for a native host (docs/agents/plans/HOSTS_2026-12-23.md §3.2): the browser's
//! MediaPipe service (services/ai/MediaPipeService.ts) on the Tasks C API at the browser's
//! release, built by `.github/workflows/libmediapipe.yml` and fetched by
//! `native/fetch-runtime.sh`.
//!
//! Each task loads the first time it's asked, with the model file the browser loads (fetched
//! once and kept, `latch-cache`) and the browser's options, and looks in `VIDEO` mode at the
//! frame's time, kept rising as the service keeps it (`checkTimestampReset`). The libraries are
//! opened at run time: without them a task's load fails with how to get them, and nothing else
//! changes. Vision (`beside`) and the audio classifier (`audio`) each run on a thread of their own, as
//! the browser's run in a worker, so the show goes on being drawn while they load and look.

mod audio;
mod beside;
mod ffi;
mod tasks;

pub use beside::MediaPipe;
pub use tasks::Tasks;

use ffi::*;
use latch_core::net::MpCategory;
use libloading::Library;
use std::ffi::{CStr, CString, c_char};

const MODEL_BASE: &str = "https://storage.googleapis.com/mediapipe-models";

/// Each task's model, as the service loads it.
fn model_url(task: &str) -> &'static str {
    match task {
        "hand" => "hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task",
        "face" => "face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
        "pose" => "pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
        "object" => "object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite",
        "gesture" => "gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task",
        _ => "audio_classifier/yamnet/float32/latest/yamnet.tflite",
    }
}

fn fetch_model(task: &str) -> Result<CString, String> {
    let url = format!("{MODEL_BASE}/{}", model_url(task));
    let path = latch_cache::fetch(&url, &mut |_, _| {})?;
    CString::new(path.to_string_lossy().into_owned()).map_err(|e| e.to_string())
}

/// One of the two libraries, opened from the runtime folder.
fn open_library(name: &str) -> Result<Library, String> {
    let file = if cfg!(target_os = "macos") {
        format!("lib{name}.dylib")
    } else if cfg!(windows) {
        format!("{name}.dll")
    } else {
        format!("lib{name}.so")
    };
    let nested = format!("libmediapipe/{}/{file}", latch_cache::platform());
    let path = latch_cache::runtime_file(&[&nested, &file]).ok_or_else(|| {
        format!("MediaPipe isn't installed ({file} wasn't found): run native/fetch-runtime.sh, or set LATCH_RUNTIME")
    })?;
    // SAFETY: the library is MediaPipe's, at the release the bindings in `ffi` are written for;
    // loading it runs only its static initialisers.
    unsafe { Library::new(&path) }.map_err(|e| format!("MediaPipe couldn't be loaded from {}: {e}", path.display()))
}

/// A symbol of `lib`, as a function of type `F`.
fn symbol<F: Copy>(lib: &Library, name: &str) -> Result<F, String> {
    // SAFETY: `F` is the symbol's type as the C API's header declares it (`ffi`).
    unsafe { lib.get::<F>(name.as_bytes()) }.map(|s| *s).map_err(|e| format!("MediaPipe has no {name}: {e}"))
}

/// The message a call left in `err` (freed), or the status's number.
fn error(lib: &Library, status: MpStatus, err: *mut c_char) -> String {
    if err.is_null() {
        return format!("MediaPipe failed ({status})");
    }
    // SAFETY: the C API leaves a NUL-terminated message it allocated, for `MpErrorFree`.
    let text = unsafe { CStr::from_ptr(err) }.to_string_lossy().into_owned();
    if let Ok(free) = symbol::<ErrorFree>(lib, "MpErrorFree") {
        // SAFETY: as above.
        unsafe { free(err) };
    }
    text
}

fn text(p: *const c_char) -> String {
    if p.is_null() {
        return String::new();
    }
    // SAFETY: the C API's strings are NUL-terminated and live as long as their result.
    unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()
}

/// `p[0..n]`, or nothing for a null pointer.
fn items<'a, T>(p: *const T, n: u32) -> &'a [T] {
    if p.is_null() || n == 0 {
        return &[];
    }
    // SAFETY: the C API gives each list as a pointer and its length, valid until the result closes.
    unsafe { std::slice::from_raw_parts(p, n as usize) }
}

fn category(c: &MpCategory_) -> MpCategory {
    MpCategory {
        index: f64::from(c.index),
        score: f64::from(c.score),
        name: text(c.category_name),
        display_name: text(c.display_name),
    }
}

use ffi::MpCategory as MpCategory_;

fn categories(list: &MpCategories) -> Vec<MpCategory> {
    items(list.categories, list.categories_count).iter().map(category).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_options_are_laid_out_as_the_header_declares_them() {
        // Sizes on a 64-bit target, as clang lays out mediapipe/tasks/c (v1.3.0) on macOS arm64.
        use std::mem::size_of;
        let sizes = [
            size_of::<MpBaseOptions>(),
            size_of::<MpClassifierOptions>(),
            size_of::<ffi::MpLandmark>(),
            size_of::<MpAudioData>(),
            size_of::<MpFaceLandmarkerOptions>(),
            size_of::<MpPoseLandmarkerOptions>(),
            size_of::<MpHandLandmarkerOptions>(),
            size_of::<MpGestureRecognizerOptions>(),
            size_of::<MpObjectDetectorOptions>(),
            size_of::<MpAudioClassifierOptions>(),
            size_of::<MpFaceLandmarkerResult>(),
            size_of::<MpPoseLandmarkerResult>(),
            size_of::<MpHandLandmarkerResult>(),
            size_of::<MpGestureRecognizerResult>(),
            size_of::<ffi::MpDetection>(),
            size_of::<MpDetectionResult>(),
            size_of::<MpClassificationResult>(),
            size_of::<MpAudioClassifierResult>(),
        ];
        let want = [144, 48, 40, 32, 184, 184, 184, 280, 216, 216, 48, 48, 48, 64, 48, 16, 32, 16];
        let wrong: Vec<_> = sizes.iter().zip(want).enumerate().filter(|(_, (a, b))| **a != *b).collect();
        assert!(wrong.is_empty(), "(index, (rust, clang)): {wrong:?}");
    }
}
