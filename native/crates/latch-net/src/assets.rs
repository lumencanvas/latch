//! The asset contract's host side (docs/agents/plans/ASSETS_2026-12-16.md): the files a flow
//! names, and the pictures it loads.
//!
//! - A library id (`assetStorageManager.getAssetUrl(id)`) is the file `<id>.<ext>` in the folder
//!   `--assets` names, the desktop app's own layout (`<userData>/assets`; a sample's colon is `_`). It answers a `blob:`
//!   URL, as the web app does, and the same one each time (the app caches them). Without the
//!   folder, or the file, it answers null, as a browser without the asset does; a `sample:` id
//!   the folder hasn't is the site's file (`sampleUrl`, `/samples/<file>`), as the app reads a
//!   sample the browser hasn't kept.
//! - A `data:` URL is decoded in place, as the Fetch standard's data: URL processor does. A `blob:`
//!   URL this host handed out reads its file; any other is refused, as an expired one is.
//! - A file added to the library (`uploadAsset`, MIDI File Recorder's takes) is written into the
//!   folder as `<id>.<ext>`, with an id as the app makes them; without the folder there is no
//!   library to add to.
//! - A download (`saveFile`) is written into the folder `--out` names ([`Downloads`]).
//! - A file picked with `--pick` (File Open, Save File) is read and written where it is: read
//!   as the browser reads a picked file ([`read_picked`]), its URL a `blob:` URL until revoked,
//!   and written as Chrome writes one in place ([`write_picked`]).
//! - Pictures decode with the `image` crate (PNG, JPEG, GIF's first frame, WebP, BMP), turned as
//!   their EXIF orientation says, as Chrome shows them. Colour profiles aren't applied (Chrome
//!   converts a tagged picture to sRGB as it uploads it), and SVG and AVIF don't decode.

pub use crate::data_url::data_url;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};

/// What a refused URL fails with, as a fetch the browser couldn't make does.
pub const FAILED: &str = "Failed to fetch";

/// What a `blob:` URL reads: a file where it is, or bytes the host holds (a picture inside a model).
#[derive(Clone)]
enum Held {
    File(PathBuf),
    Bytes(std::sync::Arc<latch_value::Blob>),
}

/// The `blob:` URLs handed out, each what it reads and its type: shared, so that a renderer's own
/// loads on its threads (an HDRI) read them as the host's fetches do.
#[derive(Default, Clone)]
pub struct Blobs(std::sync::Arc<std::sync::Mutex<HashMap<String, (Held, String)>>>);

impl Blobs {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, (Held, String)>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The file behind a `blob:` URL handed out, read (`Err`, as the browser's fetch fails: one
    /// not handed out, revoked, or unreadable).
    pub fn read(&self, url: &str) -> Result<Vec<u8>, String> {
        let held = self.lock().get(url).map(|(held, _)| held.clone());
        match held {
            Some(Held::File(path)) => std::fs::read(path).ok(),
            Some(Held::Bytes(blob)) => Some(blob.bytes.clone()),
            None => None,
        }
        .ok_or_else(|| FAILED.to_owned())
    }
}

/// The asset folder, and the URLs handed out for its files.
#[derive(Default)]
pub struct Assets {
    dir: Option<PathBuf>,
    /// Each `blob:` URL handed out, and its file and type (shared with the renderer's fetches).
    files: Blobs,
    /// Each id found, and its URL.
    urls: HashMap<String, String>,
    /// How many picked files' URLs were handed out, and how many of bytes.
    picked: u64,
    made: u64,
}

impl Assets {
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self { dir, ..Self::default() }
    }

    /// `getAssetUrl(id)`: the folder's `<id>.<ext>` as a `blob:` URL; else a sample's file on the
    /// site; else none.
    pub fn url(&mut self, id: &str) -> Option<String> {
        if let Some(url) = self.urls.get(id) {
            return Some(url.clone());
        }
        let sample = || latch_core::net::sample_file(id).map(|f| format!("/samples/{f}"));
        let Some(path) = self.dir.as_deref().and_then(|d| find(d, id)) else { return sample() };
        let url = format!("blob:latch-assets/{}", self.urls.len() + 1);
        self.files.lock().insert(url.clone(), (Held::File(path), String::new()));
        self.urls.insert(id.to_owned(), url.clone());
        Some(url)
    }

    /// The folder's file for asset `id` (`<id>.<ext>`), if it has one.
    pub fn file(&self, id: &str) -> Option<PathBuf> {
        self.dir.as_deref().and_then(|d| find(d, id))
    }

