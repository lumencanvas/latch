//! What services/files/fileAccess.ts keeps for File Open and Save File, by place (a flow and a
//! node there: `resourceKey`): the file each File Open has open, each Save File's chosen file,
//! and the latest Data each Save File was given. Kept across Stop, until the node is gone from
//! its flow; a flow saves none of it. The pickers and the disk are the host's
//! ([`latch_core::net::Net::file_open`] and the rest).

use indexmap::IndexMap;
use latch_core::net::{Net, PickedFile};
use latch_core::shared::Shared;
use latch_value::number::{is_js_space, number_to_string, to_js_string};
use latch_value::{Value, json};
use std::sync::Arc;

/// A flow's id and a node's id there.
pub type Place = (String, String);

/// The largest file read as text, and as bytes (any size still gets a URL).
pub const MAX_TEXT_BYTES: f64 = 16.0 * 1024.0 * 1024.0;
pub const MAX_BYTES: f64 = 64.0 * 1024.0 * 1024.0;

/// A file File Open has open (`OpenedFile`).
#[derive(Clone, Debug)]
pub struct Opened {
    pub name: String,
    pub size: f64,
    pub text: String,
    pub json: Value,
    /// The bytes, or null past [`MAX_BYTES`].
    pub bytes: Value,
    pub url: String,
    /// Bumped on every (re)load, so the node can fire Loaded once.
    pub version: u64,
    pub handle: bool,
    pub error: Option<String>,
}

/// Where a Save File saves: the file picked (with a handle, in place) or the name it downloads as.
#[derive(Clone, Debug)]
pub struct Target {
    pub handle: bool,
    pub name: String,
}

/// What Data is written as (`SaveFormat`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Format {
    Auto,
    Text,
    Json,
}

impl Format {
    /// `f === 'text' || f === 'json' ? f : 'auto'`.
    pub fn of(f: &str) -> Format {
        match f {
            "text" => Format::Text,
            "json" => Format::Json,
            _ => Format::Auto,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Format::Text => "text",
            Format::Json => "json",
            Format::Auto => "auto",
        }
    }
}

/// A Save File's latest Data, file name and format (`rememberSave`).
#[derive(Clone, Debug)]
pub struct Latest {
    pub data: Value,
    pub file_name: String,
    pub format: Format,
}

#[derive(Default)]
pub struct Files {
    pub opened: IndexMap<Place, Opened>,
    pub targets: IndexMap<Place, Target>,
    pub latest: IndexMap<Place, Latest>,
    version: u64,
}

/// `/^\s*[[{"\d-]|^\s*(true|false|null)\s*$/`: text worth handing to `JSON.parse`.
fn looks_json(text: &str) -> bool {
    let start = text.trim_start_matches(is_js_space);
    matches!(start.chars().next(), Some('[' | '{' | '"' | '0'..='9' | '-'))
        || matches!(start.trim_end_matches(is_js_space), "true" | "false" | "null")
}

impl Files {
    /// `read(file, handle)`: the file as the node gives it out, with the next version.
    pub fn read(&mut self, f: PickedFile) -> Opened {
        let text = if f.size <= MAX_TEXT_BYTES { latch_core::net::body_text(&f.bytes) } else { String::new() };
        let json =
            if !text.is_empty() && looks_json(&text) { json::parse(&text).unwrap_or(Value::Null) } else { Value::Null };
        let bytes = if f.size <= MAX_BYTES { Value::Bytes(f.bytes.clone()) } else { Value::Null };
        self.version += 1;
        Opened {
            name: f.name,
            size: f.size,
            text,
            json,
            bytes,
            url: f.url,
            version: self.version,
            handle: f.handle,
            error: None,
        }
    }

    /// `keep(key, request, f)`: `f` replaces what the node had open, whose URL goes.
    pub fn keep(&mut self, net: &mut dyn Net, place: &Place, f: Opened) {
        if let Some(old) = self.opened.insert(place.clone(), f)
            && !old.url.is_empty()
        {
            net.object_url_revoke(&old.url);
        }
    }

