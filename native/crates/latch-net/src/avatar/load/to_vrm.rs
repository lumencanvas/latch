//! `toVrm` (`@hackbuild/avatar/vrm`): a skeleton at rest with the body over a model's own bones, which
//! drives them, with faces from the names of the model's morph targets and eyes that look. The model
//! and it sit in one group, the avatar's object from here on. LATCH's `unifyRig`
//! (registry/characters/avatar/load.ts) gives one to every character whose bones aren't in the body's
//! frame already: GLB and FBX rigs, and a VRM 0.x.

use super::faces::{Face, found};
use super::{expressions, meshes_under};
use latch_core::three::Three;
use latch_core::three::vrm::{Bind, Expression, Expressions, Humanoid, LookAt, Matrices, MorphBind, Override, Vrm};
use latch_value::Value;
use latch_value::number::to_number;
use std::collections::HashMap;

/// `toVrm({ root, bones })`: `bones` are the model's own, by VRM's names.
pub fn to_vrm(three: &mut Three, mw: &mut Matrices, root: u32, bones: HashMap<&'static str, u32>) -> Vrm {
    mw.update_matrix_world(three, root, true);
    let humanoid = Humanoid::new(three, mw, bones);
    let group = three.make("Group");
    if let Some(item) = three.get_mut(group) {
        item.set("name", Value::Str("avatar".into()));
    }
    three.add(group, root);
    three.add(group, humanoid.root);

    let targets: Vec<(u32, Value)> = meshes_under(three, root)
        .into_iter()
        .filter_map(|m| Some((m, three.get(m)?.get("morphTargetDictionary").clone())))
        .collect();
    let mut names: Vec<String> = Vec::new();
    for (_, targets) in &targets {
        let Value::Object(targets) = targets else { continue };
        for name in targets.keys() {
            if !names.contains(name) {
                names.push(name.clone());
            }
        }
    }
    let mut manager = Expressions::default();
    for Face { name, morphs } in found(&names) {
        let mut binds = Vec::new();
        for (morph, weight) in morphs {
            for (mesh, targets) in &targets {
                if let Value::Object(targets) = targets
                    && let Some(at) = targets.get(&morph)
                {
                    let index = to_number(at);
                    binds.push(Bind::Morph(MorphBind { primitives: vec![*mesh], index, weight }));
                }
            }
        }
        expressions::object(three, group, name);
        manager.list.push(Expression {
            name: name.to_owned(),
            weight: 0.0,
            is_binary: false,
            // These rigs' smiles often close the eyes already: a blink on top goes through the lids.
            override_blink: if matches!(name, "happy" | "relaxed") { Override::Blend } else { Override::None },
            override_look_at: Override::None,
            override_mouth: Override::None,
            binds,
        });
    }

    let sees = ["leftEye", "rightEye", "head"].iter().all(|b| humanoid.raw.contains_key(b));
    let look_at = sees.then(|| LookAt::by_bones(three, mw, &humanoid, false));
    Vrm {
        root: group,
        humanoid,
        expressions: Some(manager),
        look_at,
        constraints: None,
        springs: None,
        materials: Vec::new(),
    }
}

/// `vrm`, a 0.x, with such a skeleton: it faces −Z in its file and is turned round to the camera, so
/// its own normalized bones face the other way from every character node's. Its faces, springs and eyes
/// run as before.
pub fn body_aligned(three: &mut Three, mw: &mut Matrices, vrm: Vrm) -> Vrm {
    let rig = to_vrm(three, mw, vrm.root, vrm.humanoid.raw.clone());
    // Clip Player finds a model's clips on the avatar's object.
    let clips = three.get_mut(vrm.root).map(|scene| {
        let clips = scene.get("animations").clone();
        scene.set("animations", Value::array(Vec::new()));
        clips
    });
    if let Some(group) = three.get_mut(rig.root) {
        group.set("animations", clips.unwrap_or(Value::Undefined));
    }
    Vrm { root: rig.root, humanoid: rig.humanoid, ..vrm }
}
