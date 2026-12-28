//! An item as tests/helpers/threeDescribe.ts writes a three.js object (`describeThree`), key for key
//! and in its order, and the other way: an item made from a description, as a replay feeds a
//! recorded input. Items are numbered per case on first sight ([`Ids`]); an item already written
//! in the same value is `{ id }` alone.

use super::animation::{
    Clip, INTERPOLATE_DISCRETE, INTERPOLATE_LINEAR, INTERPOLATE_SMOOTH, Interpolation, NORMAL_BLEND, Track, TrackKind,
    TrackValues,
};
use super::{Item, Three, handle, id_of};
use latch_value::{Map, Value};
use std::collections::{HashMap, HashSet};

const LIGHT_NUMBERS: [&str; 7] = ["intensity", "distance", "decay", "angle", "penumbra", "width", "height"];
const CAMERA_NUMBERS: [&str; 12] =
    ["fov", "aspect", "near", "far", "zoom", "focus", "filmGauge", "filmOffset", "left", "right", "top", "bottom"];
const SCENE_NUMBERS: [&str; 3] = ["backgroundBlurriness", "backgroundIntensity", "environmentIntensity"];
const MATERIAL_NUMBERS: [&str; 34] = [
    "opacity",
    "alphaTest",
    "roughness",
    "metalness",
    "emissiveIntensity",
    "envMapIntensity",
    "clearcoat",
    "clearcoatRoughness",
    "transmission",
    "thickness",
    "ior",
    "iridescence",
    "sheen",
    "sheenRoughness",
    "specularIntensity",
    "shininess",
    "reflectivity",
    "refractionRatio",
    "size",
    "linewidth",
    "rotation",
    "aoMapIntensity",
    "normalScale",
    "bumpScale",
    "displacementScale",
    "displacementBias",
    "lightMapIntensity",
    "iridescenceIOR",
    "anisotropy",
    "anisotropyRotation",
    "dispersion",
    "diffuseRoughness",
    "attenuationDistance",
    "clearcoatNormalScale",
];
const MATERIAL_FLAGS: [&str; 14] = [
    "transparent",
    "wireframe",
    "flatShading",
    "depthTest",
    "depthWrite",
    "colorWrite",
    "vertexColors",
    "sizeAttenuation",
    "toneMapped",
    "fog",
    "visible",
    "dithering",
    "premultipliedAlpha",
    "alphaToCoverage",
];
const MATERIAL_ENUMS: [&str; 4] = ["side", "shadowSide", "blending", "combine"];
const MATERIAL_COLORS: [&str; 6] = ["color", "emissive", "specular", "specularColor", "sheenColor", "attenuationColor"];
const TEXTURE_NUMBERS: [&str; 9] =
    ["wrapS", "wrapT", "magFilter", "minFilter", "format", "type", "anisotropy", "rotation", "mapping"];
const TEXTURE_FLAGS: [&str; 3] = ["flipY", "generateMipmaps", "premultiplyAlpha"];
/// A material's texture slots (three's names), as a description writes them.
pub const MATERIAL_MAPS: [&str; 26] = [
    "map",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "emissiveMap",
    "alphaMap",
    "aoMap",
    "envMap",
    "bumpMap",
    "displacementMap",
    "lightMap",
    "specularMap",
    "gradientMap",
    "clearcoatMap",
    "clearcoatNormalMap",
    "clearcoatRoughnessMap",
    "sheenColorMap",
    "sheenRoughnessMap",
    "transmissionMap",
    "thicknessMap",
    "specularIntensityMap",
    "specularColorMap",
    "iridescenceMap",
    "iridescenceThicknessMap",
    "anisotropyMap",
    "diffuseRoughnessMap",
];

/// `numbers(a)` for a typed array of whole numbers: written out up to 48, else its length and an
/// FNV-1a hash of its `bytes`.
pub fn whole_numbers(a: impl ExactSizeIterator<Item = f64>, bytes: &[u8]) -> Value {
    let length = a.len();
    if length <= 48 {
        return Value::array(a.map(Value::Num).collect());
    }
    let hash = bytes.iter().fold(0x811c_9dc5_u32, |h, b| (h ^ u32::from(*b)).wrapping_mul(0x0100_0193));
    Value::object(Map::from_iter([
        ("length".to_owned(), Value::Num(length as f64)),
        ("hash".to_owned(), Value::Str(format!("{hash:08x}"))),
    ]))
}

