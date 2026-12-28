//! The loader's material plugins (`GLTFMaterials…Extension`): what each adds to a material's
//! parameters, and the textures it asks for. All but emissive strength's make it a
//! `MeshPhysicalMaterial`.

use super::materials::rgb;
use super::textures::Srgb;
use super::{field, list, obj};
use latch_core::three::math::clamp;
use latch_value::number::to_number;
use latch_value::{Map, Value};

/// A texture: its field in the extension, the material's slot, whether it holds colours.
type Slot = (&'static str, &'static str, Srgb);

const EMISSIVE_STRENGTH: &str = "KHR_materials_emissive_strength";

/// The plugins in the order they're registered, with their textures in the order they ask.
const PLUGINS: [(&str, &[Slot]); 12] = [
    (
        "KHR_materials_clearcoat",
        &[
            ("clearcoatTexture", "clearcoatMap", Srgb::No),
            ("clearcoatRoughnessTexture", "clearcoatRoughnessMap", Srgb::No),
            ("clearcoatNormalTexture", "clearcoatNormalMap", Srgb::No),
        ],
    ),
    ("KHR_materials_diffuse_roughness", &[("diffuseRoughnessTexture", "diffuseRoughnessMap", Srgb::No)]),
    ("KHR_materials_dispersion", &[]),
    (
        "KHR_materials_sheen",
        &[("sheenColorTexture", "sheenColorMap", Srgb::Now), ("sheenRoughnessTexture", "sheenRoughnessMap", Srgb::No)],
    ),
    ("KHR_materials_transmission", &[("transmissionTexture", "transmissionMap", Srgb::No)]),
    ("KHR_materials_volume", &[("thicknessTexture", "thicknessMap", Srgb::No)]),
    ("KHR_materials_ior", &[]),
    (EMISSIVE_STRENGTH, &[]),
    (
        "KHR_materials_specular",
        &[
            ("specularTexture", "specularIntensityMap", Srgb::No),
            ("specularColorTexture", "specularColorMap", Srgb::Now),
        ],
    ),
    (
        "KHR_materials_iridescence",
        &[
            ("iridescenceTexture", "iridescenceMap", Srgb::No),
            ("iridescenceThicknessTexture", "iridescenceThicknessMap", Srgb::No),
        ],
    ),
    ("KHR_materials_anisotropy", &[("anisotropyTexture", "anisotropyMap", Srgb::No)]),
    ("EXT_materials_bump", &[("bumpTexture", "bumpMap", Srgb::No)]),
];

pub(super) fn is_plugin(name: &str) -> bool {
    PLUGINS.iter().any(|(n, _)| *n == name)
}

/// The material's own extensions among them.
fn extensions(material: &Map) -> impl Iterator<Item = (&'static str, &'static [Slot], &Map)> {
    let own = obj(field(material, "extensions"));
    PLUGINS.iter().filter_map(move |(name, slots)| Some((*name, *slots, obj(field(own?, name))?)))
}

/// `getMaterialType`: whether a plugin makes the material a physical one.
pub(super) fn is_physical(material: &Map) -> bool {
    extensions(material).any(|(name, ..)| name != EMISSIVE_STRENGTH)
}

/// The textures they ask for.
pub(super) fn slots(material: &Map) -> Vec<(&'static str, &Value, Srgb)> {
    let mut out = Vec::new();
    for (_, slots, ext) in extensions(material) {
        for (from, to, srgb) in slots {
            if !matches!(field(ext, from), Value::Undefined) {
                out.push((*to, field(ext, from), *srgb));
            }
        }
    }
    out
}

/// `extendMaterialParams` of each.
pub(super) fn params(material: &Map, params: &mut Vec<(&'static str, Value)>) {
    for (name, _, ext) in extensions(material) {
        let given = |k: &str| field(ext, k).clone();
        let or = |k: &str, d: f64| match field(ext, k) {
            Value::Undefined => Value::Num(d),
            v => v.clone(),
        };
        let color = |k: &str, d: f64| match field(ext, k) {
            v if v.truthy() => rgb(list(v)),
            _ => Value::array(vec![Value::Num(d); 3]),
        };
        // (one given `undefined` is as good as not there: `setValues` skips it)
        match name {
            "KHR_materials_clearcoat" => {
                params.push(("clearcoat", given("clearcoatFactor")));
                params.push(("clearcoatRoughness", given("clearcoatRoughnessFactor")));
                if let Some(scale) = obj(field(ext, "clearcoatNormalTexture")).map(|t| field(t, "scale"))
                    && !matches!(scale, Value::Undefined)
                {
                    params.push(("clearcoatNormalScale", Value::array(vec![scale.clone(), scale.clone()])));
                }
            }
            "KHR_materials_diffuse_roughness" => {
                params.push(("diffuseRoughness", or("diffuseRoughnessFactor", 0.0)));
            }
            "KHR_materials_dispersion" => params.push(("dispersion", or("dispersion", 0.0))),
            "KHR_materials_sheen" => {
                params.push(("sheenColor", color("sheenColorFactor", 0.0)));
                params.push(("sheenRoughness", or("sheenRoughnessFactor", 0.0)));
                params.push(("sheen", Value::Num(1.0)));
            }
            "KHR_materials_transmission" => params.push(("transmission", given("transmissionFactor"))),
            "KHR_materials_volume" => {
                params.push(("thickness", or("thicknessFactor", 0.0)));
                let distance = field(ext, "attenuationDistance");
                params.push((
                    "attenuationDistance",
                    if distance.truthy() { distance.clone() } else { Value::Num(f64::INFINITY) },
                ));
                params.push(("attenuationColor", color("attenuationColor", 1.0)));
            }
            "KHR_materials_ior" => {
                let ior = match or("ior", 1.5) {
                    Value::Num(0.0) => Value::Num(1000.0),
                    v => v,
                };
                // `reflectivity` is worked out from it.
                let n = to_number(&ior);
                params.push(("reflectivity", Value::Num(clamp(2.5 * (n - 1.0) / (n + 1.0), 0.0, 1.0))));
                params.push(("ior", ior));
            }
            EMISSIVE_STRENGTH => params.push(("emissiveIntensity", given("emissiveStrength"))),
            "KHR_materials_specular" => {
                params.push(("specularIntensity", or("specularFactor", 1.0)));
                params.push(("specularColor", color("specularColorFactor", 1.0)));
            }
            "KHR_materials_iridescence" => {
                params.push(("iridescence", given("iridescenceFactor")));
                params.push(("iridescenceIOR", given("iridescenceIor")));
                let thickness = [or("iridescenceThicknessMinimum", 100.0), or("iridescenceThicknessMaximum", 400.0)];
                params.push(("iridescenceThicknessRange", Value::array(thickness.to_vec())));
            }
            "KHR_materials_anisotropy" => {
                params.push(("anisotropy", given("anisotropyStrength")));
                params.push(("anisotropyRotation", given("anisotropyRotation")));
            }
            _ => params.push(("bumpScale", or("bumpFactor", 1.0))),
        }
    }
}
