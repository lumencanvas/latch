//! VRM's toon material (`MToonMaterial` in the store, `latch_core::three::vrm`) as three.c draws it:
//! a Lambert material with LATCH's `mtoon` extension (`latch-three/extensions/mtoon.mjs`), whose
//! uniforms and maps are read from the item each draw and set by [`fill`], the extension's hook. An
//! outline is a material of its own (`isOutline`), a mesh's second.

use super::Host;
use super::values::{comps, f, flag, num, rgb};
use latch_core::three::{Item, Three, id_of};
use latch_three::sys::*;
use latch_value::{Value, math};
use std::collections::HashMap;
use std::ffi::{CStr, c_void};

/// The maps: the item's key, the extension's texture and its transform.
const MAPS: [(&str, &CStr, &CStr); 9] = [
    ("map", c"baseMap", c"baseMapTransform"),
    ("normalMap", c"normalMap", c"normalMapTransform"),
    ("emissiveMap", c"emissiveMap", c"emissiveMapTransform"),
    ("shadeMultiplyTexture", c"shadeMap", c"shadeMapTransform"),
    ("shadingShiftTexture", c"shadingShiftMap", c"shadingShiftMapTransform"),
    ("matcapTexture", c"matcapMap", c"matcapMapTransform"),
    ("rimMultiplyTexture", c"rimMap", c"rimMapTransform"),
    ("outlineWidthMultiplyTexture", c"outlineWidthMap", c"outlineWidthMapTransform"),
    ("uvAnimationMaskTexture", c"uvMaskMap", c"uvMaskMapTransform"),
];