    /// `rememberSave(nodeId, data, fileName, format)`.
    pub fn remember(&mut self, place: &Place, data: &Value, file_name: &str, format: Format) {
        if !matches!(data, Value::Undefined) {
            self.latest.insert(place.clone(), Latest { data: data.clone(), file_name: file_name.to_owned(), format });
        } else if let Some(l) = self.latest.get_mut(place) {
            l.file_name = file_name.to_owned();
            l.format = format;
        }
    }
}

impl Shared for Files {
    /// The lifecycle's gc: what a node gone from its flow had goes, its file's URL too.
    fn gc_places(&mut self, alive: &dyn Fn(&str, &str) -> bool, net: &mut dyn Net) {
        let gone: Vec<Place> = self.opened.keys().filter(|p| !alive(&p.0, &p.1)).cloned().collect();
        for place in gone {
            let f = self.opened.shift_remove(&place).expect("listed above");
            if !f.url.is_empty() {
                net.object_url_revoke(&f.url);
            }
        }
        self.targets.retain(|p, _| alive(&p.0, &p.1));
        self.latest.retain(|p, _| alive(&p.0, &p.1));
    }
}

/// `toBlob(data, format)`: the bytes written. Bytes as they are, text as text, anything else as
/// JSON with a two-space indent (`JSON.stringify(data ?? null, null, 2)`).
pub fn to_bytes(data: &Value, format: Format) -> Vec<u8> {
    let pretty = |v: &Value| {
        let v = if v.is_nullish() { &Value::Null } else { v };
        // What JSON.stringify can't write is `undefined`, which a Blob holds as its name.
        json::stringify_with_space(v, 2).unwrap_or_else(|| "undefined".into()).into_bytes()
    };
    match (format, data) {
        (Format::Json, _) => pretty(data),
        // `if (data instanceof Blob) return data`: a file (a recording, FFmpeg's output) as it is.
        (_, Value::Blob(b)) => b.bytes.clone(),
        (Format::Auto, Value::Bytes(b)) => b.to_vec(),
        (Format::Auto, Value::F32(f)) => f.iter().flat_map(|x| x.to_le_bytes()).collect(),
        (_, Value::Str(s)) => s.clone().into_bytes(),
        (Format::Text, Value::Undefined | Value::Null) => Vec::new(),
        (Format::Text, Value::Array(_) | Value::Object(_) | Value::Bytes(_) | Value::F32(_) | Value::Opaque(_)) => {
            pretty(data)
        }
        (Format::Text, Value::Num(n)) => number_to_string(*n).into_bytes(),
        (Format::Text, other) => to_js_string(other).into_bytes(),
        (Format::Auto, _) => pretty(data),
    }
}

/// A file name as a node's action reads it: `String(controls?.fileName ?? fallback).trim() || fallback`.
pub fn name_of(control: &Value, fallback: &str) -> String {
    let s = if control.is_nullish() { fallback.to_owned() } else { to_js_string(control) };
    let s = latch_value::number::js_trim(&s);
    if s.is_empty() { fallback.to_owned() } else { s.to_owned() }
}

/// `parseExtensions(accept)`: ".csv, json txt" → [".csv", ".json", ".txt"]; empty means any file.
pub fn parse_extensions(accept: &str) -> Vec<String> {
    accept
        .split(|c: char| c == ',' || c == ';' || is_js_space(c))
        .map(|e| latch_value::number::js_trim(e).to_lowercase())
        .filter(|e| !e.is_empty())
        .map(|e| if e.starts_with('.') { e } else { format!(".{e}") })
        .collect()
}

