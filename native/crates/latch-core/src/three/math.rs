//! three.js's vector maths as r187 computes it (`src/math/Matrix4.js`, `Quaternion.js`,
//! `Euler.js`, `Vector3.js`), operation for operation, so the numbers come out with the same bits.
//! A matrix is three's column-major `elements`; a quaternion is `[x, y, z, w]`.
//!
//! `Math.sin` and friends come from `latch_value::math` (V8 isn't correctly rounded, nor is this),
//! so a node that turns an angle into a quaternion is compared within a few ulps.

use latch_value::math::{acos, asin, atan2, cos, sin};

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

/// `a - b`.
pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// `multiplyScalar(s)`.
pub fn scale(a: V3, s: f64) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}

/// `addScaledVector(v, s)`.
pub fn add_scaled(a: V3, v: V3, s: f64) -> V3 {
    [a[0] + v[0] * s, a[1] + v[1] * s, a[2] + v[2] * s]
}

pub fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `Vector3.applyMatrix4`: with the divide by w.
pub fn apply_m4(v: V3, e: &M4) -> V3 {
    let [x, y, z] = v;
    let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    [
        (e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
        (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
        (e[2] * x + e[6] * y + e[10] * z + e[14]) * w,
    ]
}

/// `Vector3.transformDirection`: the matrix's rotation and scale, then normalized.
pub fn transform_direction(v: V3, e: &M4) -> V3 {
    let [x, y, z] = v;
    normalize([e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z])
}

/// `v.applyMatrix3(new Matrix3().getNormalMatrix(m))`: a normal turned as `m`'s surfaces are, not
/// normalized. All zeros when the matrix has no inverse.
pub fn apply_normal(v: V3, m: &M4) -> V3 {
    // `Matrix3.setFromMatrix4(m)`, then `invert()`.
    let (n11, n21, n31) = (m[0], m[1], m[2]);
    let (n12, n22, n32) = (m[4], m[5], m[6]);
    let (n13, n23, n33) = (m[8], m[9], m[10]);
    let t11 = n33 * n22 - n32 * n23;
    let t12 = n32 * n13 - n33 * n12;
    let t13 = n23 * n12 - n22 * n13;
    let det = n11 * t11 + n21 * t12 + n31 * t13;
    if det == 0.0 {
        return [0.0; 3];
    }
    let i = 1.0 / det;
    let e = [
        t11 * i,
        (n31 * n23 - n33 * n21) * i,
        (n32 * n21 - n31 * n22) * i,
        t12 * i,
        (n33 * n11 - n31 * n13) * i,
        (n31 * n12 - n32 * n11) * i,
        t13 * i,
        (n21 * n13 - n23 * n11) * i,
        (n22 * n11 - n21 * n12) * i,
    ];
    // Transposed: the rows are what the columns were.
    let [x, y, z] = v;
    [e[0] * x + e[1] * y + e[2] * z, e[3] * x + e[4] * y + e[5] * z, e[6] * x + e[7] * y + e[8] * z]
}

/// `Vector3.applyQuaternion(q)`.
pub fn apply_quat(v: V3, q: Quat) -> V3 {
    let [vx, vy, vz] = v;
    let [qx, qy, qz, qw] = q;
    let tx = 2.0 * (qy * vz - qz * vy);
    let ty = 2.0 * (qz * vx - qx * vz);
    let tz = 2.0 * (qx * vy - qy * vx);
    [vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx]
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

/// `Matrix4.invert()`: all zeros when it has none.
pub fn invert(te: &M4) -> M4 {
    let (n11, n21, n31, n41) = (te[0], te[1], te[2], te[3]);
    let (n12, n22, n32, n42) = (te[4], te[5], te[6], te[7]);
    let (n13, n23, n33, n43) = (te[8], te[9], te[10], te[11]);
    let (n14, n24, n34, n44) = (te[12], te[13], te[14], te[15]);
    let t1 = n11 * n22 - n21 * n12;
    let t2 = n11 * n32 - n31 * n12;
    let t3 = n11 * n42 - n41 * n12;
    let t4 = n21 * n32 - n31 * n22;
    let t5 = n21 * n42 - n41 * n22;
    let t6 = n31 * n42 - n41 * n32;
    let t7 = n13 * n24 - n23 * n14;
    let t8 = n13 * n34 - n33 * n14;
    let t9 = n13 * n44 - n43 * n14;
    let t10 = n23 * n34 - n33 * n24;
    let t11 = n23 * n44 - n43 * n24;
    let t12 = n33 * n44 - n43 * n34;
    let det = t1 * t12 - t2 * t11 + t3 * t10 + t4 * t9 - t5 * t8 + t6 * t7;
    if det == 0.0 {
        return [0.0; 16];
    }
    let i = 1.0 / det;
    [
        (n22 * t12 - n32 * t11 + n42 * t10) * i,
        (n31 * t11 - n21 * t12 - n41 * t10) * i,
        (n24 * t6 - n34 * t5 + n44 * t4) * i,
        (n33 * t5 - n23 * t6 - n43 * t4) * i,
        (n32 * t9 - n12 * t12 - n42 * t8) * i,
        (n11 * t12 - n31 * t9 + n41 * t8) * i,
        (n34 * t3 - n14 * t6 - n44 * t2) * i,
        (n13 * t6 - n33 * t3 + n43 * t2) * i,
        (n12 * t11 - n22 * t9 + n42 * t7) * i,
        (n21 * t9 - n11 * t11 - n41 * t7) * i,
        (n14 * t5 - n24 * t3 + n44 * t1) * i,
        (n23 * t3 - n13 * t5 - n43 * t1) * i,
        (n22 * t8 - n12 * t10 - n32 * t7) * i,
        (n11 * t10 - n21 * t8 + n31 * t7) * i,
        (n24 * t2 - n14 * t4 - n34 * t1) * i,
        (n13 * t4 - n23 * t2 + n33 * t1) * i,
    ]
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

/// `Quaternion.setFromEuler(new Euler(x, y, z, 'YXZ'))`.
pub fn quat_from_euler_yxz(x: f64, y: f64, z: f64) -> Quat {
    let (c1, c2, c3) = (cos(x / 2.0), cos(y / 2.0), cos(z / 2.0));
    let (s1, s2, s3) = (sin(x / 2.0), sin(y / 2.0), sin(z / 2.0));
    [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3]
}

/// `Quaternion.setFromEuler(new Euler(x, y, z, 'YZX'))`.
pub fn quat_from_euler_yzx(x: f64, y: f64, z: f64) -> Quat {
    let (c1, c2, c3) = (cos(x / 2.0), cos(y / 2.0), cos(z / 2.0));
    let (s1, s2, s3) = (sin(x / 2.0), sin(y / 2.0), sin(z / 2.0));
    [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]
}

/// `Quaternion.setFromAxisAngle(axis, angle)`.
pub fn quat_from_axis_angle(axis: V3, angle: f64) -> Quat {
    let half = angle / 2.0;
    let s = sin(half);
    [axis[0] * s, axis[1] * s, axis[2] * s, cos(half)]
}

/// `Quaternion.normalize()`.
pub fn quat_normalize(q: Quat) -> Quat {
    let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if l == 0.0 {
        return [0.0, 0.0, 0.0, 1.0];
    }
    let l = 1.0 / l;
    [q[0] * l, q[1] * l, q[2] * l, q[3] * l]
}

/// `Quaternion.setFromUnitVectors(from, to)`.
pub fn from_unit_vectors(from: V3, to: V3) -> Quat {
    let r = from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + 1.0;
    let q = if r < 1e-8 {
        if from[0].abs() > from[2].abs() { [-from[1], from[0], 0.0, 0.0] } else { [0.0, -from[2], from[1], 0.0] }
    } else {
        [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0], r]
    };
    quat_normalize(q)
}

/// three's `Quaternion.slerp(qb, t)` on `a` (r187: no shortcut at the ends).
pub fn quat_slerp(a: Quat, qb: Quat, t: f64) -> Quat {
    let [mut x, mut y, mut z, mut w] = qb;
    let mut dot = a[0] * qb[0] + a[1] * qb[1] + a[2] * qb[2] + a[3] * qb[3];
    if dot < 0.0 {
        (x, y, z, w) = (-x, -y, -z, -w);
        dot = -dot;
    }
    let mut s = 1.0 - t;
    let mut t = t;
    if dot < 0.9995 {
        let theta = acos(dot);
        let sine = sin(theta);
        s = sin(s * theta) / sine;
        t = sin(t * theta) / sine;
        [a[0] * s + x * t, a[1] * s + y * t, a[2] * s + z * t, a[3] * s + w * t]
    } else {
        let q = [a[0] * s + x * t, a[1] * s + y * t, a[2] * s + z * t, a[3] * s + w * t];
        // `normalize()`.
        let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
        if l == 0.0 {
            [0.0, 0.0, 0.0, 1.0]
        } else {
            let l = 1.0 / l;
            [q[0] * l, q[1] * l, q[2] * l, q[3] * l]
        }
    }
}

/// `Quaternion.slerpFlat`: as `slerp`, but two equal quaternions give the first unchanged, and the
/// near case scales by `1 / sqrt` instead of normalizing.
pub fn slerp_flat(q0: Quat, q1: Quat, t: f64) -> Quat {
    let [mut x0, mut y0, mut z0, mut w0] = q0;
    let [mut x1, mut y1, mut z1, mut w1] = q1;
    if w0 != w1 || x0 != x1 || y0 != y1 || z0 != z1 {
        let mut dot = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
        if dot < 0.0 {
            (x1, y1, z1, w1) = (-x1, -y1, -z1, -w1);
            dot = -dot;
        }
        let mut s = 1.0 - t;
        let mut t = t;
        if dot < 0.9995 {
            let theta = acos(dot);
            let sine = sin(theta);
            s = sin(s * theta) / sine;
            t = sin(t * theta) / sine;
            (x0, y0, z0, w0) = (x0 * s + x1 * t, y0 * s + y1 * t, z0 * s + z1 * t, w0 * s + w1 * t);
        } else {
            (x0, y0, z0, w0) = (x0 * s + x1 * t, y0 * s + y1 * t, z0 * s + z1 * t, w0 * s + w1 * t);
            let f = 1.0 / (x0 * x0 + y0 * y0 + z0 * z0 + w0 * w0).sqrt();
            (x0, y0, z0, w0) = (x0 * f, y0 * f, z0 * f, w0 * f);
        }
    }
    [x0, y0, z0, w0]
}

/// `MathUtils.clamp`.
pub fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_vectors_turn_one_onto_the_other() {
        // (0, 0, -1, 1) normalized: times 1 / √2, as three multiplies by the reciprocal.
        let h = 1.0 / 2f64.sqrt();
        assert_eq!(from_unit_vectors([0.0, 1.0, 0.0], [1.0, 0.0, 0.0]), [0.0, 0.0, -h, h]);
        // Opposite: about an axis at right angles (x is no longer than z: the second branch).
        assert_eq!(from_unit_vectors([0.0, 1.0, 0.0], [0.0, -1.0, 0.0]), [0.0, 0.0, 1.0, 0.0]);
    }
}