/// The names above, for a reader that describes three.js's own objects as this does
/// (latch-code's `model_files.entry.js`).
pub fn fields() -> Value {
    let names = |xs: &[&str]| Value::array(xs.iter().map(|x| Value::Str((*x).into())).collect());
    Value::object(Map::from_iter([
        ("materialNumbers".to_owned(), names(&MATERIAL_NUMBERS)),
        ("materialFlags".to_owned(), names(&MATERIAL_FLAGS)),
        ("materialEnums".to_owned(), names(&MATERIAL_ENUMS)),
        ("materialColors".to_owned(), names(&MATERIAL_COLORS)),
        ("materialMaps".to_owned(), names(&MATERIAL_MAPS)),
        ("textureNumbers".to_owned(), names(&TEXTURE_NUMBERS)),
        ("textureFlags".to_owned(), names(&TEXTURE_FLAGS)),
        ("lightNumbers".to_owned(), names(&LIGHT_NUMBERS)),
        ("cameraNumbers".to_owned(), names(&CAMERA_NUMBERS)),
    ]))
}

/// What three-vrm's `MToonMaterial` has beside three's own fields, in the order written.
const MTOON_NUMBERS: [&str; 16] = [
    "shadingShiftFactor",
    "shadingShiftTextureScale",
    "shadingToonyFactor",
    "giEqualizationFactor",
    "rimLightingMixFactor",
    "parametricRimFresnelPowerFactor",
    "parametricRimLiftFactor",
    "outlineWidthFactor",
    "outlineLightingMixFactor",
    "uvAnimationScrollXSpeedFactor",
    "uvAnimationScrollYSpeedFactor",
    "uvAnimationRotationSpeedFactor",
    "uvAnimationScrollXOffset",
    "uvAnimationScrollYOffset",
    "uvAnimationRotationPhase",
    "isOutline",
];
const MTOON_COLORS: [&str; 4] = ["shadeColorFactor", "matcapFactor", "parametricRimColorFactor", "outlineColorFactor"];
/// An `MToonMaterial`'s texture slots beside [`MATERIAL_MAPS`]'s.
pub const MTOON_MAPS: [&str; 6] = [
    "shadeMultiplyTexture",
    "shadingShiftTexture",
    "matcapTexture",
    "rimMultiplyTexture",
    "outlineWidthMultiplyTexture",
    "uvAnimationMaskTexture",
];

/// Items numbered in a case, both ways: a native item's number, and (in a replay) the item a
/// recorded number names.
#[derive(Debug, Default)]
pub struct Ids {
    by_item: HashMap<u32, u32>,
    by_id: HashMap<u32, u32>,
    next: u32,
}

impl Ids {
    /// `item`'s number, numbering it now if it has none.
    pub fn id(&mut self, item: u32) -> u32 {
        if let Some(id) = self.by_item.get(&item) {
            return *id;
        }
        self.next += 1;
        self.by_item.insert(item, self.next);
        self.by_id.insert(self.next, item);
        self.next
    }

    /// The item recorded as `id`.
    pub fn item(&self, id: u32) -> Option<u32> {
        self.by_id.get(&id).copied()
    }
}

/// A field the description writes as it is, not through `enc` (`visible`, `renderOrder`): as
/// `JSON.stringify` leaves it. `None` for `undefined`, which drops the key.
fn raw(v: &Value) -> Option<Value> {
    Some(match v {
        Value::Undefined => return None,
        Value::Num(n) if !n.is_finite() => Value::Null,
        Value::Num(n) if *n == 0.0 => Value::Num(0.0),
        Value::Array(xs) => Value::array(xs.iter().map(|x| raw(x).unwrap_or(Value::Null)).collect()),
        Value::Object(m) => Value::object(m.iter().filter_map(|(k, x)| Some((k.clone(), raw(x)?))).collect()),
        v => v.clone(),
    })
}

