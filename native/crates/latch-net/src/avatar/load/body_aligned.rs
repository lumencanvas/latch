//! LATCH's `unifyRig` for a VRM 0.x (registry/characters/avatar/load.ts): the model faces −Z in its
//! file and is turned round to the camera, so its own normalized bones face the other way from every
//! character node's. `toVrm` (`@hackbuild/avatar/vrm`) gives it a skeleton at rest with the body as it
//! stands now, which drives the model's bones from here on.

use super::faces::found;
use super::{expressions, meshes_under};
use latch_core::three::Three;
use latch_core::three::vrm::{Humanoid, Matrices, Vrm};
use latch_value::Value;

/// `vrm` with that skeleton: the model and it in one group, the avatar's object from here on.
pub fn body_aligned(three: &mut Three, mw: &mut Matrices, vrm: Vrm) -> Vrm {
    mw.update_matrix_world(three, vrm.root, true);
    let humanoid = Humanoid::new(three, mw, vrm.humanoid.raw.clone());
    let group = three.make("Group");
    three.add(group, vrm.root);
    three.add(group, humanoid.root);
    // `toVrm`'s own faces, from the names of the model's morph targets: in the group, though the
    // file's are the ones that play.
    let mut names: Vec<String> = Vec::new();
    for mesh in meshes_under(three, vrm.root) {
        let Some(Value::Object(targets)) = three.get(mesh).map(|i| i.get("morphTargetDictionary")) else { continue };
        for name in targets.keys() {
            if !names.contains(name) {
                names.push(name.clone());
            }
        }
    }
    for face in found(&names) {
        expressions::object(three, group, face);
    }
    // Clip Player finds a model's clips on the avatar's object.
    let clips = three.get_mut(vrm.root).map(|scene| {
        let clips = scene.get("animations").clone();
        scene.set("animations", Value::array(Vec::new()));
        clips
    });
    if let Some(item) = three.get_mut(group) {
        item.set("name", Value::Str("avatar".into()));
        item.set("animations", clips.unwrap_or(Value::Undefined));
    }
    Vrm { root: group, humanoid, ..vrm }
}
