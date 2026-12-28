//! A loaded VRM as three-vrm 3.6.1 runs it (`@pixiv/three-vrm`, which `@hackbuild/avatar`'s
//! `vrmHook` registers): the normalized humanoid rig that drives the model's bones, the expression
//! manager over its binds, the toon materials' moving textures, and the spring bones. The loader (latch-net's avatar module)
//! builds one from the file; [`Avatars`] runs each live one at the end of the frame
//! (`updateAvatars`, services/visual/avatars.ts).

mod avatars;
mod binds;
mod colliders;
mod constraints;
mod expressions;
mod humanoid;
mod ik;
mod limits;
mod look_at;
mod materials;
mod matrices;
mod springs;

pub use avatars::{Avatar, Avatars, Cue, Release, Source};
pub use binds::{Bind, ColorBind, MorphBind, TextureBind};
pub use colliders::{Collider, Shape};
pub use constraints::{Constraint, Constraints, Follow};
pub use expressions::{Expression, Expressions, Override};
pub use humanoid::{HUMAN_BONES, Humanoid, bone_parent};
pub use ik::{look_at_chain, rotate_world, solve_two_bone};
pub use limits::{Limit, Reach};
pub use look_at::LookAt;
pub use matrices::{Matrices, set_quat};
pub use springs::{Joint, JointSettings, Springs};

use super::Three;

/// `VRM`: what `vrm.update(dt)` runs, in its order.
#[derive(Debug)]
pub struct Vrm {
    /// The avatar's object: the file's scene (`vrm.scene`), holding the model, the rig and the
    /// expressions, or for a 0.x the group that has it beside a rig of LATCH's.
    pub root: u32,
    pub humanoid: Humanoid,
    pub expressions: Option<Expressions>,
    pub look_at: Option<LookAt>,
    pub constraints: Option<Constraints>,
    pub springs: Option<Springs>,
    /// `vrm.materials`: the MToon materials.
    pub materials: Vec<u32>,
}

impl Vrm {
    /// `vrm.update(delta)`: the humanoid, look-at, the expressions, the constraints, the spring bones,
    /// the materials.
    pub fn update(&mut self, three: &mut Three, mw: &mut Matrices, delta: f64) {
        self.humanoid.update(three, mw);
        if let Some(l) = &mut self.look_at {
            l.update(three, self.expressions.as_mut());
        }
        if let Some(e) = &self.expressions {
            e.update(three);
        }
        if let Some(c) = &self.constraints {
            c.update(three, mw);
        }
        if let Some(s) = &mut self.springs {
            s.update(three, mw, delta);
        }
        for &m in &self.materials {
            materials::update(three, m, delta);
        }
    }

    /// The expression names, as registered (`expressionManager.expressions`).
    pub fn expression_names(&self) -> Vec<String> {
        self.expressions.as_ref().map(|e| e.list.iter().map(|x| x.name.clone()).collect()).unwrap_or_default()
    }
}

/// `traverseAncestorsFromRoot(object, …)`: the objects above `object` from the top, then itself.
fn from_root(three: &Three, object: u32) -> Vec<u32> {
    let mut chain = vec![object];
    let mut head = object;
    while let Some(p) = three.parent(head) {
        chain.push(p);
        head = p;
    }
    chain.reverse();
    chain
}