/// `pick`: a number, a flag or a `Vector2` (an array here); three's other values aren't written.
/// What `pick` writes: a number or a flag, or a `Vector2` (`normalScale` and the clear coat's;
/// an array written over a number isn't one).
fn pickable(k: &str, v: &Value) -> bool {
    match v {
        Value::Num(_) | Value::Bool(_) => true,
        Value::Array(_) => matches!(k, "normalScale" | "clearcoatNormalScale"),
        _ => false,
    }
}

impl Three {
    /// `describeThree(item)`, numbering what it meets in `ids`; `written` is what this value has
    /// already written in full.
    pub fn describe(&self, item: u32, ids: &mut Ids, written: &mut HashSet<u32>) -> Value {
        let id = ids.id(item);
        let mut out = Map::new();
        out.insert("id".into(), Value::Num(f64::from(id)));
        if !written.insert(item) {
            return Value::object(out);
        }
        let Some(it) = self.get(item) else {
            out.insert("kind".into(), Value::Str("disposed".into()));
            return Value::object(out);
        };
        out.insert("kind".into(), Value::Str(it.type_name().into()));
        let d = |v: &Value, ids: &mut Ids, written: &mut HashSet<u32>| match id_of(v) {
            Some(i) => self.describe(i, ids, written),
            // A colour (`{ kind: 'Color', rgb }`) has no number.
            None => v.clone(),
        };
        let put = |out: &mut Map, k: &str, v: &Value| {
            out.insert(k.into(), v.clone());
        };
        let pick = |out: &mut Map, names: &[&str]| {
            for k in names {
                let v = it.get(k);
                if pickable(k, v) {
                    out.insert((*k).into(), v.clone());
                }
            }
        };

        if it.is_texture() {
            // A data texture's size, and its data once it has some.
            for k in ["size", "data"] {
                if let Some(v) = it.props.get(k)
                    && !v.is_nullish()
                {
                    put(&mut out, k, v);
                }
            }
            let image = it.get("image");
            if image.truthy() {
                put(&mut out, "image", image);
            }
            pick(&mut out, &TEXTURE_NUMBERS);
            pick(&mut out, &TEXTURE_FLAGS);
            for k in ["colorSpace", "repeat", "offset", "version"] {
                put(&mut out, k, it.get(k));
            }
            // A glTF's: a name, the UV set, extras, a turned transform's own matrix (when set).
            if let Value::Str(s) = it.get("name")
                && !s.is_empty()
            {
                put(&mut out, "name", it.get("name"));
            }
            if it.get("channel").truthy() {
                put(&mut out, "channel", it.get("channel"));
            }
            if matches!(it.get("userData"), Value::Object(m) if !m.is_empty()) {
                put(&mut out, "userData", it.get("userData"));
            }
            if let Some(m) = it.props.get("matrix") {
                put(&mut out, "matrix", m);
            }
            return Value::object(out);
        }

        if it.is_geometry() {
            for k in [
                "parameters",
                "applied",
                "attributes",
                "index",
                "drawRange",
                "instanceCount",
                "groups",
                "morphAttributes",
                "morphTargetsRelative",
            ] {
                if let Some(v) = it.props.get(k) {
                    put(&mut out, k, v);
                }
            }
            return Value::object(out);
        }

        if it.is_material() {
            // A glTF's names its materials (written only when set).
            if it.get("name").truthy()
                && let Some(v) = raw(it.get("name"))
            {
                put(&mut out, "name", &v);
            }
            pick(&mut out, &MATERIAL_NUMBERS);
            pick(&mut out, &MATERIAL_FLAGS);
            pick(&mut out, &MATERIAL_ENUMS);
            for k in MATERIAL_COLORS {
                if let v @ Value::Array(_) = it.get(k) {
                    put(&mut out, k, v);
                }
            }
            for k in MATERIAL_MAPS {
                let v = it.get(k);
                if v.truthy() {
                    let m = d(v, ids, written);
                    out.insert(k.into(), m);
                }
            }
            // (written only when it isn't what a physical material starts with)
            if let v @ Value::Array(range) = it.get("iridescenceThicknessRange")
                && **range != [Value::Num(100.0), Value::Num(400.0)]
            {
                put(&mut out, "iridescenceThicknessRange", v);
            }
            if it.kind == "MToonMaterial" {
                pick(&mut out, &MTOON_NUMBERS);
                for k in ["outlineWidthMode"].iter().chain(&MTOON_COLORS) {
                    put(&mut out, k, it.get(k));
                }
                for k in MTOON_MAPS {
                    let v = it.get(k);
                    if v.truthy() {
                        let m = d(v, ids, written);
                        out.insert(k.into(), m);
                    }
                }
            }
            // A shader's uniforms (a `ShaderMaterial`'s), a texture among them described.
            if let Value::Object(u) = it.get("uniforms") {
                let mut m = Map::new();
                for (k, v) in u.iter() {
                    let x = d(v, ids, written);
                    m.insert(k.clone(), x);
                }
                out.insert("uniforms".into(), Value::object(m));
            }
            return Value::object(out);
        }

        // An Object3D.
        if it.get("name").truthy()
            && let Some(v) = raw(it.get("name"))
        {
            put(&mut out, "name", &v);
        }
        for k in ["position", "quaternion", "scale"] {
            put(&mut out, k, it.get(k));
        }
        for k in ["visible", "castShadow", "receiveShadow"] {
            if let Some(v) = raw(it.get(k)) {
                put(&mut out, k, &v);
            }
        }
        if it.get("renderOrder").truthy()
            && let Some(v) = raw(it.get("renderOrder"))
        {
            put(&mut out, "renderOrder", &v);
        }
        if let Value::Object(u) = it.get("userData")
            && !u.is_empty()
        {
            put(&mut out, "userData", it.get("userData"));
        }
        if let Value::Array(hs) = it.get("animations")
            && !hs.is_empty()
        {
            let clips = hs.iter().map(|h| self.clip(h).map_or(Value::Null, |c| describe_clip(&c))).collect();
            out.insert("animations".into(), Value::array(clips));
        }
        for k in ["geometry", "material"] {
            let v = it.get(k);
            if v.truthy() {
                let m = match v {
                    Value::Array(ms) => Value::array(ms.iter().map(|m| d(m, ids, written)).collect()),
                    v => d(v, ids, written),
                };
                out.insert(k.into(), m);
            }
        }
        // An `InstancedMesh`'s copies, kept as the `Float32Array`s three keeps.
        for k in ["count", "instanceMatrix", "instanceColor"] {
            match it.props.get(k) {
                Some(Value::F32(a)) => put(&mut out, k, &super::f32_numbers(a)),
                Some(v) => put(&mut out, k, v),
                None => {}
            }
        }
        // Morph targets' weights and names; a skinned mesh's bind.
        for k in ["morphTargetInfluences", "morphTargetDictionary", "bindMode", "bindMatrix"] {
            if let Some(v) = it.props.get(k) {
                put(&mut out, k, v);
            }
        }
        if it.is_light() {
            pick(&mut out, &LIGHT_NUMBERS);
            for k in ["color", "groundColor", "target", "shadow"] {
                if let Some(v) = it.props.get(k) {
                    put(&mut out, k, v);
                }
            }
        }
        // A Gaussian splat (Spark's SplatMesh): how many, and how it's faded and tinted.
        if let Some(v) = it.props.get("splats") {
            put(&mut out, "splats", v);
        }
        if it.is_camera() {
            pick(&mut out, &CAMERA_NUMBERS);
        }
        if it.kind == "Scene" {
            for k in ["background", "environment", "fog"] {
                let v = it.get(k);
                if v.truthy() {
                    let m = d(v, ids, written);
                    out.insert(k.into(), m);
                }
            }
            pick(&mut out, &SCENE_NUMBERS);
        }
        if !it.children.is_empty() {
            let children = it.children.iter().map(|c| self.describe(*c, ids, written)).collect();
            out.insert("children".into(), Value::array(children));
        }
        // After the children, where its bones are usually written already: the skeleton it's
        // bound to (or a USD stage's root has), `{ bones: [handles], boneInverses }`.
        if let Value::Object(sk) = it.get("skeleton") {
            let mut m = Map::new();
            let bones = match sk.get("bones") {
                Some(Value::Array(bs)) => bs.iter().map(|b| d(b, ids, written)).collect(),
                _ => Vec::new(),
            };
            m.insert("bones".into(), Value::array(bones));
            m.insert("boneInverses".into(), sk.get("boneInverses").cloned().unwrap_or(Value::array(Vec::new())));
            out.insert("skeleton".into(), Value::object(m));
        }
        Value::object(out)
    }

