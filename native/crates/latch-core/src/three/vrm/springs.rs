//! The spring bones: hair, skirts and tails that swing behind the body.

use super::colliders::Collider;
use super::limits::Limit;
use super::matrices::{Matrices, set_quat, world_rotation};
use crate::three::math::{
    self, M4, Quat, V3, add_scaled, apply_m4, from_unit_vectors, invert, quat_normalize, scale, sub,
    transform_direction,
};
use crate::three::{Item, Three};
use std::collections::{HashMap, HashSet};

/// A joint's settings.
#[derive(Clone, Copy, Debug)]
pub struct JointSettings {
    /// How thick its tail is, to colliders.
    pub hit_radius: f64,
    pub stiffness: f64,
    pub gravity_power: f64,
    pub gravity_dir: V3,
    pub drag_force: f64,
}

/// `VRMSpringBoneJoint`: a bone swung toward its rest direction, its tail carried on by inertia
/// and gravity, kept out of colliders and within its limit.
#[derive(Debug)]
pub struct Joint {
    pub bone: u32,
    pub child: Option<u32>,
    pub settings: JointSettings,
    /// The object its tail is carried along with: what moves that doesn't swing it.
    pub center: Option<u32>,
    pub limit: Option<Limit>,
    /// Its groups' colliders in order (in [`Springs::colliders`]).
    pub colliders: Vec<usize>,
    /// Its tail, and where that was the frame before, in its centre's space.
    current_tail: V3,
    prev_tail: V3,
    bone_axis: V3,
    world_space_bone_length: f64,
    initial_local_matrix: M4,
    initial_local_rotation: Quat,
    initial_local_child_position: V3,
}

impl Joint {
    /// `new VRMSpringBoneJoint(bone, child, settings)`: the bone's matrix no longer updated by
    /// three.
    pub fn new(mw: &mut Matrices, bone: u32, child: Option<u32>, settings: JointSettings) -> Joint {
        mw.set_manual(bone);
        Joint {
            bone,
            child,
            settings,
            center: None,
            limit: None,
            colliders: Vec::new(),
            current_tail: [0.0; 3],
            prev_tail: [0.0; 3],
            bone_axis: [0.0; 3],
            world_space_bone_length: 0.0,
            initial_local_matrix: math::IDENTITY,
            initial_local_rotation: [0.0, 0.0, 0.0, 1.0],
            initial_local_child_position: [0.0; 3],
        }
    }

    fn parent_world(&self, three: &Three, mw: &Matrices) -> M4 {
        three.parent(self.bone).map_or(math::IDENTITY, |p| mw.world(p))
    }

    /// `_getMatrixCenterToWorld()`.
    fn center_to_world(&self, mw: &Matrices) -> M4 {
        self.center.map_or(math::IDENTITY, |c| mw.world(c))
    }

    /// `_getMatrixWorldToCenter()`.
    fn world_to_center(&self, mw: &Matrices) -> M4 {
        self.center.map_or(math::IDENTITY, |c| invert(&mw.world(c)))
    }

    /// `setInitState()`.
    fn set_init_state(&mut self, three: &Three, mw: &mut Matrices) {
        self.initial_local_matrix = mw.local(self.bone);
        let item = three.get(self.bone);
        self.initial_local_rotation = item.map_or([0.0, 0.0, 0.0, 1.0], Item::quat);
        self.initial_local_child_position = match self.child.and_then(|c| three.get(c)) {
            Some(c) => c.vec_num("position"),
            None => scale(math::normalize(item.map_or([0.0; 3], |i| i.vec_num("position"))), 0.07),
        };
        // The centre's inverse is taken before `bone.localToWorld(v)` updates the chain above the bone,
        // which can hold the centre.
        let to_center = self.world_to_center(mw);
        mw.update_world_matrix(three, self.bone, true, false);
        self.current_tail = apply_m4(apply_m4(self.initial_local_child_position, &mw.world(self.bone)), &to_center);
        self.prev_tail = self.current_tail;
        self.bone_axis = math::normalize(self.initial_local_child_position);
    }

