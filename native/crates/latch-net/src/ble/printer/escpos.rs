//! Dithering for Bluetooth thermal printers: services/ble/escpos/escpos.ts. Printers are 1-bit, so
//! an RGBA picture becomes a bitmap of black (`1`) and white (`0`) dots. The grey levels are kept
//! in a `Float32Array`, as there: each is rounded to single precision when stored.

/// Rec. 601 luma from an RGBA quad (the eye-weighted grey printers assume).
fn luma(r: f64, g: f64, b: f64) -> f64 {
    0.299 * r + 0.587 * g + 0.114 * b
}

/// The 4×4 Bayer matrix, normalized to 0..1, for ordered dithering.
fn bayer4(x: usize, y: usize) -> f64 {
    const CELLS: [[u8; 4]; 4] = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
    (f64::from(CELLS[y & 3][x & 3]) + 0.5) / 16.0
}

/// `monochrome(rgba, width, height, mode, threshold)`: a `width × height` bitmap, row by row.
/// `threshold` is 0..255 (higher prints more black); alpha is laid over white. `mode` is
/// `threshold`, `ordered`, `floyd` (Floyd–Steinberg) or anything else, Atkinson, as the
/// TypeScript's comparisons fall through.
pub fn monochrome(rgba: &[u8], width: usize, height: usize, mode: &str, threshold: f64) -> Vec<u8> {
    let n = width * height;
    let channel = |i: usize| rgba.get(i).map_or(f64::NAN, |&c| f64::from(c));
    let mut gray: Vec<f32> = (0..n)
        .map(|i| {
            let a = channel(i * 4 + 3) / 255.0;
            (luma(channel(i * 4), channel(i * 4 + 1), channel(i * 4 + 2)) * a + 255.0 * (1.0 - a)) as f32
        })
        .collect();
    let mut out = vec![0u8; n];
    if mode == "threshold" {
        for i in 0..n {
            out[i] = u8::from(f64::from(gray[i]) < threshold);
        }
        return out;
    }
    if mode == "ordered" {
        for y in 0..height {
            for x in 0..width {
                let i = y * width + x;
                // Bias the threshold by the Bayer cell, around the chosen threshold.
                let t = bayer4(x, y) * 255.0;
                out[i] = u8::from(f64::from(gray[i]) < (threshold - 128.0) + t);
            }
        }
        return out;
    }
    // Error diffusion.
    let floyd = mode == "floyd";
    let push = |gray: &mut [f32], x: isize, y: isize, err: f64, num: f64, den: f64| {
        if x < 0 || x >= width as isize || y < 0 || y >= height as isize {
            return;
        }
        let i = y as usize * width + x as usize;
        gray[i] = (f64::from(gray[i]) + (err * num) / den) as f32;
    };
    for y in 0..height as isize {
        for x in 0..width as isize {
            let i = y as usize * width + x as usize;
            let on = f64::from(gray[i]) < threshold;
            out[i] = u8::from(on);
            // The quantization error (black is 0, white 255).
            let err = f64::from(gray[i]) - if on { 0.0 } else { 255.0 };
            if floyd {
                push(&mut gray, x + 1, y, err, 7.0, 16.0);
                push(&mut gray, x - 1, y + 1, err, 3.0, 16.0);
                push(&mut gray, x, y + 1, err, 5.0, 16.0);
                push(&mut gray, x + 1, y + 1, err, 1.0, 16.0);
            } else {
                // Atkinson: 6/8 of the error to six neighbours (crisper, lighter).
                for (dx, dy) in [(1, 0), (2, 0), (-1, 1), (0, 1), (1, 1), (0, 2)] {
                    push(&mut gray, x + dx, y + dy, err, 1.0, 8.0);
                }
            }
        }
    }
    out
}
