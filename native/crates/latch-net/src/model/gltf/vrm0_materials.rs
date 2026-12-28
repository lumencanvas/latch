//! `VRMMaterialsV0CompatPlugin`: a VRM 0.x file's materials, which it keeps as the properties of
//! Unity's shaders, written as the glTF materials (VRM 1.0's MToon) the parser reads.

use super::mtoon::MTOON;
use super::{field, list, obj, text};
use latch_value::number::{js_pow, to_js_string, to_number};
use latch_value::{Map, UNDEFINED, Value};

/// The file's materials with those its VRM 0.x part describes put in their place; none where it
/// describes none.
pub(super) fn converted(json: &Map) -> Option<Vec<Value>> {
    let vrm = obj(field(json, "extensions")).and_then(|e| obj(field(e, "VRM")))?;
    let described: Vec<Shader> = match field(vrm, "materialProperties") {
        Value::Array(xs) => xs.iter().map(|x| obj(x).map_or_else(Shader::default, Shader::of)).collect(),
        _ => return None,
    };
    let queues = Queues::of(&described);
    let mut out = list(field(json, "materials")).to_vec();
    for (slot, shader) in out.iter_mut().zip(&described) {
        let Some(material) = obj(slot) else { continue };
        let parts = match shader.name {
            "VRM/MToon" => shader.mtoon(&queues),
            s if s.starts_with("VRM/Unlit") => shader.unlit(&queues),
            // (`VRM_USE_GLTFSHADER`, or one it doesn't know: as the file has it)
            _ => continue,
        };
        let mut material = material.clone();
        for (k, v) in parts {
            put(&mut material, k, v);
        }
        *slot = Value::object(material);
    }
    Some(out)
}

/// `{ ...map, [k]: v }`, a key given `undefined` being as good as gone.
fn put(map: &mut Map, k: &str, v: Value) {
    match v {
        Value::Undefined => {
            map.shift_remove(k);
        }
        v => {
            map.insert(k.into(), v);
        }
    }
}

fn object<const N: usize>(pairs: [(&str, Value); N]) -> Value {
    let mut map = Map::new();
    for (k, v) in pairs {
        put(&mut map, k, v);
    }
    Value::object(map)
}

fn nums<const N: usize>(xs: [f64; N]) -> Value {
    Value::array(xs.map(Value::Num).to_vec())
}

/// `gammaEOTF`: a colour as Unity stores it, in linear light.
fn linear(v: &Value) -> Value {
    Value::Num(js_pow(to_number(v), 2.2))
}

/// An entry of `materialProperties`.
#[derive(Default)]
struct Shader<'a> {
    name: &'a str,
    render_queue: Option<&'a Value>,
    keywords: Option<&'a Map>,
    floats: Option<&'a Map>,
    vectors: Option<&'a Map>,
    textures: Option<&'a Map>,
}

impl<'a> Shader<'a> {
    fn of(entry: &'a Map) -> Shader<'a> {
        Shader {
            name: text(field(entry, "shader")).unwrap_or_default(),
            render_queue: Some(field(entry, "renderQueue")).filter(|q| !q.is_nullish()),
            keywords: obj(field(entry, "keywordMap")),
            floats: obj(field(entry, "floatProperties")),
            vectors: obj(field(entry, "vectorProperties")),
            textures: obj(field(entry, "textureProperties")),
        }
    }

    fn keyword(&self, k: &str) -> &'a Value {
        self.keywords.map_or(&UNDEFINED, |m| field(m, k))
    }

    fn float(&self, k: &str, otherwise: f64) -> f64 {
        match self.floats.map_or(&UNDEFINED, |m| field(m, k)) {
            v if v.is_nullish() => otherwise,
            v => to_number(v),
        }
    }

    /// A colour in linear light, `otherwise` where the file gives none.
    fn color(&self, k: &str, otherwise: &[f64]) -> Vec<Value> {
        match self.vectors.map_or(&UNDEFINED, |m| field(m, k)) {
            Value::Array(xs) => xs.iter().map(linear).collect(),
            _ => otherwise.iter().map(|v| linear(&Value::Num(*v))).collect(),
        }
    }

    /// A texture by its index, moved as the main one is (all of them share its transform).
    fn texture(&self, k: &str) -> Value {
        self.texture_with(k, Value::Undefined)
    }

    fn texture_with(&self, k: &str, scale: Value) -> Value {
        match self.textures.map_or(&UNDEFINED, |m| field(m, k)) {
            v if v.is_nullish() => Value::Undefined,
            i => object([("index", i.clone()), ("scale", scale), ("extensions", self.transform())]),
        }
    }

    /// `_portTextureTransform`: `_MainTex`'s, whose V runs the other way.
    fn transform(&self) -> Value {
        let moved = self.vectors.map_or(&UNDEFINED, |m| field(m, "_MainTex"));
        if moved.is_nullish() {
            return object([]);
        }
        let at = |i: usize, otherwise: f64| match list(moved).get(i) {
            Some(v) if !v.is_nullish() => to_number(v),
            _ => otherwise,
        };
        let scale = [at(2, 1.0), at(3, 1.0)];
        let offset = [at(0, 0.0), 1.0 - scale[1] - at(1, 0.0)];
        object([("KHR_texture_transform", object([("offset", nums(offset)), ("scale", nums(scale))]))])
    }

