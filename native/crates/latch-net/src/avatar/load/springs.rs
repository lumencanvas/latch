//! `VRMSpringBoneLoaderPlugin`: the bones that swing, what they keep out of, and how far they may go.

use super::{Parts, SPEC_VERSIONS, num, read, uses, v3};
use crate::model::gltf::{field, index, list, obj, text};
use latch_core::three::Three;
use latch_core::three::math::{Quat, sub};
use latch_core::three::vrm::{Collider, Joint, JointSettings, Limit, Matrices, Reach, Shape, Springs};
use latch_value::number::to_number;
use latch_value::{Map, Value};

const EXTENSION: &str = "VRMC_springBone";

/// `_v1Import`: the colliders, their groups, then each spring's joints, a joint for each but the
/// last (whose node is the one before's child), and their rest state (`setInitState`).
pub fn springs(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>) -> Result<Option<Springs>, String> {
    let json = parts.json;
    if !uses(json, EXTENSION) {
        return Ok(None);
    }
    let Some(ext) = obj(field(json, "extensions")).and_then(|e| obj(field(e, EXTENSION))) else {
        return Ok(None);
    };
    if !text(field(ext, "specVersion")).is_some_and(|v| SPEC_VERSIONS.contains(&v)) {
        return Ok(None);
    }
    let mut manager = Springs::default();
    let mut colliders = Vec::new();
    for schema in list(field(ext, "colliders")) {
        let at = match parts.any_node(read(schema, "node")?)? {
            Some(node) => collider(three, mw, node, schema)?,
            None => None,
        };
        colliders.push(at.map(|c| {
            manager.colliders.push(c);
            manager.colliders.len() - 1
        }));
    }
    let mut groups = Vec::new();
    for schema in list(field(ext, "colliderGroups")) {
        let of = list(read(schema, "colliders")?);
        groups.push(of.iter().filter_map(|i| *colliders.get(index(i)?)?).collect::<Vec<usize>>());
    }
    for spring in list(field(ext, "springs")) {
        let joints = read(spring, "joints")?;
        if joints.is_nullish() {
            continue;
        }
        let near: Vec<usize> = list(read(spring, "colliderGroups")?)
            .iter()
            .filter_map(|i| groups.get(index(i)?))
            .flatten()
            .copied()
            .collect();
        let center = match read(spring, "center")? {
            c if c.is_nullish() => None,
            c => parts.any_node(c)?,
        };
        for pair in list(joints).windows(2) {
            let (Some(prev), Some(next)) = (obj(&pair[0]), obj(&pair[1])) else { continue };
            let Some(bone) = parts.any_node(field(prev, "node"))? else {
                return Err("Cannot set properties of undefined (setting 'matrixAutoUpdate')".into());
            };
            let mut joint = Joint::new(mw, bone, parts.any_node(field(next, "node"))?, settings(prev));
            joint.colliders.clone_from(&near);
            joint.center = center;
            joint.limit = limit(prev)?;
            manager.add(joint);
        }
    }
    manager.set_init_state(three, mw);
    Ok(Some(manager))
}

fn settings(joint: &Map) -> JointSettings {
    JointSettings {
        hit_radius: num(field(joint, "hitRadius"), 0.0),
        stiffness: num(field(joint, "stiffness"), 1.0),
        gravity_power: num(field(joint, "gravityPower"), 0.0),
        gravity_dir: v3(field(joint, "gravityDir"), [0.0, -1.0, 0.0]),
        drag_force: num(field(joint, "dragForce"), 0.4),
    }
}

/// A collider on `node`: its extended shape (`VRMC_springBone_extended_collider`: a plane, or one to
/// stay inside of), or else its plain one. None of a shape three-vrm doesn't know.
fn collider(three: &mut Three, mw: &mut Matrices, node: u32, schema: &Value) -> Result<Option<Collider>, String> {
    let extended = match read(schema, "extensions")? {
        e if e.is_nullish() => &Value::Undefined,
        e => read(e, "VRMC_springBone_extended_collider")?,
    };
    let mut found = None;
    if !extended.is_nullish() && text(read(extended, "specVersion")?) == Some("1.0") {
        let shape = read(extended, "shape")?;
        found = shape_of(shape, true)?;
        if found.is_none() && read(shape, "plane")?.truthy() {
            let plane = read(shape, "plane")?;
            let normal = v3(read(plane, "normal")?, [0.0, 0.0, 1.0]);
            found = Some((v3(read(plane, "offset")?, [0.0; 3]), Shape::Plane { normal }));
        }
    }
    if found.is_none() {
        found = shape_of(read(schema, "shape")?, false)?;
    }
    Ok(found.map(|(offset, shape)| {
        let object = three.make("Object3D");
        three.add(node, object);
        mw.add_collider(object, offset);
        Collider { object, shape }
    }))
}

/// A sphere or a capsule, and its offset.
fn shape_of(shape: &Value, extended: bool) -> Result<Option<([f64; 3], Shape)>, String> {
    let sphere = read(shape, "sphere")?;
    if sphere.truthy() {
        let inside = extended && read(sphere, "inside")?.truthy();
        let radius = num(read(sphere, "radius")?, 0.0);
        return Ok(Some((v3(read(sphere, "offset")?, [0.0; 3]), Shape::Sphere { radius, inside })));
    }
    let capsule = read(shape, "capsule")?;
    if !capsule.truthy() {
        return Ok(None);
    }
    let offset = v3(read(capsule, "offset")?, [0.0; 3]);
    let along = sub(v3(read(capsule, "tail")?, [0.0; 3]), offset);
    let inside = extended && read(capsule, "inside")?.truthy();
    Ok(Some((offset, Shape::Capsule { radius: num(read(capsule, "radius")?, 0.0), along, inside })))
}

/// `_tryImportLimitFromSchema`: a cone, else a hinge, else a pitch and a yaw.
fn limit(joint: &Map) -> Result<Option<Limit>, String> {
    let schema = match field(joint, "extensions") {
        e if e.is_nullish() => return Ok(None),
        e => read(e, "VRMC_springBone_limit")?,
    };
    if schema.is_nullish() || !matches!(text(read(schema, "specVersion")?), Some("1.0" | "1.0-draft")) {
        return Ok(None);
    }
    let limit = read(schema, "limit")?;
    for kind in ["cone", "hinge", "spherical"] {
        let l = read(limit, kind)?;
        if !l.truthy() {
            continue;
        }
        let angle = |k: &str| read(l, k).ok().filter(|v| !v.is_nullish()).map(to_number);
        let reach = match kind {
            "cone" => Reach::cone(angle("angle")),
            "hinge" => Reach::hinge(angle("angle")),
            _ => Reach::spherical(angle("pitch"), angle("yaw")),
        };
        return Ok(Some(Limit::new(reach, quat(read(l, "rotation")?))));
    }
    Ok(None)
}

fn quat(v: &Value) -> Quat {
    if v.is_nullish() {
        return [0.0, 0.0, 0.0, 1.0];
    }
    let xs = list(v);
    std::array::from_fn(|i| xs.get(i).map_or(f64::NAN, to_number))
}
