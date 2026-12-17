//! The asset contract's host side (docs/agents/plans/ASSETS_2026-12-16.md): the files a flow
//! names, and the pictures it loads.
//!
//! - A library id (`assetStorageManager.getAssetUrl(id)`) is the file `<id>.<ext>` in the folder
//!   `--assets` names, the desktop app's own layout (`<userData>/assets`). It answers a `blob:`
//!   URL, as the web app does, and the same one each time (the app caches them). Without the
//!   folder, or the file, it answers null, as a browser without the asset does. A `sample:` id
//!   isn't fetched from the site yet: only the folder is looked in.
//! - A `data:` URL is decoded in place, as the Fetch standard's data: URL processor does. A `blob:`
//!   URL this host handed out reads its file; any other is refused, as an expired one is.
//! - Pictures decode with the `image` crate (PNG, JPEG, GIF's first frame, WebP, BMP), turned as
//!   their EXIF orientation says, as Chrome shows them. Colour profiles aren't applied (Chrome
//!   converts a tagged picture to sRGB as it uploads it), and SVG and AVIF don't decode.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// What a refused URL fails with, as a fetch the browser couldn't make does.
pub const FAILED: &str = "Failed to fetch";

/// The asset folder, and the URLs handed out for its files.
#[derive(Default)]
pub struct Assets {
    dir: Option<PathBuf>,
    /// Each `blob:` URL handed out, and its file.
    files: HashMap<String, PathBuf>,
    /// Each id found, and its URL.
    urls: HashMap<String, String>,
}

impl Assets {
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self { dir, ..Self::default() }
    }

    /// `getAssetUrl(id)`: the folder's `<id>.<ext>` as a `blob:` URL, or none.
    pub fn url(&mut self, id: &str) -> Option<String> {
        if let Some(url) = self.urls.get(id) {
            return Some(url.clone());
        }
        let path = find(self.dir.as_deref()?, id)?;
        let url = format!("blob:latch-assets/{}", self.files.len() + 1);
        self.files.insert(url.clone(), path);
        self.urls.insert(id.to_owned(), url.clone());
        Some(url)
    }

    /// What a URL holds when no network is needed: a `data:` URL's bytes, or the file behind a
    /// `blob:` URL this host handed out (`Err`: refused, as the browser refuses it). `None` for a
    /// URL the network serves.
    pub fn local(&self, url: &str) -> Option<Result<Vec<u8>, String>> {
        let parsed = url::Url::parse(url).ok()?;
        match parsed.scheme() {
            "data" => Some(data_url(url).map(|(_, bytes)| bytes).ok_or_else(|| FAILED.to_owned())),
            "blob" => Some(
                self.files
                    .get(parsed.as_str())
                    .and_then(|path| std::fs::read(path).ok())
                    .ok_or_else(|| FAILED.to_owned()),
            ),
            _ => None,
        }
    }
}

/// The folder's `<id>.<ext>` (the first by name, if there are several), for an id that can name
/// nothing outside it: no separators, nothing hidden.
fn find(dir: &Path, id: &str) -> Option<PathBuf> {
    if id.is_empty() || id.starts_with('.') || id.contains(['/', '\\', '\0']) {
        return None;
    }
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some() && p.file_stem().and_then(|s| s.to_str()) == Some(id) && p.is_file())
        .collect();
    found.sort();
    found.into_iter().next()
}

/// The Fetch standard's data: URL processor: the MIME type as written (not normalised) and the
/// body's bytes, or `None` (a network error).
pub fn data_url(url: &str) -> Option<(String, Vec<u8>)> {
    let parsed = url::Url::parse(url).ok()?;
    if parsed.scheme() != "data" {
        return None;
    }
    // The URL serialised without its fragment, less the scheme.
    let input = &parsed[url::Position::AfterScheme..url::Position::AfterQuery][1..];
    let (mime, body) = input.split_once(',')?;
    let mut mime = mime.trim_matches(|c: char| c.is_ascii_whitespace()).to_owned();
    let mut bytes = percent_decode(body.as_bytes());
    if let Some(semi) = mime.rfind(';')
        && mime[semi + 1..].trim_start_matches(' ').eq_ignore_ascii_case("base64")
    {
        bytes = forgiving_base64(&bytes)?;
        mime.truncate(semi);
    }
    if mime.starts_with(';') {
        mime.insert_str(0, "text/plain");
    }
    if mime.is_empty() {
        mime = "text/plain;charset=US-ASCII".into();
    }
    Some((mime, bytes))
}

/// URL percent-decoding: `%` and two hex digits is that byte; anything else stays.
fn percent_decode(input: &[u8]) -> Vec<u8> {
    let hex = |b: u8| (b as char).to_digit(16);
    let mut out = Vec::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        if input[i] == b'%'
            && let (Some(h), Some(l)) = (input.get(i + 1).and_then(|&b| hex(b)), input.get(i + 2).and_then(|&b| hex(b)))
        {
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(input[i]);
            i += 1;
        }
    }
    out
}

/// Infra's forgiving-base64 decode: whitespace dropped, padding optional, anything outside the
/// alphabet (or a length that leaves one digit over) a failure.
fn forgiving_base64(input: &[u8]) -> Option<Vec<u8>> {
    let mut data: Vec<u8> = input.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();
    if data.len().is_multiple_of(4) {
        for _ in 0..2 {
            if data.last() == Some(&b'=') {
                data.pop();
            }
        }
    }
    if data.len() % 4 == 1 {
        return None;
    }
    let digit = |b: u8| -> Option<u32> {
        Some(match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let mut out = Vec::with_capacity(data.len() * 3 / 4);
    let (mut buffer, mut bits) = (0u32, 0);
    for &b in &data {
        buffer = (buffer << 6) | digit(b)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    Some(out)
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
}
