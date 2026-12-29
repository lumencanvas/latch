//! What an expression changes, each added at the expression's weight and taken off again before
//! the next frame's: morph targets, a material's colours, where its textures sit.

use crate::three::{Item, Three};
use latch_value::Value;
use latch_value::number::to_number;

/// One of an expression's binds.
#[derive(Debug)]
pub enum Bind {
    Morph(MorphBind),
    Color(ColorBind),
    Texture(TextureBind),
}

impl Bind {
    /// `applyWeight(weight)`.
    pub(super) fn apply(&self, three: &mut Three, weight: f64) {
        match self {
            Bind::Morph(b) => b.apply(three, weight),
            Bind::Color(b) => b.apply(three, weight),
            Bind::Texture(b) => b.apply(three, weight),
        }
    }

    /// `clearAppliedWeight()`.
    pub(super) fn clear(&self, three: &mut Three) {
        match self {
            Bind::Morph(b) => b.clear(three),
            Bind::Color(b) => b.clear(three),
            Bind::Texture(b) => b.clear(three),
        }
    }
}

fn numbers<const N: usize>(item: &Item, key: &str) -> [f64; N] {
    let v = item.vec(key);
    std::array::from_fn(|i| v.get(i).map_or(f64::NAN, to_number))
}

/// `key` set where that changes it, so a face at rest leaves its materials as they were.
fn put<const N: usize>(three: &mut Three, id: u32, key: &str, v: [f64; N]) {
    if three.get(id).is_some_and(|i| numbers::<N>(i, key) != v)
        && let Some(item) = three.get_mut(id)
    {
        item.set_nums(key, &v);
    }
}

fn put_number(three: &mut Three, id: u32, key: &str, v: f64) {
    if three.get(id).is_some_and(|i| i.get(key).as_num() != Some(v))
        && let Some(item) = three.get_mut(id)
    {
        item.set(key, Value::Num(v));
    }
}

/// `VRMExpressionMorphTargetBind`: a morph target of some meshes moved by an expression.
#[derive(Debug)]
pub struct MorphBind {
    pub primitives: Vec<u32>,
    pub index: f64,
    pub weight: f64,
}

impl MorphBind {
    /// The influence slot `index` names, if the mesh has it (`morphTargetInfluences[index] != null`).
    fn slot(&self, three: &Three, mesh: u32) -> Option<usize> {
        let i = self.index;
        if !(i >= 0.0 && i.fract() == 0.0) {
            return None;
        }
        let n = match three.get(mesh)?.get("morphTargetInfluences") {
            Value::Array(xs) => xs.len(),
            _ => return None,
        };
        let i = i as usize;
        (i < n && !three.get(mesh)?.vec("morphTargetInfluences")[i].is_nullish()).then_some(i)
    }

    fn influence(three: &Three, mesh: u32, i: usize) -> f64 {
        three.get(mesh).map_or(0.0, |m| to_number(&m.vec("morphTargetInfluences")[i]))
    }

    fn set_influence(three: &mut Three, mesh: u32, i: usize, v: f64) {
        if let Some(item) = three.get_mut(mesh) {
            let mut xs = item.vec("morphTargetInfluences");
            xs[i] = Value::Num(v);
            item.set("morphTargetInfluences", Value::array(xs));
        }
    }

    fn apply(&self, three: &mut Three, weight: f64) {
        for &mesh in &self.primitives {
            if let Some(i) = self.slot(three, mesh) {
                let v = Self::influence(three, mesh, i) + self.weight * weight;
                Self::set_influence(three, mesh, i, v);
            }
        }
    }

    fn clear(&self, three: &mut Three) {
        for &mesh in &self.primitives {
            if let Some(i) = self.slot(three, mesh) {
                Self::set_influence(three, mesh, i, 0.0);
            }
        }
    }
}

/// `VRMExpressionMaterialColorBind`: a material's colour (and its opacity) moved toward another.
#[derive(Debug)]
pub struct ColorBind {
    material: u32,
    /// The colour's field, what it was, and how far it goes.
    color: Option<(&'static str, [f64; 3], [f64; 3])>,
    /// The opacity it had, and how far it goes.
    alpha: Option<(f64, f64)>,
}

impl ColorBind {
    /// Of `kind` (`materialColorBinds[i].type`); one the material has no colour for does nothing.
    pub fn new(three: &Three, material: u32, kind: &str, target: [f64; 3], alpha: f64) -> ColorBind {
        let Some(item) = three.get(material) else { return ColorBind { material, color: None, alpha: None } };
        let toon = item.kind == "MToonMaterial";
        let lit = toon || matches!(item.kind.as_str(), "MeshStandardMaterial" | "MeshPhysicalMaterial");
        let field = match kind {
            "color" if lit || item.kind == "MeshBasicMaterial" => Some("color"),
            "emissionColor" if lit => Some("emissive"),
            "outlineColor" if toon => Some("outlineColorFactor"),
            "matcapColor" if toon => Some("matcapFactor"),
            "rimColor" if toon => Some("parametricRimColorFactor"),
            "shadeColor" if toon => Some("shadeColorFactor"),
            _ => None,
        };
        let color = field.map(|k| {
            let initial = numbers::<3>(item, k);
            (k, initial, std::array::from_fn(|i| target[i] - initial[i]))
        });
        let opacity = to_number(item.get("opacity"));
        let alpha = (field == Some("color")).then_some((opacity, alpha - opacity));
        ColorBind { material, color, alpha }
    }

