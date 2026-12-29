//! Node constraints (`VRMC_node_constraint`): a bone that follows another, as a sleeve's twist bone
//! follows the forearm.

use super::matrices::{Matrices, set_quat, world_rotation};
use crate::three::math::{self, Quat, V3, apply_quat, from_unit_vectors, quat_invert, quat_multiply, quat_slerp, sub};
use crate::three::{Item, Three};
use std::collections::{HashMap, HashSet};

const IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];

/// How a constrained bone follows its source.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Follow {
    /// `VRMRollConstraint`: its turn about an axis of the bone.
    Roll(V3),
    /// `VRMAimConstraint`: an axis of the bone pointed at it.
    Aim(V3),
    /// `VRMRotationConstraint`: its rotation.
    Rotation,
}

#[derive(Debug)]
pub struct Constraint {
    pub destination: u32,
    pub source: u32,
    pub weight: f64,
    pub follow: Follow,
    /// The bone's rotation at rest, and what's worked out from it and the source's: a roll's
    /// `_invSrcRestQuatMulDstRestQuat`, a rotation's `_invSrcRestQuat`.
    rest: Quat,
    from_source: Quat,
}

fn quat(three: &Three, id: u32) -> Quat {
    three.get(id).map_or(IDENTITY, Item::quat)
}

impl Constraint {
    pub fn new(destination: u32, source: u32, weight: f64, follow: Follow) -> Constraint {
        Constraint { destination, source, weight, follow, rest: IDENTITY, from_source: IDENTITY }
    }

    /// `setInitState()`.
    fn set_init_state(&mut self, three: &Three) {
        self.rest = quat(three, self.destination);
        let inv = quat_invert(quat(three, self.source));
        self.from_source = match self.follow {
            Follow::Roll(_) => quat_multiply(inv, self.rest),
            _ => inv,
        };
    }

    /// `update()`.
    fn update(&self, three: &mut Three, mw: &mut Matrices) {
        let target = match self.follow {
            Follow::Rotation => quat_multiply(self.rest, quat_multiply(self.from_source, quat(three, self.source))),
            Follow::Roll(axis) => {
                let delta = quat_multiply(quat_invert(self.rest), quat(three, self.source));
                let delta = quat_multiply(delta, self.from_source);
                let swung = from_unit_vectors(apply_quat(axis, delta), axis);
                quat_multiply(quat_multiply(self.rest, swung), delta)
            }
            Follow::Aim(axis) => {
                mw.update_world_matrix(three, self.destination, true, false);
                mw.update_world_matrix(three, self.source, true, false);
                let parent = three.parent(self.destination).map_or(IDENTITY, |p| world_rotation(&mw.world(p)));
                let from = apply_quat(apply_quat(axis, self.rest), parent);
                let at = |id: u32| {
                    let m = mw.world(id);
                    [m[12], m[13], m[14]]
                };
                let to = math::normalize(sub(at(self.source), at(self.destination)));
                let q = quat_multiply(quat_invert(parent), from_unit_vectors(from, to));
                quat_multiply(quat_multiply(q, parent), self.rest)
            }
        };
        set_quat(three, self.destination, quat_slerp(self.rest, target, self.weight));
    }

    /// What it goes by, updated first: its source, and an aim's bone's parent.
    fn dependencies(&self, three: &Three) -> Vec<u32> {
        let mut deps = vec![self.source];
        if let (Follow::Aim(_), Some(p)) = (self.follow, three.parent(self.destination))
            && p != self.source
        {
            deps.push(p);
        }
        deps
    }
}

/// `VRMNodeConstraintManager`: the constraints, each run after those it depends on.
#[derive(Debug)]
pub struct Constraints {
    list: Vec<Constraint>,
}

impl Constraints {
    /// `addConstraint` for each and `setInitState()`: in the order they run, which the skeleton
    /// settles once (three-vrm works it out again each frame).
    ///
    /// # Errors
    /// Constraints that depend on each other in a circle.
    pub fn new(three: &Three, list: Vec<Constraint>) -> Result<Constraints, String> {
        let on: HashMap<u32, usize> = list.iter().enumerate().map(|(i, c)| (c.destination, i)).collect();
        let mut order = Vec::new();
        let mut tried = HashSet::new();
        for i in 0..list.len() {
            place(three, &list, &on, i, &mut tried, &mut order)?;
        }
        let mut list: Vec<Option<Constraint>> = list.into_iter().map(Some).collect();
        let mut list: Vec<Constraint> = order.iter().filter_map(|&i| list[i].take()).collect();
        for c in &mut list {
            c.set_init_state(three);
        }
        Ok(Constraints { list })
    }

    /// `update()`.
    pub fn update(&self, three: &mut Three, mw: &mut Matrices) {
        for c in &self.list {
            c.update(three, mw);
        }
    }
}

/// `_processConstraint`: `i` into `order`, after the constraints on what it depends on and on
/// everything above that.
fn place(
    three: &Three,
    list: &[Constraint],
    on: &HashMap<u32, usize>,
    i: usize,
    tried: &mut HashSet<usize>,
    order: &mut Vec<usize>,
) -> Result<(), String> {
    if order.contains(&i) {
        return Ok(());
    }
    if !tried.insert(i) {
        return Err("VRMNodeConstraintManager: Circular dependency detected while updating constraints".into());
    }
    for dep in list[i].dependencies(three) {
        for o in super::from_root(three, dep) {
            if let Some(&k) = on.get(&o) {
                place(three, list, on, k, tried, order)?;
            }
        }
    }
    order.push(i);
    Ok(())
}
