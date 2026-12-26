//! imgproc/src/thresh.cpp: `threshold` on 8-bit images (binary and inverted, with Otsu's
//! automatic level) and `adaptiveThreshold`.

use crate::smooth::gaussian_blur_f32;
use crate::{Mat, cv_floor, cv_round, sat_u8};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Binary,
    BinaryInv,
}

/// `FLT_EPSILON`.
const FLT_EPSILON: f64 = f32::EPSILON as f64;

/// `getThreshVal_Otsu<uchar>`: the level that best splits the histogram in two.
pub fn otsu(src: &Mat) -> f64 {
    let mut h = [0i32; 256];
    for &v in &src.data {
        h[v as usize] += 1;
    }
    let scale = 1.0 / (src.width * src.height) as f64;
    let mut mu = 0.0;
    for (i, &n) in h.iter().enumerate() {
        mu += i as f64 * n as f64;
    }
    mu *= scale;
    let (mut mu1, mut q1) = (0.0f64, 0.0f64);
    let (mut max_sigma, mut max_val) = (0.0f64, 0.0f64);
    for (i, &n) in h.iter().enumerate() {
        let p_i = n as f64 * scale;
        mu1 *= q1;
        q1 += p_i;
        let q2 = 1.0 - q1;
        if q1.min(q2) < FLT_EPSILON || q1.max(q2) > 1.0 - FLT_EPSILON {
            continue;
        }
        mu1 = (mu1 + i as f64 * p_i) / q1;
        let mu2 = (mu - q1 * mu1) / q2;
        let sigma = q1 * q2 * (mu1 - mu2) * (mu1 - mu2);
        if sigma > max_sigma {
            max_sigma = sigma;
            max_val = i as f64;
        }
    }
    max_val
}

/// `threshold(src, dst, thresh, maxval, type)` on a one-channel 8-bit image (`otsu`: `| THRESH_OTSU`).
pub fn threshold(src: &Mat, thresh: f64, maxval: f64, kind: Kind, otsu_level: bool) -> Mat {
    assert_eq!(src.cn, 1);
    let thresh = if otsu_level { otsu(src) } else { thresh };
    let ithresh = cv_floor(thresh);
    let imaxval = sat_u8(cv_round(maxval) as i64);
    let mut out = Mat::new(src.width, src.height, 1);
    if !(0..255).contains(&ithresh) {
        let v = match kind {
            Kind::Binary if ithresh >= 255 => 0,
            Kind::Binary => imaxval,
            Kind::BinaryInv if ithresh >= 255 => imaxval,
            Kind::BinaryInv => 0,
        };
        out.data.fill(v);
        return out;
    }
    let t = ithresh as u8;
    for (o, &v) in out.data.iter_mut().zip(&src.data) {
        let above = v > t;
        *o = if above == (kind == Kind::Binary) { imaxval } else { 0 };
    }
    out
}

/// `adaptiveThreshold(src, dst, maxValue, ADAPTIVE_THRESH_GAUSSIAN_C, type, blockSize, C)`: each
/// pixel against its Gaussian-weighted neighbourhood's mean less `c` (`BORDER_REPLICATE |
/// BORDER_ISOLATED`).
pub fn adaptive_gaussian(src: &Mat, maxval: f64, kind: Kind, block: usize, c: f64) -> Mat {
    assert_eq!(src.cn, 1);
    let imaxval = sat_u8(cv_round(maxval) as i64);
    if imaxval == 0 {
        return Mat::new(src.width, src.height, 1);
    }
    // `convertTo(CV_32F)`, the float blur, `convertTo(CV_8U)` (`saturate_cast<uchar>`: `lrintf`).
    let float: Vec<f32> = src.data.iter().map(|&v| f32::from(v)).collect();
    let blurred = gaussian_blur_f32(&float, src.width, src.height, block, crate::border::Border::Replicate);
    let mean: Vec<u8> = blurred.iter().map(|&v| v.round_ties_even().clamp(0.0, 255.0) as u8).collect();
    let idelta = if kind == Kind::Binary { (c.ceil()) as i32 } else { cv_floor(c) };
    // `tab[i - mean + 255]`: the answer for each difference.
    let mut tab = [0u8; 768];
    for (i, t) in tab.iter_mut().enumerate() {
        let d = i as i32 - 255;
        *t = match kind {
            Kind::Binary => {
                if d > -idelta {
                    imaxval
                } else {
                    0
                }
            }
            Kind::BinaryInv => {
                if d <= -idelta {
                    imaxval
                } else {
                    0
                }
            }
        };
    }
    let mut out = Mat::new(src.width, src.height, 1);
    for i in 0..src.data.len() {
        out.data[i] = tab[(src.data[i] as i32 - mean[i] as i32 + 255) as usize];
    }
    out
}
