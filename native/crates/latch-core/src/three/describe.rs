//! An item as tests/helpers/threeDescribe.ts writes a three.js object (`describeThree`), key for key
//! and in its order, and the other way: an item made from a description, as a replay feeds a
//! recorded input. Items are numbered per case on first sight ([`Ids`]); an item already written
//! in the same value is `{ id }` alone.

use super::{Item, Three, handle, id_of};
use latch_value::{Map, Value};
use std::collections::{HashMap, HashSet};

const LIGHT_NUMBERS: [&str; 7] = ["intensity", "distance", "decay", "angle", "penumbra", "width", "height"];
const CAMERA_NUMBERS: [&str; 12] =
    ["fov", "aspect", "near", "far", "zoom", "focus", "filmGauge", "filmOffset", "left", "right", "top", "bottom"];
const SCENE_NUMBERS: [&str; 3] = ["backgroundBlurriness", "backgroundIntensity", "environmentIntensity"];
const MATERIAL_NUMBERS: [&str; 27] = [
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
const MATERIAL_MAPS: [&str; 15] = [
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
/// What `pick` writes: a number or a flag, or a `Vector2` (`normalScale`, the one of those named;
/// an array written over a number isn't one).
fn pickable(k: &str, v: &Value) -> bool {
    match v {
        Value::Num(_) | Value::Bool(_) => true,
        Value::Array(_) => k == "normalScale",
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
            // A data texture's size and data aren't kept: no native node makes one yet.
            let image = it.get("image");
            if image.truthy() {
                put(&mut out, "image", image);
            }
            pick(&mut out, &TEXTURE_NUMBERS);
            pick(&mut out, &TEXTURE_FLAGS);
            for k in ["colorSpace", "repeat", "offset", "version"] {
                put(&mut out, k, it.get(k));
            }
            return Value::object(out);
        }

        if it.is_geometry() {
            for k in ["parameters", "applied", "attributes", "index", "drawRange", "groups"] {
                if let Some(v) = it.props.get(k) {
                    put(&mut out, k, v);
                }
            }
            return Value::object(out);
        }

        if it.is_material() {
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
        if it.is_light() {
            pick(&mut out, &LIGHT_NUMBERS);
            for k in ["color", "groundColor", "target", "shadow"] {
                if let Some(v) = it.props.get(k) {
                    put(&mut out, k, v);
                }
            }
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
        let item = match ids.item(id) {
            Some(item) => item,
            None => {
                let item =
                    self.insert(Item { kind: kind.clone(), props: Map::new(), parent: None, children: Vec::new() });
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
            it.kind = kind.clone();
            it.props = props;
        }
        Ok(item)
    }

    /// A prop's value: another item where the description holds one (a mesh's geometry, a
    /// material's map), as its handle.
    fn load_ref(&mut self, v: &Value, ids: &mut Ids) -> Result<Value, String> {
        match v {
            Value::Object(m) if m.contains_key("id") => Ok(handle(self.load(v, ids)?)),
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