    /// Every three.js handle in `v` (an output, an input, a log's value) as the recorder writes it,
    /// `{ $three: … }`, each with its own `written`.
    pub fn describe_value(&self, v: &Value, ids: &mut Ids) -> Value {
        match v {
            Value::Opaque(_) if id_of(v).is_some_and(|i| self.get(i).is_some()) => {
                let mut m = Map::new();
                m.insert("$three".into(), self.describe(id_of(v).unwrap_or_default(), ids, &mut HashSet::new()));
                Value::object(m)
            }
            Value::Array(xs) => Value::array(xs.iter().map(|x| self.describe_value(x, ids)).collect()),
            Value::Object(m) => {
                Value::object(m.iter().map(|(k, x)| (k.clone(), self.describe_value(x, ids))).collect())
            }
            v => v.clone(),
        }
    }

    /// The item a recorded description names: made from it the first time its number is seen in
    /// the case, set to it again after (three's object is the same one, as the node it went to
    /// left it, or as the case changed it since).
    ///
    /// # Errors
    /// A description that isn't one.
    pub fn load(&mut self, d: &Value, ids: &mut Ids) -> Result<u32, String> {
        let Value::Object(m) = d else { return Err(format!("a three.js description: {d:?}")) };
        let id = match m.get("id") {
            Some(Value::Num(n)) if n.fract() == 0.0 && *n >= 1.0 => *n as u32,
            other => return Err(format!("a three.js description's id: {other:?}")),
        };
        let Some(Value::Str(kind)) = m.get("kind") else {
            // `{ id }`: written in full earlier in this value.
            return ids.item(id).ok_or_else(|| format!("three.js #{id} named before it was written"));
        };
        // three's `InstancedMesh` keeps `Mesh` as its `type` (`Item::type_name`): its instances tell it.
        // (Spark's SplatMesh is an `Object3D` to three: its splats tell it.)
        let kind = if kind == "Mesh" && m.contains_key("instanceMatrix") {
            "InstancedMesh"
        } else if kind == "Object3D" && m.contains_key("splats") {
            "SplatMesh"
        } else {
            kind.as_str()
        };
        let item = match ids.item(id) {
            Some(item) => item,
            None => {
                let item =
                    self.insert(Item { kind: kind.to_owned(), props: Map::new(), parent: None, children: Vec::new() });
                if ids.id(item) != id {
                    return Err(format!("three.js #{id} is numbered out of order"));
                }
                item
            }
        };
        let mut props = Map::new();
        let mut children = Vec::new();
        for (k, v) in m.iter() {
            match k.as_str() {
                "id" | "kind" => {}
                "children" => {
                    let Value::Array(cs) = v else { return Err(format!("children: {v:?}")) };
                    for c in cs.iter() {
                        children.push(self.load(c, ids)?);
                    }
                }
                "animations" => {
                    let v = self.load_clips(item, v)?;
                    props.insert(k.clone(), v);
                }
                // Plain data as the recorder encodes it (`encodeValue`), never described items: a
                // glTF model's extras land here, and may hold an `id` of their own.
                "userData" => {
                    props.insert(k.clone(), v.clone());
                }
                _ => {
                    let v = self.load_ref(v, ids)?;
                    props.insert(k.clone(), v);
                }
            }
        }
        let old = self.get(item).map(|i| i.children.clone()).unwrap_or_default();
        for c in old {
            self.remove(item, c);
        }
        for c in children {
            self.add(item, c);
        }
        if let Some(it) = self.get_mut(item) {
            it.kind = kind.to_owned();
            // three's Euler, which no description holds: the same object's, good while the
            // quaternion is the one it was set for (`Item::rotation`).
            for k in [super::EULER, super::EULER_FOR] {
                if let Some(v) = it.props.get(k) {
                    props.insert(k.into(), v.clone());
                }
            }
            it.props = props;
        }
        Ok(item)
    }

