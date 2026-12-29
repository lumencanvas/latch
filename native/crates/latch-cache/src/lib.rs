//! What a native host fetches once and keeps, and where it finds the libraries it loads at run
//! time (docs/agents/plans/HOSTS_2026-12-23.md §2.1).
//!
//! - **Model files** are kept under [`cache_dir`]`/models/<host>/<path>`, named by their URL, so
//!   the browser's URLs stay the source of truth and a desktop bundle can pre-seed the folder.
//!   A fetch writes `<file>.part` and renames it when whole, so an interrupted one never passes
//!   for a model.
//! - **Run-time libraries** (libmediapipe, ONNX Runtime, libretro cores) are looked for in
//!   [`runtime_dirs`]: `LATCH_RUNTIME`, then `runtime/` beside the executable (a bundle), then
//!   the checkout's `native/runtime/` (`native/fetch-runtime.sh` fills it).

use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The cache: `LATCH_CACHE`, else the platform's (`~/Library/Caches/latch`,
/// `$XDG_CACHE_HOME/latch` or `~/.cache/latch`, `%LOCALAPPDATA%\latch`).
pub fn cache_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("LATCH_CACHE") {
        return PathBuf::from(dir);
    }
    let home = || std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    let base = if cfg!(target_os = "macos") {
        home().join("Library/Caches")
    } else if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
    } else {
        std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".cache"))
    };
    base.join("latch")
}

/// Where `url`'s file is kept: its host and path under `models/`, each part made safe for a file
/// name. `None` for a URL that isn't http(s).
pub fn model_path(url: &str) -> Option<PathBuf> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    let rest = rest.split(['?', '#']).next()?;
    let mut path = cache_dir().join("models");
    for part in rest.split('/').filter(|p| !p.is_empty()) {
        let safe: String =
            part.chars().map(|c| if c.is_ascii_alphanumeric() || "-_.@+=".contains(c) { c } else { '_' }).collect();
        if safe == "." || safe == ".." {
            return None;
        }
        path.push(safe);
    }
    Some(path)
}

/// `url`'s file, fetched the first time and kept: its path. `progress` is told the bytes so far
/// and the whole, where the server says it.
pub fn fetch(url: &str, progress: &mut dyn FnMut(u64, Option<u64>)) -> Result<PathBuf, String> {
    let path = model_path(url).ok_or_else(|| format!("Can't keep {url}: not an http(s) URL"))?;
    if path.is_file() {
        return Ok(path);
    }
    download(url, &path, None, progress)
}

/// [`fetch`] of a file pinned by its SHA-256 (lowercase hex), as the app's weight store keeps
/// them: a kept copy that doesn't match is fetched again, and a download that doesn't is refused.
pub fn fetch_pinned(url: &str, sha256: &str, progress: &mut dyn FnMut(u64, Option<u64>)) -> Result<PathBuf, String> {
    let path = model_path(url).ok_or_else(|| format!("Can't keep {url}: not an http(s) URL"))?;
    if path.is_file() {
        if hash_file(&path).map_err(|e| format!("Can't read {}: {e}", path.display()))? == sha256 {
            return Ok(path);
        }
        std::fs::remove_file(&path).map_err(|e| format!("Can't replace {}: {e}", path.display()))?;
    }
    download(url, &path, Some(sha256), progress)
}

