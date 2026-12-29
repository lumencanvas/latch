//! `registry/characters/live2d/files.ts`: a Live2D model's files, from a URL (the other files
//! beside its `.model3.json`) or from a zip of its folder (fflate's `unzipSync`, as the app reads
//! one).

use latch_core::host::Collation;
use latch_core::net::{ModelFiles, ModelSource, Net};
use std::sync::Arc;

pub const MAX_ZIP_FILES: usize = 2000;
pub const MAX_ZIP_BYTES: f64 = 512.0 * 1024.0 * 1024.0;

/// `/\.model3\.json$/i`, and what's before it.
fn settings_stem(path: &str) -> Option<&str> {
    const END: &str = ".model3.json";
    let cut = path.len().checked_sub(END.len())?;
    (path.is_char_boundary(cut) && path[cut..].eq_ignore_ascii_case(END)).then(|| &path[..cut])
}

/// `modelName(path)`: its last part, the extension dropped.
fn model_name(path: &str) -> String {
    let last = &path[path.rfind('/').map_or(0, |i| i + 1)..];
    settings_stem(last).unwrap_or(last).to_owned()
}

/// `isZip(bytes)`: a zip's local file header.
pub fn is_zip(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && bytes[..4] == [0x50, 0x4b, 0x03, 0x04]
}

/// `filesFromUrl(url)` once its `.model3.json` is here: named by the URL's path (percent-decoded,
/// which throws on a bad escape).
pub fn from_url(url: &str, settings: Vec<u8>) -> Result<ModelFiles, String> {
    let path = url::Url::parse("https://x.invalid/")
        .ok()
        .and_then(|base| base.join(url).ok())
        .map_or_else(|| url.to_owned(), |u| u.path().to_owned());
    let decoded = crate::avatar::percent_decode(&path).ok_or("URI malformed")?;
    Ok(ModelFiles { name: model_name(&decoded), settings, source: ModelSource::Url(url.to_owned()) })
}

/// fflate's `unzipSync(bytes, { filter })` with the node's filter (folders and the Mac's
/// `__MACOSX/` skipped, at most 2000 files, 512 MB unpacked), or the message it threw.
fn unzip(d: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let (mut count, mut total) = (0usize, 0.0f64);
    crate::zip::unzip_sync(d, &mut |name, size| {
        if name.ends_with('/') || name.starts_with("__MACOSX/") {
            return Ok(false);
        }
        count += 1;
        if count > MAX_ZIP_FILES {
            return Err(format!("it has more than {MAX_ZIP_FILES} files"));
        }
        total += size as f64;
        if total > MAX_ZIP_BYTES {
            return Err(format!("it unpacks to more than {} MB", MAX_ZIP_BYTES / 1024.0 / 1024.0));
        }
        Ok(true)
    })
}

/// `filesFromZip(bytes)`: the shallowest `.model3.json` in it (ties in the locale's order), the
/// other files read from beside it.
pub fn from_zip(bytes: &[u8], net: &mut dyn Net, locale: &str) -> Result<ModelFiles, String> {
    let files = unzip(bytes).map_err(|m| format!("couldn't open the zip ({m})"))?;
    let depth = |p: &str| p.split('/').count();
    let all: Vec<&str> = files.iter().map(|(k, _)| k.as_str()).filter(|k| settings_stem(k).is_some()).collect();
    let shallowest = all.iter().map(|k| depth(k)).min();
    let settings: Vec<&str> = all.into_iter().filter(|k| Some(depth(k)) == shallowest).collect();
    let first = latch_intl::order(Some(net), locale, Collation::Plain, false, &settings).first().copied();
    let Some(path) = first.map(|i| settings[i].to_owned()) else {
        return Err("the zip has no .model3.json (zip the folder Cubism exported for the web)".into());
    };
    let dir = path.rfind('/').map_or(String::new(), |i| path[..i].to_owned());
    let settings = files.iter().find(|(k, _)| *k == path).map(|(_, v)| v.clone()).unwrap_or_default();
    Ok(ModelFiles { name: model_name(&path), settings, source: ModelSource::Zip { dir, files: Arc::new(files) } })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::zip::{BAD_ZIP, put};

    #[test]
    fn names_and_bad_zips() {
        assert_eq!(model_name("a/b/Natori.MODEL3.json"), "Natori");
        assert_eq!(model_name("x.json"), "x.json");
        assert_eq!(from_url("https://m.test/a/Hiyori%20Pro.model3.json?v=2#x", vec![]).unwrap().name, "Hiyori Pro");
        assert_eq!(from_url("https://m.test/%E0.model3.json", vec![]).unwrap_err(), "URI malformed");
        assert!(!is_zip(&[0x50, 0x4b]));
        assert_eq!(unzip(b"no zip here").unwrap_err(), BAD_ZIP);
        assert_eq!(unzip(&[]).unwrap_err(), BAD_ZIP);
        let mut files = Vec::new();
        for k in ["b", "10", "a", "2", "b"] {
            put(&mut files, k.into(), k.as_bytes().to_vec());
        }
        let keys: Vec<&str> = files.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(keys, ["2", "10", "b", "a"]);
    }
}