    /// An object's recorded clips, as handles: the ones it holds already where they're described
    /// the same (three's clips are the same objects frame to frame, which Clip Player goes by).
    fn load_clips(&mut self, item: u32, v: &Value) -> Result<Value, String> {
        let old = self.get(item).map(|it| it.get("animations").clone());
        if let Some(Value::Array(hs)) = &old {
            let same =
                Value::array(hs.iter().map(|h| self.clip(h).map_or(Value::Null, |c| describe_clip(&c))).collect());
            if &same == v {
                return Ok(Value::Array(hs.clone()));
            }
        }
        let Value::Array(cs) = v else { return Err(format!("animations: {v:?}")) };
        let mut handles = Vec::new();
        for c in cs.iter() {
            let clip = load_clip(c)?;
            handles.push(self.add_clip(clip));
        }
        Ok(Value::array(handles))
    }

    /// A prop's value: another item where the description holds one (a mesh's geometry, a
    /// material's map), as its handle.
    fn load_ref(&mut self, v: &Value, ids: &mut Ids) -> Result<Value, String> {
        match v {
            Value::Object(m) if m.contains_key("id") => Ok(handle(self.load(v, ids)?)),
            // (a ShaderMaterial's `uniforms`: items inside a plain object)
            Value::Object(m) if m.values().any(holds_item) => {
                let mut out = Map::new();
                for (k, x) in m.iter() {
                    out.insert(k.clone(), self.load_ref(x, ids)?);
                }
                Ok(Value::object(out))
            }
            Value::Array(xs) if xs.iter().any(|x| matches!(x, Value::Object(m) if m.contains_key("id"))) => {
                let mut out = Vec::new();
                for x in xs.iter() {
                    out.push(self.load_ref(x, ids)?);
                }
                Ok(Value::array(out))
            }
            v => Ok(v.clone()),
        }
    }

