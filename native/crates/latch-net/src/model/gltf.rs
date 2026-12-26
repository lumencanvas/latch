//! three's `GLTFLoader` (examples/jsm/loaders/GLTFLoader.js, three 0.187), as 3D Model loads a
//! glTF or GLB: the file read ([`read`]), the buffers it names found ([`plan`]), then the scene
//! built into the flow's [`Three`] ([`build`]) as the parser's promises build it.
//!
//! The order three does things in shows in what it makes. Names are made unique as they're met
//! (`createUniqueName`): the scenes', nodes' and cameras' while the parser walks the file, each
//! mesh's once its parts arrive (taken here in the order the walk asked for the meshes). A
//! geometry's attributes are set as their data arrives: an accessor with no buffer view at once,
//! the rest a few promise steps after their buffer, in the order their buffer views were first
//! asked for, and on one view in the order the accessors were. Typed arrays hold what three's
//! do: indices are a `Uint16Array` (hashed by their bytes), a quantized normal an `Int8Array`, a
//! skin's weights normalized back into their bytes.
//!
//! Textures are loaded as three's ImageBitmapLoader loads them: each picture fetched (or read
//! from a `data:` URL or a buffer view) and decoded by the host between frames
//! ([`latch_core::net::Net::bitmap_decode`]); textures one per picture and sampler, clones for
//! another UV set and for KHR_texture_transform, a colour map's colour space set on what it's
//! given, in the order three assigns them. A model waits for its pictures; its meshes are made
//! once everything is here, in the order the walk asked for them (three finishes a mesh whose
//! textures land later after the rest, which shows only in a unique name taken twice).
//!
//! Morph targets are read as `addMorphTargets` reads them, their accessors asked once the
//! primitive's attributes are in (a mesh with them finishes a few promise steps later in three,
//! which shows only in a unique name two meshes share). A skin's `Skeleton` is made once and
//! bound to each skinned mesh of each node that names it.
//!
//! Not loaded natively yet, each with its own error: Draco and meshopt compression, and what
//! three's plugins add (lights, the material extensions, GPU instancing, WebP, AVIF and Basis
//! images).

use latch_core::net::Picture;
use latch_core::three::animation::{Clip, Interpolation, Track, TrackKind, TrackValues, sanitize_node_name};
use latch_core::three::describe::MATERIAL_MAPS;
use latch_core::three::{Item, Three, f32_numbers, handle, id_of, math};
use latch_value::json;
use latch_value::jsstr::text_decode;
use latch_value::number::{js_max, js_round, number_to_string, to_int32, to_js_string, to_number};
use latch_value::{Map, UNDEFINED, Value, strict_eq};
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

// ── Reading the file ────────────────────────────────────────────────────────────────────────────

/// The extensions three's loader always knows (its plugins'): an object's `extensions` of other
/// names go into its `userData.gltfExtensions`.
const PLUGINS: [&str; 19] = [
    "KHR_materials_clearcoat",
    "KHR_materials_diffuse_roughness",
    "KHR_materials_dispersion",
    "KHR_texture_basisu",
    "EXT_texture_webp",
    "EXT_texture_avif",
    "KHR_materials_sheen",
    "KHR_materials_transmission",
    "KHR_materials_volume",
    "KHR_materials_ior",
    "KHR_materials_emissive_strength",
    "KHR_materials_specular",
    "KHR_materials_iridescence",
    "KHR_materials_anisotropy",
    "EXT_materials_bump",
    "KHR_lights_punctual",
    "EXT_meshopt_compression",
    "KHR_meshopt_compression",
    "EXT_mesh_gpu_instancing",
];

/// A glTF read: its JSON and, for a GLB, its binary chunk.
pub struct Doc {
    json: Map,
    glb: bool,
    body: Option<Vec<u8>>,
    /// The parser's `extensions`: the plugins', those `extensionsUsed` turned on, the binary one.
    known: HashSet<String>,
}

impl Doc {
    /// The file's JSON.
    pub fn json(&self) -> &Map {
        &self.json
    }

    /// A GLB with a binary chunk: buffer 0 is its own.
    pub fn has_body(&self) -> bool {
        self.body.is_some()
    }
}

pub(crate) fn obj(v: &Value) -> Option<&Map> {
    match v {
        Value::Object(m) => Some(m),
        _ => None,
    }
}

pub(crate) fn field<'a>(m: &'a Map, k: &str) -> &'a Value {
    m.get(k).unwrap_or(&UNDEFINED)
}

pub(crate) fn list(v: &Value) -> &[Value] {
    match v {
        Value::Array(xs) => xs,
        _ => &[],
    }
}

pub(crate) fn text(v: &Value) -> Option<&str> {
    match v {
        Value::Str(s) => Some(s),
        _ => None,
    }
}

/// `v` as an index into a list (`json.nodes[i]`): a whole number.
pub(crate) fn index(v: &Value) -> Option<usize> {
    let n = v.as_num()?;
    (n >= 0.0 && n.fract() == 0.0).then_some(n as usize)
}

/// `String(v)`, as a cache key or a message writes a value.
fn key_part(v: &Value) -> String {
    match v {
        Value::Object(_) => "[object Object]".into(),
        v => to_js_string(v),
    }
}

/// A `DataView`'s `getUint32(at, true)`.
fn u32_at(data: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?))
}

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
    Ok(Doc { json, glb, body, known })
}

// ── LoaderUtils ─────────────────────────────────────────────────────────────────────────────────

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

// ── Typed arrays ────────────────────────────────────────────────────────────────────────────────

/// `WEBGL_COMPONENT_TYPES`: a glTF component type's typed array.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Comp {
    I8,
    U8,
    I16,
    U16,
    U32,
    F32,
}

impl Comp {
    fn of(v: &Value) -> Option<Comp> {
        Some(match to_number(v) {
            5120.0 => Comp::I8,
            5121.0 => Comp::U8,
            5122.0 => Comp::I16,
            5123.0 => Comp::U16,
            5125.0 => Comp::U32,
            5126.0 => Comp::F32,
            _ => return None,
        })
    }

    fn bytes(self) -> usize {
        match self {
            Comp::I8 | Comp::U8 => 1,
            Comp::I16 | Comp::U16 => 2,
            Comp::U32 | Comp::F32 => 4,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Comp::I8 => "Int8Array",
            Comp::U8 => "Uint8Array",
            Comp::I16 => "Int16Array",
            Comp::U16 => "Uint16Array",
            Comp::U32 => "Uint32Array",
            Comp::F32 => "Float32Array",
        }
    }

    /// A number as storing it in this array converts it.
    fn store(self, v: f64) -> f64 {
        match self {
            Comp::I8 => f64::from(to_int32(v) as i8),
            Comp::U8 => f64::from(to_int32(v) as u8),
            Comp::I16 => f64::from(to_int32(v) as i16),
            Comp::U16 => f64::from(to_int32(v) as u16),
            Comp::U32 => f64::from(to_int32(v) as u32),
            Comp::F32 => f64::from(v as f32),
        }
    }

    fn decode(self, b: &[u8]) -> f64 {
        match self {
            Comp::I8 => f64::from(b[0] as i8),
            Comp::U8 => f64::from(b[0]),
            Comp::I16 => f64::from(i16::from_le_bytes([b[0], b[1]])),
            Comp::U16 => f64::from(u16::from_le_bytes([b[0], b[1]])),
            Comp::U32 => f64::from(u32::from_le_bytes([b[0], b[1], b[2], b[3]])),
            Comp::F32 => f64::from(f32::from_le_bytes([b[0], b[1], b[2], b[3]])),
        }
    }

    /// A stored value's bytes (it holds what the array can).
    fn encode(self, v: f64, out: &mut Vec<u8>) {
        match self {
            Comp::I8 => out.push(v as i8 as u8),
            Comp::U8 => out.push(v as u8),
            Comp::I16 => out.extend((v as i16).to_le_bytes()),
            Comp::U16 => out.extend((v as u16).to_le_bytes()),
            Comp::U32 => out.extend((v as u32).to_le_bytes()),
            Comp::F32 => out.extend((v as f32).to_le_bytes()),
        }
    }

    /// `getNormalizedComponentScale(constructor)`.
    fn normalized_scale(self) -> Result<f64, String> {
        Ok(match self {
            Comp::I8 => 1.0 / 127.0,
            Comp::U8 => 1.0 / 255.0,
            Comp::I16 => 1.0 / 32767.0,
            Comp::U16 => 1.0 / 65535.0,
            _ => return Err("THREE.GLTFLoader: Unsupported normalized accessor component type.".into()),
        })
    }

    /// `MathUtils.denormalize(value, array)`.
    fn denormalize(self, v: f64) -> f64 {
        match self {
            Comp::F32 => v,
            Comp::U32 => v / 4_294_967_295.0,
            Comp::U16 => v / 65535.0,
            Comp::U8 => v / 255.0,
            Comp::I16 => js_max(v / 32767.0, -1.0),
            Comp::I8 => js_max(v / 127.0, -1.0),
        }
    }

    /// `MathUtils.normalize(value, array)`.
    fn normalize(self, v: f64) -> f64 {
        match self {
            Comp::F32 => v,
            Comp::U32 => js_round(v * 4_294_967_295.0),
            Comp::U16 => js_round(v * 65535.0),
            Comp::U8 => js_round(v * 255.0),
            Comp::I16 => js_round(v * 32767.0),
            Comp::I8 => js_round(v * 127.0),
        }
    }
}

/// A typed array: its kind and the values JavaScript reads from it.
#[derive(Debug, Clone)]
struct Typed {
    comp: Comp,
    values: Vec<f64>,
}

impl Typed {
    /// `new TypedArray(length)`.
    fn zeros(comp: Comp, len: f64) -> Result<Typed, String> {
        if len < 0.0 {
            return Err(format!("Invalid typed array length: {}", number_to_string(len)));
        }
        let n = if len.is_finite() { len as usize } else { 0 };
        Ok(Typed { comp, values: vec![0.0; n] })
    }

    /// `new TypedArray(buffer, byteOffset, length)`, refused as V8 refuses a bad one.
    fn view(comp: Comp, buffer: &[u8], byte_offset: f64, length: f64) -> Result<Typed, String> {
        let size = comp.bytes();
        let offset = if byte_offset.is_finite() { byte_offset.trunc().max(0.0) as usize } else { 0 };
        if offset % size != 0 {
            return Err(format!("start offset of {} should be a multiple of {size}", comp.name()));
        }
        if length < 0.0 {
            return Err(format!("Invalid typed array length: {}", number_to_string(length)));
        }
        let n = if length.is_nan() { 0 } else { length.trunc() as usize };
        if offset > buffer.len() {
            return Err(format!("Start offset {offset} is outside the bounds of the buffer"));
        }
        if offset + n * size > buffer.len() {
            return Err(format!("Invalid typed array length: {}", number_to_string(length)));
        }
        let values = buffer[offset..offset + n * size].chunks_exact(size).map(|b| comp.decode(b)).collect();
        Ok(Typed { comp, values })
    }

    fn bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.values.len() * self.comp.bytes());
        for v in &self.values {
            self.comp.encode(*v, &mut out);
        }
        out
    }

    /// `array[i] = v` (nothing past its end).
    fn set(&mut self, i: usize, v: f64) {
        let c = self.comp;
        if let Some(slot) = self.values.get_mut(i) {
            *slot = c.store(v);
        }
    }

    /// `array[i]` (`undefined`, so NaN, past its end).
    fn get(&self, i: usize) -> f64 {
        self.values.get(i).copied().unwrap_or(f64::NAN)
    }

    /// `numbers(array)` of threeDescribe.ts: written out up to 48; past that a float array's
    /// values hashed on a grid, an integer array's bytes.
    fn described(&self) -> Value {
        if self.comp == Comp::F32 {
            return f32_numbers(&self.values.iter().map(|v| *v as f32).collect::<Vec<_>>());
        }
        if self.values.len() <= 48 {
            return Value::array(self.values.iter().map(|v| Value::Num(*v)).collect());
        }
        let mut h: u32 = 0x811c_9dc5;
        for b in self.bytes() {
            h ^= u32::from(b);
            h = h.wrapping_mul(0x0100_0193);
        }
        let mut m = Map::new();
        m.insert("length".into(), Value::Num(self.values.len() as f64));
        m.insert("hash".into(), Value::Str(format!("{h:08x}")));
        Value::object(m)
    }
}

/// `WEBGL_TYPE_SIZES`.
fn type_size(v: &Value) -> Option<usize> {
    Some(match text(v)? {
        "SCALAR" => 1,
        "VEC2" => 2,
        "VEC3" => 3,
        "VEC4" | "MAT2" => 4,
        "MAT3" => 9,
        "MAT4" => 16,
        _ => return None,
    })
}

// ── Attributes ──────────────────────────────────────────────────────────────────────────────────

/// An `InterleavedBuffer`: its array and stride.
#[derive(Debug, Clone)]
struct Interleaved {
    array: Typed,
    stride: usize,
}

