//! imgproc/src/color_rgb.simd.hpp: the conversions the worker makes, scalar paths.

use crate::Mat;

/// `gray_shift` and the `RY15`/`GY15`/`BY15` weights (`R2YF*32768 + 0.5` and so on).
const GRAY_SHIFT: u32 = 15;
const RY15: i32 = 9798;
const GY15: i32 = 19235;
const BY15: i32 = 3735;

/// `cvtColor(src, dst, COLOR_RGBA2GRAY)` (and RGB2GRAY): `RGB2Gray<uchar>` with the blue index 2.
pub fn rgb_to_gray(src: &Mat) -> Mat {
    assert!(src.cn == 3 || src.cn == 4);
    let mut out = Mat::new(src.width, src.height, 1);
    for (i, px) in src.data.chunks_exact(src.cn).enumerate() {
        let (b, g, r) = (px[0] as i32, px[1] as i32, px[2] as i32);
        // `CV_DESCALE(b*cb + g*cg + r*cr, shift)` with cb = RY (the blue index 2 swaps nothing).
        out.data[i] = ((b * RY15 + g * GY15 + r * BY15 + (1 << (GRAY_SHIFT - 1))) >> GRAY_SHIFT) as u8;
    }
    out
}

/// `COLOR_GRAY2RGBA`: the gray in each colour, alpha 255.
pub fn gray_to_rgba(src: &Mat) -> Mat {
    assert_eq!(src.cn, 1);
    let mut out = Mat::new(src.width, src.height, 4);
    for (i, &v) in src.data.iter().enumerate() {
        out.data[i * 4..i * 4 + 4].copy_from_slice(&[v, v, v, 255]);
    }
    out
}

/// `COLOR_RGB2RGBA`: alpha 255.
pub fn rgb_to_rgba(src: &Mat) -> Mat {
    assert_eq!(src.cn, 3);
    let mut out = Mat::new(src.width, src.height, 4);
    for (i, px) in src.data.chunks_exact(3).enumerate() {
        out.data[i * 4..i * 4 + 4].copy_from_slice(&[px[0], px[1], px[2], 255]);
    }
    out
}

/// `COLOR_RGBA2RGB`: alpha dropped.
pub fn rgba_to_rgb(src: &Mat) -> Mat {
    assert_eq!(src.cn, 4);
    let mut out = Mat::new(src.width, src.height, 3);
    for (i, px) in src.data.chunks_exact(4).enumerate() {
        out.data[i * 3..i * 3 + 3].copy_from_slice(&px[..3]);
    }
    out
}