    /// Every `{ $three: … }` in a recorded value loaded, and replaced by its handle.
    ///
    /// # Errors
    /// A description that isn't one.
    pub fn load_value(&mut self, v: &Value, ids: &mut Ids) -> Result<Value, String> {
        Ok(match v {
            Value::Object(m) if m.len() == 1 && m.contains_key("$three") => handle(self.load(&m["$three"], ids)?),
            Value::Array(xs) => {
                let mut out = Vec::new();
                for x in xs.iter() {
                    out.push(self.load_value(x, ids)?);
                }
                Value::array(out)
            }
            Value::Object(m) => {
                let mut out = Map::new();
                for (k, x) in m.iter() {
                    out.insert(k.clone(), self.load_value(x, ids)?);
                }
                Value::object(out)
            }
            v => v.clone(),
        })
    }
}

/// A clip as tests/helpers/threeDescribe.ts writes one (`describeClip`).
pub fn describe_clip(c: &Clip) -> Value {
    let mut out = Map::new();
    out.insert("name".into(), Value::Str(c.name.clone()));
    out.insert("duration".into(), Value::Num(c.duration));
    out.insert("blendMode".into(), Value::Num(c.blend_mode));
    let tracks = c
        .tracks
        .iter()
        .map(|t| {
            let mut m = Map::new();
            m.insert("name".into(), Value::Str(t.name.clone()));
            m.insert("type".into(), Value::Str(t.kind.name().into()));
            m.insert("interpolation".into(), t.interpolation.constant().map_or(Value::Null, Value::Num));
            m.insert("times".into(), super::f32_numbers(&t.times));
            let values = match &t.values {
                TrackValues::Numbers(v) => super::f32_numbers(v),
                TrackValues::Other(v) => Value::array(v.clone()),
            };
            m.insert("values".into(), values);
            Value::object(m)
        })
        .collect();
    out.insert("tracks".into(), Value::array(tracks));
    Value::object(out)
}