/// A `BufferAttribute`, or an `InterleavedBufferAttribute` (its buffer and offset).
#[derive(Debug, Clone)]
enum Data {
    Plain(Typed),
    Inter(usize, usize),
}

#[derive(Debug, Clone)]
struct Attr {
    data: Data,
    item_size: usize,
    normalized: bool,
}

/// The attributes made, shared as three's objects are (a skin's weights normalized once show in
/// every geometry that has them).
#[derive(Default)]
struct Attrs {
    attrs: Vec<Attr>,
    interleaved: Vec<Interleaved>,
}

impl Attrs {
    fn add(&mut self, a: Attr) -> usize {
        self.attrs.push(a);
        self.attrs.len() - 1
    }

    /// `attribute.array` (an interleaved one's buffer's).
    fn array(&self, a: usize) -> &Typed {
        match &self.attrs[a].data {
            Data::Plain(t) => t,
            Data::Inter(ib, _) => &self.interleaved[*ib].array,
        }
    }

    /// `attribute.count`.
    fn count(&self, a: usize) -> f64 {
        let at = &self.attrs[a];
        match &at.data {
            Data::Plain(t) => t.values.len() as f64 / at.item_size as f64,
            Data::Inter(ib, _) => {
                let ib = &self.interleaved[*ib];
                ib.array.values.len() as f64 / ib.stride as f64
            }
        }
    }

    /// Where component `c` of item `i` is in the array.
    fn slot(&self, a: usize, i: usize, c: usize) -> usize {
        let at = &self.attrs[a];
        match &at.data {
            Data::Plain(_) => i * at.item_size + c,
            Data::Inter(ib, offset) => i * self.interleaved[*ib].stride + offset + c,
        }
    }

    /// `getX`/`getY`/…: denormalized when the attribute is normalized.
    fn get(&self, a: usize, i: usize, c: usize) -> f64 {
        let t = self.array(a);
        let v = t.get(self.slot(a, i, c));
        if self.attrs[a].normalized { t.comp.denormalize(v) } else { v }
    }

    /// `setX`/…: normalized when the attribute is.
    fn set(&mut self, a: usize, i: usize, c: usize, v: f64) {
        let slot = self.slot(a, i, c);
        let normalized = self.attrs[a].normalized;
        let t = match &mut self.attrs[a].data {
            Data::Plain(t) => t,
            Data::Inter(ib, _) => &mut self.interleaved[*ib].array,
        };
        let v = if normalized { t.comp.normalize(v) } else { v };
        t.set(slot, v);
    }

    /// As threeDescribe.ts writes it: `{ itemSize, count, normalized, array }`.
    fn described(&self, a: usize) -> Value {
        let mut m = Map::new();
        m.insert("itemSize".into(), Value::Num(self.attrs[a].item_size as f64));
        m.insert("count".into(), Value::Num(self.count(a)));
        m.insert("normalized".into(), Value::Bool(self.attrs[a].normalized));
        m.insert("array".into(), self.array(a).described());
        Value::object(m)
    }

    /// Its values item by item, denormalized: what Pick reads (and a renderer would).
    fn floats(&self, a: usize) -> Vec<f32> {
        let n = self.count(a) as usize;
        let size = self.attrs[a].item_size;
        (0..n).flat_map(|i| (0..size).map(move |c| (i, c))).map(|(i, c)| self.get(a, i, c) as f32).collect()
    }

    /// `attribute.clone()` with no buffer to clone onto: a plain attribute of the values (an
    /// interleaved one's read out of its buffer).
    fn clone_plain(&mut self, a: usize) -> usize {
        let at = self.attrs[a].clone();
        let n = self.count(a) as usize;
        let t = self.array(a);
        let mut values = Vec::with_capacity(n * at.item_size);
        for i in 0..n {
            for c in 0..at.item_size {
                values.push(t.get(self.slot(a, i, c)));
            }
        }
        let typed = Typed { comp: t.comp, values };
        self.add(Attr { data: Data::Plain(typed), ..at })
    }

    /// `attribute.clone(data)`, as `BufferGeometry.copy` clones one: a copy, an interleaved one
    /// on a copy of its buffer.
    fn clone_attr(&mut self, a: usize) -> usize {
        let at = self.attrs[a].clone();
        let data = match at.data {
            Data::Plain(t) => Data::Plain(t),
            Data::Inter(ib, offset) => {
                self.interleaved.push(self.interleaved[ib].clone());
                Data::Inter(self.interleaved.len() - 1, offset)
            }
        };
        self.add(Attr { data, ..at })
    }
}

/// A geometry made: its attributes in the order set, its index.
#[derive(Debug, Clone, Default)]
struct Geometry {
    attributes: Vec<(String, usize)>,
    index: Option<Typed>,
    /// `morphAttributes`: each kind's targets (position, normal, color, those any target has).
    morphs: Vec<(String, Vec<usize>)>,
}

// ── The parser ──────────────────────────────────────────────────────────────────────────────────

/// What a node's walk took (`_loadNodeShallow`): its unique name, its mesh and camera.
struct Shallow {
    name: String,
    mesh: Option<usize>,
    camera: Option<usize>,
}

/// The names Object.prototype has: `name in nodeNamesUsed` is true for them from the start, and
/// `++` of what's there is NaN.
const PROTOTYPE_NAMES: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

/// A map slot as `assignTexture` fills it: its material and name, its texture (by cache key), the
/// UV set asked for, a texture transform (when the file turns the extension on), and whether
/// it's a colour map (given sRGB).
struct MapSlot {
    material: usize,
    name: &'static str,
    keyed: usize,
    tex_coord: Value,
    transform: Option<Map>,
    srgb: bool,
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
const WEBGL_FILTERS: [(u32, f64); 6] =
    [(9728, 1003.0), (9729, 1006.0), (9984, 1004.0), (9985, 1007.0), (9986, 1005.0), (9987, 1008.0)];
const WEBGL_WRAPPINGS: [(u32, f64); 3] = [(33071, 1001.0), (33648, 1002.0), (10497, 1000.0)];

/// `TABLE[v] || fallback`: `v` looked up as a property key.
fn webgl(table: &[(u32, f64)], v: &Value, fallback: f64) -> f64 {
    let key = to_js_string(v);
    table.iter().find(|(k, _)| k.to_string() == key).map_or(fallback, |(_, x)| *x)
}

/// `getImageURIMimeType(uri)`.
fn image_uri_mime(uri: &str) -> &'static str {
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

/// `texture.clone()`: a copy flagged for upload once (`version` 1), its picture shared.
fn clone_texture(three: &mut Three, id: u32) -> u32 {
    let Some(mut item) = three.get(id).cloned() else { return id };
    item.parent = None;
    item.children = Vec::new();
    item.set("version", Value::Num(1.0));
    three.insert(item)
}

struct Parser<'a> {
    doc: &'a Doc,
    buffers: &'a HashMap<usize, Vec<u8>>,
    /// `nodeNamesUsed`: a name's count, `None` once it's NaN.
    names_used: HashMap<String, Option<u32>>,
    // The walk: what the parser asks for before anything arrives, in its order.
    scene_names: HashMap<usize, String>,
    shallow: HashMap<usize, Shallow>,
    shallow_order: Vec<usize>,
    loaded: HashSet<usize>,
    mesh_order: Vec<usize>,
    walked_primitives: HashSet<String>,
    camera_names: HashMap<usize, String>,
    skins: HashSet<usize>,
    /// Morph targets' accessors, asked once their primitive's attributes have arrived.
    late_accessors: Vec<usize>,
    buffer_asks: Vec<usize>,
    view_rank: HashMap<usize, usize>,
    // The textures asked for: the materials walked, each map slot in the order three assigns it,
    // each texture's cache key (by index), the keys' textures (index, picture), the pictures.
    walked_materials: HashSet<usize>,
    slots: Vec<MapSlot>,
    texture_keys: HashMap<usize, usize>,
    key_index: HashMap<String, usize>,
    keyed: Vec<(usize, usize)>,
    pictures_asked: Vec<PictureAsk>,
    /// How each picture's decode ended (by image index): a bitmap, or none (it failed).
    pictures: &'a HashMap<usize, Option<Picture>>,
    /// What each slot is given (`materialParams[slot]`), by material: slot name and texture.
    slot_textures: HashMap<usize, Vec<(&'static str, u32)>>,
    accessor_rank: HashMap<usize, usize>,
    // `_markDefs`.
    mesh_refs: HashMap<usize, u32>,
    camera_refs: HashMap<usize, u32>,
    skinned_meshes: HashSet<usize>,
    bones: HashSet<usize>,
    // What's made as the parts arrive.
    attrs: Attrs,
    accessors: HashMap<usize, usize>,
    interleaved_cache: HashMap<String, usize>,
    primitives: HashMap<String, usize>,
    geometries: Vec<Geometry>,
    geometry_items: HashMap<usize, u32>,
    materials: HashMap<usize, u32>,
    default_material: Option<u32>,
    derived_materials: HashMap<String, u32>,
    mesh_objects: HashMap<usize, u32>,
    mesh_uses: HashMap<usize, u32>,
    camera_objects: HashMap<usize, Option<u32>>,
    camera_uses: HashMap<usize, u32>,
    nodes: HashMap<usize, u32>,
    nodes_done: HashSet<usize>,
    /// Each skin's `Skeleton` (`{ bones, boneInverses }`), made once and shared.
    skeletons: HashMap<usize, Value>,
}

fn json_list<'a>(doc: &'a Doc, k: &str) -> &'a [Value] {
    list(field(&doc.json, k))
}

/// `json[k][i]`, which must be there.
fn def<'a>(doc: &'a Doc, k: &str, i: usize) -> Result<&'a Map, String> {
    json_list(doc, k).get(i).and_then(obj).ok_or_else(|| format!("Cannot read properties of undefined ({k}[{i}])"))
}

