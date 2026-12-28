//! `@hackbuild/avatar`'s `normalizeHumanoid`: a model that isn't a VRM placed as one. Its bones are
//! found by their names (`@hackbuild/rig`, the crate its wasm is built from), its units baked in
//! ([`super::units`]), and a group round it turns it to face +Z with its feet on the floor; arms that
//! rest in an A pose are lifted to a T.

use super::{subtree, units};
use latch_core::three::math::{Quat, quat_invert, quat_multiply};
use latch_core::three::vrm::{HUMAN_BONES, Matrices, set_quat};
use latch_core::three::{Item, Three};
use latch_value::Value;
use latch_value::number::to_js_string;
use organic::Vec3;
use rig::rest::{Units, analyze_rest};
use rig::{HumanBone, RigNode, bones, map_rig};
use std::collections::HashMap;

const IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];

/// A model in the humanoid space.
pub struct Humanoid {
    /// The group round the model.
    pub root: u32,
    /// The model's own bones, by VRM's names.
    pub bones: HashMap<&'static str, u32>,
    /// Whose naming its bones follow.
    pub dialect: &'static str,
    /// What was done to it that its maker may want to know.
    pub warnings: Vec<String>,
}

/// `mapObject3D(root)`'s nodes: its bones, or everything in a model that has none.
fn candidates(three: &Three, model: u32) -> Vec<u32> {
    let all = subtree(three, model);
    let bones: Vec<u32> = all.iter().copied().filter(|&o| three.get(o).is_some_and(|i| i.kind == "Bone")).collect();
    if bones.is_empty() { all } else { bones }
}

/// `rotationUnder(o, top)`: `o`'s turn in the space `top` is in, from the turns alone.
fn rotation_under(three: &Three, o: u32, top: u32) -> Quat {
    let mut q = IDENTITY;
    let mut at = Some(o);
    while let Some(n) = at {
        q = quat_multiply(three.get(n).map_or(IDENTITY, Item::quat), q);
        at = if n == top { None } else { three.parent(n) };
    }
    q
}

/// `rotateIn(o, q, top)`: `o` turned by `q`, given in the space `top` is in.
fn rotate_in(three: &mut Three, mw: &mut Matrices, o: u32, q: Quat, top: u32) {
    let turned = quat_multiply(q, rotation_under(three, o, top));
    let parent = three.parent(o).filter(|_| o != top).map_or(IDENTITY, |p| rotation_under(three, p, top));
    set_quat(three, o, quat_multiply(quat_invert(parent), turned));
    mw.update_matrix_world(three, o, true);
}

fn turn(q: organic::Quat) -> Quat {
    [q.x, q.y, q.z, q.w]
}

/// `normalizeHumanoid(model)`.
///
/// # Errors
/// A model without the bones a body needs.
pub fn normalize(three: &mut Three, mw: &mut Matrices, model: u32) -> Result<Humanoid, String> {
    mw.update_matrix_world(three, model, true);
    let nodes = candidates(three, model);
    let index: HashMap<u32, usize> = nodes.iter().enumerate().map(|(i, &o)| (o, i)).collect();
    let named: Vec<RigNode> = nodes
        .iter()
        .map(|&o| RigNode {
            name: three.get(o).map(|i| to_js_string(i.get("name"))).unwrap_or_default(),
            parent: three.parent(o).and_then(|p| index.get(&p).copied()),
        })
        .collect();
    let map = map_rig(&named);
    if !map.missing_required.is_empty() {
        let missing: Vec<&str> = map.missing_required.iter().map(|b| b.name()).collect();
        return Err(format!("avatar: missing required bones: {}.", missing.join(", ")));
    }
    let bone = |b: HumanBone| map.node(b).map(|i| nodes[i]);
    let places: Vec<Option<Vec3>> = bones::ALL
        .iter()
        .map(|&b| bone(b).map(|o| mw.world_position(three, o)).map(|[x, y, z]| Vec3 { x, y, z }))
        .collect();
    let rest = analyze_rest(&places).ok_or("avatar: rest analysis needs hips, head and both arms.")?;

    // The units go into the model; the group keeps which way it faces, and its floor.
    let s = rest.scale;
    units::bake_scale(three, mw, model, s);
    let floor = (rest.floor / rest.scale) * s;
    let root = three.make("Group");
    three.add(root, model);
    if let Some(group) = three.get_mut(root) {
        group.set("name", Value::Str("restFix".into()));
        group.set_nums("position", &[0.0, 0.0 - floor, 0.0]);
    }
    set_quat(three, root, turn(rest.fix));
    mw.update_matrix_world(three, root, true);
    for (arm, lift) in [HumanBone::LeftUpperArm, HumanBone::RightUpperArm].into_iter().zip(rest.arm_fix) {
        if let Some(o) = bone(arm) {
            rotate_in(three, mw, o, turn(lift), root);
        }
    }
    mw.update_matrix_world(three, root, true);

    let mut warnings = Vec::new();
    if rest.a_pose {
        warnings.push("arms were in an a pose and were lifted to a t pose.".to_owned());
    }
    match unit_name(rest.units) {
        "unknown" => warnings.push("model units are unknown and it was not scaled. check its size.".into()),
        "meters" => {}
        units => warnings.push(format!("model was in {units} and was scaled to meters.")),
    }
    let bones = HUMAN_BONES.iter().filter_map(|&n| Some((n, bone(HumanBone::from_name(n)?)?))).collect();
    Ok(Humanoid { root, bones, dialect: map.dialect.name(), warnings })
}

fn unit_name(units: Units) -> &'static str {
    match units {
        Units::Meters => "meters",
        Units::Centimeters => "centimeters",
        Units::Millimeters => "millimeters",
        Units::Unknown => "unknown",
        Units::Decimeters => "decimeters",
        Units::Inches => "inches",
    }
}
