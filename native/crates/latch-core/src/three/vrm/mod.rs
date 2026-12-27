//! A loaded VRM 1.0 as three-vrm 3.6.1 runs it (`@pixiv/three-vrm`, which `@hackbuild/avatar`'s
//! `vrmHook` registers): the normalized humanoid rig that drives the model's bones, the expression
//! manager over morph target binds, and the spring bones. The loader (latch-net's avatar module)
//! builds one from the file; [`Avatars`] runs each live one at the end of the frame
//! (`updateAvatars`, services/visual/avatars.ts).
//!
//! Natively only what a VRM 1.0 file with morph target expressions and plain spring bones needs:
//! a file with look-at, colliders, joint limits, a spring centre, node constraints, MToon
//! materials or material and texture expressions fails to load as not native yet (the loader
//! checks).

mod avatars;
mod expressions;
mod humanoid;
mod ik;
mod matrices;
mod springs;

pub use avatars::{Avatar, Avatars, Cue, Release, Source};
pub use expressions::{Expression, Expressions, MorphBind, Override};
pub use humanoid::{HUMAN_BONES, Humanoid, bone_parent};
pub use ik::{look_at_chain, rotate_world, solve_two_bone};
pub use matrices::Matrices;
pub use springs::{Joint, JointSettings, Springs};

use super::Three;

/// `VRM`: what `vrm.update(dt)` runs, in its order.
#[derive(Debug)]
pub struct Vrm {
    /// `vrm.scene`: the file's scene, holding the model, the rig and the expressions.
    pub scene: u32,
    pub humanoid: Humanoid,
    pub expressions: Option<Expressions>,
    pub springs: Option<Springs>,
}

impl Vrm {
    /// `vrm.update(delta)`: the humanoid, the expressions, the spring bones.
    pub fn update(&mut self, three: &mut Three, mw: &mut Matrices, delta: f64) {
        self.humanoid.update(three, mw);
        if let Some(e) = &self.expressions {
            e.update(three);
        }
        if let Some(s) = &mut self.springs {
            s.update(three, mw, delta);
        }
    }

    /// The expression names, as registered (`expressionManager.expressions`).
    pub fn expression_names(&self) -> Vec<String> {
        self.expressions.as_ref().map(|e| e.list.iter().map(|x| x.name.clone()).collect()).unwrap_or_default()
    }
}