impl<'a> Parser<'a> {
    fn new(
        doc: &'a Doc,
        buffers: &'a HashMap<usize, Vec<u8>>,
        pictures: &'a HashMap<usize, Option<Picture>>,
    ) -> Parser<'a> {
        let mut p = Parser {
            doc,
            buffers,
            walked_materials: HashSet::new(),
            slots: Vec::new(),
            texture_keys: HashMap::new(),
            key_index: HashMap::new(),
            keyed: Vec::new(),
            pictures_asked: Vec::new(),
            pictures,
            slot_textures: HashMap::new(),
            names_used: HashMap::new(),
            scene_names: HashMap::new(),
            shallow: HashMap::new(),
            shallow_order: Vec::new(),
            loaded: HashSet::new(),
            mesh_order: Vec::new(),
            walked_primitives: HashSet::new(),
            camera_names: HashMap::new(),
            skins: HashSet::new(),
            late_accessors: Vec::new(),
            buffer_asks: Vec::new(),
            view_rank: HashMap::new(),
            accessor_rank: HashMap::new(),
            mesh_refs: HashMap::new(),
            camera_refs: HashMap::new(),
            skinned_meshes: HashSet::new(),
            bones: HashSet::new(),
            attrs: Attrs::default(),
            accessors: HashMap::new(),
            interleaved_cache: HashMap::new(),
            primitives: HashMap::new(),
            geometries: Vec::new(),
            geometry_items: HashMap::new(),
            materials: HashMap::new(),
            default_material: None,
            derived_materials: HashMap::new(),
            mesh_objects: HashMap::new(),
            mesh_uses: HashMap::new(),
            camera_objects: HashMap::new(),
            camera_uses: HashMap::new(),
            nodes: HashMap::new(),
            nodes_done: HashSet::new(),
            skeletons: HashMap::new(),
        };
        p.mark_defs();
        p
    }

    /// `_markDefs`: a skin's joints are bones, a mesh with a skin is skinned, and how many nodes
    /// use each mesh and camera (one used more is cloned for each).
    fn mark_defs(&mut self) {
        for skin in json_list(self.doc, "skins").iter().filter_map(obj) {
            self.bones.extend(list(field(skin, "joints")).iter().filter_map(index));
        }
        for n in json_list(self.doc, "nodes").iter().filter_map(obj) {
            if let Some(m) = index(field(n, "mesh")) {
                *self.mesh_refs.entry(m).or_default() += 1;
                if !matches!(field(n, "skin"), Value::Undefined) {
                    self.skinned_meshes.insert(m);
                }
            }
            if let Some(c) = index(field(n, "camera")) {
                *self.camera_refs.entry(c).or_default() += 1;
            }
        }
    }

    /// `createUniqueName(name)`.
    fn unique_name(&mut self, name: &str) -> String {
        let s = sanitize_node_name(name);
        match self.names_used.get_mut(&s) {
            Some(Some(n)) => {
                *n += 1;
                format!("{s}_{n}")
            }
            Some(None) => format!("{s}_NaN"),
            None if PROTOTYPE_NAMES.contains(&s.as_str()) => {
                self.names_used.insert(s.clone(), None);
                format!("{s}_NaN")
            }
            None => {
                self.names_used.insert(s.clone(), Some(0));
                s
            }
        }
    }

    /// A part three's plugins would make something of that the native loader can't.
    fn refuse(&self, d: &Map) -> Result<(), String> {
        for k in obj(field(d, "extensions")).into_iter().flat_map(|e| e.keys()) {
            let handled = matches!(k.as_str(), "KHR_mesh_quantization" | "KHR_materials_unlit" | "KHR_binary_glTF");
            if self.doc.known.contains(k) && !handled {
                return Err(format!("3D Model: {k} isn't loaded natively yet"));
            }
        }
        Ok(())
    }

    // ── The walk ──

    fn walk(&mut self) -> Result<(), String> {
        let doc = self.doc;
        for s in 0..json_list(doc, "scenes").len() {
            let scene = def(doc, "scenes", s)?;
            if let Some(name) = text(field(scene, "name")).filter(|n| !n.is_empty()) {
                let name = self.unique_name(name);
                self.scene_names.insert(s, name);
            }
            for n in list(field(scene, "nodes")) {
                self.walk_node(index(n).ok_or("a scene's node isn't one")?)?;
            }
        }
        for a in 0..json_list(doc, "animations").len() {
            let anim = def(doc, "animations", a)?;
            let samplers = list(field(anim, "samplers"));
            for ch in list(field(anim, "channels")) {
                let ch = obj(ch).ok_or("a channel isn't one")?;
                let sampler = index(field(ch, "sampler")).and_then(|s| samplers.get(s)).and_then(obj);
                let sampler = sampler.ok_or("Cannot read properties of undefined (reading 'input')")?;
                let target = obj(field(ch, "target")).ok_or("Cannot read properties of undefined (reading 'node')")?;
                if matches!(field(target, "node"), Value::Undefined) {
                    continue;
                }
                self.walk_node(index(field(target, "node")).ok_or("a channel's node isn't one")?)?;
                for k in ["input", "output"] {
                    self.walk_accessor(index(field(sampler, k)).ok_or("a sampler's accessor isn't one")?)?;
                }
            }
        }
        for c in 0..json_list(doc, "cameras").len() {
            self.walk_camera(c)?;
        }
        for a in std::mem::take(&mut self.late_accessors) {
            self.walk_accessor(a)?;
        }
        Ok(())
    }

    /// `loadCamera(i)`'s name, taken as it's asked for.
    fn walk_camera(&mut self, c: usize) -> Result<(), String> {
        if self.camera_names.contains_key(&c) {
            return Ok(());
        }
        let cam = def(self.doc, "cameras", c)?;
        let name = match text(field(cam, "name")).filter(|n| !n.is_empty()) {
            Some(s) => self.unique_name(s),
            None => String::new(),
        };
        self.camera_names.insert(c, name);
        Ok(())
    }

    /// `loadNode(i)`: the node's own part, its children, its skin.
    fn walk_node(&mut self, n: usize) -> Result<(), String> {
        if !self.loaded.insert(n) {
            return Ok(());
        }
        self.walk_shallow(n)?;
        let node = def(self.doc, "nodes", n)?;
        for c in list(field(node, "children")) {
            self.walk_node(index(c).ok_or("a node's child isn't one")?)?;
        }
        if let Some(s) = index(field(node, "skin"))
            && self.skins.insert(s)
        {
            let skin = def(self.doc, "skins", s)?;
            for j in list(field(skin, "joints")) {
                self.walk_shallow(index(j).ok_or("a joint isn't one")?)?;
            }
            if let Some(a) = index(field(skin, "inverseBindMatrices")) {
                self.walk_accessor(a)?;
            }
        }
        Ok(())
    }

    /// `_loadNodeShallow(i)`: its name taken, its mesh and camera asked for.
    fn walk_shallow(&mut self, n: usize) -> Result<(), String> {
        if self.shallow.contains_key(&n) {
            return Ok(());
        }
        let node = def(self.doc, "nodes", n)?;
        self.refuse(node)?;
        let name = match text(field(node, "name")).filter(|s| !s.is_empty()) {
            Some(s) => self.unique_name(s),
            None => String::new(),
        };
        let mesh = index(field(node, "mesh"));
        if let Some(m) = mesh
            && !self.mesh_order.contains(&m)
        {
            self.mesh_order.push(m);
            self.walk_mesh(m)?;
        }
        let camera = index(field(node, "camera"));
        if let Some(c) = camera {
            self.walk_camera(c)?;
        }
        self.shallow.insert(n, Shallow { name, mesh, camera });
        self.shallow_order.push(n);
        Ok(())
    }

    /// `loadMesh(i)`'s requests: each primitive's material, then each geometry's accessors.
    fn walk_mesh(&mut self, m: usize) -> Result<(), String> {
        let mesh = def(self.doc, "meshes", m)?;
        self.refuse(mesh)?;
        let prims = list(field(mesh, "primitives"));
        for p in prims {
            let p = obj(p).ok_or("a primitive isn't one")?;
            if let Some(mat) = index(field(p, "material")) {
                let md = def(self.doc, "materials", mat)?;
                self.refuse(md)?;
                self.walk_material(mat)?;
            }
        }
        for p in prims {
            let p = obj(p).ok_or("a primitive isn't one")?;
            self.refuse(p)?;
            if !self.walked_primitives.insert(primitive_key(p)) {
                continue;
            }
            for (_, a) in obj(field(p, "attributes")).into_iter().flatten() {
                self.walk_accessor(index(a).ok_or("an attribute's accessor isn't one")?)?;
            }
            if let Some(i) = index(field(p, "indices")) {
                self.walk_accessor(i)?;
            }
            // `addMorphTargets`, once the attributes are in: each target's, kind by kind.
            let targets = list(field(p, "targets"));
            let has = |k: &str| targets.iter().filter_map(obj).any(|t| !matches!(field(t, k), Value::Undefined));
            let kinds: Vec<&str> = ["POSITION", "NORMAL", "COLOR_0"].into_iter().filter(|k| has(k)).collect();
            for t in targets {
                let t = obj(t).ok_or("a morph target isn't one")?;
                for k in &kinds {
                    if let Some(a) = index(field(t, k)) {
                        self.late_accessors.push(a);
                    }
                }
            }
        }
        Ok(())
    }

    /// `loadAccessor(i)`'s requests: its buffer views, and theirs, their buffers.
    fn walk_accessor(&mut self, a: usize) -> Result<(), String> {
        if self.accessor_rank.contains_key(&a) {
            return Ok(());
        }
        let rank = self.accessor_rank.len();
        self.accessor_rank.insert(a, rank);
        for v in self.views_of(a)? {
            self.walk_view(v)?;
        }
        Ok(())
    }

    /// `loadBufferView(i)`'s request: its buffer.
    fn walk_view(&mut self, v: usize) -> Result<(), String> {
        if self.view_rank.contains_key(&v) {
            return Ok(());
        }
        let rank = self.view_rank.len();
        self.view_rank.insert(v, rank);
        let view = def(self.doc, "bufferViews", v)?;
        self.refuse(view)?;
        let b = index(field(view, "buffer")).ok_or("a buffer view's buffer isn't one")?;
        if !self.buffer_asks.contains(&b) {
            let buffer = def(self.doc, "buffers", b)?;
            if let Some(t) = text(field(buffer, "type")).filter(|t| !t.is_empty() && *t != "arraybuffer") {
                return Err(format!("THREE.GLTFLoader: {t} buffer type is not supported."));
            }
            if matches!(field(buffer, "uri"), Value::Undefined) && b == 0 && !self.doc.glb {
                return Err("Cannot read properties of undefined (reading 'body')".into());
            }
            self.buffer_asks.push(b);
        }
        Ok(())
    }

    /// `loadMaterial(i)`'s textures, once a material: its slots in the order three assigns them
    /// (`assignTexture`), each texture asked for as it's met.
    fn walk_material(&mut self, m: usize) -> Result<(), String> {
        if !self.walked_materials.insert(m) {
            return Ok(());
        }
        let md = def(self.doc, "materials", m)?;
        let unlit = obj(field(md, "extensions")).is_some_and(|e| field(e, "KHR_materials_unlit").truthy());
        if unlit && !self.doc.known.contains("KHR_materials_unlit") {
            // Thrown by `loadMaterial` before it asks for anything.
            return Err("Cannot read properties of undefined (reading 'getMaterialType')".into());
        }
        let pbr = obj(field(md, "pbrMetallicRoughness"));
        fn at<'m>(d: Option<&'m Map>, k: &str) -> Option<&'m Value> {
            d.map(|d| field(d, k)).filter(|v| !matches!(v, Value::Undefined))
        }
        let mut slots: Vec<(&'static str, &Value, bool)> = Vec::new();
        if let Some(t) = at(pbr, "baseColorTexture") {
            slots.push(("map", t, true));
        }
        if !unlit {
            if let Some(t) = at(pbr, "metallicRoughnessTexture") {
                slots.push(("metalnessMap", t, false));
                slots.push(("roughnessMap", t, false));
            }
            for (k, name, srgb) in [
                ("normalTexture", "normalMap", false),
                ("occlusionTexture", "aoMap", false),
                ("emissiveTexture", "emissiveMap", true),
            ] {
                if let Some(t) = at(Some(md), k) {
                    slots.push((name, t, srgb));
                }
            }
        }
        for (name, info, srgb) in slots {
            let info = obj(info).ok_or("Cannot read properties of undefined (reading 'index')")?;
            let texture = index(field(info, "index"));
            let keyed = match texture {
                Some(t) => self.walk_texture(t)?,
                None => return Err("Cannot read properties of undefined (reading 'source')".into()),
            };
            self.slots.push(MapSlot {
                material: m,
                name,
                keyed,
                tex_coord: field(info, "texCoord").clone(),
                transform: obj(field(info, "extensions"))
                    .and_then(|e| obj(field(e, "KHR_texture_transform")))
                    .filter(|_| self.doc.known.contains("KHR_texture_transform"))
                    .cloned(),
                srgb,
            });
        }
        Ok(())
    }

    /// `loadTexture(i)` (cached by index): `loadTextureImage`'s texture, one per picture and
    /// sampler (`(uri || bufferView) + ':' + sampler`).
    fn walk_texture(&mut self, t: usize) -> Result<usize, String> {
        if let Some(&k) = self.texture_keys.get(&t) {
            return Ok(k);
        }
        let td = json_list(self.doc, "textures")
            .get(t)
            .and_then(obj)
            .ok_or("Cannot read properties of undefined (reading 'source')")?;
        self.refuse(td)?;
        let source = index(field(td, "source"));
        let sd = source
            .and_then(|s| json_list(self.doc, "images").get(s))
            .and_then(obj)
            .ok_or("Cannot read properties of undefined (reading 'uri')")?;
        let source = source.expect("found above");
        let uri = field(sd, "uri");
        let picture = if uri.truthy() { uri } else { field(sd, "bufferView") };
        let key = format!("{}:{}", to_js_string(picture), to_js_string(field(td, "sampler")));
        let k = match self.key_index.get(&key) {
            Some(&k) => k,
            None => {
                self.walk_source(source)?;
                self.keyed.push((t, source));
                self.key_index.insert(key, self.keyed.len() - 1);
                self.keyed.len() - 1
            }
        };
        self.texture_keys.insert(t, k);
        Ok(k)
    }

    /// `loadImageSource(i)`, once a picture: from its buffer view, else its URI.
    fn walk_source(&mut self, s: usize) -> Result<(), String> {
        if self.pictures_asked.iter().any(|p| p.source == s) {
            return Ok(());
        }
        let sd = def(self.doc, "images", s)?;
        let how = match index(field(sd, "bufferView")) {
            Some(v) => {
                self.walk_view(v)?;
                let view = def(self.doc, "bufferViews", v)?;
                let buffer = index(field(view, "buffer")).ok_or("a buffer view's buffer isn't one")?;
                PictureFrom::View { view: v, buffer, mime: field(sd, "mimeType").clone() }
            }
            None if matches!(field(sd, "bufferView"), Value::Undefined)
                && matches!(field(sd, "uri"), Value::Undefined) =>
            {
                return Err(format!("THREE.GLTFLoader: Image {s} is missing URI and bufferView"));
            }
            None if !matches!(field(sd, "bufferView"), Value::Undefined) => {
                return Err("3D Model: a picture's buffer view isn't one".into());
            }
            None => PictureFrom::Uri(field(sd, "uri").clone()),
        };
        self.pictures_asked.push(PictureAsk { source: s, from: how });
        Ok(())
    }

    /// An accessor's buffer views: its own, then its sparse indices' and values'.
    fn views_of(&self, a: usize) -> Result<Vec<usize>, String> {
        let acc = def(self.doc, "accessors", a)?;
        let mut views = Vec::new();
        if !matches!(field(acc, "bufferView"), Value::Undefined) {
            views.push(index(field(acc, "bufferView")).ok_or("an accessor's buffer view isn't one")?);
        }
        if let Some(sp) = obj(field(acc, "sparse")) {
            for k in ["indices", "values"] {
                let part = obj(field(sp, k)).ok_or("Cannot read properties of undefined (reading 'bufferView')")?;
                views.push(index(field(part, "bufferView")).ok_or("a sparse part's buffer view isn't one")?);
            }
        }
        Ok(views)
    }

    /// When accessor `a`'s attribute is set, relative to its geometry's others: one with no data
    /// at once; else after its last buffer view (the GLB's own before a `data:` one before one
    /// fetched, each in the order first asked for), on that view in the order the accessors were.
    fn arrival(&self, a: usize) -> Result<(u8, (u8, usize), usize), String> {
        let views = self.views_of(a)?;
        if views.is_empty() {
            return Ok((0, (0, 0), 0));
        }
        let wave = |v: usize| -> u8 {
            let b = def(self.doc, "bufferViews", v).ok().and_then(|d| index(field(d, "buffer")));
            let uri = b.and_then(|b| def(self.doc, "buffers", b).ok()).map_or(&UNDEFINED, |d| field(d, "uri"));
            match uri {
                Value::Undefined => 0,
                Value::Str(u) if u.get(..5).is_some_and(|h| h.eq_ignore_ascii_case("data:")) => 1,
                _ => 2,
            }
        };
        let last =
            views.iter().map(|v| (wave(*v), self.view_rank.get(v).copied().unwrap_or(0))).max().unwrap_or((0, 0));
        Ok((1, last, self.accessor_rank.get(&a).copied().unwrap_or(0)))
    }

    // ── What's made as the parts arrive ──

    /// `loadBufferView(i)`: `buffer.slice(byteOffset, byteOffset + byteLength)`.
    fn buffer_view(&self, v: usize) -> Result<Vec<u8>, String> {
        let view = def(self.doc, "bufferViews", v)?;
        let b = index(field(view, "buffer")).ok_or("a buffer view's buffer isn't one")?;
        let buffer = match self.buffers.get(&b) {
            Some(bytes) => bytes.as_slice(),
            // A GLB with no binary chunk: its body is null.
            None => return Err("Cannot read properties of null (reading 'slice')".into()),
        };
        let off = if field(view, "byteOffset").truthy() { to_number(field(view, "byteOffset")) } else { 0.0 };
        let len = to_number(field(view, "byteLength"));
        // `slice(start, end)`: relative indices clamped to the buffer.
        let clamp = |x: f64| {
            let n = buffer.len() as f64;
            let x = if x.is_nan() { 0.0 } else { x.trunc() };
            (if x < 0.0 { (n + x).max(0.0) } else { x.min(n) }) as usize
        };
        let (start, end) = (clamp(off), clamp(off + len));
        Ok(if end > start { buffer[start..end].to_vec() } else { Vec::new() })
    }

    /// `loadAccessor(i)`: its attribute, made once.
    fn accessor(&mut self, a: usize) -> Result<usize, String> {
        if let Some(&id) = self.accessors.get(&a) {
            return Ok(id);
        }
        let acc = def(self.doc, "accessors", a)?;
        let item_size = type_size(field(acc, "type")).ok_or("3D Model: an accessor's type isn't one three knows")?;
        let comp = Comp::of(field(acc, "componentType")).ok_or("TypedArray is not a constructor")?;
        let normalized = matches!(field(acc, "normalized"), Value::Bool(true));
        let count = to_number(field(acc, "count"));
        let has_view = !matches!(field(acc, "bufferView"), Value::Undefined);
        let sparse = match field(acc, "sparse") {
            Value::Undefined => None,
            v => Some(obj(v).ok_or("Cannot read properties of undefined (reading 'componentType')")?),
        };
        let id = if !has_view && sparse.is_none() {
            let array = Typed::zeros(comp, count * item_size as f64)?;
            self.attrs.add(Attr { data: Data::Plain(array), item_size, normalized })
        } else {
            let view = match index(field(acc, "bufferView")) {
                Some(v) if has_view => Some((v, self.buffer_view(v)?)),
                _ => None,
            };
            let elem = comp.bytes();
            let item_bytes = (elem * item_size) as f64;
            let byte_offset = if field(acc, "byteOffset").truthy() { to_number(field(acc, "byteOffset")) } else { 0.0 };
            let stride = view
                .as_ref()
                .and_then(|(v, _)| def(self.doc, "bufferViews", *v).ok())
                .map(|d| field(d, "byteStride"))
                .filter(|s| s.truthy())
                .map(to_number);
            let mut attr = match (&view, stride) {
                (Some((v, bytes)), Some(stride)) if stride != item_bytes => {
                    let slice = (byte_offset / stride).floor();
                    let key = format!(
                        "InterleavedBuffer:{v}:{}:{}:{}",
                        key_part(field(acc, "componentType")),
                        number_to_string(slice),
                        key_part(field(acc, "count"))
                    );
                    let ib = match self.interleaved_cache.get(&key) {
                        Some(&ib) => ib,
                        None => {
                            let array = Typed::view(comp, bytes, slice * stride, count * stride / elem as f64)?;
                            self.attrs.interleaved.push(Interleaved { array, stride: (stride / elem as f64) as usize });
                            let ib = self.attrs.interleaved.len() - 1;
                            self.interleaved_cache.insert(key, ib);
                            ib
                        }
                    };
                    let offset = ((byte_offset % stride) / elem as f64) as usize;
                    Attr { data: Data::Inter(ib, offset), item_size, normalized }
                }
                (view, _) => {
                    let array = match view {
                        None => Typed::zeros(comp, count * item_size as f64)?,
                        Some((_, bytes)) => Typed::view(comp, bytes, byte_offset, count * item_size as f64)?,
                    };
                    Attr { data: Data::Plain(array), item_size, normalized }
                }
            };
            if let Some(sp) = sparse {
                let part =
                    |k: &str| obj(field(sp, k)).ok_or("Cannot read properties of undefined (reading 'bufferView')");
                let (ind, val) = (part("indices")?, part("values")?);
                let n = to_number(field(sp, "count"));
                let ind_comp = Comp::of(field(ind, "componentType")).ok_or("TypedArrayIndices is not a constructor")?;
                let view_of = |p: &Map| index(field(p, "bufferView")).ok_or("a sparse part's buffer view isn't one");
                let ind_bytes = self.buffer_view(view_of(ind)?)?;
                let val_bytes = self.buffer_view(view_of(val)?)?;
                let off =
                    |p: &Map| if field(p, "byteOffset").truthy() { to_number(field(p, "byteOffset")) } else { 0.0 };
                let indices = Typed::view(ind_comp, &ind_bytes, off(ind), n)?;
                let values = Typed::view(comp, &val_bytes, off(val), n * item_size as f64)?;
                if view.is_some() {
                    // `new BufferAttribute(attribute.array.slice(), …)`: an interleaved one's
                    // whole buffer, as it is.
                    let array = match &attr.data {
                        Data::Plain(t) => t.clone(),
                        Data::Inter(ib, _) => self.attrs.interleaved[*ib].array.clone(),
                    };
                    attr = Attr { data: Data::Plain(array), ..attr };
                }
                let Data::Plain(array) = &mut attr.data else { unreachable!("made plain above") };
                for i in 0..indices.values.len() {
                    // `setX(index, v)`…, with `normalized` off: the value stored as it is.
                    let at = indices.values[i];
                    for c in 0..item_size.min(4) {
                        array.set((at * item_size as f64) as usize + c, values.get(i * item_size + c));
                    }
                    if item_size >= 5 {
                        return Err("THREE.GLTFLoader: Unsupported itemSize in sparse BufferAttribute.".into());
                    }
                }
            }
            self.attrs.add(attr)
        };
        self.accessors.insert(a, id);
        Ok(id)
    }

    /// `addPrimitiveAttributes`: the primitive's geometry, made once per primitive key.
    fn geometry(&mut self, p: &Map) -> Result<usize, String> {
        let key = primitive_key(p);
        if let Some(&g) = self.primitives.get(&key) {
            return Ok(g);
        }
        let mut set = Vec::new();
        for (name, a) in obj(field(p, "attributes")).into_iter().flatten() {
            let three_name = match name.as_str() {
                "POSITION" => "position".to_owned(),
                "NORMAL" => "normal".into(),
                "TANGENT" => "tangent".into(),
                "TEXCOORD_0" => "uv".into(),
                "TEXCOORD_1" => "uv1".into(),
                "TEXCOORD_2" => "uv2".into(),
                "TEXCOORD_3" => "uv3".into(),
                "COLOR_0" => "color".into(),
                "WEIGHTS_0" => "skinWeight".into(),
                "JOINTS_0" => "skinIndex".into(),
                n => n.to_lowercase(),
            };
            let a = index(a).ok_or("an attribute's accessor isn't one")?;
            set.push((self.arrival(a)?, three_name, a));
        }
        // Set as each arrives (a stable sort: at once in the order asked for).
        set.sort_by_key(|(when, _, _)| *when);
        let mut geo = Geometry::default();
        for (_, name, a) in set {
            let id = self.accessor(a)?;
            match geo.attributes.iter_mut().find(|(n, _)| *n == name) {
                Some(slot) => slot.1 = id,
                None => geo.attributes.push((name, id)),
            }
        }
        if let Some(i) = index(field(p, "indices")) {
            let id = self.accessor(i)?;
            geo.index = Some(self.attrs.array(id).clone());
        }
        // `addMorphTargets`: a target without a kind the others have takes the base attribute.
        let targets = list(field(p, "targets"));
        for (k, name) in [("POSITION", "position"), ("NORMAL", "normal"), ("COLOR_0", "color")] {
            if !targets.iter().filter_map(obj).any(|t| !matches!(field(t, k), Value::Undefined)) {
                continue;
            }
            let mut list = Vec::new();
            for t in targets {
                let t = obj(t).ok_or("a morph target isn't one")?;
                list.push(match index(field(t, k)) {
                    Some(a) => self.accessor(a)?,
                    None => match geo.attributes.iter().find(|(n, _)| n == name) {
                        Some(&(_, a)) => a,
                        // `undefined` in the list: `updateMorphTargets` reads its name.
                        None => return Err("Cannot read properties of undefined (reading 'name')".into()),
                    },
                });
            }
            geo.morphs.push((name.to_owned(), list));
        }
        self.geometries.push(geo);
        let g = self.geometries.len() - 1;
        self.primitives.insert(key, g);
        Ok(g)
    }

    /// `toTrianglesDrawMode(geometry, strip or fan)`: indexed (an index made on the geometry itself
    /// if it had none), cloned, the clone given its triangles' indices.
    fn triangulate(&mut self, g: usize, fan: bool) -> usize {
        if self.geometries[g].index.is_none() {
            let Some(&(_, pos)) = self.geometries[g].attributes.iter().find(|(n, _)| n == "position") else { return g };
            let n = self.attrs.count(pos) as usize;
            self.geometries[g].index = Some(index_array((0..n).map(|i| i as f64).collect()));
        }
        let index = self.geometries[g].index.clone().unwrap_or(Typed { comp: Comp::U16, values: Vec::new() });
        let triangles = index.values.len().saturating_sub(2);
        let x = |i: usize| index.get(i);
        let mut out = Vec::with_capacity(triangles * 3);
        if fan {
            for i in 1..=triangles {
                out.extend([x(0), x(i), x(i + 1)]);
            }
        } else {
            for i in 0..triangles {
                if i % 2 == 0 {
                    out.extend([x(i), x(i + 1), x(i + 2)]);
                } else {
                    out.extend([x(i + 2), x(i + 1), x(i)]);
                }
            }
        }
        let attrs = self.geometries[g].attributes.clone();
        let attributes = attrs.into_iter().map(|(n, a)| (n, self.attrs.clone_attr(a))).collect();
        let morphs = self.geometries[g].morphs.clone();
        let morphs = morphs
            .into_iter()
            .map(|(n, list)| (n, list.into_iter().map(|a| self.attrs.clone_attr(a)).collect()))
            .collect();
        self.geometries.push(Geometry { attributes, index: Some(index_array(out)), morphs });
        self.geometries.len() - 1
    }

    /// The geometry's item, made once.
    fn geometry_item(&mut self, three: &mut Three, g: usize) -> u32 {
        if let Some(&id) = self.geometry_items.get(&g) {
            return id;
        }
        let mut item = Item { kind: "BufferGeometry".into(), props: Map::new(), parent: None, children: Vec::new() };
        self.describe_geometry(&mut item, g);
        let id = three.insert(item);
        self.geometry_items.insert(g, id);
        id
    }

    /// Geometry `g`'s attributes, index, draw range and morphs written onto its item, with the
    /// values whole (`buffers`) beside the description.
    fn describe_geometry(&self, item: &mut Item, g: usize) {
        let geo = &self.geometries[g];
        let (mut attrs, mut buffers) = (Map::new(), Map::new());
        for (name, a) in &geo.attributes {
            attrs.insert(name.clone(), self.attrs.described(*a));
            buffers.insert(name.clone(), Value::f32s(self.attrs.floats(*a)));
        }
        item.set("attributes", Value::object(attrs));
        if let Some(index) = &geo.index {
            item.set("index", index.described());
            // Kept whole for Pick (the description hashes a long one).
            buffers.insert("index".into(), Value::array(index.values.iter().map(|x| Value::Num(*x)).collect()));
        }
        if !item.props.contains_key("drawRange") {
            item.set("drawRange", Value::array(vec![Value::Num(0.0), Value::Num(f64::INFINITY)]));
        }
        if !geo.morphs.is_empty() {
            let mut morphs = Map::new();
            let mut morph_buffers = Map::new();
            for (name, list) in &geo.morphs {
                morphs.insert(name.clone(), Value::array(list.iter().map(|a| self.attrs.described(*a)).collect()));
                morph_buffers.insert(
                    name.clone(),
                    Value::array(list.iter().map(|a| Value::f32s(self.attrs.floats(*a))).collect()),
                );
            }
            item.set("morphAttributes", Value::object(morphs));
            item.set("morphTargetsRelative", Value::Bool(true));
            buffers.insert("morph".into(), Value::object(morph_buffers));
        }
        item.set("buffers", Value::object(buffers));
    }

    /// `loadMaterial(i)`.
    /// The textures, made as the pictures' decodes end. Each key's first (`loadTextureImage`): the
    /// picture's texture, or a clone for a picture's second key, set from its texture and
    /// sampler; none for a picture that failed. Then each slot's, in the order three assigns them
    /// (`assignTexture`): a clone for another UV set, a texture transform's clone, a colour map's
    /// colour space set on what it's given (shared, so a texture used both ways is sRGB).
    fn textures(&mut self, three: &mut Three) {
        let keyed: Vec<Option<u32>> =
            self.keyed.clone().into_iter().map(|(t, s)| self.key_texture(three, t, s)).collect();
        for slot in std::mem::take(&mut self.slots) {
            let Some(mut id) = keyed[slot.keyed] else { continue };
            if to_number(&slot.tex_coord) > 0.0 {
                id = clone_texture(three, id);
                if let Some(item) = three.get_mut(id) {
                    item.set("channel", slot.tex_coord.clone());
                }
            }
            if let Some(tr) = &slot.transform {
                id = Self::transformed(three, id, tr);
            }
            if slot.srgb
                && let Some(item) = three.get_mut(id)
            {
                item.set("colorSpace", Value::Str("srgb".into()));
            }
            self.slot_textures.entry(slot.material).or_default().push((slot.name, id));
        }
    }

    /// `loadTextureImage(t, s)`'s texture, if picture `s` decoded.
    fn key_texture(&self, three: &mut Three, t: usize, s: usize) -> Option<u32> {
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
    fn transformed(three: &mut Three, id: u32, tr: &Map) -> u32 {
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
        let id = clone_texture(three, id);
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

    fn material(&mut self, three: &mut Three, m: usize) -> Result<u32, String> {
        if let Some(&id) = self.materials.get(&m) {
            return Ok(id);
        }
        let md = def(self.doc, "materials", m)?;
        let exts = obj(field(md, "extensions"));
        let unlit = exts.is_some_and(|e| field(e, "KHR_materials_unlit").truthy());
        if unlit && !self.doc.known.contains("KHR_materials_unlit") {
            return Err("Cannot read properties of undefined (reading 'getMaterialType')".into());
        }
        let rgb = |a: &[Value]| Value::array((0..3).map(|i| a.get(i).cloned().unwrap_or(Value::Undefined)).collect());
        let pbr = obj(field(md, "pbrMetallicRoughness"));
        let mut params: Vec<(&str, Value)> =
            vec![("color", Value::array(vec![Value::Num(1.0); 3])), ("opacity", Value::Num(1.0))];
        if let Some(Value::Array(f)) = pbr.map(|p| field(p, "baseColorFactor")) {
            params = vec![("color", rgb(f)), ("opacity", f.get(3).cloned().unwrap_or(Value::Undefined))];
        }
        if !unlit {
            let factor = |k: &str| match pbr.map_or(&UNDEFINED, |p| field(p, k)) {
                Value::Undefined => Value::Num(1.0),
                v => v.clone(),
            };
            params.push(("metalness", factor("metallicFactor")));
            params.push(("roughness", factor("roughnessFactor")));
        }
        if matches!(field(md, "doubleSided"), Value::Bool(true)) {
            params.push(("side", Value::Num(2.0)));
        }
        let alpha_mode = match field(md, "alphaMode") {
            v if v.truthy() => v.clone(),
            _ => Value::Str("OPAQUE".into()),
        };
        if alpha_mode.is_str("BLEND") {
            params.push(("transparent", Value::Bool(true)));
            params.push(("depthWrite", Value::Bool(false)));
        } else {
            params.push(("transparent", Value::Bool(false)));
            if alpha_mode.is_str("MASK") {
                let cutoff = match field(md, "alphaCutoff") {
                    Value::Undefined => Value::Num(0.5),
                    v => v.clone(),
                };
                params.push(("alphaTest", cutoff));
            }
        }
        if !unlit && let Some(nt) = obj(field(md, "normalTexture")) {
            let scale = field(nt, "scale");
            let s = if matches!(scale, Value::Undefined) { Value::Num(1.0) } else { scale.clone() };
            params.push(("normalScale", Value::array(vec![s.clone(), s])));
        }
        if !unlit
            && let Some(ot) = obj(field(md, "occlusionTexture"))
            && !matches!(field(ot, "strength"), Value::Undefined)
        {
            params.push(("aoMapIntensity", field(ot, "strength").clone()));
        }
        if !unlit && let Value::Array(e) = field(md, "emissiveFactor") {
            params.push(("emissive", rgb(e)));
        }
        let id = three.make(if unlit { "MeshBasicMaterial" } else { "MeshStandardMaterial" });
        if let Some(item) = three.get_mut(id) {
            for (k, v) in params {
                // `setValues`: an `undefined` value, or a key the material doesn't have, is skipped.
                if !matches!(v, Value::Undefined) && item.props.contains_key(k) {
                    item.set(k, v);
                }
            }
            // Its textures (every material has each slot, null until given one).
            for (k, t) in self.slot_textures.get(&m).into_iter().flatten() {
                item.set(k, handle(*t));
            }
            // `if (materialDef.name) material.name = materialDef.name`: a script finds it by name.
            let name = field(md, "name");
            if name.truthy() {
                item.set("name", name.clone());
            }
        }
        self.materials.insert(m, id);
        Ok(id)
    }

    /// `createDefaultMaterial(cache)`.
    fn default_material(&mut self, three: &mut Three) -> u32 {
        if let Some(m) = self.default_material {
            return m;
        }
        let m = three.make("MeshStandardMaterial");
        if let Some(item) = three.get_mut(m) {
            item.set("color", Value::array(vec![Value::Num(1.0); 3]));
            item.set("emissive", Value::array(vec![Value::Num(0.0); 3]));
            item.set("metalness", Value::Num(1.0));
            item.set("roughness", Value::Num(1.0));
            item.set("transparent", Value::Bool(false));
            item.set("depthTest", Value::Bool(true));
            item.set("side", Value::Num(0.0));
        }
        self.default_material = Some(m);
        m
    }

    /// `assignFinalMaterial(mesh)`: a points or line material copied from the mesh's, then a
    /// clone for what the geometry lacks (tangents, normals) or has (colours), each made once per
    /// material and need.
    fn final_material(&mut self, three: &mut Three, kind: &str, material: u32, g: usize) -> u32 {
        let geo = &self.geometries[g];
        let has = |n: &str| geo.attributes.iter().any(|(a, _)| a == n);
        let (derivative, colors, flat) = (!has("tangent"), has("color"), !has("normal"));
        let mut material = material;
        let line = matches!(kind, "Line" | "LineSegments" | "LineLoop");
        if kind == "Points" || line {
            let made = if line { "LineBasicMaterial" } else { "PointsMaterial" };
            let key = format!("{made}:{material}");
            material = match self.derived_materials.get(&key) {
                Some(&m) => m,
                None => {
                    let m = three.make(made);
                    let source = three.get(material).map(|s| s.props.clone()).unwrap_or_default();
                    if let Some(item) = three.get_mut(m) {
                        // `Material.prototype.copy`, then its colour.
                        for k in BASE_MATERIAL.iter().chain(["color"].iter()) {
                            if let Some(v) = source.get(*k) {
                                item.set(k, v.clone());
                            }
                        }
                        if !line {
                            item.set("sizeAttenuation", Value::Bool(false));
                        }
                    }
                    self.derived_materials.insert(key, m);
                    m
                }
            };
        }
        if derivative || colors || flat {
            let mut key = format!("ClonedMaterial:{material}:");
            for (on, part) in
                [(derivative, "derivative-tangents:"), (colors, "vertex-colors:"), (flat, "flat-shading:")]
            {
                if on {
                    key += part;
                }
            }
            material = match self.derived_materials.get(&key) {
                Some(&m) => m,
                None => {
                    let Some(mut item) = three.get(material).cloned() else { return material };
                    item.parent = None;
                    item.children = Vec::new();
                    if colors {
                        item.set("vertexColors", Value::Bool(true));
                    }
                    if flat {
                        item.set("flatShading", Value::Bool(true));
                    }
                    if derivative && let Value::Array(ns) = item.get("normalScale").clone() {
                        let mut ns = ns.to_vec();
                        if let Some(y) = ns.get_mut(1) {
                            *y = Value::Num(-to_number(y));
                        }
                        item.set("normalScale", Value::array(ns));
                    }
                    let m = three.insert(item);
                    self.derived_materials.insert(key, m);
                    m
                }
            };
        }
        material
    }

    /// `loadMesh(i)`: a mesh (a line, points) per primitive, named; one alone, or a group of them.
    fn mesh(&mut self, three: &mut Three, m: usize) -> Result<u32, String> {
        if let Some(&id) = self.mesh_objects.get(&m) {
            return Ok(id);
        }
        let md = def(self.doc, "meshes", m)?;
        let prims = list(field(md, "primitives"));
        let mut materials = Vec::new();
        for p in prims {
            let p = obj(p).ok_or("a primitive isn't one")?;
            materials.push(match field(p, "material") {
                Value::Undefined => self.default_material(three),
                v => self.material(three, index(v).ok_or("a primitive's material isn't one")?)?,
            });
        }
        let mut geometries = Vec::new();
        for p in prims {
            geometries.push(self.geometry(obj(p).ok_or("a primitive isn't one")?)?);
        }
        let mesh_name = match text(field(md, "name")).filter(|s| !s.is_empty()) {
            Some(s) => s.to_owned(),
            None => format!("mesh_{m}"),
        };
        let skinned = self.skinned_meshes.contains(&m);
        let mut meshes = Vec::new();
        for (i, p) in prims.iter().enumerate() {
            let p = obj(p).ok_or("a primitive isn't one")?;
            let mut g = geometries[i];
            let mode = field(p, "mode");
            let kind = match mode {
                Value::Undefined => "Mesh",
                v => match v.as_num() {
                    Some(4.0 | 5.0 | 6.0) => "Mesh",
                    Some(1.0) => "LineSegments",
                    Some(3.0) => "Line",
                    Some(2.0) => "LineLoop",
                    Some(0.0) => "Points",
                    _ => return Err(format!("THREE.GLTFLoader: Primitive mode unsupported: {}", key_part(mode))),
                },
            };
            let kind = if kind == "Mesh" && skinned { "SkinnedMesh" } else { kind };
            if kind == "SkinnedMesh" {
                self.normalize_skin_weights(g)?;
            }
            match mode.as_num() {
                Some(5.0) => g = self.triangulate(g, false),
                Some(6.0) => g = self.triangulate(g, true),
                _ => {}
            }
            let name = self.unique_name(&mesh_name);
            let mut ud = Map::new();
            extras(&mut ud, md);
            unknown_extensions(&self.doc.known, &mut ud, p);
            let material = self.final_material(three, kind, materials[i], g);
            let geometry = self.geometry_item(three, g);
            let id = three.make(kind);
            if let Some(item) = three.get_mut(id) {
                item.set("name", Value::Str(name));
                if !ud.is_empty() {
                    item.set("userData", Value::object(ud));
                }
                item.set("geometry", handle(geometry));
                item.set("material", handle(material));
            }
            // `updateMorphTargets(mesh, meshDef)`, on a mesh (three's `isMesh`) with morph targets.
            if matches!(kind, "Mesh" | "SkinnedMesh")
                && let Some((_, first)) = self.geometries[g].morphs.first()
            {
                let mut influences: Vec<Value> = vec![Value::Num(0.0); first.len()];
                let mut dict = Map::new();
                for i in 0..first.len() {
                    dict.insert(i.to_string(), Value::Num(i as f64));
                }
                for (i, w) in list(field(md, "weights")).iter().enumerate() {
                    match influences.get_mut(i) {
                        Some(slot) => *slot = w.clone(),
                        None => influences.push(w.clone()),
                    }
                }
                if let Value::Object(e) = field(md, "extras")
                    && let Some(Value::Array(names)) = e.get("targetNames")
                    && names.len() == influences.len()
                {
                    dict = Map::new();
                    for (i, n) in names.iter().enumerate() {
                        // An object's keys are strings: `dict[name] = i`.
                        dict.insert(to_js_string(n), Value::Num(i as f64));
                    }
                }
                if let Some(item) = three.get_mut(id) {
                    item.set("morphTargetInfluences", Value::array(influences));
                    item.set("morphTargetDictionary", Value::object(dict));
                }
            }
            meshes.push(id);
        }
        let out = if meshes.len() == 1 {
            meshes[0]
        } else {
            let group = three.make("Group");
            for c in &meshes {
                three.add(group, *c);
            }
            group
        };
        add_unknown(three, &self.doc.known, out, md);
        self.mesh_objects.insert(m, out);
        Ok(out)
    }

    /// `SkinnedMesh.normalizeSkinWeights()`: each vertex's weights scaled to sum to 1 (1, 0, 0, 0
    /// where they're all 0), written back into the attribute.
    fn normalize_skin_weights(&mut self, g: usize) -> Result<(), String> {
        let Some(&(_, a)) = self.geometries[g].attributes.iter().find(|(n, _)| n == "skinWeight") else {
            return Err("Cannot read properties of undefined (reading 'count')".into());
        };
        for i in 0..self.attrs.count(a) as usize {
            let mut v: [f64; 4] = std::array::from_fn(|c| self.attrs.get(a, i, c));
            let scale = 1.0 / (v[0].abs() + v[1].abs() + v[2].abs() + v[3].abs());
            if scale == f64::INFINITY {
                v = [1.0, 0.0, 0.0, 0.0];
            } else {
                for x in &mut v {
                    *x *= scale;
                }
            }
            for (c, x) in v.iter().enumerate() {
                self.attrs.set(a, i, c, *x);
            }
        }
        Ok(())
    }

    /// `loadCamera(i)`: `None` for one with no parameters of its type.
    fn camera(&mut self, three: &mut Three, c: usize) -> Result<Option<u32>, String> {
        if let Some(&id) = self.camera_objects.get(&c) {
            return Ok(id);
        }
        let cd = def(self.doc, "cameras", c)?;
        let kind = field(cd, "type");
        let Some(p) = text(kind).and_then(|k| obj(field(cd, k))) else {
            self.camera_objects.insert(c, None);
            return Ok(None);
        };
        let raw = |k: &str| field(p, k).clone();
        let or = |k: &str, d: f64| match field(p, k) {
            v if v.truthy() => v.clone(),
            _ => Value::Num(d),
        };
        let props: Vec<(&str, Value)> = if kind.is_str("perspective") {
            vec![
                ("fov", Value::Num(to_number(&raw("yfov")) * (180.0 / PI))),
                ("aspect", or("aspectRatio", 1.0)),
                ("near", or("znear", 1.0)),
                ("far", or("zfar", 2e6)),
            ]
        } else if kind.is_str("orthographic") {
            // `new OrthographicCamera(-xmag, xmag, ymag, -ymag, znear, zfar)`: a parameter not
            // given takes the constructor's default (a negated one is NaN).
            let neg = |k: &str| Value::Num(-to_number(&raw(k)));
            let given = |v: Value, d: f64| if matches!(v, Value::Undefined) { Value::Num(d) } else { v };
            vec![
                ("left", neg("xmag")),
                ("right", given(raw("xmag"), 1.0)),
                ("top", given(raw("ymag"), 1.0)),
                ("bottom", neg("ymag")),
                ("near", given(raw("znear"), 0.1)),
                ("far", given(raw("zfar"), 2000.0)),
            ]
        } else {
            return Err("Cannot set properties of undefined (setting 'name')".into());
        };
        let id = three.make(if kind.is_str("perspective") { "PerspectiveCamera" } else { "OrthographicCamera" });
        let name = self.camera_names.get(&c).cloned().unwrap_or_default();
        let mut ud = Map::new();
        extras(&mut ud, cd);
        if let Some(item) = three.get_mut(id) {
            for (k, v) in props {
                item.set(k, v);
            }
            if !name.is_empty() {
                item.set("name", Value::Str(name));
            }
            if !ud.is_empty() {
                item.set("userData", Value::object(ud));
            }
        }
        self.camera_objects.insert(c, Some(id));
        Ok(Some(id))
    }

    /// `_getNodeRef(cache, i, object)`: the object itself if one node has it, else a clone named
    /// for its use.
    fn node_ref(three: &mut Three, refs: u32, uses: &mut u32, object: u32) -> u32 {
        if refs <= 1 {
            return object;
        }
        let Some(copy) = three.clone_object(object) else { return object };
        let name = three.get(copy).map(|c| to_js_string(c.get("name"))).unwrap_or_default();
        if let Some(item) = three.get_mut(copy) {
            item.set("name", Value::Str(format!("{name}_instance_{uses}")));
        }
        *uses += 1;
        copy
    }

    /// `_loadNodeShallow(i)` once its parts have arrived: the node's object.
    fn node_object(&mut self, three: &mut Three, n: usize) -> Result<u32, String> {
        if let Some(&id) = self.nodes.get(&n) {
            return Ok(id);
        }
        let nd = def(self.doc, "nodes", n)?;
        let (name, mesh, camera) = {
            let s = self.shallow.get(&n).ok_or("a node the walk didn't meet")?;
            (s.name.clone(), s.mesh, s.camera)
        };
        let mut objects = Vec::new();
        if let Some(m) = mesh {
            let object = self.mesh(three, m)?;
            let refs = self.mesh_refs.get(&m).copied().unwrap_or(0);
            let uses = self.mesh_uses.entry(m).or_default();
            let object = Self::node_ref(three, refs, uses, object);
            objects.push(object);
            let weights = list(field(nd, "weights"));
            if !matches!(field(nd, "weights"), Value::Undefined) {
                // The node's weights over each mesh's (`o.morphTargetInfluences[i] = w`).
                for o in subtree(three, object) {
                    let Some(item) = three.get_mut(o) else { continue };
                    if !matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
                        continue;
                    }
                    let mut influences = match item.get("morphTargetInfluences") {
                        Value::Array(xs) => xs.to_vec(),
                        _ if weights.is_empty() => continue,
                        _ => return Err("Cannot set properties of undefined (setting '0')".into()),
                    };
                    for (i, w) in weights.iter().enumerate() {
                        match influences.get_mut(i) {
                            Some(slot) => *slot = w.clone(),
                            None => influences.push(w.clone()),
                        }
                    }
                    item.set("morphTargetInfluences", Value::array(influences));
                }
            }
        }
        if let Some(c) = camera {
            match self.camera(three, c)? {
                Some(object) => {
                    let refs = self.camera_refs.get(&c).copied().unwrap_or(0);
                    let uses = self.camera_uses.entry(c).or_default();
                    objects.push(Self::node_ref(three, refs, uses, object));
                }
                // `getDependency('camera')` gave undefined: `.then` of it.
                None => return Err("Cannot read properties of undefined (reading 'then')".into()),
            }
        }
        let node = if self.bones.contains(&n) {
            three.make("Bone")
        } else if objects.len() > 1 {
            three.make("Group")
        } else if objects.len() == 1 {
            objects[0]
        } else {
            three.make("Object3D")
        };
        if objects.first() != Some(&node) {
            for o in &objects {
                three.add(node, *o);
            }
        }
        let mut ud = match three.get(node).map(|i| i.get("userData").clone()) {
            Some(Value::Object(m)) => (*m).clone(),
            _ => Map::new(),
        };
        let named = text(field(nd, "name")).filter(|s| !s.is_empty());
        if let Some(raw) = named {
            ud.insert("name".into(), Value::Str(raw.to_owned()));
        }
        extras(&mut ud, nd);
        unknown_extensions(&self.doc.known, &mut ud, nd);
        if let Some(item) = three.get_mut(node) {
            if named.is_some() {
                item.set("name", Value::Str(name));
            }
            if !ud.is_empty() {
                item.set("userData", Value::object(ud));
            }
            if !matches!(field(nd, "matrix"), Value::Undefined) {
                // `node.applyMatrix4(matrix)`: its own transform, then the node's, decomposed.
                let m = list(field(nd, "matrix"));
                let te: math::M4 = std::array::from_fn(|i| m.get(i).map_or(f64::NAN, to_number));
                let own =
                    math::compose(vec3(item.get("position")), quat(item.get("quaternion")), vec3(item.get("scale")));
                let (p, q, s) = math::decompose(&math::multiply(&te, &own));
                item.set("position", nums(&p));
                item.set("quaternion", nums(&q));
                item.set("scale", nums(&s));
            } else {
                // `fromArray`: the numbers as they are.
                for (k, prop, n) in
                    [("translation", "position", 3), ("rotation", "quaternion", 4), ("scale", "scale", 3)]
                {
                    if let Value::Array(a) = field(nd, k) {
                        item.set(
                            prop,
                            Value::array((0..n).map(|i| a.get(i).cloned().unwrap_or(Value::Undefined)).collect()),
                        );
                    }
                }
            }
        }
        self.nodes.insert(n, node);
        Ok(node)
    }

    /// `loadNode(i)` once its parts have arrived: the node, its children added.
    fn node(&mut self, three: &mut Three, n: usize) -> Result<u32, String> {
        let node = self.node_object(three, n)?;
        if !self.nodes_done.insert(n) {
            return Ok(node);
        }
        let nd = def(self.doc, "nodes", n)?;
        let mut children = Vec::new();
        for c in list(field(nd, "children")) {
            children.push(self.node(three, index(c).ok_or("a node's child isn't one")?)?);
        }
        // Its skin: each skinned mesh in it (its children not added yet) bound to the skeleton,
        // with the identity as its bind matrix (the default already).
        if let Some(s) = index(field(nd, "skin")) {
            let skeleton = self.skeleton(three, s)?;
            for o in subtree(three, node) {
                if let Some(item) = three.get_mut(o)
                    && item.kind == "SkinnedMesh"
                {
                    item.set("skeleton", skeleton.clone());
                }
            }
        }
        for c in children {
            if let Some(p) = three.parent(c) {
                three.remove(p, c);
            }
            three.add(node, c);
        }
        Ok(node)
    }

    /// `loadSkin(i)`: its joints' objects as bones, each with its inverse bind matrix (the
    /// identity without any).
    fn skeleton(&mut self, three: &mut Three, s: usize) -> Result<Value, String> {
        if let Some(v) = self.skeletons.get(&s) {
            return Ok(v.clone());
        }
        let sd = def(self.doc, "skins", s)?;
        let inverses = match index(field(sd, "inverseBindMatrices")) {
            Some(a) => Some(self.accessor(a)?),
            None => None,
        };
        let mut bones = Vec::new();
        let mut boneinv = Vec::new();
        for (i, j) in list(field(sd, "joints")).iter().enumerate() {
            let joint = self.node_object(three, index(j).ok_or("a joint isn't one")?)?;
            bones.push(handle(joint));
            let m: Vec<Value> = match inverses {
                // `mat.fromArray(array, i * 16)`.
                Some(a) => {
                    let t = self.attrs.array(a);
                    (0..16)
                        .map(|k| {
                            let at = i * 16 + k;
                            if at < t.values.len() { Value::Num(t.get(at)) } else { Value::Undefined }
                        })
                        .collect()
                }
                None => math::IDENTITY.iter().map(|x| Value::Num(*x)).collect(),
            };
            boneinv.push(Value::array(m));
        }
        let mut m = Map::new();
        m.insert("bones".into(), Value::array(bones));
        m.insert("boneInverses".into(), Value::array(boneinv));
        let v = Value::object(m);
        self.skeletons.insert(s, v.clone());
        Ok(v)
    }

    /// `loadAnimation(i)`.
    fn animation(&mut self, three: &mut Three, a: usize) -> Result<Clip, String> {
        let ad = def(self.doc, "animations", a)?;
        let name = match text(field(ad, "name")).filter(|s| !s.is_empty()) {
            Some(s) => s.to_owned(),
            None => format!("animation_{a}"),
        };
        let samplers = list(field(ad, "samplers"));
        let mut tracks = Vec::new();
        for ch in list(field(ad, "channels")) {
            let Some(ch) = obj(ch) else { continue };
            let Some(target) = obj(field(ch, "target")) else { continue };
            if matches!(field(target, "node"), Value::Undefined) {
                continue;
            }
            let node = self.node(three, index(field(target, "node")).ok_or("a channel's node isn't one")?)?;
            let sampler = index(field(ch, "sampler")).and_then(|s| samplers.get(s)).and_then(obj).ok_or("a sampler")?;
            let input = self.accessor(index(field(sampler, "input")).ok_or("a sampler's input isn't one")?)?;
            let output = self.accessor(index(field(sampler, "output")).ok_or("a sampler's output isn't one")?)?;
            let property = match text(field(target, "path")) {
                Some("translation") => "position",
                Some("rotation") => "quaternion",
                Some("scale") => "scale",
                Some("weights") => "morphTargetInfluences",
                _ => "undefined",
            };
            // A weights track goes to the node if it has morph targets, and to a group's meshes
            // that do (a mesh of several primitives).
            let targets: Vec<String> = if property == "morphTargetInfluences" {
                let has = |three: &Three, o: u32| {
                    three.get(o).is_some_and(|it| it.props.contains_key("morphTargetInfluences"))
                };
                let mut morphed = Vec::new();
                if has(three, node) {
                    morphed.push(node);
                }
                if three.get(node).is_some_and(|it| it.kind == "Group") {
                    for c in three.get(node).map(|it| it.children.clone()).unwrap_or_default() {
                        if has(three, c) {
                            morphed.push(c);
                        }
                    }
                }
                morphed.into_iter().map(|o| object_name(three, o)).collect()
            } else {
                vec![object_name(three, node)]
            };
            let kind = match property {
                "morphTargetInfluences" => TrackKind::Number,
                "quaternion" => TrackKind::Quaternion,
                "position" | "scale" => TrackKind::Vector,
                _ if self.attrs.attrs[output].item_size == 1 => TrackKind::Number,
                _ => TrackKind::Vector,
            };
            let interpolation = match text(field(sampler, "interpolation")) {
                Some("STEP") => Interpolation::Discrete,
                Some("CUBICSPLINE") => Interpolation::GltfCubic,
                _ => Interpolation::Linear,
            };
            // `_getArrayFromAccessor`: a normalized one scaled into a Float32Array.
            let out = self.attrs.array(output);
            let values: Vec<f32> = if self.attrs.attrs[output].normalized {
                let scale = out.comp.normalized_scale()?;
                out.values.iter().map(|v| (v * scale) as f32).collect()
            } else {
                out.values.iter().map(|v| *v as f32).collect()
            };
            let times: Vec<f32> = self.attrs.array(input).values.iter().map(|v| *v as f32).collect();
            for t in targets {
                let track = format!("{t}.{property}");
                if times.is_empty() {
                    return Err(format!("THREE.KeyframeTrack: no keyframes in track named {track}"));
                }
                tracks.push(Track {
                    name: track,
                    kind,
                    interpolation,
                    times: times.clone(),
                    values: TrackValues::Numbers(values.clone()),
                });
            }
        }
        Ok(Clip::new(name, tracks))
    }

    // ── fromVrm (three-vrm's VRMUtils) ────────────────────────────────────────────────────────────

    /// The geometry made as `id` (its index in `geometries`).
    fn geometry_of(&self, id: u32) -> Option<usize> {
        self.geometry_items.iter().find(|(_, item)| **item == id).map(|(g, _)| *g)
    }

    /// `VRMUtils.removeUnnecessaryVertices`: an indexed mesh whose index leaves vertices out gets
    /// a geometry of the drawn ones only. Not done natively yet: such a model fails to load.
    fn unused_vertices(&self, three: &Three, scene: u32) -> Result<(), String> {
        for o in subtree(three, scene) {
            let Some(item) = three.get(o) else { continue };
            if !matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
                continue;
            }
            let Some(g) = id_of(item.get("geometry")).and_then(|id| self.geometry_of(id)) else { continue };
            let geo = &self.geometries[g];
            let Some(index) = &geo.index else { continue };
            let Some(&(_, position)) = geo.attributes.iter().find(|(n, _)| n == "position") else {
                return Err("Cannot read properties of undefined (reading 'count')".into());
            };
            let count = self.attrs.count(position);
            let mut used = HashSet::new();
            for v in &index.values {
                used.insert(v.to_bits());
            }
            if used.len() as f64 != count {
                return Err("Avatar: a model with vertices it doesn't draw isn't loaded natively yet".into());
            }
        }
        Ok(())
    }

    /// `VRMUtils.combineSkeletons`: the skinned meshes' bones that carry weight gathered into as
    /// few skeletons as their inverse bind matrices allow (equal within 1e-4), each mesh's skin
    /// indices renumbered onto its new skeleton (a copy per skin-index attribute, old skeleton
    /// and new), and each mesh bound to its new skeleton with the identity as its bind matrix.
    fn combine_skeletons(&mut self, three: &mut Three, scene: u32) -> Result<(), String> {
        let meshes: Vec<u32> = subtree(three, scene)
            .into_iter()
            .filter(|&o| three.get(o).is_some_and(|i| i.kind == "SkinnedMesh"))
            .collect();
        // A geometry two skinned meshes share: the second gets a shallow copy (the same attributes).
        let mut geometries: Vec<usize> = Vec::new();
        let mut geometry_of_mesh: HashMap<u32, usize> = HashMap::new();
        for &m in &meshes {
            let id = three.get(m).and_then(|i| id_of(i.get("geometry")));
            let Some(mut g) = id.and_then(|id| self.geometry_of(id)) else {
                return Err("Cannot read properties of undefined (reading 'getAttribute')".into());
            };
            if geometries.contains(&g) {
                let copy = self.geometries[g].clone();
                self.geometries.push(copy);
                let ng = self.geometries.len() - 1;
                let original = id.and_then(|id| three.get(id)).cloned();
                let Some(mut item) = original else { continue };
                item.parent = None;
                item.children.clear();
                let nid = three.insert(item);
                self.geometry_items.insert(ng, nid);
                if let Some(it) = three.get_mut(m) {
                    it.set("geometry", handle(nid));
                }
                g = ng;
            }
            geometries.push(g);
            geometry_of_mesh.insert(m, g);
        }
        let attribute = |geo: &Geometry, name: &str| geo.attributes.iter().find(|(n, _)| n == name).map(|(_, a)| *a);
        // Each (skin index, skin weight) pair's indices that carry weight, in the order met.
        let mut used: HashMap<(usize, usize), Vec<f64>> = HashMap::new();
        for &g in &geometries {
            let geo = &self.geometries[g];
            let (Some(si), Some(sw)) = (attribute(geo, "skinIndex"), attribute(geo, "skinWeight")) else {
                return Err("Cannot read properties of undefined (reading 'count')".into());
            };
            let size = self.attrs.attrs[si].item_size;
            let mut seen: Vec<f64> = Vec::new();
            for i in 0..self.attrs.count(si) as usize {
                for j in 0..size {
                    let index = self.attrs.get(si, i, j);
                    if self.attrs.get(sw, i, j) != 0.0
                        && !seen.iter().any(|x| strict_eq(&Value::Num(*x), &Value::Num(index)))
                    {
                        seen.push(index);
                    }
                }
            }
            used.insert((si, sw), seen);
        }
        // Each mesh's bones that carry weight, with their inverses (`listUsedBones`).
        type Bones = Vec<(Value, Value)>;
        let skeleton_of = |three: &Three, m: u32| -> Result<(Vec<Value>, Vec<Value>), String> {
            let sk = three.get(m).map(|i| i.get("skeleton").clone()).unwrap_or(Value::Undefined);
            let Value::Object(sk) = sk else {
                return Err("Cannot read properties of undefined (reading 'bones')".into());
            };
            Ok((list(field(&sk, "bones")).to_vec(), list(field(&sk, "boneInverses")).to_vec()))
        };
        let at = |xs: &[Value], i: f64| -> Value {
            if i >= 0.0 && i.fract() == 0.0 && (i as usize) < xs.len() {
                xs[i as usize].clone()
            } else {
                Value::Undefined
            }
        };
        let mut per_mesh: Vec<(u32, Bones)> = Vec::new();
        for &m in &meshes {
            let geo = &self.geometries[geometry_of_mesh[&m]];
            let key = (attribute(geo, "skinIndex").unwrap_or(0), attribute(geo, "skinWeight").unwrap_or(0));
            let (bones, inverses) = skeleton_of(three, m)?;
            let mut map: Bones = Vec::new();
            for &i in &used[&key] {
                let (bone, inverse) = (at(&bones, i), at(&inverses, i));
                match map.iter_mut().find(|(b, _)| strict_eq(b, &bone)) {
                    Some(slot) => slot.1 = inverse,
                    None => map.push((bone, inverse)),
                }
            }
            per_mesh.push((m, map));
        }
        let elements = |v: &Value| -> Result<Vec<f64>, String> {
            match v {
                Value::Array(xs) => Ok(xs.iter().map(to_number).collect()),
                _ => Err("Cannot read properties of undefined (reading 'elements')".into()),
            }
        };
        let equal = |a: &Value, b: &Value| -> Result<bool, String> {
            let (a, b) = (elements(a)?, elements(b)?);
            // `Math.abs(a - b) > 1e-4` fails it: a NaN passes.
            Ok(a.len() == b.len()
                && a.iter().zip(&b).all(|(x, y)| (x - y).abs().partial_cmp(&1e-4) != Some(std::cmp::Ordering::Greater)))
        };
        let mut groups: Vec<(Bones, Vec<u32>)> = Vec::new();
        for (m, map) in per_mesh {
            let mut placed = false;
            for (candidate, members) in &mut groups {
                let mut mergeable = true;
                for (bone, inverse) in &map {
                    if let Some((_, c)) = candidate.iter().find(|(b, _)| strict_eq(b, bone))
                        && !c.is_nullish()
                        && !equal(inverse, c)?
                    {
                        mergeable = false;
                        break;
                    }
                }
                if mergeable {
                    placed = true;
                    members.push(m);
                    for (bone, inverse) in &map {
                        match candidate.iter_mut().find(|(b, _)| strict_eq(b, bone)) {
                            Some(slot) => slot.1 = inverse.clone(),
                            None => candidate.push((bone.clone(), inverse.clone())),
                        }
                    }
                    break;
                }
            }
            if !placed {
                groups.push((map, vec![m]));
            }
        }
        // The new skin indices, one per (skin index attribute, new skeleton, old bones).
        let mut bone_keys: Vec<Value> = Vec::new();
        let mut key_of = |b: &Value| -> usize {
            match bone_keys.iter().position(|k| strict_eq(k, b)) {
                Some(i) => i,
                None => {
                    bone_keys.push(b.clone());
                    bone_keys.len() - 1
                }
            }
        };
        let mut attr_keys: Vec<usize> = Vec::new();
        let mut cache: HashMap<String, usize> = HashMap::new();
        let mut touched: Vec<usize> = Vec::new();
        for (skeleton_key, (map, members)) in groups.iter().enumerate() {
            let new_bones: Vec<Value> = map.iter().map(|(b, _)| b.clone()).collect();
            let new_inverses: Vec<Value> = map.iter().map(|(_, i)| i.clone()).collect();
            for &m in members {
                let g = geometry_of_mesh[&m];
                let si = attribute(&self.geometries[g], "skinIndex").unwrap_or(0);
                let si_key = match attr_keys.iter().position(|&a| a == si) {
                    Some(i) => i,
                    None => {
                        attr_keys.push(si);
                        attr_keys.len() - 1
                    }
                };
                let (old_bones, _) = skeleton_of(three, m)?;
                let bones_key: Vec<String> = old_bones.iter().map(|b| key_of(b).to_string()).collect();
                let key = format!("{si_key};{skeleton_key};{}", bones_key.join(","));
                let new_attr = match cache.get(&key) {
                    Some(&a) => a,
                    None => {
                        let a = self.attrs.clone_plain(si);
                        // `boneOldIndexMap.set(bone, boneOldIndexMap.size)`, then each new bone's
                        // old index to its new one.
                        let mut old_index: Vec<(Value, f64)> = Vec::new();
                        for b in &old_bones {
                            let size = old_index.len() as f64;
                            match old_index.iter_mut().find(|(k, _)| strict_eq(k, b)) {
                                Some(slot) => slot.1 = size,
                                None => old_index.push((b.clone(), size)),
                            }
                        }
                        let mut old_to_new: Vec<(Value, f64)> = Vec::new();
                        for (i, b) in new_bones.iter().enumerate() {
                            let old = old_index
                                .iter()
                                .find(|(k, _)| strict_eq(k, b))
                                .map_or(Value::Undefined, |(_, v)| Value::Num(*v));
                            match old_to_new.iter_mut().find(|(k, _)| strict_eq(k, &old)) {
                                Some(slot) => slot.1 = i as f64,
                                None => old_to_new.push((old, i as f64)),
                            }
                        }
                        let size = self.attrs.attrs[a].item_size;
                        for i in 0..self.attrs.count(a) as usize {
                            for j in 0..size {
                                let old = Value::Num(self.attrs.get(a, i, j));
                                let new =
                                    old_to_new.iter().find(|(k, _)| strict_eq(k, &old)).map_or(f64::NAN, |(_, v)| *v);
                                self.attrs.set(a, i, j, new);
                            }
                        }
                        cache.insert(key, a);
                        a
                    }
                };
                if let Some(slot) = self.geometries[g].attributes.iter_mut().find(|(n, _)| n == "skinIndex") {
                    slot.1 = new_attr;
                }
                if !touched.contains(&g) {
                    touched.push(g);
                }
            }
            let mut sk = Map::new();
            sk.insert("bones".into(), Value::array(new_bones.clone()));
            sk.insert("boneInverses".into(), Value::array(new_inverses.clone()));
            let sk = Value::object(sk);
            for &m in members {
                if let Some(it) = three.get_mut(m) {
                    it.set("skeleton", sk.clone());
                    it.set("bindMatrix", Value::array(math::IDENTITY.iter().map(|x| Value::Num(*x)).collect()));
                }
            }
        }
        for g in touched {
            let Some(&id) = self.geometry_items.get(&g) else { continue };
            let Some(mut item) = three.get(id).cloned() else { continue };
            self.describe_geometry(&mut item, g);
            if let Some(it) = three.get_mut(id) {
                *it = item;
            }
        }
        Ok(())
    }
}

