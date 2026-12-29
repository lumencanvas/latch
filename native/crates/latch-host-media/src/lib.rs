//! Media for a native host, run on FFmpeg's command line where the browser runs ffmpeg.wasm (the
//! same program compiled to wasm):
//!
//! - [`ffmpeg`]: the FFmpeg nodes' service (services/media/ffmpeg.ts), each instance a folder for
//!   its files and each run a process.
//! - [`record`]: MediaRecorder for Record Video (services/capture/recorder.ts), a take an FFmpeg
//!   encoding the canvas's pictures; and `toBlob`'s PNGs.
//! - [`video`]: Video Player's `<video>`, an FFmpeg decoding from where it plays.
//! - [`camera`]: `getUserMedia`'s cameras on Linux and Windows, an FFmpeg reading each.
//!
//! The binary is the desktop's bundled one, or one `native/fetch-runtime.sh` fetched
//! (`runtime/ffmpeg/<platform>/`), else the first `ffmpeg` on the PATH ([`binary`]).

pub mod camera;
pub mod ffmpeg;
pub mod record;
pub mod video;

use std::path::PathBuf;

/// Why there's no FFmpeg to run.
pub const NOT_FOUND: &str =
    "FFmpeg isn't installed here: run native/fetch-runtime.sh ffmpeg, or put ffmpeg on the PATH";

/// The FFmpeg to run: the runtime folders' (`ffmpeg/<platform>/ffmpeg`), else the PATH's.
pub fn binary() -> Result<PathBuf, String> {
    let exe = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    let bundled = format!("ffmpeg/{}/{exe}", latch_cache::platform());
    if let Some(p) = latch_cache::runtime_file(&[&bundled]) {
        return Ok(p);
    }
    std::env::var_os("PATH")
        .and_then(|paths| std::env::split_paths(&paths).map(|d| d.join(exe)).find(|p| p.is_file()))
        .ok_or_else(|| NOT_FOUND.into())
}