/// [`fetch_pinned`] of a model's weights, `size` bytes of them: a kept copy is only checked for its
/// length. What's kept was hashed before it got its name, and hashing a gigabyte again would hold up
/// every start.
pub fn fetch_weights(
    url: &str,
    sha256: &str,
    size: u64,
    progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<PathBuf, String> {
    match model_path(url) {
        Some(path) if path.metadata().is_ok_and(|m| m.is_file() && m.len() == size) => Ok(path),
        _ => fetch_pinned(url, sha256, progress),
    }
}

/// A file's SHA-256, a piece at a time.
fn hash_file(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        match file.read(&mut buf)? {
            0 => return Ok(hex(&hasher.finalize())),
            n => hasher.update(&buf[..n]),
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// `url` written to `<path>.part`, checked (its length, and its hash when pinned), then renamed.
fn download(
    url: &str,
    path: &Path,
    sha256: Option<&str>,
    progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<PathBuf, String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Can't make {}: {e}", dir.display()))?;
    }
    let mut response = ureq::get(url).call().map_err(|e| format!("Couldn't fetch {url}: {e}"))?;
    let whole = response.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok());
    let part = path.with_extension(match path.extension() {
        Some(e) => format!("{}.part", e.to_string_lossy()),
        None => "part".into(),
    });
    let mut out = std::fs::File::create(&part).map_err(|e| format!("Can't write {}: {e}", part.display()))?;
    let mut body = response.body_mut().with_config().limit(u64::MAX).reader();
    let mut buf = vec![0u8; 1 << 16];
    let mut got = 0u64;
    let mut hasher = Sha256::new();
    loop {
        let n = body.read(&mut buf).map_err(|e| format!("Couldn't fetch {url}: {e}"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| format!("Can't write {}: {e}", part.display()))?;
        hasher.update(&buf[..n]);
        got += n as u64;
        progress(got, whole);
    }
    out.flush().map_err(|e| format!("Can't write {}: {e}", part.display()))?;
    drop(out);
    if whole.is_some_and(|w| w != got) {
        let _ = std::fs::remove_file(&part);
        return Err(format!("Couldn't fetch {url}: it ended early"));
    }
    if let Some(want) = sha256 {
        let got = hex(&hasher.finalize());
        if got != want {
            let _ = std::fs::remove_file(&part);
            return Err(format!("{url} isn't the file it was pinned to (sha256 {got}, not {want})"));
        }
    }
    std::fs::rename(&part, path).map_err(|e| format!("Can't keep {}: {e}", path.display()))?;
    Ok(path.to_path_buf())
}

/// The folders run-time libraries are looked for in, in order.
pub fn runtime_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(d) = std::env::var_os("LATCH_RUNTIME") {
        dirs.push(PathBuf::from(d));
    }
    if let Some(exe) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        dirs.push(exe.join("runtime"));
        // A macOS bundle: Contents/MacOS/latch beside Contents/Resources/runtime.
        dirs.push(exe.join("../Resources/runtime"));
    }
    dirs.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../runtime"));
    dirs
}

/// The first of `names` (a path relative to a runtime folder: `<library>/<platform>/<file>`) that
/// exists, in the first folder holding one. A Mac's signed player keeps a library in
/// `<library>.lproj/`, which its signature lets be missing (`native/player-app.sh`).
pub fn runtime_file(names: &[&str]) -> Option<PathBuf> {
    let places = |n: &str| [n.to_owned(), n.replacen('/', ".lproj/", 1)];
    runtime_dirs()
        .into_iter()
        .find_map(|d| names.iter().flat_map(|n| places(n)).map(|n| d.join(n)).find(|p| p.is_file()))
}

/// One of those programs, to run out of sight: Windows opens a console for a program that wants one
/// when its parent has none (an exported show), unless it's told not to.
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    #[allow(unused_mut)]
    let mut command = std::process::Command::new(program);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::os::windows::process::CommandExt::creation_flags(&mut command, CREATE_NO_WINDOW);
    }
    command
}

/// This platform's folder name in `native/runtime/<library>/` (`macos-arm64`, `linux-x86_64`,
/// `linux-arm64`, `windows-x86_64`).
pub fn platform() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "macos-arm64",
        ("macos", _) => "macos-x86_64",
        ("linux", "aarch64") => "linux-arm64",
        ("linux", _) => "linux-x86_64",
        ("windows", "aarch64") => "windows-arm64",
        _ => "windows-x86_64",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_are_lowercase_hex() {
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert_eq!(hex(&Sha256::digest(b"abc")), abc);
    }

    #[test]
    fn a_url_is_kept_by_its_host_and_path() {
        let p = model_path("https://storage.googleapis.com/mediapipe-models/hand_landmarker/x/latest/hand.task?alt=1")
            .unwrap();
        assert!(p.ends_with("models/storage.googleapis.com/mediapipe-models/hand_landmarker/x/latest/hand.task"));
        assert!(model_path("https://example.com/a/../b").is_none());
        assert!(model_path("file:///etc/passwd").is_none());
        let odd = model_path("https://example.com/a b/c:d").unwrap();
        assert!(odd.ends_with("example.com/a_b/c_d"));
    }
}
