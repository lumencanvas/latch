//! `@hackbuild/avatar`'s `bakeScale`: a model's units put into the model itself, so nothing above it
//! carries a scale (strides, springs and framing work in the world's units). Every node's place, every
//! vertex and morph target, and the places in each skin's bind matrices are scaled; turns stay.

use super::subtree;
use latch_core::three::math::{self, M4};
use latch_core::three::vrm::Matrices;
use latch_core::three::{Item, Three, f32_numbers, id_of};
use latch_value::number::to_number;
use latch_value::{Map, Value};

/// `root` and everything under it scaled by `s` where it stands; `root` keeps a scale of 1.
pub fn bake_scale(three: &mut Three, mw: &mut Matrices, root: u32, s: f64) {
    if (s - 1.0).abs() < 1e-6 {
        return;
    }
    let mut geometries: Vec<u32> = Vec::new();
    // Skeletons as they were and as they are now: meshes that share one still do.
    let mut skeletons: Vec<(Value, Value)> = Vec::new();
    for o in subtree(three, root) {
        let Some(item) = three.get_mut(o) else { continue };
        let at = item.vec_num("position").map(|x| x * s);
        item.set_nums("position", &at);
        if !matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
            continue;
        }
        if let Some(g) = id_of(item.get("geometry"))
            && !geometries.contains(&g)
        {
            geometries.push(g);
        }
        if item.kind == "SkinnedMesh" {
            let bind = moved(item.get("bindMatrix"), s);
            item.set("bindMatrix", bind);
            let was = item.get("skeleton").clone();
            let now = match skeletons.iter().find(|(old, _)| old.same_ref(&was) || *old == was) {
                Some((_, now)) => now.clone(),
                None => {
                    let now = scaled_skeleton(&was, s);
                    skeletons.push((was, now.clone()));
                    now
                }
            };
            item.set("skeleton", now);
        }
    }
    let scale = math::compose([0.0; 3], [0.0, 0.0, 0.0, 1.0], [s; 3]);
    for g in geometries {
        if let Some(item) = three.get_mut(g) {
            scale_vertices(item, &scale);
        }
    }
    mw.update_matrix_world(three, root, true);
}

/// `scaleTranslation(m, s)`.
fn moved(m: &Value, s: f64) -> Value {
    let Value::Array(xs) = m else { return m.clone() };
    let mut xs = (**xs).clone();
    for x in xs.iter_mut().skip(12).take(3) {
        *x = Value::Num(to_number(x) * s);
    }
    Value::array(xs)
}

fn scaled_skeleton(skeleton: &Value, s: f64) -> Value {
    let Value::Object(sk) = skeleton else { return skeleton.clone() };
    let mut sk = (**sk).clone();
    if let Some(Value::Array(ms)) = sk.get("boneInverses") {
        let ms = ms.iter().map(|m| moved(m, s)).collect();
        sk.insert("boneInverses".into(), Value::array(ms));
    }
    Value::object(sk)
}

/// `attribute.applyMatrix4(m)`, in the attribute's 32-bit floats.
fn apply(xs: &[f32], m: &M4) -> Vec<f32> {
    xs.chunks(3)
        .flat_map(|v| match v {
            [x, y, z] => math::apply_m4([*x, *y, *z].map(f64::from), m).map(|x| x as f32).to_vec(),
            rest => rest.to_vec(),
        })
        .collect()
}

/// `map[key]`, an object, changed by `f`.
fn change(map: &mut Map, key: &str, f: impl FnOnce(&mut Map)) {
    if let Some(Value::Object(inner)) = map.get(key) {
        let mut inner = (**inner).clone();
        f(&mut inner);
        map.insert(key.into(), Value::object(inner));
    }
}

/// An attribute's description over its new numbers.
fn described(attribute: &Value, xs: &[f32]) -> Value {
    let Value::Object(a) = attribute else { return attribute.clone() };
    let mut a = (**a).clone();
    a.insert("array".into(), f32_numbers(xs));
    Value::object(a)
}

/// A geometry's positions and morph targets scaled: the values the renderer draws, and their
/// description.
fn scale_vertices(geometry: &mut Item, scale: &M4) {
    let props = &mut geometry.props;
    let Some(Value::Object(buffers)) = props.get("buffers") else { return };
    let position = match buffers.get("position") {
        Some(Value::F32(xs)) => Some(apply(xs, scale)),
        _ => None,
    };
    let morphs: Vec<Vec<f32>> = match buffers.get("morph") {
        Some(Value::Object(m)) => match m.get("position") {
            Some(Value::Array(list)) => list
                .iter()
                .map(|t| match t {
                    Value::F32(xs) => apply(xs, scale),
                    _ => Vec::new(),
                })
                .collect(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    if let Some(p) = &position {
        change(props, "attributes", |a| {
            if let Some(was) = a.get("position") {
                let now = described(was, p);
                a.insert("position".into(), now);
            }
        });
    }
    if !morphs.is_empty() {
        change(props, "morphAttributes", |m| {
            if let Some(Value::Array(was)) = m.get("position") {
                let now = was.iter().zip(&morphs).map(|(a, xs)| described(a, xs)).collect();
                m.insert("position".into(), Value::array(now));
            }
        });
    }
    change(props, "buffers", |b| {
        if let Some(p) = position {
            b.insert("position".into(), Value::f32s(p));
        }
        if !morphs.is_empty() {
            change(b, "morph", |m| {
                m.insert("position".into(), Value::array(morphs.into_iter().map(Value::f32s).collect()));
            });
        }
    });
}