/// One material's values for the hook: each uniform with its numbers, and the maps in [`MAPS`]'s
/// order.
pub(super) struct Toon {
    numbers: Vec<(&'static CStr, f32)>,
    pairs: [(&'static CStr, [f32; 2]); 2],
    colors: [(&'static CStr, [f32; 3]); 4],
    maps: [(*mut t3_texture, [f32; 9]); 9],
}

/// Toon materials by their three.c material's address.
pub(super) type Toons = HashMap<usize, Toon>;

/// The `mtoon` extension's hook: the drawn material's uniforms and maps. (The shadow pass's program
/// has only the base map and the alpha to cut at; the names it hasn't got set nothing.)
///
/// # Safety
/// `user` is the host's `Toons`, alive while its renderer draws.
pub(super) unsafe extern "C" fn fill(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises; three.c's context for this draw, textures the host holds.
    unsafe {
        let Some(toon) = (*(user as *const Toons)).get(&(t3_extension_material(c) as usize)) else { return };
        for (name, v) in &toon.numbers {
            t3_extension_set_uniform(c, name.as_ptr(), v, 1);
        }
        for (name, v) in &toon.pairs {
            t3_extension_set_uniform(c, name.as_ptr(), v.as_ptr(), 2);
        }
        for (name, v) in &toon.colors {
            t3_extension_set_uniform(c, name.as_ptr(), v.as_ptr(), 3);
        }
        for ((_, texture, transform), (map, at)) in MAPS.iter().zip(&toon.maps) {
            t3_extension_set_texture(c, texture.as_ptr(), *map);
            t3_extension_set_uniform(c, transform.as_ptr(), at.as_ptr(), 9);
        }
    }
}

impl Toon {
    /// `item`'s values as three-vrm uploads them; `white` for a map it hasn't got, which the
    /// extension's shader samples to no effect.
    pub(super) fn read(host: &mut Host, three: &Three, item: &Item, white: *mut t3_texture) -> Toon {
        let maps = MAPS.map(|(key, ..)| {
            let held = id_of(item.get(key)).and_then(|t| Some((host.texture(three, t)?, uv_transform(three.get(t)?))));
            held.unwrap_or((white, IDENTITY))
        });
        let has = |key: &str| MAPS.iter().zip(&maps).any(|((k, ..), (map, _))| *k == key && *map != white);
        let n = |key: &str, default: f64| f(item.get(key), default);
        let when = |yes: bool, v: f32| if yes { v } else { 0.0 };
        let color = |key: &str| rgb(item.get(key)).map_or([0.0; 3], |c| [c.r, c.g, c.b]);
        let mode = |name: &str| matches!(item.get("outlineWidthMode"), Value::Str(m) if m.as_str() == name);
        let outline = flag(item.get("isOutline"), false) && !mode("none");
        let numbers = vec![
            (c"shadowAlphaTest", when(has("map"), n("alphaTest", 0.0))),
            (c"isOutline", when(outline, 1.0)),
            (c"outlineOnScreen", when(mode("screenCoordinates"), 1.0)),
            (c"outlineWidth", when(outline, n("outlineWidthFactor", 0.0))),
            (c"outlineLightingMix", n("outlineLightingMixFactor", 1.0)),
            (c"uvPhase", n("uvAnimationRotationPhase", 0.0)),
            (c"hasNormalMap", when(has("normalMap"), 1.0)),
            (c"shadingShift", n("shadingShiftFactor", 0.0)),
            (c"shadingShiftScale", when(has("shadingShiftTexture"), n("shadingShiftTextureScale", 1.0))),
            (c"shadingToony", n("shadingToonyFactor", 0.9)),
            (c"rimPower", n("parametricRimFresnelPowerFactor", 5.0)),
            (c"rimLift", n("parametricRimLiftFactor", 0.0)),
            (c"rimLightingMix", n("rimLightingMixFactor", 1.0)),
        ];
        let normal_scale = match comps(item.get("normalScale"))[..] {
            [x, y] => [x as f32, y as f32],
            _ => [1.0, 1.0],
        };
        Toon {
            numbers,
            pairs: [
                (c"uvScroll", [n("uvAnimationScrollXOffset", 0.0), n("uvAnimationScrollYOffset", 0.0)]),
                (c"normalScale", normal_scale),
            ],
            colors: [
                (c"shadeColor", color("shadeColorFactor")),
                (c"rimColor", color("parametricRimColorFactor")),
                (c"matcapColor", if has("matcapTexture") { color("matcapFactor") } else { [0.0; 3] }),
                (c"outlineColor", color("outlineColorFactor")),
            ],
            maps,
        }
    }
}

pub(super) const IDENTITY: [f32; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

/// three.js's `texture.matrix`, column by column: its own when it's set by hand (a glTF's turned
/// transform), else `Matrix3.setUvTransform` of its offset, repeat, rotation and centre.
pub(super) fn uv_transform(item: &Item) -> [f32; 9] {
    if let Value::Array(_) = item.get("matrix")
        && let Ok(m) = <[f64; 9]>::try_from(comps(item.get("matrix")))
    {
        return m.map(|x| x as f32);
    }
    let two = |key: &str, d: f64| match comps(item.get(key))[..] {
        [x, y] => (x, y),
        _ => (d, d),
    };
    let ((tx, ty), (sx, sy), (cx, cy)) = (two("offset", 0.0), two("repeat", 1.0), two("center", 0.0));
    let turn = num(item.get("rotation"), 0.0);
    let (s, c) = (math::sin(turn), math::cos(turn));
    [
        sx * c,
        -sy * s,
        0.0,
        sx * s,
        sy * c,
        0.0,
        -sx * (c * cx + s * cy) + cx + tx,
        -sy * (-s * cx + c * cy) + cy + ty,
        1.0,
    ]
    .map(|x| x as f32)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texture(fields: &[(&str, Value)]) -> Item {
        let mut three = Three::default();
        let id = three.make("Texture");
        let item = three.get_mut(id).unwrap();
        for (k, v) in fields {
            item.set(k, v.clone());
        }
        item.clone()
    }
    fn list(xs: &[f64]) -> Value {
        Value::array(xs.iter().map(|x| Value::Num(*x)).collect())
    }

    /// Against three.js's `Texture.updateMatrix` (offset 0.25 0.5, repeat 2 3, rotation 0.7,
    /// centre 0.5 0.25).
    #[test]
    fn a_textures_transform_is_threes() {
        assert_eq!(uv_transform(&texture(&[])), IDENTITY);
        let t = texture(&[
            ("offset", list(&[0.25, 0.5])),
            ("repeat", list(&[2.0, 3.0])),
            ("rotation", Value::Num(0.7)),
            ("center", list(&[0.5, 0.25])),
        ]);
        let want = [1.529684, -1.932653, 0.0, 1.288435, 2.294527, 0.0, -0.336951, 1.142695, 1.0];
        for (a, b) in uv_transform(&t).iter().zip(want) {
            assert!((a - b).abs() < 2e-6, "{a} {b}");
        }
        let own: Vec<f64> = (0..9).map(f64::from).collect();
        assert_eq!(uv_transform(&texture(&[("matrix", list(&own))])).map(f64::from).to_vec(), own);
    }
}
