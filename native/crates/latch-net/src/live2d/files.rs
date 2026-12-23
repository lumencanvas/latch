//! `registry/characters/live2d/files.ts`: a Live2D model's files, from a URL (the other files
//! beside its `.model3.json`) or from a zip of its folder (fflate's `unzipSync`, as the app reads
//! one).

use latch_core::net::{ModelFiles, ModelSource};
use std::cmp::Ordering;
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

/// A little-endian read past the end reads zeros, as JavaScript's `undefined | 0` does.
fn b2(d: &[u8], at: i64) -> u64 {
    let byte = |i: i64| usize::try_from(i).ok().and_then(|i| d.get(i)).map_or(0, |b| u64::from(*b));
    byte(at) | (byte(at + 1) << 8)
}

fn b4(d: &[u8], at: i64) -> u64 {
    b2(d, at) | (b2(d, at + 2) << 16)
}

fn b8(d: &[u8], at: i64) -> u64 {
    b4(d, at) + b4(d, at + 4) * 4_294_967_296
}

const BAD_ZIP: &str = "invalid zip data";

/// `subarray(start, end)` clamped to the bytes.
fn slice(d: &[u8], start: u64, end: u64) -> &[u8] {
    let len = d.len() as u64;
    let s = start.min(len) as usize;
    let e = end.min(len).max(start.min(len)) as usize;
    &d[s..e]
}

/// fflate's `strFromU8(bytes, latin1)`.
fn name_of(bytes: &[u8], latin1: bool) -> String {
    if latin1 { bytes.iter().map(|b| char::from(*b)).collect() } else { latch_value::jsstr::text_decode(bytes) }
}

/// Whether a key is an array index, which a JavaScript object lists first, in order.
fn index_key(k: &str) -> Option<u32> {
    let n: u32 = k.parse().ok()?;
    (n != u32::MAX && n.to_string() == k).then_some(n)
}

/// `files[name] = bytes` on a JavaScript object: set again in place; indices first.
fn put(files: &mut Vec<(String, Vec<u8>)>, name: String, bytes: Vec<u8>) {
    if let Some(e) = files.iter_mut().find(|(k, _)| *k == name) {
        e.1 = bytes;
        return;
    }
    match index_key(&name) {
        Some(n) => {
            let at = files.iter().position(|(k, _)| index_key(k).is_none_or(|m| m > n)).unwrap_or(files.len());
            files.insert(at, (name, bytes));
        }
        None => files.push((name, bytes)),
    }
}

/// fflate's `unzipSync(bytes, { filter })` with the node's filter (folders and the Mac's
/// `__MACOSX/` skipped, at most 2000 files, 512 MB unpacked), or the message it threw.
fn unzip(d: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let len = d.len() as i64;
    let mut e = len - 22;
    while b4(d, e) != 0x0605_4b50 {
        if e == 0 || len - e > 65558 {
            return Err(BAD_ZIP.into());
        }
        e -= 1;
    }
    let mut files = Vec::new();
    let mut c = b2(d, e + 8);
    if c == 0 {
        return Ok(files);
    }
    let mut o = b4(d, e + 16);
    let mut z = b4(d, e - 20) == 0x0706_4b50;
    if z {
        let ze = b4(d, e - 12) as i64;
        z = b4(d, ze) == 0x0606_4b50;
        if z {
            c = b4(d, ze + 32);
            o = b4(d, ze + 48);
        }
    }
    let (mut count, mut total) = (0usize, 0.0f64);
    for _ in 0..c {
        let b = o as i64;
        let fnl = b2(d, b + 28);
        let efl = b2(d, b + 30);
        let name = name_of(slice(d, b as u64 + 46, b as u64 + 46 + fnl), b2(d, b + 8) & 2048 == 0);
        let es = b + 46 + fnl as i64;
        let (mut sc, mut su, mut off) = (b4(d, b + 20), b4(d, b + 24), b4(d, b + 42));
        let (nsc, nsu, noff) = (sc == 0xFFFF_FFFF, su == 0xFFFF_FFFF, off == 0xFFFF_FFFF);
        if z && (nsc || nsu || noff) {
            let end = es + efl as i64;
            let mut x = es;
            let mut found = false;
            while x + 4 < end {
                if b2(d, x) == 1 {
                    let (u, s) = (u64::from(nsu), u64::from(nsc));
                    if nsc {
                        sc = b8(d, x + 4 + 8 * u as i64);
                    }
                    if nsu {
                        su = b8(d, x + 4);
                    }
                    if noff {
                        off = b8(d, x + 4 + 8 * (u + s) as i64);
                    }
                    found = true;
                    break;
                }
                x += 4 + b2(d, x + 2) as i64;
            }
            if !found {
                return Err(BAD_ZIP.into());
            }
        }
        let compression = b2(d, b + 10);
        o = (es + efl as i64 + b2(d, b + 32) as i64) as u64;
        let at = off as i64;
        let start = (at + 30 + b2(d, at + 26) as i64 + b2(d, at + 28) as i64) as u64;
        // The node's filter.
        if name.ends_with('/') || name.starts_with("__MACOSX/") {
            continue;
        }
        count += 1;
        if count > MAX_ZIP_FILES {
            return Err(format!("it has more than {MAX_ZIP_FILES} files"));
        }
        total += su as f64;
        if total > MAX_ZIP_BYTES {
            return Err(format!("it unpacks to more than {} MB", MAX_ZIP_BYTES / 1024.0 / 1024.0));
        }
        let data = slice(d, start, start + sc);
        let bytes = match compression {
            0 => data.to_vec(),
            8 => {
                // Into a buffer of the size the header gives: what inflates is what's kept.
                miniz_oxide::inflate::decompress_to_vec_with_limit(data, su as usize)
                    .map_err(|_| "unexpected EOF".to_owned())?
            }
            n => return Err(format!("unknown compression type {n}")),
        };
        put(&mut files, name, bytes);
    }
    Ok(files)
}

/// `filesFromZip(bytes)`: the shallowest `.model3.json` in it (ties in the locale's order), the
/// other files read from beside it.
pub fn from_zip(bytes: &[u8], locale: &str) -> Result<ModelFiles, String> {
    let files = unzip(bytes).map_err(|m| format!("couldn't open the zip ({m})"))?;
    let collator = latch_intl::resolve("", locale).ok().map(|l| latch_intl::collate::Collator::new(&l, false));
    let depth = |p: &str| p.split('/').count();
    let mut settings: Vec<&str> =
        files.iter().map(|(k, _)| k.as_str()).filter(|k| settings_stem(k).is_some()).collect();
    settings.sort_by(|a, b| {
        depth(a).cmp(&depth(b)).then_with(|| collator.as_ref().map_or(Ordering::Equal, |c| c.compare(a, b)))
    });
    let Some(path) = settings.first().map(|p| (*p).to_owned()) else {
        return Err("the zip has no .model3.json (zip the folder Cubism exported for the web)".into());
    };
    let dir = path.rfind('/').map_or(String::new(), |i| path[..i].to_owned());
    let settings = files.iter().find(|(k, _)| *k == path).map(|(_, v)| v.clone()).unwrap_or_default();
    Ok(ModelFiles { name: model_name(&path), settings, source: ModelSource::Zip { dir, files: Arc::new(files) } })
}

#[cfg(test)]
mod tests {
    use super::*;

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
