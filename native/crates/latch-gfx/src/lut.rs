//! `services/visual/lut.ts`: 3D colour lookup tables for LUT FX, the `.cube` format and the
//! built-in looks, laid out as the pixels the shader samples (the blue slices side by side, each a
//! red × green square).
//!
//! A `.cube` title has no effect on the picture, so it isn't kept.

use latch_value::jsstr::to_upper;
use latch_value::number::{is_js_space, js_max, js_min, js_round, js_trim, number_to_string, string_to_number};
use latch_value::object::inherited;

/// `MAX_LUT_SIZE`.
pub const MAX_LUT_SIZE: f64 = 65.0;

/// `Lut`: `size`³ colours, red fastest, held as a `Float32Array` holds them, and the input domain
/// as the file gave it (`DOMAIN_MIN` with fewer than three numbers keeps fewer).
#[derive(Debug, Clone, PartialEq)]
pub struct Lut {
    pub size: f64,
    pub data: Vec<f32>,
    pub domain_min: Vec<f64>,
    pub domain_max: Vec<f64>,
}

/// `line.split(/\s+/)` of a trimmed, non-empty line.
fn words(line: &str) -> Vec<&str> {
    line.split(is_js_space).filter(|w| !w.is_empty()).collect()
}

/// `parseCube(text)`: the table, or the short reason it isn't one LATCH can use.
pub fn parse_cube(text: &str) -> Result<Lut, String> {
    let mut size = 0.0;
    let mut min = vec![0.0; 3];
    let mut max = vec![1.0; 3];
    let mut values: Vec<f64> = Vec::new();
    // `text.split(/\r?\n/)`.
    for raw in text.split('\n') {
        let line = js_trim(raw.strip_suffix('\r').unwrap_or(raw));
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let w = words(line);
        let (key, rest) = (w[0], &w[1..]);
        let numbers = |rest: &[&str]| rest.iter().take(3).map(|s| string_to_number(s)).collect::<Vec<f64>>();
        match to_upper(key).as_str() {
            "TITLE" => {}
            "LUT_3D_SIZE" => size = rest.first().map_or(f64::NAN, |s| string_to_number(s)),
            "LUT_1D_SIZE" => return Err("1D LUTs are not supported: export a 3D LUT (.cube)".into()),
            "DOMAIN_MIN" => min = numbers(rest),
            "DOMAIN_MAX" => max = numbers(rest),
            _ if key.starts_with(|c: char| matches!(c, '-' | '+' | '.' | '0'..='9')) => {
                let nums = numbers(&w);
                if nums.len() == 3 && nums.iter().all(|n| n.is_finite()) {
                    values.extend(nums);
                }
            }
            _ => {}
        }
    }
    if !(size.is_finite() && size.fract() == 0.0) || size < 2.0 {
        return Err("not a 3D .cube LUT (no LUT_3D_SIZE)".into());
    }
    if size > MAX_LUT_SIZE {
        return Err(format!(
            "LUT_3D_SIZE {} is larger than {}",
            number_to_string(size),
            number_to_string(MAX_LUT_SIZE)
        ));
    }
    let colours = size * size * size;
    if values.len() as f64 != colours * 3.0 {
        return Err(format!(
            "expected {} colours, found {}",
            number_to_string(colours),
            number_to_string(values.len() as f64 / 3.0)
        ));
    }
    Ok(Lut { size, data: values.iter().map(|v| *v as f32).collect(), domain_min: min, domain_max: max })
}

fn lum(r: f64, g: f64, b: f64) -> f64 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// smoothstep from 0 to 1.
fn s(x: f64) -> f64 {
    x * x * (3.0 - 2.0 * x)
}

type Look = fn(f64, f64, f64) -> [f64; 3];

/// `LOOKS`: each look's key and its colour function.
pub const LOOKS: &[(&str, Look)] = &[
    ("teal-orange", |r, g, b| {
        let l = lum(r, g, b);
        let shadow = 1.0 - s(js_min(1.0, l * 2.0));
        let light = s(js_max(0.0, l * 2.0 - 1.0));
        [
            mix(mix(r, 0.05, 0.25 * shadow), 1.0, 0.12 * light),
            mix(mix(g, 0.45, 0.2 * shadow), 0.62, 0.1 * light),
            mix(mix(b, 0.5, 0.3 * shadow), 0.32, 0.18 * light),
        ]
    }),
    ("warm", |r, g, b| [r * 1.06 + 0.02, g * 1.01, b * 0.88]),
    ("cool", |r, g, b| [r * 0.9, g * 0.99 + 0.01, b * 1.08 + 0.03]),
    ("film", |r, g, b| {
        let l = lum(r, g, b);
        let c = |x: f64| 0.04 + 0.92 * s(x);
        [c(mix(r, l, 0.2)), c(mix(g, l, 0.2)), c(mix(b, l, 0.2))]
    }),
    ("mono", |r, g, b| {
        let l = lum(r, g, b);
        [l, l, l]
    }),
    ("sepia", |r, g, b| {
        [0.393 * r + 0.769 * g + 0.189 * b, 0.349 * r + 0.686 * g + 0.168 * b, 0.272 * r + 0.534 * g + 0.131 * b]
    }),
    ("identity", |r, g, b| [r, g, b]),
];