/// The fields `Material.prototype.copy` copies, of those the description writes.
const BASE_MATERIAL: [&str; 16] = [
    "name",
    "opacity",
    "alphaTest",
    "transparent",
    "depthTest",
    "depthWrite",
    "colorWrite",
    "vertexColors",
    "toneMapped",
    "visible",
    "dithering",
    "premultipliedAlpha",
    "alphaToCoverage",
    "side",
    "shadowSide",
    "blending",
];

/// `setIndex(array)`: a `Uint16BufferAttribute`, or 32-bit where an index needs it.
fn index_array(values: Vec<f64>) -> Typed {
    let comp = if values.iter().any(|v| *v >= 65535.0) { Comp::U32 } else { Comp::U16 };
    let values = values.into_iter().map(|v| comp.store(v)).collect();
    Typed { comp, values }
}

/// `createPrimitiveKey(primitive)`.
fn primitive_key(p: &Map) -> String {
    let attrs = attributes_key(field(p, "attributes"));
    let mut key = format!("{}:{attrs}:{}", key_part(field(p, "indices")), key_part(field(p, "mode")));
    for t in list(field(p, "targets")) {
        key.push(':');
        key.push_str(&attributes_key(t));
    }
    key
}

/// `createAttributesKey(attributes)`: its keys sorted, each `key:value;`.
fn attributes_key(v: &Value) -> String {
    let mut keys: Vec<(&String, &Value)> = obj(v).into_iter().flatten().collect();
    keys.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    keys.iter().map(|(k, v)| format!("{k}:{};", key_part(v))).collect()
}

