//! three.js's vector maths as r187 computes it (`src/math/Matrix4.js`, `Quaternion.js`,
//! `Euler.js`, `Vector3.js`), operation for operation, so the numbers come out with the same bits.
//! A matrix is three's column-major `elements`; a quaternion is `[x, y, z, w]`.
//!
//! `Math.sin` and friends come from `latch_value::math` (V8 isn't correctly rounded, nor is this),
//! so a node that turns an angle into a quaternion is compared within a few ulps.

use latch_value::math::{asin, atan2, cos, sin};

pub type V3 = [f64; 3];
pub type Quat = [f64; 4];
pub type M4 = [f64; 16];

pub const IDENTITY: M4 = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

/// `Object3D.DEFAULT_UP`.
pub const UP: V3 = [0.0, 1.0, 0.0];

pub fn length(v: V3) -> f64 {
    (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
}

pub fn length_sq(v: V3) -> f64 {
    v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
}

/// `normalize()`: `divideScalar(length || 1)`, which multiplies by the reciprocal.
pub fn normalize(v: V3) -> V3 {
    let l = length(v);
    let s = 1.0 / if l == 0.0 || l.is_nan() { 1.0 } else { l };
    [v[0] * s, v[1] * s, v[2] * s]
}

pub fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// `Matrix4.compose(position, quaternion, scale)`.
pub fn compose(p: V3, q: Quat, s: V3) -> M4 {
    let [x, y, z, w] = q;
    let (x2, y2, z2) = (x + x, y + y, z + z);
    let (xx, xy, xz) = (x * x2, x * y2, x * z2);
    let (yy, yz, zz) = (y * y2, y * z2, z * z2);
    let (wx, wy, wz) = (w * x2, w * y2, w * z2);
    let [sx, sy, sz] = s;
    [
        (1.0 - (yy + zz)) * sx,
        (xy + wz) * sx,
        (xz - wy) * sx,
        0.0,
        (xy - wz) * sy,
        (1.0 - (xx + zz)) * sy,
        (yz + wx) * sy,
        0.0,
        (xz + wy) * sz,
        (yz - wx) * sz,
        (1.0 - (xx + yy)) * sz,
        0.0,
        p[0],
        p[1],
        p[2],
        1.0,
    ]
}

/// `Matrix4.multiplyMatrices(a, b)`.
pub fn multiply(a: &M4, b: &M4) -> M4 {
    let mut t = [0.0; 16];
    for r in 0..4 {
        for c in 0..4 {
            // a_r1 * b_1c + a_r2 * b_2c + a_r3 * b_3c + a_r4 * b_4c, left to right.
            t[c * 4 + r] =
                a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
    }
    t
}

/// `Matrix4.determinantAffine()`.
fn determinant_affine(te: &M4) -> f64 {
    let (n11, n12, n13) = (te[0], te[4], te[8]);
    let (n21, n22, n23) = (te[1], te[5], te[9]);
    let (n31, n32, n33) = (te[2], te[6], te[10]);
    n11 * (n22 * n33 - n23 * n32) - n12 * (n21 * n33 - n23 * n31) + n13 * (n21 * n32 - n22 * n31)
}

/// `Matrix4.extractRotation(m)`.
pub fn extract_rotation(m: &M4) -> M4 {
    if determinant_affine(m) == 0.0 {
        return IDENTITY;
    }
    let sx = 1.0 / length([m[0], m[1], m[2]]);
    let sy = 1.0 / length([m[4], m[5], m[6]]);
    let sz = 1.0 / length([m[8], m[9], m[10]]);
    [
        m[0] * sx,
        m[1] * sx,
        m[2] * sx,
        0.0,
        m[4] * sy,
        m[5] * sy,
        m[6] * sy,
        0.0,
        m[8] * sz,
        m[9] * sz,
        m[10] * sz,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ]
}

/// `Matrix4.decompose(position, quaternion, scale)`.
pub fn decompose(te: &M4) -> (V3, Quat, V3) {
    let position = [te[12], te[13], te[14]];
    let det = determinant_affine(te);
    if det == 0.0 {
        return (position, [0.0, 0.0, 0.0, 1.0], [1.0, 1.0, 1.0]);
    }
    let mut sx = length([te[0], te[1], te[2]]);
    let sy = length([te[4], te[5], te[6]]);
    let sz = length([te[8], te[9], te[10]]);
    if det < 0.0 {
        sx = -sx;
    }
    let mut m = *te;
    let (ix, iy, iz) = (1.0 / sx, 1.0 / sy, 1.0 / sz);
    for i in 0..3 {
        m[i] *= ix;
        m[4 + i] *= iy;
        m[8 + i] *= iz;
    }
    (position, quat_from_rotation(&m), [sx, sy, sz])
}

/// `Matrix4.lookAt(eye, target, up)`: the rotation part (the rest of the matrix is left as it was,
/// which for three's scratch `_m1` is whatever it last held; only the rotation is read).
pub fn look_at(eye: V3, target: V3, up: V3) -> M4 {
    let mut z = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
    if length_sq(z) == 0.0 {
        z[2] = 1.0;
    }
    z = normalize(z);
    let mut x = cross(up, z);
    if length_sq(x) == 0.0 {
        if up[2].abs() == 1.0 {
            z[0] += 0.0001;
        } else {
            z[2] += 0.0001;
        }
        z = normalize(z);
        x = cross(up, z);
    }
    x = normalize(x);
    let y = cross(z, x);
    let mut te = IDENTITY;
    te[0] = x[0];
    te[4] = y[0];
    te[8] = z[0];
    te[1] = x[1];
    te[5] = y[1];
    te[9] = z[1];
    te[2] = x[2];
    te[6] = y[2];
    te[10] = z[2];
    te
}

/// `Quaternion.setFromRotationMatrix(m)`.
pub fn quat_from_rotation(te: &M4) -> Quat {
    let (m11, m12, m13) = (te[0], te[4], te[8]);
    let (m21, m22, m23) = (te[1], te[5], te[9]);
    let (m31, m32, m33) = (te[2], te[6], te[10]);
    let trace = m11 + m22 + m33;
    if trace > 0.0 {
        let s = 0.5 / (trace + 1.0).sqrt();
        [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]
    } else if m11 > m22 && m11 > m33 {
        let s = 2.0 * (1.0 + m11 - m22 - m33).sqrt();
        [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]
    } else if m22 > m33 {
        let s = 2.0 * (1.0 + m22 - m11 - m33).sqrt();
        [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]
    } else {
        let s = 2.0 * (1.0 + m33 - m11 - m22).sqrt();
        [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]
    }
}

/// `Quaternion.multiplyQuaternions(a, b)`.
pub fn quat_multiply(a: Quat, b: Quat) -> Quat {
    let [qax, qay, qaz, qaw] = a;
    let [qbx, qby, qbz, qbw] = b;
    [
        qax * qbw + qaw * qbx + qay * qbz - qaz * qby,
        qay * qbw + qaw * qby + qaz * qbx - qax * qbz,
        qaz * qbw + qaw * qbz + qax * qby - qay * qbx,
        qaw * qbw - qax * qbx - qay * qby - qaz * qbz,
    ]
}

/// `Quaternion.invert()` (its conjugate: `*= -1`, which is negation for every number).
pub fn quat_invert(q: Quat) -> Quat {
    [-q[0], -q[1], -q[2], q[3]]
}

/// `Quaternion.setFromEuler(euler)` in three's default order, XYZ.
pub fn quat_from_euler_xyz(x: f64, y: f64, z: f64) -> Quat {
    let (c1, c2, c3) = (cos(x / 2.0), cos(y / 2.0), cos(z / 2.0));
    let (s1, s2, s3) = (sin(x / 2.0), sin(y / 2.0), sin(z / 2.0));
    [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]
}

/// `MathUtils.clamp`.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    // `Math.max(min, Math.min(max, value))`, NaN through.
    latch_value::number::js_max(lo, latch_value::number::js_min(hi, v))
}

/// `new Euler().setFromQuaternion(q)` in three's default order, XYZ: `[x, y, z]`.
pub fn euler_xyz_from_quat(q: Quat) -> V3 {
    let m = compose([0.0; 3], q, [1.0; 3]);
    let (m11, m12, m13) = (m[0], m[4], m[8]);
    let (m22, m23) = (m[5], m[9]);
    let (m32, m33) = (m[6], m[10]);
    let y = asin(clamp(m13, -1.0, 1.0));
    if m13.abs() < 0.9999999 { [atan2(-m23, m33), y, atan2(-m12, m11)] } else { [atan2(m32, m22), y, 0.0] }
}

/// `new Euler().setFromQuaternion(q, 'YXZ')`: `[x, y, z]`.
pub fn euler_yxz_from_quat(q: Quat) -> V3 {
    let m = compose([0.0; 3], q, [1.0; 3]);
    let (m11, m13) = (m[0], m[8]);
    let (m21, m22, m23) = (m[1], m[5], m[9]);
    let (m31, m33) = (m[2], m[10]);
    let x = asin(-clamp(m23, -1.0, 1.0));
    if m23.abs() < 0.9999999 { [x, atan2(m13, m33), atan2(m21, m22)] } else { [x, atan2(-m31, m11), 0.0] }
}