/// `builtinLut(name)` at its default size, 17: the look by key, the identity for a key it hasn't.
/// A key `LOOKS` inherits from `Object.prototype` (`toString`, `__proto__`) finds something that
/// isn't a look, and destructuring what its `fn` gives throws V8's `TypeError`.
pub fn builtin_lut(name: &str) -> Result<Lut, String> {
    let look = match LOOKS.iter().find(|(k, _)| *k == name) {
        Some((_, f)) => *f,
        None if inherited(name).is_some() => {
            return Err("look.fn is not a function or its return value is not iterable".into());
        }
        None => LOOKS.iter().find(|(k, _)| *k == "identity").unwrap().1,
    };
    let size = 17usize;
    let last = (size - 1) as f64;
    let mut data = Vec::with_capacity(size * size * size * 3);
    for bi in 0..size {
        for gi in 0..size {
            for ri in 0..size {
                let c = look(ri as f64 / last, gi as f64 / last, bi as f64 / last);
                data.extend(c.iter().map(|v| *v as f32));
            }
        }
    }
    Ok(Lut { size: size as f64, data, domain_min: vec![0.0; 3], domain_max: vec![1.0; 3] })
}

/// `lutPixels(lut)`: RGBA8, `size`² wide and `size` high; blue slice `b` in columns `b·size` to
/// `b·size + size − 1`. Each level clamped to 0–1 and rounded as `Math.round`.
pub fn lut_pixels(lut: &Lut) -> (u32, u32, Vec<u8>) {
    let n = lut.size as usize;
    let width = n * n;
    let mut pixels = vec![0u8; width * n * 4];
    // `Math.round(…)` stored in a `Uint8Array`: NaN is 0.
    let byte = |v: f32| {
        let x = js_round(js_min(1.0, js_max(0.0, f64::from(v))) * 255.0);
        if x.is_nan() { 0 } else { x as u8 }
    };
    for b in 0..n {
        for g in 0..n {
            for r in 0..n {
                let src = ((b * n + g) * n + r) * 3;
                let dst = (g * width + b * n + r) * 4;
                pixels[dst] = byte(lut.data[src]);
                pixels[dst + 1] = byte(lut.data[src + 1]);
                pixels[dst + 2] = byte(lut.data[src + 2]);
                pixels[dst + 3] = 255;
            }
        }
    }
    (width as u32, n as u32, pixels)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAIN: &str = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";

    #[test]
    fn a_cube_reads_its_size_domain_and_colours() {
        let lut = parse_cube(PLAIN).unwrap();
        assert_eq!((lut.size, lut.data.len()), (2.0, 24));
        assert_eq!((lut.domain_min.clone(), lut.domain_max.clone()), (vec![0.0; 3], vec![1.0; 3]));
        let (w, h, px) = lut_pixels(&lut);
        assert_eq!((w, h, px.len()), (4, 2, 32));
        // Blue slice 1, red 1, green 0: (1, 0, 1).
        assert_eq!(&px[(3) * 4..(3) * 4 + 4], &[255, 0, 255, 255]);
    }

    #[test]
    fn what_isnt_a_table_says_why() {
        assert_eq!(parse_cube("LUT_1D_SIZE 4\n"), Err("1D LUTs are not supported: export a 3D LUT (.cube)".into()));
        assert_eq!(parse_cube("LUT_3D_SIZE\n"), Err("not a 3D .cube LUT (no LUT_3D_SIZE)".into()));
        assert_eq!(parse_cube("LUT_3D_SIZE 2.5\n"), Err("not a 3D .cube LUT (no LUT_3D_SIZE)".into()));
        assert_eq!(parse_cube("LUT_3D_SIZE 66\n"), Err("LUT_3D_SIZE 66 is larger than 65".into()));
        assert_eq!(parse_cube("LUT_3D_SIZE 2\n0 0 0\n"), Err("expected 8 colours, found 1".into()));
    }

    #[test]
    fn a_look_named_like_an_object_key_throws() {
        assert!(builtin_lut("toString").is_err());
        assert!(builtin_lut("__proto__").is_err());
        assert_eq!(builtin_lut("nope"), builtin_lut("identity"));
    }
}
