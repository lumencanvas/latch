//! `@hackbuild/retarget`'s three.js adapter (`skeletonFromObject3D`, `sampleAnimationClip`): a
//! model's bones as a skeleton at rest, and a clip played on them by three's mixer, read 30 times a
//! second.

use crate::avatar::load::subtree;
use latch_core::three::Three;
use latch_core::three::animation::{Mixer, clip_id};
use latch_core::three::math::{M4, Quat, V3, apply_m4, decompose, invert, multiply, quat_multiply, scale};
use latch_core::three::vrm::Matrices;
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round};
use organic::Vec3;
use retarget::{Clip, Skeleton};
use std::collections::{HashMap, HashSet};

const FPS: f64 = 30.0;
/// three's `LoopOnce`.
const LOOP_ONCE: f64 = 2200.0;
const IDENTITY: M4 = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];

/// A skeleton read from a model, with the objects behind its joints (`SceneSkeleton`).
pub struct Scene {
    pub skeleton: Skeleton,
    nodes: Vec<u32>,
    /// How each joint's own place becomes the skeleton's.
    spaces: Vec<Space>,
}

enum Space {
    /// A root joint is kept in the model's space: its parent's transform there, and its turn alone.
    Root(M4, Quat),
    /// Any other's offset is scaled as its parent is (an armature at 0.01 reads in one unit).
    Scaled(f64),
}

impl Space {
    fn place(&self, p: V3, q: Quat) -> (V3, Quat) {
        match self {
            Space::Root(m, turn) => (apply_m4(p, m), quat_multiply(*turn, q)),
            Space::Scaled(s) => (scale(p, *s), q),
        }
    }
}

fn vec3([x, y, z]: V3) -> Vec3 {
    Vec3 { x, y, z }
}

fn turn([x, y, z, w]: Quat) -> organic::Quat {
    organic::Quat { x, y, z, w }
}

/// An object's own position and turn.
fn local(three: &Three, o: u32) -> (V3, Quat) {
    three.get(o).map_or(([f64::NAN; 3], [f64::NAN; 4]), |i| (i.vec_num("position"), i.quat()))
}

fn text(three: &Three, o: u32, key: &str) -> String {
    match three.get(o).map(|i| i.get(key)) {
        Some(Value::Str(s)) => s.clone(),
        _ => String::new(),
    }
}

/// `skeletonFromObject3D(root)`: its bones, or everything under it in a model that has none, at
/// rest as they stand.
pub fn skeleton(three: &Three, root: u32) -> Scene {
    let all = subtree(three, root);
    let bones: Vec<u32> = all.iter().copied().filter(|&o| three.get(o).is_some_and(|i| i.kind == "Bone")).collect();
    let nodes = if bones.is_empty() { all.into_iter().filter(|&o| o != root).collect() } else { bones };
    let index: HashMap<u32, usize> = nodes.iter().enumerate().map(|(i, &o)| (o, i)).collect();
    let mut mw = Matrices::default();
    mw.update_matrix_world(three, root, true);
    let inverse = invert(&mw.world(root));
    let world_scale = |o: u32| decompose(&mw.world(o)).2[0];
    let root_scale = Some(world_scale(root)).filter(|s| *s != 0.0 && !s.is_nan()).unwrap_or(1.0);
    let (mut parents, mut spaces) = (Vec::new(), Vec::new());
    let (mut rest_t, mut rest_r) = (Vec::new(), Vec::new());
    for &o in &nodes {
        let up = three.parent(o);
        let parent = up.and_then(|p| index.get(&p).copied());
        let space = match up {
            Some(p) if parent.is_some() => Space::Scaled(world_scale(p) / root_scale),
            Some(p) if p != root => {
                let m = multiply(&inverse, &mw.world(p));
                Space::Root(m, decompose(&m).1)
            }
            _ => Space::Root(IDENTITY, decompose(&IDENTITY).1),
        };
        let (p, q) = local(three, o);
        let (p, q) = space.place(p, q);
        parents.push(parent);
        spaces.push(space);
        rest_t.push(vec3(p));
        rest_r.push(turn(q));
    }
    let names = nodes.iter().map(|&o| text(three, o, "name")).collect();
    Scene { skeleton: Skeleton { names, parents, rest_t, rest_r }, nodes, spaces }
}

/// `sampleAnimationClip(anim, root, scene)`: `clip` played once on `root` and held at its end; the
/// model is left as it stood.
///
/// # Errors
/// A track three can't bind.
pub fn sample(three: &mut Three, root: u32, scene: &Scene, clip: &Value) -> Result<Clip, String> {
    let (Some(id), Some(anim)) = (clip_id(clip), three.clip(clip)) else { return Err("the clip is gone".into()) };
    let saved: Vec<(V3, Quat)> = scene.nodes.iter().map(|&o| local(three, o)).collect();
    let moved: HashSet<&str> = anim.tracks.iter().filter_map(|t| t.name.strip_suffix(".position")).collect();
    let moves = scene
        .nodes
        .iter()
        .map(|&o| moved.contains(text(three, o, "name").as_str()) || moved.contains(text(three, o, "uuid").as_str()))
        .collect();
    let frames = js_max(2.0, js_round(anim.duration * FPS) + 1.0) as usize;
    let mut out = Clip { times: Vec::new(), rotations: Vec::new(), translations: Vec::new(), moves };

    let mut mixer = Mixer::new(root);
    let action = mixer.clip_action(three, id)?;
    if let Some(a) = action {
        mixer.set_loop(a, LOOP_ONCE, 1.0);
        mixer.set_clamp_when_finished(a, true);
        mixer.play(three, a)?;
    }
    for f in 0..frames {
        let t = js_min(anim.duration, f as f64 / FPS);
        mixer.set_time(three, t);
        let (places, turns) = scene
            .nodes
            .iter()
            .zip(&scene.spaces)
            .map(|(&o, space)| {
                let (p, q) = local(three, o);
                let (p, q) = space.place(p, q);
                (vec3(p), turn(q))
            })
            .unzip();
        out.times.push(t);
        out.translations.push(places);
        out.rotations.push(turns);
    }
    mixer.stop_all_action(three);
    mixer.uncache_root(three);
    for (&o, (p, q)) in scene.nodes.iter().zip(&saved) {
        if let Some(item) = three.get_mut(o) {
            item.set_nums("position", p);
            item.set_nums("quaternion", q);
        }
    }
    Ok(out)
}