    /// The `blob:` URLs this library hands out, for fetches off the host's thread.
    pub fn blobs(&self) -> Blobs {
        self.files.clone()
    }

    /// `uploadAsset(file)`: the file saved in the folder as `<id>.<ext>`, the desktop app's layout:
    /// the id as the app makes them (`asset_<ms>_<9 base-36 digits>`), the extension the name's
    /// last (`file.name.split('.').pop() || 'bin'`, so a name without a dot is its own extension).
    /// One that could reach outside the folder is `bin`.
    pub fn add(&mut self, name: &str, bytes: &[u8]) -> Result<String, String> {
        let dir = self.dir.as_deref().ok_or_else(|| latch_core::net::NO_LIBRARY.to_owned())?;
        let ext = match name.rsplit('.').next() {
            Some(e) if !e.is_empty() && !e.contains(['/', '\\', '\0']) => e,
            _ => "bin",
        };
        let id = new_id();
        std::fs::write(dir.join(format!("{id}.{ext}")), bytes).map_err(|e| e.to_string())?;
        Ok(id)
    }

    /// What a URL holds when no network is needed: a `data:` URL's bytes, or the file behind a
    /// `blob:` URL this host handed out (`Err`: refused, as the browser refuses it). `None` for a
    /// URL the network serves.
    pub fn local(&self, url: &str) -> Option<Result<Vec<u8>, String>> {
        let parsed = url::Url::parse(url).ok()?;
        match parsed.scheme() {
            "data" => Some(data_url(url).map(|(_, bytes)| bytes).ok_or_else(|| FAILED.to_owned())),
            "blob" => Some(self.files.read(parsed.as_str())),
            _ => None,
        }
    }

    /// The type a local URL answers with: a `data:` URL's own, a picked file's.
    pub fn mime(&self, url: &str) -> String {
        match data_url(url) {
            Some((mime, _)) => mime,
            None => self.files.lock().get(url).map(|(_, mime)| mime.clone()).unwrap_or_default(),
        }
    }

    /// `URL.createObjectURL(file)` of a picked file: a `blob:` URL reading it, until revoked.
    pub fn hand_out(&mut self, path: &Path, mime: &str) -> String {
        self.picked += 1;
        let url = format!("blob:latch-files/{}", self.picked);
        self.files.lock().insert(url.clone(), (Held::File(path.to_owned()), mime.to_owned()));
        url
    }

    /// `URL.createObjectURL(blob)` of bytes: a `blob:` URL reading them, until revoked.
    pub fn hold(&mut self, blob: &std::sync::Arc<latch_value::Blob>) -> String {
        self.made += 1;
        let url = format!("blob:latch-made/{}", self.made);
        self.files.lock().insert(url.clone(), (Held::Bytes(blob.clone()), blob.mime.clone()));
        url
    }

    /// `URL.revokeObjectURL(url)` of a picked file's URL, or of bytes': a fetch of it fails from now
    /// on.
    pub fn revoke(&mut self, url: &str) {
        if url.starts_with("blob:latch-files/") || url.starts_with("blob:latch-made/") {
            self.files.lock().remove(url);
        }
    }
}

/// Chrome's words for a picked file it can no longer read (`NotReadableError`), and for one the
/// system won't let it touch (`NotAllowedError`).
const NOT_READABLE: &str = "The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.";
const NOT_ALLOWED: &str = "The request is not allowed by the user agent or the platform in the current context.";

