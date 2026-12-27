//! The file read: a GLB's chunks or a `.gltf`'s text, its JSON parsed, and three's `LoaderUtils`
//! for the URLs in it.

use super::{Doc, PLUGINS, field, key_part, list, obj, text};
use latch_value::jsstr::text_decode;
use latch_value::number::to_number;
use latch_value::{Map, UNDEFINED, Value, json};
use std::collections::HashSet;

/// `GLTFLoader.parse(data)`: the container read (`GLTFBinaryExtension` for a GLB), the JSON
/// parsed and its asset version checked, the parser's extensions made.
///
/// # Errors
/// What three throws or reports, in its words (`JSON.parse`'s in V8's).
pub fn read(data: &[u8]) -> Result<Doc, String> {
    if data.len() < 4 {
        // `new Uint8Array(data, 0, 4)`.
        return Err("Invalid typed array length: 4".into());
    }
    let mut known: HashSet<String> = PLUGINS.iter().map(|s| (*s).to_owned()).collect();
    let glb = &data[..4] == b"glTF";
    let (text_of, body) = if glb {
        if data.len() < 12 {
            return Err("Invalid DataView length 12".into());
        }
        let version = u32_at(data, 4).unwrap_or(0);
        let length = u32_at(data, 8).unwrap_or(0);
        if version < 2 {
            return Err("THREE.GLTFLoader: Legacy binary file detected.".into());
        }
        let chunks = &data[12..];
        let contents = f64::from(length) - 12.0;
        let (mut content, mut body) = (None, None);
        let mut at = 0usize;
        let outside = || "Offset is outside the bounds of the DataView".to_owned();
        while (at as f64) < contents {
            let len = u32_at(chunks, at).ok_or_else(outside)? as usize;
            at += 4;
            let kind = u32_at(chunks, at).ok_or_else(outside)?;
            at += 4;
            if kind == 0x4E4F_534A {
                let part = chunks.get(at..at + len).ok_or_else(|| format!("Invalid typed array length: {len}"))?;
                content = Some(text_decode(part));
            } else if kind == 0x004E_4942 {
                // `data.slice(start, start + length)`: clamped to the file.
                let start = (12 + at).min(data.len());
                body = Some(data[start..(start + len).min(data.len())].to_vec());
            }
            at += len;
        }
        let Some(content) = content else { return Err("THREE.GLTFLoader: JSON content not found.".into()) };
        known.insert("KHR_binary_glTF".into());
        (content, body)
    } else {
        (text_decode(data), None)
    };
    let json = match json::parse(&text_of)? {
        Value::Object(m) => (*m).clone(),
        Value::Null => return Err("Cannot read properties of null (reading 'asset')".into()),
        _ => Map::new(),
    };
    // `json.asset === undefined || json.asset.version[0] < 2`.
    let unsupported = || "THREE.GLTFLoader: Unsupported asset. glTF versions >=2.0 are supported.".to_owned();
    let version = match field(&json, "asset") {
        Value::Undefined => return Err(unsupported()),
        Value::Null => return Err("Cannot read properties of null (reading 'version')".into()),
        a => obj(a).map_or(&UNDEFINED, |a| field(a, "version")),
    };
    let first = match version {
        Value::Undefined | Value::Null => {
            return Err(format!("Cannot read properties of {} (reading '0')", key_part(version)));
        }
        Value::Str(s) => s.encode_utf16().next().map(|u| Value::Str(String::from_utf16_lossy(&[u]))),
        Value::Array(xs) => xs.first().cloned(),
        _ => None,
    };
    if first.is_some_and(|f| to_number(&f) < 2.0) {
        return Err(unsupported());
    }
    for e in list(field(&json, "extensionsUsed")) {
        match text(e) {
            Some("KHR_draco_mesh_compression") => {
                // LATCH's loader has no DRACOLoader.
                return Err("THREE.GLTFLoader: No DRACOLoader instance provided.".into());
            }
            Some(n @ ("KHR_materials_unlit" | "KHR_texture_transform" | "KHR_mesh_quantization")) => {
                known.insert(n.to_owned());
            }
            // Any other, even a required one, is only warned of.
            _ => {}
        }
    }
    Ok(Doc { json, glb, body, known, vrm_plugins: false })
}

/// `LoaderUtils.extractUrlBase(url)`: up to and including its last `/`, or `./`.
pub fn extract_url_base(url: &str) -> String {
    match url.rfind('/') {
        Some(i) => url[..=i].to_owned(),
        None => "./".into(),
    }
}

/// `LoaderUtils.resolveURL(url, path)`.
pub fn resolve_url(url: &Value, path: &str) -> String {
    let Value::Str(url) = url else { return String::new() };
    if url.is_empty() {
        return String::new();
    }
    let starts = |s: &str, p: &str| s.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p));
    let http = |s: &str| starts(s, "http://") || starts(s, "https://");
    let mut path = path.to_owned();
    if http(&path) && url.starts_with('/') {
        // `path.replace(/(^https?:\/\/[^\/]+).*/i, '$1')`: its origin.
        let host = path.find("//").map_or(0, |i| i + 2);
        let end = path[host..].find('/').map_or(path.len(), |i| host + i);
        if end > host {
            path.truncate(end);
        }
    }
    if http(url) || url.starts_with("//") {
        return url.clone();
    }
    if (starts(url, "data:") && url[5..].contains(',')) || starts(url, "blob:") {
        return url.clone();
    }
    path + url
}

/// A `DataView`'s `getUint32(at, true)`.
pub(super) fn u32_at(data: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?))
}
