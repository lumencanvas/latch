//! Avatar's files where the host has no three-vrm of its own: fetched, sniffed, and a VRM read
//! and built ([`super::load::build`]) once its pictures have decoded.
//!
//! The load runs as the browser's promises do, between frames: the library's URL for a file, the
//! library's `fetch(src)`, then the file. GLB, glTF and FBX characters are fetched as the app
//! fetches them, then say they aren't loaded natively yet, as does a VRM with separate files.

use super::wardrobe::Wardrobe;
use super::{Info, load};
use crate::data_url::data_url;
use crate::model::gltf;
use latch_core::net::{Fetched, Net, Picture, Request, Ticket};
use latch_core::three::Three;
use latch_value::number::{number_to_string, to_js_string};
use latch_value::{Map, Value};
use std::collections::HashMap;

/// What the library answers for a file it doesn't have.
const NOT_IN_LIBRARY: &str = "the file isn't in this browser's library";

fn not_native(what: &str) -> String {
    format!("Avatar: {what} aren't loaded natively yet")
}

/// Where a load is.
enum Stage {
    /// Waiting for the library's URL for a file.
    Asset(Ticket),
    /// Waiting for `fetch(url)`: the URL, and the name the format is sniffed with.
    Fetch(Ticket, String, String),
    /// Read; waiting for its pictures to decode (by image index).
    Pictures {
        doc: gltf::Doc,
        have: HashMap<usize, Vec<u8>>,
        pictures: Vec<(usize, PicState)>,
    },
    Ready {
        doc: gltf::Doc,
        have: HashMap<usize, Vec<u8>>,
        pictures: HashMap<usize, Option<Picture>>,
    },
    Failed(String),
}

enum PicState {
    Decode(Ticket),
    Done(Option<Picture>),
}

struct Job {
    /// What the node asked for: a URL, or a file's id.
    source: String,
    stage: Stage,
    /// The URL fetched, once it is known: the avatar's `source`.
    fetched: Option<String>,
}

/// `looksLikeUrl`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

/// `nameFromUrl(url)`: the path's last part, decoded.
fn name_from_url(url: &str) -> Option<String> {
    let base = url::Url::parse("https://x.invalid/").ok()?;
    let u = base.join(url).ok()?;
    let path = u.path();
    let last = &path[path.rfind('/').map_or(0, |i| i + 1)..];
    if last.is_empty() {
        return None;
    }
    // `decodeURIComponent`, which throws on a bad escape (the name is then undefined).
    super::percent_decode(last)
}

/// The node's load, and the wardrobe of the model it brought.
#[derive(Default)]
pub(super) struct Files {
    job: Option<Job>,
    /// The parts' visibility as the file had it.
    shown: Vec<(String, bool)>,
    wardrobe: Wardrobe,
}

impl Files {
    /// A load the node has moved on from (a new source, Stop) is let go of.
    pub(super) fn cancel(&mut self) {
        self.job = None;
    }

    /// `load(rig, source)`: the URL fetched now, or the library asked for the file's. The load
    /// before it is let go of.
    pub(super) fn start(&mut self, net: Option<&mut dyn Net>, source: &str) {
        let stage = match net {
            None if looks_like_url(source) => Stage::Failed("Failed to fetch".into()),
            None => Stage::Failed(NOT_IN_LIBRARY.into()),
            Some(net) if looks_like_url(source) => {
                let name = name_from_url(source).unwrap_or_else(|| source.to_owned());
                Stage::Fetch(fetch(net, source), source.to_owned(), name)
            }
            Some(net) => Stage::Asset(net.asset_ask(source)),
        };
        let fetched = matches!(stage, Stage::Fetch(..)).then(|| source.to_owned());
        self.job = Some(Job { source: source.to_owned(), stage, fetched });
    }