/// `assignExtrasToUserData(object, def)`.
fn extras(ud: &mut Map, d: &Map) {
    if let Value::Object(e) = field(d, "extras") {
        for (k, v) in e.iter() {
            ud.insert(k.clone(), v.clone());
        }
    }
}

/// `addUnknownExtensionsToUserData`: an extension three doesn't know, kept in `gltfExtensions`.
fn unknown_extensions(known: &HashSet<String>, ud: &mut Map, d: &Map) {
    let Value::Object(exts) = field(d, "extensions") else { return };
    for (k, v) in exts.iter() {
        if known.contains(k) {
            continue;
        }
        let mut g = match ud.get("gltfExtensions") {
            Some(Value::Object(m)) => (**m).clone(),
            _ => Map::new(),
        };
        g.insert(k.clone(), v.clone());
        ud.insert("gltfExtensions".into(), Value::object(g));
    }
}

/// [`unknown_extensions`] into an item's own `userData`.
fn add_unknown(three: &mut Three, known: &HashSet<String>, id: u32, d: &Map) {
    let Some(item) = three.get_mut(id) else { return };
    let mut ud = match item.get("userData") {
        Value::Object(m) => (**m).clone(),
        _ => Map::new(),
    };
    unknown_extensions(known, &mut ud, d);
    if !ud.is_empty() {
        item.set("userData", Value::object(ud));
    }
}

