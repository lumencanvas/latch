//! How far a spring bone may swing (`VRMC_springBone_limit`).

use crate::three::math::{
    self, Quat, V3, apply_quat, clamp, from_unit_vectors, quat_from_axis_angle, quat_invert, quat_multiply,
};
use latch_value::math::{asin, atan2, cos, sin};
use std::f64::consts::PI;

/// `Math.sqrt(Number.EPSILON)`.
const SINGULAR: f64 = 1.490_116_119_384_765_6e-8;

/// The tail kept within `angle` of the bone's rest axis, all round it, or in one plane; or within a
/// pitch and a yaw of it.
#[derive(Clone, Copy, Debug)]
pub enum Reach {
    Cone { angle: f64 },
    Hinge { angle: f64 },
    Spherical { pitch: f64, yaw: f64 },
}

impl Reach {
    pub fn cone(angle: Option<f64>) -> Reach {
        Reach::Cone { angle: clamp(angle.unwrap_or(PI), 0.0, PI) }
    }

    pub fn hinge(angle: Option<f64>) -> Reach {
        Reach::Hinge { angle: clamp(angle.unwrap_or(PI), 0.0, PI) }
    }

    pub fn spherical(pitch: Option<f64>, yaw: Option<f64>) -> Reach {
        Reach::Spherical {
            pitch: clamp(pitch.unwrap_or(PI), 0.0, PI),
            yaw: clamp(yaw.unwrap_or(PI / 2.0), 0.0, PI / 2.0),
        }
    }
}

/// `VRMSpringBoneLimit`.
#[derive(Debug)]
pub struct Limit {
    reach: Reach,
    rotation: Quat,
    /// The limit's own space in the world, and back (`_totalRotationCache`), for this frame.
    space: Quat,
    space_inv: Quat,
}

impl Limit {
    pub fn new(reach: Reach, rotation: Quat) -> Limit {
        let identity = [0.0, 0.0, 0.0, 1.0];
        Limit { reach, rotation, space: identity, space_inv: identity }
    }

    /// `internalPrecalcRotation(worldSpaceInitialRotation, boneAxis)`: its space, whose +Y is the
    /// bone's rest axis.
    pub fn place(&mut self, rest: Quat, bone_axis: V3) {
        let axis = if bone_axis == [0.0, -1.0, 0.0] {
            quat_from_axis_angle([1.0, 0.0, 0.0], PI)
        } else {
            from_unit_vectors([0.0, 1.0, 0.0], bone_axis)
        };
        self.space = quat_multiply(quat_multiply(rest, axis), self.rotation);
        self.space_inv = quat_invert(self.space);
    }

    /// `calculateLimit(tailDir)`: the tail's direction, brought within reach.
    pub fn hold(&self, tail: V3) -> V3 {
        let t = apply_quat(tail, self.space_inv);
        let t = match self.reach {
            Reach::Cone { angle } => cone(t, angle),
            Reach::Hinge { angle } => hinge(t, angle),
            Reach::Spherical { pitch, yaw } => spherical(t, pitch, yaw),
        };
        apply_quat(t, self.space)
    }
}

fn cone([mut x, mut y, mut z]: V3, angle: f64) -> V3 {
    let c = cos(angle);
    if y < c {
        let across = 1.0 - y * y;
        if across < SINGULAR {
            x = 0.0;
            z = (1.0 - c * c).sqrt();
        } else {
            let s = ((1.0 - c * c) / across).sqrt();
            x *= s;
            z *= s;
        }
        y = c;
    }
    [x, y, z]
}

fn hinge([x, y, z]: V3, angle: f64) -> V3 {
    let projected = y * y + z * z;
    if projected < SINGULAR {
        return [0.0, 1.0, 0.0];
    }
    let mut t = [x, y, z];
    if x != 0.0 {
        let s = 1.0 / projected.sqrt();
        t = [0.0, y * s, z * s];
    }
    let c = cos(angle);
    if t[1] < c {
        let side = if t[2] < 0.0 { -1.0 } else { 1.0 };
        t = [t[0], c, (1.0 - c * c).sqrt() * side];
    }
    t
}

fn spherical([x, y, z]: V3, most_pitch: f64, most_yaw: f64) -> V3 {
    let mut pitch = if y < -1.0 + SINGULAR {
        PI
    } else if x.abs() > 1.0 - SINGULAR {
        0.0
    } else {
        atan2(z, y)
    };
    let mut yaw = asin(math::clamp(x, -1.0, 1.0));
    if pitch.abs() > most_pitch {
        pitch = most_pitch * pitch.signum();
    }
    if yaw.abs() > most_yaw {
        yaw = most_yaw * yaw.signum();
    }
    let across = cos(yaw);
    [sin(yaw), across * cos(pitch), across * sin(pitch)]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(a: V3, b: V3) {
        for i in 0..3 {
            assert!((a[i] - b[i]).abs() < 1e-12, "{a:?} {b:?}");
        }
    }

    #[test]
    fn a_tail_past_its_limit_comes_back_to_its_edge() {
        let identity = [0.0, 0.0, 0.0, 1.0];
        let held = |reach, tail| {
            let mut l = Limit::new(reach, identity);
            l.place(identity, [0.0, 1.0, 0.0]);
            l.hold(tail)
        };
        let h = 0.5f64.sqrt();
        near(held(Reach::cone(Some(PI / 4.0)), [1.0, 0.0, 0.0]), [h, h, 0.0]);
        near(held(Reach::cone(Some(PI / 4.0)), [0.0, 1.0, 0.0]), [0.0, 1.0, 0.0]);
        // Straight back: no way round is nearer, so +Z.
        near(held(Reach::cone(Some(PI / 4.0)), [0.0, -1.0, 0.0]), [0.0, h, h]);
        near(held(Reach::hinge(Some(PI / 4.0)), [0.6, 0.0, -0.8]), [0.0, h, -h]);
        near(held(Reach::hinge(None), [1.0, 0.0, 0.0]), [0.0, 1.0, 0.0]);
        near(held(Reach::spherical(Some(0.0), None), [h, 0.0, h]), [h, h, 0.0]);
        near(held(Reach::spherical(None, Some(0.0)), [h, 0.0, h]), [0.0, 0.0, 1.0]);
    }

    #[test]
    fn a_limits_space_follows_the_bones_rest_axis() {
        let identity = [0.0, 0.0, 0.0, 1.0];
        for axis in [[0.0, -1.0, 0.0], [1.0, 0.0, 0.0]] {
            let mut l = Limit::new(Reach::cone(Some(0.0)), identity);
            l.place(identity, axis);
            near(l.hold([0.0, 0.6, 0.8]), axis);
        }
    }
}