/// A clip from its description. A track recorded hashed (over 48 numbers) can't be played.
fn load_clip(d: &Value) -> Result<Clip, String> {
    let Value::Object(m) = d else { return Err(format!("a clip: {d:?}")) };
    let field = |k: &str| m.get(k).cloned().unwrap_or(Value::Undefined);
    let floats = |v: &Value, what: &str| -> Result<Vec<f32>, String> {
        match v {
            Value::Array(xs) => Ok(xs.iter().map(|x| x.as_num().unwrap_or(f64::NAN) as f32).collect()),
            Value::F32(xs) => Ok(xs.to_vec()),
            _ => Err(format!("a clip track's {what}, recorded hashed: {v:?}")),
        }
    };
    let Value::Array(ts) = field("tracks") else { return Err(format!("a clip's tracks: {d:?}")) };
    let mut tracks = Vec::new();
    for t in ts.iter() {
        let Value::Object(tm) = t else { return Err(format!("a clip track: {t:?}")) };
        let get = |k: &str| tm.get(k).cloned().unwrap_or(Value::Undefined);
        let kind = match get("type") {
            Value::Str(s) => TrackKind::from_name(&s).ok_or_else(|| format!("a track type: {s}"))?,
            v => return Err(format!("a track type: {v:?}")),
        };
        let interpolation = match get("interpolation").as_num() {
            None => Interpolation::GltfCubic,
            Some(n) if n == INTERPOLATE_DISCRETE => Interpolation::Discrete,
            Some(n) if n == INTERPOLATE_LINEAR => Interpolation::Linear,
            Some(n) if n == INTERPOLATE_SMOOTH => Interpolation::Smooth,
            Some(n) => return Err(format!("a track interpolation: {n}")),
        };
        let values = match kind {
            TrackKind::Bool | TrackKind::String => match get("values") {
                Value::Array(xs) => TrackValues::Other(xs.to_vec()),
                v => return Err(format!("a track's values: {v:?}")),
            },
            _ => TrackValues::Numbers(floats(&get("values"), "values")?),
        };
        let name = match get("name") {
            Value::Str(s) => s,
            v => return Err(format!("a track name: {v:?}")),
        };
        tracks.push(Track { name, kind, interpolation, times: floats(&get("times"), "times")?, values });
    }
    let name = match field("name") {
        Value::Str(s) => s,
        v => return Err(format!("a clip name: {v:?}")),
    };
    Ok(Clip {
        name,
        duration: field("duration").as_num().unwrap_or(f64::NAN),
        blend_mode: field("blendMode").as_num().unwrap_or(NORMAL_BLEND),
        tracks,
    })
}

/// Whether a described value is an item, or holds one directly (in a list or a plain object).
fn holds_item(v: &Value) -> bool {
    match v {
        Value::Object(m) => m.contains_key("id") || m.values().any(holds_item),
        Value::Array(xs) => xs.iter().any(holds_item),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_data_stays_data_and_uniforms_hold_items() {
        let d = latch_value::json::parse(
            r#"{"id": 1, "kind": "Mesh", "userData": {"id": 7, "extras": {"id": 9}},
                "material": {"id": 2, "kind": "ShaderMaterial",
                             "uniforms": {"map": {"id": 3, "kind": "Texture"}, "mapTransform": [1, 0, 0]}}}"#,
        )
        .unwrap();
        let mut three = Three::default();
        let mesh = three.load(&d, &mut Ids::default()).expect("the mesh");
        let user = three.get(mesh).unwrap().get("userData").clone();
        assert_eq!(latch_value::json::stringify(&user).as_deref(), Some(r#"{"id":7,"extras":{"id":9}}"#));
        let material = id_of(three.get(mesh).unwrap().get("material")).expect("the material");
        let Value::Object(u) = three.get(material).unwrap().get("uniforms").clone() else { panic!("uniforms") };
        let map = id_of(&u["map"]).expect("the map, an item");
        assert_eq!(three.get(map).unwrap().kind, "Texture");
        assert_eq!(u["mapTransform"], Value::array(vec![Value::Num(1.0), Value::Num(0.0), Value::Num(0.0)]));
    }
}