    fn apply(&self, three: &mut Three, weight: f64) {
        let Some(item) = three.get(self.material) else { return };
        let color = self.color.map(|(k, _, delta)| {
            let now = numbers::<3>(item, k);
            (k, std::array::from_fn(|i| now[i] + delta[i] * weight))
        });
        let alpha = self.alpha.map(|(_, delta)| to_number(item.get("opacity")) + delta * weight);
        self.set(three, color, alpha);
    }

    fn clear(&self, three: &mut Three) {
        self.set(three, self.color.map(|(k, initial, _)| (k, initial)), self.alpha.map(|(initial, _)| initial));
    }

    fn set(&self, three: &mut Three, color: Option<(&str, [f64; 3])>, alpha: Option<f64>) {
        if let Some((k, v)) = color {
            put(three, self.material, k, v);
        }
        if let Some(v) = alpha {
            put_number(three, self.material, "opacity", v);
        }
    }
}

/// `VRMExpressionTextureTransformBind`: where a material's textures sit, moved and scaled.
#[derive(Debug)]
pub struct TextureBind {
    material: u32,
    /// Each map's slot, then its offset and its repeat: what they were, and how far they go.
    maps: Vec<(&'static str, [Reach; 2])>,
}

#[derive(Debug)]
struct Reach {
    initial: [f64; 2],
    delta: [f64; 2],
}

/// The slots a material's texture binds move, by its kind (`_propertyNamesMap`).
fn moved_maps(kind: &str) -> &'static [&'static str] {
    match kind {
        "MeshStandardMaterial" | "MeshPhysicalMaterial" => &[
            "map",
            "emissiveMap",
            "bumpMap",
            "normalMap",
            "displacementMap",
            "roughnessMap",
            "metalnessMap",
            "alphaMap",
        ],
        "MeshBasicMaterial" => &["map", "specularMap", "alphaMap"],
        "MToonMaterial" => &[
            "map",
            "normalMap",
            "emissiveMap",
            "shadeMultiplyTexture",
            "rimMultiplyTexture",
            "outlineWidthMultiplyTexture",
            "uvAnimationMaskTexture",
        ],
        _ => &[],
    }
}

impl TextureBind {
    /// The material given its own copy of each texture the bind moves.
    pub fn new(three: &mut Three, material: u32, scale: [f64; 2], offset: [f64; 2]) -> TextureBind {
        let mut maps = Vec::new();
        for &slot in three.get(material).map_or(&[][..], |i| moved_maps(&i.kind)) {
            let texture = three.get(material).and_then(|i| crate::three::id_of(i.get(slot)));
            let Some(copy) = texture.and_then(|t| three.clone_texture(t)) else { continue };
            let reach = |key: &str, target: [f64; 2]| {
                let initial = three.get(copy).map_or([f64::NAN; 2], |i| numbers::<2>(i, key));
                Reach { initial, delta: std::array::from_fn(|i| target[i] - initial[i]) }
            };
            let both = [reach("offset", offset), reach("repeat", scale)];
            if let Some(item) = three.get_mut(material) {
                item.set(slot, crate::three::handle(copy));
            }
            maps.push((slot, both));
        }
        TextureBind { material, maps }
    }

    fn each(&self, three: &mut Three, to: impl Fn(&Reach, [f64; 2]) -> [f64; 2]) {
        for (slot, both) in &self.maps {
            let Some(texture) = three.get(self.material).and_then(|i| crate::three::id_of(i.get(slot))) else {
                continue;
            };
            for (key, reach) in ["offset", "repeat"].into_iter().zip(both) {
                let now = three.get(texture).map_or([f64::NAN; 2], |i| numbers::<2>(i, key));
                put(three, texture, key, to(reach, now));
            }
        }
    }

    fn apply(&self, three: &mut Three, weight: f64) {
        self.each(three, |reach, now| std::array::from_fn(|i| now[i] + reach.delta[i] * weight));
    }

    fn clear(&self, three: &mut Three) {
        self.each(three, |reach, _| reach.initial);
    }
}