/// A picked file's bytes, shared.
pub fn shared_bytes(bytes: Vec<u8>) -> Arc<Vec<u8>> {
    Arc::new(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_blob_is_saved_as_it_is_unless_saved_as_json() {
        let gif = Value::blob("image/gif", b"GIF89a".to_vec());
        assert_eq!(to_bytes(&gif, Format::Auto), b"GIF89a");
        assert_eq!(to_bytes(&gif, Format::Text), b"GIF89a");
        assert_eq!(to_bytes(&gif, Format::Json), b"{}");
    }

    #[test]
    fn extensions_as_the_app_parses_them() {
        assert_eq!(parse_extensions(".json, CSV;txt  .Md"), [".json", ".csv", ".txt", ".md"]);
        assert_eq!(parse_extensions("  "), Vec::<String>::new());
    }

    #[test]
    fn json_is_tried_only_on_what_looks_like_it() {
        for t in ["\u{a0}{", " -", "\"", "9", "[", " \n true \t", "null", "false"] {
            assert!(looks_json(t), "{t:?}");
        }
        for t in ["", "h", "false.", "nul", "truex", "+1", ".5"] {
            assert!(!looks_json(t), "{t:?}");
        }
    }

    #[test]
    fn blobs_as_to_blob_makes_them() {
        let obj = json::parse(r#"{"a":[1]}"#).unwrap();
        let s = |v: &Value, f| String::from_utf8(to_bytes(v, f)).unwrap();
        assert_eq!(s(&obj, Format::Auto), "{\n  \"a\": [\n    1\n  ]\n}");
        assert_eq!(s(&Value::Undefined, Format::Auto), "null");
        assert_eq!(s(&Value::Undefined, Format::Text), "");
        assert_eq!(s(&Value::Num(0.1 + 0.2), Format::Text), "0.30000000000000004");
        assert_eq!(s(&Value::Bool(true), Format::Text), "true");
        assert_eq!(s(&Value::from("x"), Format::Json), "\"x\"");
        assert_eq!(s(&Value::from("x"), Format::Text), "x");
        assert_eq!(to_bytes(&Value::Bytes(Arc::new(vec![1, 255])), Format::Auto), [1, 255]);
        assert_eq!(s(&Value::Bytes(Arc::new(vec![7])), Format::Text), "{\n  \"0\": 7\n}");
        assert_eq!(to_bytes(&Value::F32(Arc::new(vec![1.0])), Format::Auto), [0, 0, 0x80, 0x3f]);
    }

    #[test]
    fn what_a_node_gone_from_its_flow_had_goes() {
        let mut files = Files::default();
        let (a, b): (Place, Place) = (("F".into(), "a".into()), ("F".into(), "b".into()));
        for p in [&a, &b] {
            let f = PickedFile {
                name: "x".into(),
                mime: String::new(),
                size: 1.0,
                bytes: Arc::new(vec![1]),
                handle: true,
                url: format!("blob:{}", p.1),
            };
            let f = files.read(f);
            files.keep(&mut latch_core::net::NoNet, p, f);
            files.targets.insert(p.clone(), Target { handle: true, name: "t".into() });
            files.remember(p, &Value::Num(1.0), "n", Format::Auto);
        }
        files.gc_places(&|_, n| n == "b", &mut latch_core::net::NoNet);
        assert_eq!(files.opened.keys().collect::<Vec<_>>(), [&b]);
        assert_eq!(files.targets.keys().collect::<Vec<_>>(), [&b]);
        assert_eq!(files.latest.keys().collect::<Vec<_>>(), [&b]);
        assert_eq!(files.opened[&b].version, 2, "versions count every read");
    }

    #[test]
    fn names_as_the_actions_read_them() {
        assert_eq!(name_of(&Value::Undefined, "d.json"), "d.json");
        assert_eq!(name_of(&Value::from("  a.txt "), "d.json"), "a.txt");
        assert_eq!(name_of(&Value::from(" \u{feff} "), "d.json"), "d.json");
        assert_eq!(name_of(&Value::Num(7.0), "d.json"), "7");
    }
}