/// An I/O error as the File System Access API reports it.
fn dom_error(e: &std::io::Error, otherwise: &str) -> String {
    match e.kind() {
        std::io::ErrorKind::NotFound => latch_core::net::FILE_GONE.to_owned(),
        std::io::ErrorKind::PermissionDenied => NOT_ALLOWED.to_owned(),
        _ => otherwise.to_owned(),
    }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// A picked file as the browser reads one (`getFile()`): its name, its type (from its extension,
/// as Chrome's picker types it), its size, and its bytes up to the 64 MB File Open reads (past
/// that, none: the node reads only its size and URL).
pub fn read_picked(path: &Path) -> Result<(String, String, f64, Vec<u8>), String> {
    let meta = std::fs::metadata(path).map_err(|e| dom_error(&e, NOT_READABLE))?;
    if !meta.is_file() {
        return Err(latch_core::net::FILE_GONE.to_owned());
    }
    let size = meta.len() as f64;
    let bytes = if size <= 64.0 * 1024.0 * 1024.0 {
        std::fs::read(path).map_err(|e| dom_error(&e, NOT_READABLE))?
    } else {
        Vec::new()
    };
    let name = file_name(path);
    let mime = mime_of(&name).to_owned();
    Ok((name, mime, size, bytes))
}

/// The Save picker's file (`showSaveFilePicker`): made empty if it isn't there; one that is keeps
/// what it has until the first write. Its name.
pub fn create_picked(path: &Path) -> Result<String, String> {
    std::fs::OpenOptions::new().append(true).create(true).open(path).map_err(|e| dom_error(&e, &e.to_string()))?;
    Ok(file_name(path))
}

/// A picked file written in place as Chrome writes one (`createWritable`, then `close`): into
/// `<name>.crswap` beside it, then moved over it, so a write cut short leaves the file as it was.
/// `check` first makes sure the file is still there, as a save to a file picked earlier does.
pub fn write_picked(path: &Path, bytes: &[u8], check: bool) -> Result<(), String> {
    if check {
        std::fs::metadata(path).map_err(|e| dom_error(&e, NOT_READABLE))?;
    }
    let swap = path.with_file_name(format!("{}.crswap", file_name(path)));
    if let Err(e) = std::fs::write(&swap, bytes).and_then(|()| std::fs::rename(&swap, path)) {
        let _ = std::fs::remove_file(&swap);
        return Err(dom_error(&e, &e.to_string()));
    }
    Ok(())
}

/// A file's type by its extension, as a browser types a picked file (empty when unknown).
pub fn mime_of(name: &str) -> &'static str {
    let ext = name.rsplit_once('.').map_or(String::new(), |(_, e)| e.to_ascii_lowercase());
    match ext.as_str() {
        "json" => "application/json",
        "txt" | "log" => "text/plain",
        "csv" => "text/csv",
        "md" => "text/markdown",
        "html" | "htm" => "text/html",
        "xml" => "text/xml",
        "yaml" | "yml" => "application/yaml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "mid" | "midi" => "audio/midi",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        _ => "",
    }
}

/// `asset_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`.
fn new_id() -> String {
    use std::hash::{BuildHasher, Hasher};
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(ms);
    let mut n = h.finish();
    let digits: String = (0..9)
        .map(|_| {
            let d = (n % 36) as u32;
            n /= 36;
            char::from_digit(d, 36).unwrap_or('0')
        })
        .collect();
    format!("asset_{ms}_{digits}")
}

/// Downloads (`saveFile`): files written into the folder `--out` names, under the names the app
/// gives them, made unique as Chrome makes a download's (`take (1).mid`). Without the folder
/// nothing is written, as a browser with downloads blocked writes nothing, and the run says so
/// once.
#[derive(Default)]
pub struct Downloads {
    dir: Option<PathBuf>,
    warned: bool,
}

impl Downloads {
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self { dir, warned: false }
    }

    pub fn save(&mut self, name: &str, bytes: &[u8]) {
        let Some(dir) = &self.dir else {
            if !self.warned {
                eprintln!("latch: {name} wasn't saved: run with --out <dir> to keep downloads");
                self.warned = true;
            }
            return;
        };
        let name = download_name(name);
        let (stem, ext) = match name.rfind('.') {
            Some(i) if i > 0 => (&name[..i], &name[i..]),
            _ => (name.as_str(), ""),
        };
        // Chrome tries `name (1)` to `name (100)`.
        for n in 0..=100 {
            let file = if n == 0 { name.clone() } else { format!("{stem} ({n}){ext}") };
            match std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(&file)) {
                Ok(mut f) => {
                    if let Err(e) = f.write_all(bytes) {
                        eprintln!("latch: couldn't save {file}: {e}");
                    }
                    return;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => {
                    eprintln!("latch: couldn't save {file}: {e}");
                    return;
                }
            }
        }
        eprintln!("latch: couldn't save {name}: {} has 100 of it already", dir.display());
    }
}

/// A download's name as a file name in the folder: separators and NUL made `_` (as Chrome
/// replaces what a file name can't hold); nothing, or only dots, is `download`.
fn download_name(name: &str) -> String {
    let name: String = name.chars().map(|c| if matches!(c, '/' | '\\' | '\0') { '_' } else { c }).collect();
    if name.chars().all(|c| c == '.') { "download".into() } else { name }
}

/// The folder's `<id>.<ext>` (the first by name, if there are several), for an id that can name
/// nothing outside it: no separators, nothing hidden.
fn find(dir: &Path, id: &str) -> Option<PathBuf> {
    if id.is_empty() || id.starts_with('.') || id.contains(['/', '\\', '\0']) {
        return None;
    }
    // A sample kept by the desktop app: no colon in a Windows file name.
    let id = &id.replacen(':', "_", 1);
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.extension().is_some() && p.file_stem().and_then(|s| s.to_str()) == Some(id.as_str()) && p.is_file()
        })
        .collect();
    found.sort();
    found.into_iter().next()
}