    /// `update(delta)`.
    fn update(&mut self, three: &mut Three, mw: &mut Matrices, colliders: &[Collider], delta: f64) {
        if delta <= 0.0 {
            return;
        }
        // `_calcWorldSpaceBoneLength`.
        let bone_world = mw.world(self.bone);
        let head = [bone_world[12], bone_world[13], bone_world[14]];
        let tail = match self.child {
            Some(c) => {
                let m = mw.world(c);
                [m[12], m[13], m[14]]
            }
            None => apply_m4(self.initial_local_child_position, &bone_world),
        };
        self.world_space_bone_length = math::length(sub(head, tail));
        let parent_world = self.parent_world(three, mw);
        let initial = math::multiply(&parent_world, &self.initial_local_matrix);
        let initial_inv = invert(&initial);
        let position = head;
        if let Some(limit) = &mut self.limit {
            let parent = three.parent(self.bone).map_or([0.0, 0.0, 0.0, 1.0], |_| world_rotation(&parent_world));
            let rest = quat_normalize(math::quat_multiply(parent, self.initial_local_rotation));
            limit.place(rest, self.bone_axis);
        }
        let axis = transform_direction(self.bone_axis, &initial);
        let s = self.settings;
        let inertia = scale(sub(self.current_tail, self.prev_tail), 1.0 - s.drag_force);
        let next =
            [self.current_tail[0] + inertia[0], self.current_tail[1] + inertia[1], self.current_tail[2] + inertia[2]];
        let next = apply_m4(next, &self.center_to_world(mw));
        let next = add_scaled(next, axis, s.stiffness * delta);
        let next = add_scaled(next, s.gravity_dir, s.gravity_power * delta);
        let next = self.at_length(next, position);
        let next = self.collide(mw, colliders, next, position);
        self.prev_tail = self.current_tail;
        self.current_tail = apply_m4(next, &self.world_to_center(mw));
        let to = math::normalize(apply_m4(next, &initial_inv));
        let q = math::quat_multiply(self.initial_local_rotation, from_unit_vectors(self.bone_axis, to));
        set_quat(three, self.bone, q);
        mw.update_matrix(three, self.bone);
        let world = math::multiply(&parent_world, &mw.local(self.bone));
        mw.set_world(self.bone, world);
    }

    /// The tail brought to the bone's length from `head`, within its limit.
    fn at_length(&self, tail: V3, head: V3) -> V3 {
        let mut way = math::normalize(sub(tail, head));
        if let Some(limit) = &self.limit {
            way = limit.hold(way);
        }
        let t = scale(way, self.world_space_bone_length);
        [t[0] + head[0], t[1] + head[1], t[2] + head[2]]
    }

    /// `_collision(tail)`: pushed out of each collider in turn.
    fn collide(&self, mw: &Matrices, colliders: &[Collider], tail: V3, head: V3) -> V3 {
        let mut tail = tail;
        for &c in &self.colliders {
            let c = &colliders[c];
            let (distance, out) = c.shape.collide(&mw.collider(c.object), tail, self.settings.hit_radius);
            if distance < 0.0 {
                tail = self.at_length(add_scaled(tail, out, -distance), head);
            }
        }
        tail
    }

    /// `dependencies`: its bone's parent, then its colliders.
    fn dependencies(&self, three: &Three, colliders: &[Collider]) -> Vec<u32> {
        let mut deps: Vec<u32> = three.parent(self.bone).into_iter().collect();
        for &c in &self.colliders {
            if !deps.contains(&colliders[c].object) {
                deps.push(colliders[c].object);
            }
        }
        deps
    }
}

/// `VRMSpringBoneManager`: the joints in the order added, run parents first.
#[derive(Debug, Default)]
pub struct Springs {
    pub joints: Vec<Joint>,
    pub colliders: Vec<Collider>,
    /// The joints on each bone (`_objectSpringBonesMap`).
    on: HashMap<u32, Vec<usize>>,
    sorted: Vec<usize>,
    ancestors: Vec<u32>,
    dirty: bool,
}

impl Springs {
    /// `addJoint(joint)`.
    pub fn add(&mut self, joint: Joint) {
        self.on.entry(joint.bone).or_default().push(self.joints.len());
        self.joints.push(joint);
        self.dirty = true;
    }

