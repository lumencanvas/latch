//! The shapes a spring bone's tail keeps out of, or stays inside.

use crate::three::math::{self, M4, V3, apply_m4, dot, scale, sub};

/// `VRMSpringBoneCollider`: a shape on an object. Its offset and its world matrix
/// (`colliderMatrix`) are in [`super::Matrices`], which refreshes that when three-vrm does.
#[derive(Debug)]
pub struct Collider {
    pub object: u32,
    pub shape: Shape,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    Sphere {
        radius: f64,
        inside: bool,
    },
    /// `along`: its tail, from its offset.
    Capsule {
        radius: f64,
        along: V3,
        inside: bool,
    },
    Plane {
        normal: V3,
    },
}

impl Shape {
    /// `calculateCollision(colliderMatrix, position, radius, target)`: how far `at` (a ball of
    /// `radius`) is from the shape, below 0 when it's in it, and the way out.
    pub fn collide(&self, m: &M4, at: V3, radius: f64) -> (f64, V3) {
        let origin = [m[12], m[13], m[14]];
        match *self {
            Shape::Sphere { radius: r, inside } => out_of_round(sub(at, origin), radius, r, inside),
            Shape::Capsule { radius: r, along, inside } => {
                let along = sub(apply_m4(along, m), origin);
                let length_sq = math::length_sq(along);
                let to = sub(at, origin);
                let d = dot(along, to);
                // From the nearest point of its line.
                let to = if d <= 0.0 {
                    to
                } else if length_sq <= d {
                    sub(to, along)
                } else {
                    sub(to, scale(along, d / length_sq))
                };
                out_of_round(to, radius, r, inside)
            }
            Shape::Plane { normal } => {
                let to = [-origin[0] + at[0], -origin[1] + at[1], -origin[2] + at[2]];
                let n = math::normalize(math::normalize(math::apply_normal(normal, m)));
                (dot(to, n) - radius, n)
            }
        }
    }
}

/// `to` (from the shape's nearest centre) against a round shape of radius `r`.
fn out_of_round(to: V3, radius: f64, r: f64, inside: bool) -> (f64, V3) {
    let length = math::length(to);
    let distance = if inside { r - radius - length } else { length - radius - r };
    let mut way = to;
    if distance < 0.0 {
        way = scale(way, 1.0 / length);
        if inside {
            way = [-way[0], -way[1], -way[2]];
        }
    }
    (distance, way)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ball_is_pushed_out_of_a_sphere_and_back_into_one_it_stays_inside() {
        let m = math::compose([0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0], [1.0; 3]);
        let out = Shape::Sphere { radius: 0.5, inside: false };
        assert_eq!(out.collide(&m, [0.0, 1.25, 0.0], 0.125), (-0.375, [0.0, 1.0, 0.0]));
        assert!(out.collide(&m, [0.0, 2.0, 0.0], 0.125).0 > 0.0);
        let within = Shape::Sphere { radius: 0.5, inside: true };
        assert_eq!(within.collide(&m, [0.0, 1.5, 0.0], 0.125), (-0.125, [-0.0, -1.0, -0.0]));
    }

    #[test]
    fn a_capsule_is_measured_from_the_nearest_point_of_its_line() {
        let c = Shape::Capsule { radius: 0.25, along: [0.0, 1.0, 0.0], inside: false };
        let m = math::IDENTITY;
        assert_eq!(c.collide(&m, [1.0, 0.5, 0.0], 0.0).0, 0.75);
        assert_eq!(c.collide(&m, [0.0, -1.0, 0.0], 0.0).0, 0.75);
        assert_eq!(c.collide(&m, [0.0, 2.0, 0.0], 0.0).0, 0.75);
    }

    #[test]
    fn a_plane_pushes_along_its_normal() {
        let p = Shape::Plane { normal: [0.0, 0.0, 1.0] };
        assert_eq!(p.collide(&math::IDENTITY, [3.0, 2.0, -0.5], 0.25), (-0.75, [0.0, 0.0, 1.0]));
    }
}
