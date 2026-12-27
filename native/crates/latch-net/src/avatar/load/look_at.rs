//! `VRMLookAtLoaderPlugin`: how the eyes turn. Its range maps say how far for an angle; with no
//! target there's no angle, so they aren't read ([`LookAt`]).

use crate::model::gltf::{field, obj, text};
use latch_core::three::Three;
use latch_core::three::vrm::{Humanoid, LookAt, Matrices};
use latch_value::Map;

/// `_v1Import`: only for a file with expressions.
pub fn look_at(three: &Three, mw: &Matrices, vrm: &Map, humanoid: &Humanoid, has_expressions: bool) -> Option<LookAt> {
    let schema = field(vrm, "lookAt");
    if !has_expressions || !schema.truthy() {
        return None;
    }
    Some(match obj(schema).and_then(|s| text(field(s, "type"))) {
        Some("expression") => LookAt::by_expressions(),
        _ => LookAt::by_bones(three, mw, humanoid, false),
    })
}