    /// What arrived since the last frame, taken as the browser's callbacks take it.
    pub(super) fn pump(&mut self, net: &mut dyn Net) {
        let Some(job) = &mut self.job else { return };
        if let Stage::Pictures { pictures, .. } = &mut job.stage {
            for (_, p) in pictures.iter_mut() {
                if let PicState::Decode(t) = *p
                    && let Some(end) = net.bitmap_decoded(t)
                {
                    *p = PicState::Done(end);
                }
            }
        }
        if let Stage::Asset(t) = job.stage
            && let Some(answer) = net.asset_answer(t)
        {
            // The library's blob URL, named by itself (`opts.name` is undefined for a file).
            job.stage = match answer {
                Some(url) if !url.is_empty() => {
                    job.fetched = Some(url.clone());
                    Stage::Fetch(fetch(net, &url), url.clone(), url)
                }
                _ => Stage::Failed(NOT_IN_LIBRARY.into()),
            };
        }
        if let Stage::Fetch(t, ref src, ref name) = job.stage
            && let Some(f) = net.fetched(t)
        {
            let (src, name) = (src.clone(), name.clone());
            job.stage = match f {
                Fetched::Response { status, body, .. } if (200.0..300.0).contains(&status) => read(&body, &name, net),
                Fetched::Response { status, .. } => {
                    Stage::Failed(format!("avatar: fetch failed with {} for {src}.", number_to_string(status)))
                }
                Fetched::Failed(m) => Stage::Failed(m),
                Fetched::TimedOut => Stage::Failed("The operation was aborted.".into()),
            };
        }
        if let Stage::Pictures { pictures, .. } = &job.stage
            && pictures.iter().all(|(_, p)| matches!(p, PicState::Done(_)))
        {
            let Stage::Pictures { doc, have, pictures } =
                std::mem::replace(&mut job.stage, Stage::Failed(String::new()))
            else {
                unreachable!("matched above")
            };
            let pictures = pictures
                .into_iter()
                .map(|(s, p)| match p {
                    PicState::Done(end) => (s, end),
                    PicState::Decode(_) => unreachable!("all done"),
                })
                .collect();
            job.stage = Stage::Ready { doc, have, pictures };
        }
    }

    /// A load that has ended taken: the model built and registered, or why not.
    pub(super) fn settle(&mut self, three: &mut Three) -> Option<Result<(u32, Info), String>> {
        let job = self.job.take_if(|j| matches!(j.stage, Stage::Ready { .. } | Stage::Failed(_)))?;
        let built = match job.stage {
            Stage::Ready { doc, have, pictures } => load::build(three, &doc, &have, &pictures),
            Stage::Failed(m) => Err(m),
            _ => unreachable!("matched above"),
        };
        Some(built.map(|loaded| {
            let root = loaded.vrm.root;
            let info = Info {
                status: "VRM".into(),
                licence: licence_line(&loaded.meta),
                warnings: String::new(),
                clips: loaded.clips.clone(),
                parts: loaded.wardrobe.parts.iter().map(|p| p.name.clone()).collect(),
                expressions: loaded.vrm.expression_names().into_iter().filter(|n| !n.is_empty()).collect(),
            };
            self.shown = loaded.wardrobe.snapshot();
            self.wardrobe = loaded.wardrobe;
            // `registerAvatar(avatar, { url, name })`: the URL fetched, named by the node's URL.
            let name = if looks_like_url(&job.source) { name_from_url(&job.source) } else { None };
            three.avatars.register(loaded.vrm, job.fetched.map(|url| (url, name)));
            (root, info)
        }))
    }

    /// `applyHide(avatar, shown, text)`.
    pub(super) fn hide(&mut self, three: &mut Three, text: &str) {
        self.wardrobe.restore(three, &self.shown);
        let names = names_to_hide(text);
        let named = |s: &str| names.contains(&s.to_lowercase());
        let hidden: Vec<String> =
            self.wardrobe.parts.iter().filter(|p| named(&p.name) || named(&p.id)).map(|p| p.id.clone()).collect();
        for id in hidden {
            self.wardrobe.set_visible(three, &id, false);
        }
    }
}