    fn has_joint(&self, o: u32) -> bool {
        self.on.contains_key(&o)
    }

    /// `_sortJoints()`: each joint after those that move it or its colliders; the objects above
    /// them all that move them (`_ancestors`): their lowest common ancestor, then what's under it
    /// down to the first joints.
    fn sort(&mut self, three: &Three) {
        if !self.dirty {
            return;
        }
        let mut order = Vec::new();
        let mut tried = HashSet::new();
        let mut done = HashSet::new();
        let mut ancestors: Vec<u32> = Vec::new();
        for j in 0..self.joints.len() {
            self.insert_sort(three, j, &mut tried, &mut done, &mut order, &mut ancestors);
        }
        self.sorted = order;
        self.ancestors.clear();
        if let Some(lca) = lowest_common_ancestor(three, &ancestors) {
            self.ancestors.push(lca);
            let mut out = Vec::new();
            self.until_joint(three, lca, &mut |o| out.push(o));
            self.ancestors.extend(out);
        }
        self.dirty = false;
    }

    /// `traverseChildrenUntilConditionMet(object, o => joint(o) || (visit(o), false))`.
    fn until_joint(&self, three: &Three, object: u32, visit: &mut dyn FnMut(u32)) {
        let kids = three.get(object).map(|i| i.children.clone()).unwrap_or_default();
        for c in kids {
            if !self.has_joint(c) {
                visit(c);
                self.until_joint(three, c, visit);
            }
        }
    }

    fn insert_sort(
        &self,
        three: &Three,
        j: usize,
        tried: &mut HashSet<usize>,
        done: &mut HashSet<usize>,
        order: &mut Vec<usize>,
        ancestors: &mut Vec<u32>,
    ) {
        if done.contains(&j) || !tried.insert(j) {
            return;
        }
        for dep in self.joints[j].dependencies(three, &self.colliders) {
            let mut met = false;
            let mut ancestor = None;
            for o in super::from_root(three, dep) {
                match self.on.get(&o) {
                    Some(owners) => {
                        met = true;
                        for &k in owners {
                            self.insert_sort(three, k, tried, done, order, ancestors);
                        }
                    }
                    None if !met => ancestor = Some(o),
                    None => {}
                }
            }
            if let Some(a) = ancestor
                && !ancestors.contains(&a)
            {
                ancestors.push(a);
            }
        }
        order.push(j);
        done.insert(j);
    }

    /// `setInitState()`.
    pub fn set_init_state(&mut self, three: &Three, mw: &mut Matrices) {
        self.sort(three);
        for &j in &self.sorted {
            let bone = self.joints[j].bone;
            mw.update_matrix(three, bone);
            mw.update_world_matrix(three, bone, false, false);
            self.joints[j].set_init_state(three, mw);
        }
    }

    /// `update(delta)`.
    pub fn update(&mut self, three: &mut Three, mw: &mut Matrices, delta: f64) {
        self.sort(three);
        for (i, &a) in self.ancestors.iter().enumerate() {
            mw.update_world_matrix(three, a, i == 0, false);
        }
        for k in 0..self.sorted.len() {
            let j = self.sorted[k];
            let bone = self.joints[j].bone;
            mw.update_matrix(three, bone);
            mw.update_world_matrix(three, bone, false, false);
            self.joints[j].update(three, mw, &self.colliders, delta);
            let mut below = Vec::new();
            self.until_joint(three, bone, &mut |o| below.push(o));
            for o in below {
                mw.update_world_matrix(three, o, false, false);
            }
        }
    }
}

/// `lowestCommonAncestor(objects)`.
fn lowest_common_ancestor(three: &Three, objects: &[u32]) -> Option<u32> {
    let mut counts: HashMap<u32, usize> = HashMap::new();
    for &o in objects {
        let mut current = Some(o);
        while let Some(c) = current {
            let n = counts.get(&c).copied().unwrap_or(0) + 1;
            if n == objects.len() {
                return Some(c);
            }
            counts.insert(c, n);
            current = three.parent(c);
        }
    }
    None
}