/// `object.name || object.uuid`: three's uuid is random, so an unnamed object is given one of its
/// own natively, kept where a binding finds it.
fn object_name(three: &mut Three, id: u32) -> String {
    let Some(item) = three.get_mut(id) else { return String::new() };
    if item.get("name").truthy() {
        return to_js_string(item.get("name"));
    }
    if let Value::Str(u) = item.get("uuid") {
        return u.clone();
    }
    let uuid = format!("{id:08x}-0000-4000-8000-000000000000");
    item.set("uuid", Value::Str(uuid.clone()));
    uuid
}

fn vec3(v: &Value) -> math::V3 {
    let xs = list(v);
    std::array::from_fn(|i| xs.get(i).map_or(f64::NAN, to_number))
}

fn quat(v: &Value) -> math::Quat {
    let xs = list(v);
    std::array::from_fn(|i| xs.get(i).map_or(f64::NAN, to_number))
}

fn nums(xs: &[f64]) -> Value {
    Value::array(xs.iter().map(|x| Value::Num(*x)).collect())
}

/// What a read file asks for: its buffers to fetch (number, `uri`) and its pictures.
pub type Plan = (Vec<(usize, Value)>, Vec<PictureAsk>);

/// The buffers a file needs that aren't in it (each one's number and `uri`, in the order the
/// parser asks for them; the GLB's own is buffer 0 with no `uri`), and its pictures, in the
/// order `loadImageSource` asks for them.
///
/// # Errors
/// What three throws as it walks the file, or a part the native loader can't load yet.
pub fn plan(doc: &Doc) -> Result<Plan, String> {
    let (none, no_pictures) = (HashMap::new(), HashMap::new());
    let mut p = Parser::new(doc, &none, &no_pictures);
    p.walk()?;
    let mut out = Vec::new();
    for &b in &p.buffer_asks {
        let uri = field(def(doc, "buffers", b)?, "uri").clone();
        if !(matches!(uri, Value::Undefined) && b == 0) {
            out.push((b, uri));
        }
    }
    Ok((out, p.pictures_asked))
}