/// The library's `fetch(src)`.
fn fetch(net: &mut dyn Net, url: &str) -> Ticket {
    net.fetch_file(Request {
        url: url.to_owned(),
        method: Value::Undefined,
        headers: Value::Undefined,
        body: None,
        timeout: Value::Undefined,
    })
}

/// The bytes arrived: sniffed, and a VRM read with its pictures asked to decode.
fn read(bytes: &[u8], name: &str, net: &mut dyn Net) -> Stage {
    match sniff(bytes, name) {
        "vrm" => {}
        "fbx" => return Stage::Failed(not_native("FBX characters")),
        "glb" | "gltf" => return Stage::Failed(not_native("GLB and glTF characters")),
        "vrma" => return Stage::Failed("avatar: a vrma file is an animation. load it with a clip loader.".into()),
        _ => return Stage::Failed("avatar: unknown model format.".into()),
    }
    let read = gltf::read(bytes).map(gltf::Doc::with_vrm_plugins);
    let read = read.and_then(|doc| gltf::plan(&doc).map(|plan| (doc, plan)));
    let (doc, (buffers, asks)) = match read {
        Ok(r) => r,
        Err(m) => return Stage::Failed(m),
    };
    let mut have = HashMap::new();
    for (b, uri) in buffers {
        match data_url(&to_js_string(&uri)) {
            Some((_, bytes)) => {
                have.insert(b, bytes);
            }
            None => return Stage::Failed(not_native("VRMs with separate files")),
        }
    }
    let mut pictures = Vec::new();
    for ask in asks {
        let state = match &ask.from {
            gltf::PictureFrom::View { view, mime, .. } => match gltf::view_bytes(&doc, &have, *view) {
                Ok(bytes) => {
                    let kind = if matches!(mime, Value::Undefined) { String::new() } else { to_js_string(mime) };
                    PicState::Decode(net.bitmap_decode(&gltf::blob_type(&kind), &bytes))
                }
                Err(_) => PicState::Done(None),
            },
            gltf::PictureFrom::Uri(uri) => match data_url(&to_js_string(uri)) {
                Some((mime, bytes)) => PicState::Decode(net.bitmap_decode(&gltf::blob_type(&mime), &bytes)),
                None => return Stage::Failed(not_native("VRMs with separate files")),
            },
        };
        pictures.push((ask.source, state));
    }
    Stage::Pictures { doc, have, pictures }
}

