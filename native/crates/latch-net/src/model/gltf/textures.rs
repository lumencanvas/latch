//! The textures, as three's ImageBitmapLoader loads them: each picture fetched (or read from a
//! `data:` URL or a buffer view) and decoded by the host between frames
//! ([`latch_core::net::Net::bitmap_decode`]); textures one per picture and sampler, clones for
//! another UV set and for KHR_texture_transform, a colour map's colour space set on what it's
//! given, in the order three assigns them. A model waits for its pictures; its meshes are made
//! once everything is here, in the order the walk asked for them (three finishes a mesh whose
//! textures land later after the rest, which shows only in a unique name taken twice).

use super::{Parser, def, extras, field, list, nums, obj};
use latch_core::three::Three;
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, UNDEFINED, Value, strict_eq};

/// When a map's texture is marked sRGB: not at all, as it's assigned (three's own colour maps), or
/// a step after every slot has its texture (three-vrm's).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Srgb {
    No,
    Now,
    Late,
}

/// A map slot as `assignTexture` fills it: its material and name, its texture (by cache key), the
/// UV set asked for, a texture transform (when the file turns the extension on), and whether
/// it's a colour map (given sRGB).
pub(super) struct MapSlot {
    pub(super) material: usize,
    pub(super) name: &'static str,
    pub(super) keyed: usize,
    pub(super) tex_coord: Value,
    pub(super) transform: Option<Map>,
    pub(super) srgb: Srgb,
}

/// A picture the loader decodes (`json.images[source]`), as `loadImageSource` asks for it.
#[derive(Debug, Clone)]
pub struct PictureAsk {
    pub source: usize,
    pub from: PictureFrom,
}

/// Where a picture's bytes are: at its URI (`data:` or fetched), or in a buffer view, a blob of
/// the picture's `mimeType`.
#[derive(Debug, Clone)]
pub enum PictureFrom {
    Uri(Value),
    View { view: usize, buffer: usize, mime: Value },
}

/// The texture slots three's loader fills: WebGL's filter and wrap numbers as three's.
pub(super) const WEBGL_FILTERS: [(u32, f64); 6] =
    [(9728, 1003.0), (9729, 1006.0), (9984, 1004.0), (9985, 1007.0), (9986, 1005.0), (9987, 1008.0)];

pub(super) const WEBGL_WRAPPINGS: [(u32, f64); 3] = [(33071, 1001.0), (33648, 1002.0), (10497, 1000.0)];

/// `TABLE[v] || fallback`: `v` looked up as a property key.
pub(super) fn webgl(table: &[(u32, f64)], v: &Value, fallback: f64) -> f64 {
    let key = to_js_string(v);
    table.iter().find(|(k, _)| k.to_string() == key).map_or(fallback, |(_, x)| *x)
}

/// `getImageURIMimeType(uri)`.
pub(super) fn image_uri_mime(uri: &str) -> &'static str {
    // `uri.search(/\.ext($|\?)/i) > 0`: the first match, past the start.
    let after_start = |exts: &[&str]| {
        let lower = uri.to_ascii_lowercase();
        let first = (0..lower.len()).filter(|&i| lower.is_char_boundary(i)).find(|&i| {
            exts.iter()
                .any(|e| lower[i..].starts_with(e) && matches!(lower[i + e.len()..].chars().next(), None | Some('?')))
        });
        first.is_some_and(|i| i > 0)
    };
    if after_start(&[".jpg", ".jpeg"]) || uri.starts_with("data:image/jpeg") {
        "image/jpeg"
    } else if after_start(&[".webp"]) || uri.starts_with("data:image/webp") {
        "image/webp"
    } else if after_start(&[".ktx2"]) || uri.starts_with("data:image/ktx2") {
        "image/ktx2"
    } else {
        "image/png"
    }
}

/// A blob's `type` as `new Blob(parts, { type })` keeps it: lower-cased, or `""` for one with a
/// character outside U+0020–U+007E.
pub fn blob_type(t: &str) -> String {
    if t.chars().all(|c| (' '..='~').contains(&c)) { t.to_ascii_lowercase() } else { String::new() }
}

/// `texture.colorSpace = SRGBColorSpace`.
fn mark_srgb(three: &mut Three, id: u32) {
    if let Some(item) = three.get_mut(id) {
        item.set("colorSpace", Value::Str("srgb".into()));
    }
}

impl<'a> Parser<'a> {
    /// `loadMaterial(i)`.
    /// The textures, made as the pictures' decodes end. Each key's first (`loadTextureImage`): the
    /// picture's texture, or a clone for a picture's second key, set from its texture and
    /// sampler; none for a picture that failed. Then each slot's, in the order three assigns them
    /// (`assignTexture`): a clone for another UV set, a texture transform's clone, a colour map's
    /// colour space set on what it's given (shared, so a texture used both ways is sRGB).
    pub(super) fn textures(&mut self, three: &mut Three) {
        let keyed: Vec<Option<u32>> =
            self.keyed.clone().into_iter().map(|(t, s)| self.key_texture(three, t, s)).collect();
        let mut late = Vec::new();
        for slot in std::mem::take(&mut self.slots) {
            let Some(mut id) = keyed[slot.keyed] else { continue };
            if to_number(&slot.tex_coord) > 0.0 {
                id = three.clone_texture(id).unwrap_or(id);
                if let Some(item) = three.get_mut(id) {
                    item.set("channel", slot.tex_coord.clone());
                }
            }
            if let Some(tr) = &slot.transform {
                id = Self::transformed(three, id, tr);
            }
            match slot.srgb {
                Srgb::No => {}
                Srgb::Now => mark_srgb(three, id),
                Srgb::Late => late.push(id),
            }
            self.slot_textures.entry(slot.material).or_default().push((slot.name, id));
        }
        for id in late {
            mark_srgb(three, id);
        }
    }