/// `loadBufferView(v)` of the buffers here (a GLB's own as buffer 0): a picture's bytes.
///
/// # Errors
/// What three throws slicing it.
pub fn view_bytes(doc: &Doc, buffers: &HashMap<usize, Vec<u8>>, view: usize) -> Result<Vec<u8>, String> {
    let mut all = buffers.clone();
    if let Some(b) = &doc.body {
        all.entry(0).or_insert_with(|| b.clone());
    }
    let none = HashMap::new();
    Parser::new(doc, &all, &none).buffer_view(view)
}

/// The loaded model, as `loadGLTF` hands it on: the file's scene (`scenes[json.scene || 0]`)
/// with the file's clips (`gltf.scene.animations = gltf.animations`), every mesh casting and
/// taking shadows (`withShadows`). What the parser made that the scene doesn't hold (other
/// scenes, a shared mesh's original) is let go of.
///
/// # Errors
/// What three throws as the parts arrive.
pub fn build(
    three: &mut Three,
    doc: &Doc,
    buffers: &HashMap<usize, Vec<u8>>,
    pictures: &HashMap<usize, Option<Picture>>,
) -> Result<u32, String> {
    let first = three.last_id() + 1;
    let built = build_parts(three, doc, buffers, pictures, false).map(|(scene, _)| scene);
    prune(three, first, &built);
    built
}