/// `sniffFormat(bytes, name)`.
pub(crate) fn sniff(bytes: &[u8], name: &str) -> &'static str {
    let ascii = |from: usize, n: usize| -> String {
        bytes.get(from..bytes.len().min(from + n)).unwrap_or(&[]).iter().map(|&b| char::from(b)).collect()
    };
    if ascii(0, 18) == "Kaydara FBX Binary" {
        return "fbx";
    }
    if ascii(0, 64).trim_start().starts_with("; FBX") {
        return "fbx";
    }
    if let Some(json) = gltf_json(bytes) {
        let used: Vec<String> = match json.get("extensionsUsed") {
            Some(Value::Array(xs)) => xs
                .iter()
                .filter_map(|x| match x {
                    Value::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .collect(),
            _ => Vec::new(),
        };
        if used.iter().any(|u| u == "VRMC_vrm" || u == "VRM") {
            return "vrm";
        }
        if used.iter().any(|u| u == "VRMC_vrm_animation") {
            return "vrma";
        }
        return if ascii(0, 4) == "glTF" { "glb" } else { "gltf" };
    }
    match name.to_lowercase().rsplit('.').next() {
        Some("vrm") => "vrm",
        Some("glb") => "glb",
        Some("gltf") => "gltf",
        Some("fbx") => "fbx",
        Some("vrma") => "vrma",
        _ => "unknown",
    }
}

/// `gltfJson(bytes)`: a GLB's JSON chunk, or a `.gltf`'s text, parsed.
pub(crate) fn gltf_json(bytes: &[u8]) -> Option<Map> {
    let text = if bytes.starts_with(b"glTF") {
        let u32_at = |i: usize| bytes.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
        let len = u32_at(12)? as usize;
        if u32_at(16)? != 0x4e4f_534a {
            return None;
        }
        latch_value::jsstr::text_decode(bytes.get(20..bytes.len().min(20 + len))?)
    } else {
        let head = latch_value::jsstr::text_decode(&bytes[..bytes.len().min(64)]);
        if !head.trim_start().starts_with('{') {
            return None;
        }
        latch_value::jsstr::text_decode(bytes)
    };
    match latch_value::json::parse(&text).ok()? {
        Value::Object(m) => Some((*m).clone()),
        _ => None,
    }
}

/// `licenceLine('vrm', vrmInfo(meta), checkRedistribution(vrmMeta(vrm), { modified: false }))`.
fn licence_line(meta: &Map) -> String {
    let s = |k: &str| match meta.get(k) {
        Some(Value::Str(v)) => v.trim().to_owned(),
        _ => String::new(),
    };
    let title = if s("name").is_empty() { s("title") } else { s("name") };
    let authors = match meta.get("authors") {
        Some(Value::Array(xs)) => xs
            .iter()
            .map(|a| match a {
                Value::Str(v) => v.trim().to_owned(),
                _ => String::new(),
            })
            .filter(|a| !a.is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        _ => s("author"),
    };
    let licence = [s("licenseName"), s("licenseUrl"), s("otherLicenseUrl")]
        .into_iter()
        .find(|x| !x.is_empty())
        .unwrap_or_default();
    let who = if authors.is_empty() {
        if title.is_empty() { "Untitled".to_owned() } else { title }
    } else {
        format!("{} by {authors}", if title.is_empty() { "Untitled" } else { &title })
    };
    let licence = if licence.is_empty() { "Licence: not stated.".to_owned() } else { format!("Licence: {licence}.") };
    format!("{who}. {licence} {}", sharing(meta))
}

/// `checkRedistribution(vrmMeta(vrm), { modified: false })`, as the line says it.
fn sharing(meta: &Map) -> &'static str {
    // A 1.0 says whether it may be; a 0.x names its licence.
    if meta.get("metaVersion").is_some_and(|v| v.is_str("1")) {
        return if meta.get("allowRedistribution") == Some(&Value::Bool(true)) {
            "May be shared."
        } else {
            "Not for sharing: the avatar licence does not allow redistribution."
        };
    }
    match meta.get("licenseName") {
        Some(Value::Str(name)) => match name.as_str() {
            "" => "Not for sharing: no licence name in the vrm metadata.",
            "Redistribution_Prohibited" => "Not for sharing: the avatar licence prohibits redistribution.",
            "Other" => "Check its licence before sharing.",
            _ => "May be shared.",
        },
        _ => "Not for sharing: no licence name in the vrm metadata.",
    }
}

/// `namesToHide(text)`.
fn names_to_hide(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in text.split([',', '\n']) {
        let n = n.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_lowercase();
        if !n.is_empty() && !out.contains(&n) {
            out.push(n);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_come_from_the_url() {
        assert_eq!(name_from_url("/samples/avatar-demo.vrm").as_deref(), Some("avatar-demo.vrm"));
        assert_eq!(name_from_url("https://a.test/x/My%20Bot.vrm?v=1").as_deref(), Some("My Bot.vrm"));
        assert_eq!(name_from_url("https://a.test/x/"), None);
        assert_eq!(name_from_url("https://a.test/%E0%A4%A"), None);
    }

    #[test]
    fn hidden_names_are_trimmed_and_lowercased() {
        assert_eq!(names_to_hide(" Antenna , HAT,"), vec!["antenna".to_owned(), "hat".to_owned()]);
        assert!(names_to_hide(" , ").is_empty());
    }
}