    /// Whether it's sorted with the see-through ones, and whether it writes depth there.
    fn see_through(&self) -> Option<bool> {
        let unlit_z = self.name == "VRM/UnlitTransparentZWrite";
        let blends = !self.keyword("_ALPHABLEND_ON").is_nullish();
        (blends || self.name == "VRM/UnlitTransparent" || unlit_z)
            .then(|| self.float("_ZWrite", f64::NAN) == 1.0 || unlit_z)
    }

    /// `_parseV0MToonProperties`: the material's parts, to put over the file's.
    fn mtoon(&self, queues: &Queues) -> Vec<(&'static str, Value)> {
        let blends = self.keyword("_ALPHABLEND_ON").truthy();
        let cuts = self.keyword("_ALPHATEST_ON").truthy();
        let mut base = self.color("_Color", &[1.0; 4]);
        // Its alpha is linear already.
        if let Some(alpha) = base.get_mut(3) {
            *alpha = match self.vectors.map_or(&UNDEFINED, |m| field(m, "_Color")) {
                Value::Array(xs) => xs[3].clone(),
                _ => Value::Num(1.0),
            };
        }
        let shift = self.float("_ShadeShift", 0.0);
        let toony = lerp(self.float("_ShadeToony", 0.9), 1.0, 0.5 + 0.5 * shift);
        let gi = self.float("_IndirectLightIntensity", 0.1);
        let matcap = self.textures.map_or(&UNDEFINED, |m| field(m, "_SphereAdd"));
        let has_matcap = !matcap.is_nullish();
        let outline = match self.float("_OutlineWidthMode", 0.0) {
            0.0 => Value::Str("none".into()),
            1.0 => Value::Str("worldCoordinates".into()),
            2.0 => Value::Str("screenCoordinates".into()),
            _ => Value::Undefined,
        };
        let outline_lit =
            if self.float("_OutlineColorMode", 0.0) == 1.0 { self.float("_OutlineLightingMix", 1.0) } else { 0.0 };
        let toon = object([
            ("specVersion", Value::Str("1.0".into())),
            ("transparentWithZWrite", Value::Bool(self.float("_ZWrite", f64::NAN) == 1.0 && blends)),
            ("renderQueueOffsetNumber", queues.offset(self)),
            ("shadeColorFactor", Value::array(self.color("_ShadeColor", &[0.97, 0.81, 0.86, 1.0]))),
            ("shadeMultiplyTexture", self.texture("_ShadeTexture")),
            ("shadingShiftFactor", Value::Num(-shift - (1.0 - toony))),
            ("shadingToonyFactor", Value::Num(toony)),
            ("giEqualizationFactor", if gi != 0.0 { Value::Num(1.0 - gi) } else { Value::Undefined }),
            ("matcapFactor", if has_matcap { nums([1.0; 3]) } else { Value::Undefined }),
            ("matcapTexture", if has_matcap { object([("index", matcap.clone())]) } else { Value::Undefined }),
            ("rimLightingMixFactor", Value::Num(self.float("_RimLightingMix", 0.0))),
            ("rimMultiplyTexture", self.texture("_RimTexture")),
            ("parametricRimColorFactor", Value::array(self.color("_RimColor", &[0.0, 0.0, 0.0, 1.0]))),
            ("parametricRimFresnelPowerFactor", Value::Num(self.float("_RimFresnelPower", 1.0))),
            ("parametricRimLiftFactor", Value::Num(self.float("_RimLift", 0.0))),
            ("outlineWidthMode", outline),
            ("outlineWidthFactor", Value::Num(0.01 * self.float("_OutlineWidth", 0.0))),
            ("outlineWidthMultiplyTexture", self.texture("_OutlineWidthTexture")),
            ("outlineColorFactor", Value::array(self.color("_OutlineColor", &[0.0; 3]))),
            ("outlineLightingMixFactor", Value::Num(outline_lit)),
            ("uvAnimationMaskTexture", self.texture("_UvAnimMaskTexture")),
            ("uvAnimationScrollXSpeedFactor", Value::Num(self.float("_UvAnimScrollX", 0.0))),
            ("uvAnimationScrollYSpeedFactor", Value::Num(-self.float("_UvAnimScrollY", 0.0))),
            ("uvAnimationRotationSpeedFactor", Value::Num(self.float("_UvAnimRotation", 0.0))),
        ]);
        vec![
            (
                "pbrMetallicRoughness",
                object([("baseColorFactor", Value::array(base)), ("baseColorTexture", self.texture("_MainTex"))]),
            ),
            ("normalTexture", self.texture_with("_BumpMap", Value::Num(self.float("_BumpScale", 1.0)))),
            ("emissiveTexture", self.texture("_EmissionMap")),
            ("emissiveFactor", Value::array(self.color("_EmissionColor", &[0.0, 0.0, 0.0, 1.0]))),
            ("alphaMode", alpha_mode(blends, cuts)),
            ("alphaCutoff", if cuts { Value::Num(self.float("_Cutoff", 0.5)) } else { Value::Undefined }),
            ("doubleSided", Value::Bool(self.float("_CullMode", 2.0) == 0.0)),
            ("extensions", object([(MTOON, toon)])),
        ]
    }