/// What `loadAvatar` gets of a VRM before three-vrm's plugins and `fromVrm` work on it: the scene
/// as GLTFLoader hands it (LATCH's `withShadows` not run), each glTF node's object
/// (`parser.getDependency('node', i)`, `None` for one the scenes don't hold), and the skinned
/// meshes put on one skeleton (`VRMUtils.combineSkeletons`). `removeUnnecessaryVertices` has
/// nothing to do on a model whose every vertex is drawn: one with others fails here.
pub struct Plain {
    pub scene: u32,
    pub nodes: Vec<Option<u32>>,
}

/// [`build`] for a VRM: see [`Plain`].
///
/// # Errors
/// What three throws as the parts arrive, or a part the native loader can't load yet.
pub fn build_vrm(
    three: &mut Three,
    doc: &Doc,
    buffers: &HashMap<usize, Vec<u8>>,
    pictures: &HashMap<usize, Option<Picture>>,
) -> Result<Plain, String> {
    let first = three.last_id() + 1;
    let built = build_parts(three, doc, buffers, pictures, true);
    prune(three, first, &built.as_ref().map(|b| b.0).map_err(Clone::clone));
    built.map(|(scene, nodes)| Plain { scene, nodes })
}

/// What a build made that its scene doesn't hold let go of (all of it when it failed).
fn prune(three: &mut Three, first: u32, built: &Result<u32, String>) {
    let last = three.last_id();
    let keep = match built {
        Ok(scene) => reachable(three, *scene),
        Err(_) => HashSet::new(),
    };
    for id in first..=last {
        if !keep.contains(&id) {
            let lost = three.get(id).map(|i| list(i.get("animations")).to_vec()).unwrap_or_default();
            three.free(id);
            three.free_clips(&lost);
        }
    }
}

/// Everything a model's root holds: its objects, their geometries and materials.
fn reachable(three: &Three, root: u32) -> HashSet<u32> {
    let mut out = HashSet::new();
    let mut stack = vec![root];
    while let Some(id) = stack.pop() {
        let Some(item) = three.get(id) else { continue };
        if !out.insert(id) {
            continue;
        }
        for k in ["geometry", "material"] {
            let parts: Vec<u32> = match item.get(k) {
                Value::Array(ms) => ms.iter().filter_map(id_of).collect(),
                v => id_of(v).into_iter().collect(),
            };
            for part in parts {
                out.insert(part);
                // A material's textures.
                if let Some(m) = three.get(part) {
                    out.extend(MATERIAL_MAPS.iter().filter_map(|k| id_of(m.get(k))));
                }
            }
        }
        stack.extend(item.children.iter().copied());
    }
    out
}

fn build_parts(
    three: &mut Three,
    doc: &Doc,
    buffers: &HashMap<usize, Vec<u8>>,
    pictures: &HashMap<usize, Option<Picture>>,
    vrm: bool,
) -> Result<(u32, Vec<Option<u32>>), String> {
    let mut all = buffers.clone();
    if let Some(b) = &doc.body {
        all.entry(0).or_insert_with(|| b.clone());
    }
    let mut p = Parser::new(doc, &all, pictures);
    p.walk()?;
    p.textures(three);
    // The meshes, as their parts arrive (in the order the walk asked for them); then each node.
    for m in p.mesh_order.clone() {
        p.mesh(three, m)?;
    }
    for n in p.shallow_order.clone() {
        p.node_object(three, n)?;
    }
    let mut scenes = Vec::new();
    for s in 0..json_list(doc, "scenes").len() {
        let sd = def(doc, "scenes", s)?;
        let scene = three.make("Group");
        let mut ud = Map::new();
        extras(&mut ud, sd);
        unknown_extensions(&doc.known, &mut ud, sd);
        if let Some(item) = three.get_mut(scene) {
            if let Some(name) = p.scene_names.get(&s) {
                item.set("name", Value::Str(name.clone()));
            }
            if !ud.is_empty() {
                item.set("userData", Value::object(ud));
            }
        }
        for n in list(field(sd, "nodes")) {
            let node = p.node(three, index(n).ok_or("a scene's node isn't one")?)?;
            // One already placed (in another scene, or a child) goes in as a copy.
            let node = if three.parent(node).is_some() { three.clone_object(node).unwrap_or(node) } else { node };
            three.add(scene, node);
        }
        scenes.push(scene);
    }
    let mut clips = Vec::new();
    for a in 0..json_list(doc, "animations").len() {
        let clip = p.animation(three, a)?;
        clips.push(three.add_clip(clip));
    }
    let which = field(&doc.json, "scene");
    let at = if which.truthy() { index(which) } else { Some(0) };
    let Some(&scene) = at.and_then(|i| scenes.get(i)) else {
        three.free_clips(&clips);
        return Err("Cannot set properties of undefined (setting 'animations')".into());
    };
    if let Some(item) = three.get_mut(scene) {
        item.set("animations", Value::array(clips));
    }
    if vrm {
        p.unused_vertices(three, scene)?;
        p.combine_skeletons(three, scene)?;
        let nodes = (0..json_list(doc, "nodes").len()).map(|n| p.nodes.get(&n).copied()).collect();
        return Ok((scene, nodes));
    }
    // `withShadows`: every `Mesh` (a skinned one too).
    let mut stack = vec![scene];
    while let Some(id) = stack.pop() {
        let Some(item) = three.get_mut(id) else { continue };
        if matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
            item.set("castShadow", Value::Bool(true));
            item.set("receiveShadow", Value::Bool(true));
        }
        stack.extend(item.children.iter().copied());
    }
    Ok((scene, Vec::new()))
}

/// `object.traverse`'s order: the object, then each child's subtree.
fn subtree(three: &Three, root: u32) -> Vec<u32> {
    let mut out = Vec::new();
    let mut stack = vec![root];
    while let Some(o) = stack.pop() {
        out.push(o);
        if let Some(it) = three.get(o) {
            stack.extend(it.children.iter().rev());
        }
    }
    out
}