/// A picture's pixels: its natural size, and RGBA (unpremultiplied, top row first) turned as its
/// EXIF orientation says.
pub fn decode_picture(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    use image::ImageDecoder;
    let reader =
        image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().map_err(|e| e.to_string())?;
    let mut decoder = reader.into_decoder().map_err(|e| e.to_string())?;
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut picture = image::DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    picture.apply_orientation(orientation);
    let rgba = picture.into_rgba8();
    Ok((rgba.width(), rgba.height(), rgba.into_raw()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sample_the_app_kept_is_its_file() {
        let dir = std::env::temp_dir().join(format!("latch-sample-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("sample_galaxy.spz"), "x").unwrap();
        let mut a = Assets { dir: Some(dir.clone()), ..Default::default() };
        assert!(a.url("sample:galaxy").unwrap().starts_with("blob:"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_sample_not_kept_is_the_sites() {
        let mut a = Assets::new(None);
        assert_eq!(a.url("sample:galaxy").as_deref(), Some("/samples/galaxy.spz"));
        assert_eq!(a.url("sample:no-such-sample"), None);
        assert_eq!(a.url("asset_1_abc"), None);
    }

    #[test]
    fn data_urls_decode_as_the_fetch_standard_says() {
        let body = |u: &str| data_url(u).map(|(_, b)| b);
        assert_eq!(
            data_url("data:,Hello%2C%20World"),
            Some(("text/plain;charset=US-ASCII".into(), b"Hello, World".to_vec()))
        );
        assert_eq!(body("data:text/plain;base64,SGVsbG8="), Some(b"Hello".to_vec()));
        // Padding optional, whitespace dropped, `base64` in any case after spaces.
        assert_eq!(body("data:;  BASE64,SGVs bG8"), Some(b"Hello".to_vec()));
        // Parameters with no type are text/plain's; nothing at all, US-ASCII text.
        assert_eq!(data_url("data:;charset=utf-8;base64,SGVsbG8").unwrap().0, "text/plain;charset=utf-8");
        assert_eq!(data_url("data:;base64,SGVsbG8").unwrap().0, "text/plain;charset=US-ASCII");
        // One digit over, or outside the alphabet: a network error.
        assert_eq!(body("data:;base64,SGVsb"), None);
        assert_eq!(body("data:;base64,SGV*"), None);
        // No comma: a network error. The fragment isn't the body's.
        assert_eq!(body("data:text/plain"), None);
        assert_eq!(body("data:,a#b"), Some(b"a".to_vec()));
        // A percent sign without two hex digits stays.
        assert_eq!(body("data:,100%"), Some(b"100%".to_vec()));
    }

    #[test]
    fn a_library_id_is_its_file_in_the_folder_and_nothing_outside_it() {
        let dir = std::env::temp_dir().join(format!("latch-assets-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("asset_1.cube"), b"LUT_3D_SIZE 2\n").unwrap();
        std::fs::write(dir.join("sub").join("x.png"), b"").unwrap();
        let mut assets = Assets::new(Some(dir.clone()));
        let url = assets.url("asset_1").unwrap();
        assert!(url.starts_with("blob:"));
        assert_eq!(assets.url("asset_1"), Some(url.clone()), "the same URL each time");
        assert_eq!(assets.local(&url), Some(Ok(b"LUT_3D_SIZE 2\n".to_vec())));
        for id in ["missing", "", "sub", "sub/x", "../asset_1", ".hidden"] {
            assert_eq!(assets.url(id), None, "{id}");
        }
        // A blob: URL it didn't hand out is refused; a network URL isn't its business.
        assert_eq!(assets.local("blob:latch-assets/99"), Some(Err(FAILED.into())));
        assert_eq!(assets.local("https://x.test/a.png"), None);
        assert_eq!(Assets::new(None).url("asset_1"), None, "no folder: no library");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn pictures_decode_to_their_pixels() {
        // A 2 × 1 PNG: red, then half-transparent green.
        let pixels = vec![255, 0, 0, 255, 0, 255, 0, 128];
        let mut png = Vec::new();
        image::RgbaImage::from_raw(2, 1, pixels.clone())
            .unwrap()
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        assert_eq!(decode_picture(&png), Ok((2, 1, pixels)));
        assert!(decode_picture(b"not a picture").is_err());
    }

    /// A scratch folder, removed when dropped.
    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn scratch(what: &str) -> Scratch {
        let dir =
            std::env::temp_dir().join(format!("latch-{what}-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Scratch(dir)
    }

    #[test]
    fn picked_files_are_read_and_written_where_they_are() {
        let dir = scratch("pick");
        let path = dir.0.join("Notes.TXT");
        // The Save picker makes a new file empty, and leaves one there as it is.
        assert_eq!(create_picked(&path), Ok("Notes.TXT".into()));
        assert_eq!(std::fs::read(&path).unwrap(), b"");
        std::fs::write(&path, b"kept").unwrap();
        create_picked(&path).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"kept");
        assert_eq!(read_picked(&path), Ok(("Notes.TXT".into(), "text/plain".into(), 4.0, b"kept".to_vec())));
        // Written through a swap file that is moved over it.
        write_picked(&path, b"new", true).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 1);
        // Gone: Chrome's NotFoundError, when checked or read; unchecked, the write makes it again.
        std::fs::remove_file(&path).unwrap();
        assert_eq!(write_picked(&path, b"x", true), Err(latch_core::net::FILE_GONE.into()));
        assert_eq!(read_picked(&path).map(|r| r.0), Err(latch_core::net::FILE_GONE.into()));
        write_picked(&path, b"x", false).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"x");
        // A folder is no file.
        assert_eq!(read_picked(&dir.0).map(|r| r.0), Err(latch_core::net::FILE_GONE.into()));
        // Its URL reads it, with its type, until revoked.
        let mut assets = Assets::default();
        let url = assets.hand_out(&path, "text/plain");
        assert_eq!(url, "blob:latch-files/1");
        assert_eq!(assets.local(&url), Some(Ok(b"x".to_vec())));
        // (and through the library's blobs, as the renderer's own fetches read it)
        let blobs = assets.blobs();
        assert_eq!(blobs.read(&url), Ok(b"x".to_vec()));
        assert_eq!(assets.mime(&url), "text/plain");
        assert_eq!(assets.hand_out(&path, ""), "blob:latch-files/2");
        assets.revoke(&url);
        assert_eq!(assets.local(&url), Some(Err(FAILED.into())));
        assert_eq!(blobs.read(&url), Err(FAILED.into()));
        assert_eq!(mime_of("a.b.JSON"), "application/json");
        assert_eq!(mime_of("noext"), "");
    }

    #[test]
    fn files_added_to_the_library_are_found_by_their_id() {
        let lib = scratch("add");
        let mut assets = Assets::new(Some(lib.0.clone()));
        let id = assets.add("take.mid", b"MThd").unwrap();
        assert!(id.starts_with("asset_") && id.len() > 16, "{id}");
        assert_eq!(std::fs::read(lib.0.join(format!("{id}.mid"))).unwrap(), b"MThd");
        let url = assets.url(&id).expect("found");
        assert_eq!(assets.local(&url), Some(Ok(b"MThd".to_vec())));
        let other = assets.add("take", b"x").unwrap();
        assert_ne!(other, id);
        assert!(lib.0.join(format!("{other}.take")).is_file(), "a name without a dot is its own extension");
        assert!(lib.0.join(format!("{}.bin", assets.add("x.", b"").unwrap())).is_file());
        assert!(lib.0.join(format!("{}.bin", assets.add("a./b", b"").unwrap())).is_file());
        assert_eq!(Assets::new(None).add("take.mid", b"x"), Err(latch_core::net::NO_LIBRARY.into()));
    }

    #[test]
    fn downloads_get_names_of_their_own() {
        let out = scratch("downloads");
        let mut d = Downloads::new(Some(out.0.clone()));
        d.save("take.mid", b"1");
        d.save("take.mid", b"2");
        d.save("take.mid", b"3");
        d.save("notes", b"4");
        d.save("notes", b"5");
        d.save("../up.mid", b"6");
        d.save("..", b"7");
        let read = |f: &str| std::fs::read(out.0.join(f)).unwrap();
        assert_eq!(
            (read("take.mid"), read("take (1).mid"), read("take (2).mid")),
            (b"1".to_vec(), b"2".to_vec(), b"3".to_vec())
        );
        assert_eq!((read("notes"), read("notes (1)")), (b"4".to_vec(), b"5".to_vec()));
        assert_eq!((read(".._up.mid"), read("download")), (b"6".to_vec(), b"7".to_vec()));
        Downloads::new(None).save("take.mid", b"x");
    }
}