    /// `_parseV0UnlitProperties`: MToon as bright in the shade as out of it.
    fn unlit(&self, queues: &Queues) -> Vec<(&'static str, Value)> {
        let z = self.name == "VRM/UnlitTransparentZWrite";
        let blends = z || self.name == "VRM/UnlitTransparent";
        let cuts = self.name == "VRM/UnlitCutout";
        let color = Value::array(self.color("_Color", &[1.0; 4]));
        let map = self.texture("_MainTex");
        let toon = object([
            ("specVersion", Value::Str("1.0".into())),
            ("transparentWithZWrite", Value::Bool(z)),
            ("renderQueueOffsetNumber", queues.offset(self)),
            ("shadeColorFactor", color.clone()),
            ("shadeMultiplyTexture", map.clone()),
        ]);
        vec![
            ("pbrMetallicRoughness", object([("baseColorFactor", color), ("baseColorTexture", map)])),
            ("alphaMode", alpha_mode(blends, cuts)),
            ("alphaCutoff", if cuts { Value::Num(self.float("_Cutoff", 0.5)) } else { Value::Undefined }),
            ("extensions", object([(MTOON, toon)])),
        ]
    }
}

fn alpha_mode(blends: bool, cuts: bool) -> Value {
    Value::Str(
        if blends {
            "BLEND"
        } else if cuts {
            "MASK"
        } else {
            "OPAQUE"
        }
        .into(),
    )
}

/// `MathUtils.lerp`.
fn lerp(x: f64, y: f64, t: f64) -> f64 {
    (1.0 - t) * x + t * y
}

/// `_populateRenderQueueMap`: the see-through materials' places in Unity's queue, as steps from VRM
/// 1.0's: back from 0 for those that don't write depth, on from it for those that do.
struct Queues {
    plain: Vec<String>,
    z_write: Vec<String>,
}

impl Queues {
    fn of(shaders: &[Shader<'_>]) -> Queues {
        let mut queues = Queues { plain: Vec::new(), z_write: Vec::new() };
        for s in shaders {
            let (Some(z), Some(queue)) = (s.see_through(), s.render_queue) else { continue };
            let (to, queue) = (if z { &mut queues.z_write } else { &mut queues.plain }, to_js_string(queue));
            if !to.contains(&queue) {
                to.push(queue);
            }
        }
        // `Array.from(queues).sort()`: as text.
        queues.plain.sort();
        queues.z_write.sort();
        queues
    }

    /// `_v0ParseRenderQueue`.
    fn offset(&self, s: &Shader<'_>) -> Value {
        let (Some(z), Some(queue)) = (s.see_through(), s.render_queue) else { return Value::Num(0.0) };
        let (queues, queue) = (if z { &self.z_write } else { &self.plain }, to_js_string(queue));
        let i = queues.iter().position(|q| *q == queue).unwrap_or(0) as f64;
        Value::Num(if z { i.clamp(0.0, 9.0) } else { (i - queues.len() as f64 + 1.0).clamp(-9.0, 0.0) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn see_through(queue: f64, z: bool) -> Value {
        object([
            ("shader", Value::Str(if z { "VRM/UnlitTransparentZWrite" } else { "VRM/UnlitTransparent" }.into())),
            ("renderQueue", Value::Num(queue)),
        ])
    }

    #[test]
    fn see_through_materials_keep_their_order() {
        let entries = [
            see_through(3000.0, false),
            see_through(2999.0, false),
            see_through(3000.0, false),
            see_through(2502.0, true),
            see_through(2501.0, true),
        ];
        let shaders: Vec<Shader> = entries.iter().filter_map(obj).map(Shader::of).collect();
        let queues = Queues::of(&shaders);
        let offsets: Vec<Value> = shaders.iter().map(|s| queues.offset(s)).collect();
        assert_eq!(offsets, [0.0, -1.0, 0.0, 1.0, 0.0].map(Value::Num));
    }

    #[test]
    fn a_shader_it_does_not_know_leaves_the_material_as_it_is() {
        let named = |n: &str| object([("name", Value::Str(n.into()))]);
        let json = object([
            ("materials", Value::array(vec![named("a"), named("b")])),
            (
                "extensions",
                object([(
                    "VRM",
                    object([(
                        "materialProperties",
                        Value::array(vec![
                            object([("shader", Value::Str("VRM_USE_GLTFSHADER".into()))]),
                            object([("shader", Value::Str("VRM/MToon".into()))]),
                        ]),
                    )]),
                )]),
            ),
        ]);
        let out = converted(obj(&json).unwrap()).unwrap();
        assert_eq!(out[0], named("a"));
        let toon = obj(&out[1]).unwrap();
        assert_eq!(field(toon, "name"), &Value::Str("b".into()));
        assert!(!field(obj(field(toon, "extensions")).unwrap(), MTOON).is_nullish());
    }
}
