//! `VRMNodeConstraintLoaderPlugin`: the bones that follow others.

use super::{Parts, SPEC_VERSIONS, read, uses};
use crate::model::gltf::{field, list, obj, text};
use latch_core::three::Three;
use latch_core::three::vrm::{Constraint, Constraints, Follow, Matrices};
use latch_value::Value;
use latch_value::number::to_number;

const EXTENSION: &str = "VRMC_node_constraint";

/// `_import`: a constraint for each node that has one (a roll before an aim before a rotation),
/// then the scene's matrices and their rest.
pub fn constraints(three: &Three, mw: &mut Matrices, parts: &Parts<'_>) -> Result<Option<Constraints>, String> {
    if !uses(parts.json, EXTENSION) {
        return Ok(None);
    }
    let mut found = Vec::new();
    for (i, node) in list(field(parts.json, "nodes")).iter().enumerate() {
        let Some(ext) = obj(node).and_then(|n| obj(field(n, "extensions"))).map(|e| field(e, EXTENSION)) else {
            continue;
        };
        let Some(ext) = obj(ext) else { continue };
        if !text(field(ext, "specVersion")).is_some_and(|v| SPEC_VERSIONS.contains(&v)) {
            continue;
        }
        let def = field(ext, "constraint");
        for kind in ["roll", "aim", "rotation"] {
            let d = read(def, kind)?;
            if d.is_nullish() {
                continue;
            }
            let Some(source) = parts.any_node(read(d, "source")?)? else {
                return Err("Cannot read properties of undefined (reading 'parent')".into());
            };
            let weight = match read(d, "weight")? {
                w if w.is_nullish() => 1.0,
                w => to_number(w),
            };
            let follow = match kind {
                "roll" => roll(d),
                "aim" => aim(d),
                _ => Follow::Rotation,
            };
            found.push(Constraint::new(parts.node(&Value::Num(i as f64))?, source, weight, follow));
            break;
        }
    }
    mw.update_matrix_world(three, parts.scene, false);
    Constraints::new(three, found).map(Some)
}

/// `rollAxis`: X unless it says; a name three-vrm doesn't know is no axis.
fn roll(def: &Value) -> Follow {
    let axis = read(def, "rollAxis").unwrap_or(&Value::Undefined);
    let on = |name: &str| if text(axis) == Some(name) { 1.0 } else { 0.0 };
    Follow::Roll(if axis.is_nullish() { [1.0, 0.0, 0.0] } else { [on("X"), on("Y"), on("Z")] })
}

/// `aimAxis`: PositiveX unless it says.
fn aim(def: &Value) -> Follow {
    let axis = read(def, "aimAxis").unwrap_or(&Value::Undefined);
    let on = |positive: &str, negative: &str| match text(axis) {
        Some(a) if a == positive => 1.0,
        Some(a) if a == negative => -1.0,
        _ => 0.0,
    };
    Follow::Aim(if axis.is_nullish() {
        [1.0, 0.0, 0.0]
    } else {
        [on("PositiveX", "NegativeX"), on("PositiveY", "NegativeY"), on("PositiveZ", "NegativeZ")]
    })
}