    /// `loadTextureImage(t, s)`'s texture, if picture `s` decoded.
    pub(super) fn key_texture(&self, three: &mut Three, t: usize, s: usize) -> Option<u32> {
        let picture = (*self.pictures.get(&s)?)?;
        let td = def(self.doc, "textures", t).ok()?;
        let sd = def(self.doc, "images", s).ok()?;
        // `sourceDef.mimeType || getImageURIMimeType(sourceDef.uri)`, which throws on a picture
        // with neither (its texture is null).
        let mime = match (field(sd, "mimeType"), field(sd, "uri")) {
            (m, _) if m.truthy() => m.clone(),
            (_, Value::Str(u)) => Value::Str(image_uri_mime(u).into()),
            _ => return None,
        };
        let mut ud = Map::new();
        extras(&mut ud, sd);
        ud.insert("mimeType".into(), mime);
        let name_of = |v: &Value| v.truthy().then(|| v.clone());
        let mut name =
            name_of(field(td, "name")).or_else(|| name_of(field(sd, "name"))).unwrap_or(Value::Str(String::new()));
        if name.is_str("")
            && let Value::Str(u) = field(sd, "uri")
            && !u.starts_with("data:image/")
        {
            name = Value::Str(u.clone());
        }
        let samplers = field(&self.doc.json, "samplers");
        let sampler = match (samplers, to_js_string(field(td, "sampler"))) {
            (Value::Array(a), k) => k.parse::<usize>().ok().filter(|i| i.to_string() == k).and_then(|i| a.get(i)),
            (Value::Object(m), k) => m.get(&k),
            _ => None,
        };
        let sampler = sampler.and_then(obj);
        let at = |k: &str| sampler.map_or(&UNDEFINED, |m| field(m, k));
        let min = webgl(&WEBGL_FILTERS, at("minFilter"), 1008.0);
        let id = three.make("Texture");
        let item = three.get_mut(id)?;
        item.set("image", Value::Opaque(format!("handle:bitmap#{}", picture.n)));
        // `new Texture(bitmap)`, `needsUpdate`.
        item.set("version", Value::Num(1.0));
        item.set("userData", Value::object(ud));
        item.set("flipY", Value::Bool(false));
        item.set("name", name);
        item.set("magFilter", Value::Num(webgl(&WEBGL_FILTERS, at("magFilter"), 1006.0)));
        item.set("minFilter", Value::Num(min));
        item.set("wrapS", Value::Num(webgl(&WEBGL_WRAPPINGS, at("wrapS"), 1000.0)));
        item.set("wrapT", Value::Num(webgl(&WEBGL_WRAPPINGS, at("wrapT"), 1000.0)));
        item.set("generateMipmaps", Value::Bool(min != 1003.0 && min != 1006.0));
        Some(id)
    }

    /// KHR_texture_transform's `extendTexture`: the texture itself when it changes nothing, else
    /// a clone moved, turned and scaled; a turned one's matrix glTF's (T * R * S, not three's).
    pub(super) fn transformed(three: &mut Three, id: u32, tr: &Map) -> u32 {
        let (tc, offset, rotation, scale) =
            (field(tr, "texCoord"), field(tr, "offset"), field(tr, "rotation"), field(tr, "scale"));
        let undefined = |v: &Value| matches!(v, Value::Undefined);
        let channel = match three.get(id).map(|i| i.get("channel").clone()) {
            Some(Value::Undefined) | None => Value::Num(0.0),
            Some(c) => c,
        };
        if (undefined(tc) || strict_eq(tc, &channel)) && undefined(offset) && undefined(rotation) && undefined(scale) {
            return id;
        }
        let id = three.clone_texture(id).unwrap_or(id);
        let Some(item) = three.get_mut(id) else { return id };
        // `fromArray(a)`: its first two.
        let pair = |v: &Value| {
            let a = list(v);
            Value::array(vec![
                a.first().cloned().unwrap_or(Value::Undefined),
                a.get(1).cloned().unwrap_or(Value::Undefined),
            ])
        };
        if !undefined(tc) {
            item.set("channel", tc.clone());
        }
        if !undefined(offset) {
            item.set("offset", pair(offset));
        }
        if !undefined(rotation) {
            item.set("rotation", rotation.clone());
        }
        if !undefined(scale) {
            item.set("repeat", pair(scale));
        }
        if !undefined(rotation) {
            let (c, s) = (latch_value::math::cos(to_number(rotation)), latch_value::math::sin(to_number(rotation)));
            let two = |k: &str| {
                let a = list(item.get(k));
                (a.first().map_or(f64::NAN, to_number), a.get(1).map_or(f64::NAN, to_number))
            };
            let ((rx, ry), (ox, oy)) = (two("repeat"), two("offset"));
            // `matrix.set(rx c, ry s, ox, -rx s, ry c, oy, 0, 0, 1)`, held by columns.
            item.set("matrix", nums(&[rx * c, -rx * s, 0.0, ry * s, ry * c, 0.0, ox, oy, 1.0]));
        }
        let version = to_number(item.get("version"));
        item.set("version", Value::Num(version + 1.0));
        id
    }
}
