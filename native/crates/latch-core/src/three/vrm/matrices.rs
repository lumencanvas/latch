//! three's cache of world matrices, as three-vrm reads it.
//!
//! three-vrm reads `matrixWorld` where it is (a spring bone's parent's, a joint's child's) rather
//! than recomputing it, and recomputes only what three's `updateWorldMatrix` would (an object whose
//! matrix changed, or under one that did). So the cache is kept here as three keeps it: a native
//! object's world matrix is otherwise computed fresh from its parents ([`Three::world_matrix`]),
//! which is what the cache holds only once something has updated it.

use crate::three::Three;
use crate::three::math::{self, M4, Quat, V3};
use std::collections::{HashMap, HashSet};

/// Each object's `matrix` and `matrixWorld` as three caches them, with `matrixWorldNeedsUpdate`
/// and `matrixAutoUpdate` (off for a spring bone's joint). An object not here has three's
/// defaults: identity matrices, no update pending, its matrix kept up to date.
#[derive(Debug, Default)]
pub struct Matrices {
    world: HashMap<u32, M4>,
    local: HashMap<u32, M4>,
    needs: HashSet<u32>,
    manual: HashSet<u32>,
    /// Each spring collider's offset and `colliderMatrix`, which three-vrm refreshes only when
    /// `updateWorldMatrix` reaches it (`updateMatrixWorld` doesn't).
    colliders: HashMap<u32, (V3, M4)>,
}

impl Matrices {
    /// `object.matrixWorld`.
    pub fn world(&self, id: u32) -> M4 {
        self.world.get(&id).copied().unwrap_or(math::IDENTITY)
    }

    /// `object.matrix`.
    pub fn local(&self, id: u32) -> M4 {
        self.local.get(&id).copied().unwrap_or(math::IDENTITY)
    }

    /// `object.updateMatrix()`.
    pub fn update_matrix(&mut self, three: &Three, id: u32) {
        let Some(item) = three.get(id) else { return };
        self.local.insert(id, math::compose(item.vec_num("position"), item.quat(), item.vec_num("scale")));
        self.needs.insert(id);
    }

    /// `object.matrixWorld.copy(m)`, or changed in place.
    pub fn set_world(&mut self, id: u32, m: M4) {
        self.world.insert(id, m);
    }

    /// `new VRMSpringBoneCollider(shape)`.
    pub fn add_collider(&mut self, id: u32, offset: V3) {
        self.colliders.insert(id, (offset, math::IDENTITY));
    }

    /// `collider.colliderMatrix`: its world matrix, moved to its offset.
    pub fn collider(&self, id: u32) -> M4 {
        self.colliders.get(&id).map_or(math::IDENTITY, |c| c.1)
    }

    /// `matrixAutoUpdate = false`.
    pub fn set_manual(&mut self, id: u32) {
        self.manual.insert(id);
    }

    /// `matrixWorld.multiplyMatrices(parent.matrixWorld, matrix)`, or the matrix at the top.
    fn recompute(&mut self, three: &Three, id: u32) {
        let local = self.local(id);
        let world = match three.parent(id) {
            Some(p) => math::multiply(&self.world(p), &local),
            None => local,
        };
        self.world.insert(id, world);
    }

    /// `object.updateWorldMatrix(updateParents, updateChildren)`.
    pub fn update_world_matrix(&mut self, three: &Three, id: u32, parents: bool, children: bool) {
        self.update_world_matrix_forced(three, id, parents, children, false);
    }

    fn update_world_matrix_forced(&mut self, three: &Three, id: u32, parents: bool, children: bool, force: bool) {
        if parents && let Some(p) = three.parent(id) {
            self.update_world_matrix_forced(three, p, true, false, false);
        }
        if !self.manual.contains(&id) {
            self.update_matrix(three, id);
        }
        let mut force = force;
        if self.needs.contains(&id) || force {
            self.recompute(three, id);
            self.needs.remove(&id);
            force = true;
        }
        if children {
            let kids = three.get(id).map(|i| i.children.clone()).unwrap_or_default();
            for c in kids {
                self.update_world_matrix_forced(three, c, false, true, force);
            }
        }
        if !self.colliders.is_empty() {
            let me = self.world(id);
            if let Some(([x, y, z], m)) = self.colliders.get_mut(&id) {
                *m = me;
                m[12] = me[0] * *x + me[4] * *y + me[8] * *z + me[12];
                m[13] = me[1] * *x + me[5] * *y + me[9] * *z + me[13];
                m[14] = me[2] * *x + me[6] * *y + me[10] * *z + me[14];
            }
        }
    }

    /// `object.updateMatrixWorld(force)`.
    pub fn update_matrix_world(&mut self, three: &Three, id: u32, force: bool) {
        if !self.manual.contains(&id) {
            self.update_matrix(three, id);
        }
        let mut force = force;
        if self.needs.contains(&id) || force {
            self.recompute(three, id);
            self.needs.remove(&id);
            force = true;
        }
        let kids = three.get(id).map(|i| i.children.clone()).unwrap_or_default();
        for c in kids {
            self.update_matrix_world(three, c, force);
        }
    }

    /// `object.getWorldPosition(v)`.
    pub fn world_position(&mut self, three: &Three, id: u32) -> V3 {
        self.update_world_matrix(three, id, true, false);
        let m = self.world(id);
        [m[12], m[13], m[14]]
    }

    /// `object.getWorldQuaternion(q)`.
    pub fn world_quat(&mut self, three: &Three, id: u32) -> Quat {
        self.update_world_matrix(three, id, true, false);
        world_rotation(&self.world(id))
    }

    /// What an object let go of keeps nothing here.
    pub fn forget(&mut self, ids: &[u32]) {
        for id in ids {
            self.world.remove(id);
            self.local.remove(id);
            self.needs.remove(id);
            self.manual.remove(id);
            self.colliders.remove(id);
        }
    }
}

/// `matrixWorld.decompose`'s rotation.
pub fn world_rotation(m: &M4) -> Quat {
    math::decompose(m).1
}

/// `object.quaternion.copy(q)`.
pub fn set_quat(three: &mut Three, id: u32, q: Quat) {
    if let Some(item) = three.get_mut(id) {
        item.set_nums("quaternion", &q);
    }
}
