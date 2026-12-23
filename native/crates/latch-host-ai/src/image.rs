//! transformers.js's `ImageProcessor` (image_processors_utils.js) as it runs in the browser: the
//! picture made RGB, resized through a canvas's `drawImage` (the browser's `RawImage.resize`
//! ignores `resample` and draws, so Chrome's bilinear, which `latch-canvas` mirrors), rescaled
//! and normalised in a `Float32Array` (each step's double result stored as a float), channels
//! first.
//!
//! Options a model's config sets that this doesn't do yet (center crop, padding, a thumbnail,
//! a margin crop) are refused by name, never skipped.

use latch_core::host::Frame;
use serde_json::Value as Json;

/// A `preprocessor_config.json`, as the processor reads it.
#[derive(Debug, Clone)]
pub struct ImageProcessor {
    mean: Option<Vec<f64>>,
    std: Option<Vec<f64>>,
    do_rescale: bool,
    rescale_factor: f64,
    do_normalize: bool,
    do_resize: bool,
    size: Json,
    size_divisibility: Option<f64>,
    keep_aspect_ratio: bool,
    ensure_multiple_of: Option<f64>,
    max_size: Option<f64>,
    do_flip_channel_order: bool,
}

/// What [`ImageProcessor::preprocess`] makes: `pixel_values` `[3, height, width]`, and the sizes
/// before and after resizing (`[height, width]`).
pub struct Pixels {
    pub values: Vec<f32>,
    pub height: usize,
    pub width: usize,
    pub original: [usize; 2],
}

fn numbers(v: &Json) -> Option<Vec<f64>> {
    match v {
        Json::Array(a) => a.iter().map(Json::as_f64).collect(),
        Json::Number(n) => n.as_f64().map(|n| vec![n; 3]),
        _ => None,
    }
}

impl ImageProcessor {
    pub fn new(config: &Json) -> Result<ImageProcessor, String> {
        for (key, what) in [
            ("do_center_crop", "a center crop"),
            ("do_pad", "padding"),
            ("do_thumbnail", "a thumbnail"),
            ("do_crop_margin", "a margin crop"),
        ] {
            if config[key].as_bool() == Some(true) {
                return Err(format!(
                    "This model's image processor asks for {what}, which the native host doesn't do yet"
                ));
            }
        }
        let size = if config["size"].is_null() { config["image_size"].clone() } else { config["size"].clone() };
        Ok(ImageProcessor {
            mean: numbers(if config["image_mean"].is_null() { &config["mean"] } else { &config["image_mean"] }),
            std: numbers(if config["image_std"].is_null() { &config["std"] } else { &config["image_std"] }),
            do_rescale: config["do_rescale"].as_bool().unwrap_or(true),
            rescale_factor: config["rescale_factor"].as_f64().unwrap_or(1.0 / 255.0),
            do_normalize: config["do_normalize"].as_bool().unwrap_or(false),
            do_resize: config["do_resize"].as_bool().unwrap_or(!size.is_null()),
            size,
            size_divisibility: config["size_divisibility"].as_f64().or_else(|| config["size_divisor"].as_f64()),
            keep_aspect_ratio: config["keep_aspect_ratio"].as_bool().unwrap_or(false),
            ensure_multiple_of: config["ensure_multiple_of"].as_f64(),
            max_size: config["max_size"].as_f64(),
            do_flip_channel_order: config["do_flip_channel_order"].as_bool().unwrap_or(false),
        })
    }

    /// `get_resize_output_image_size(image, this.size)`: `(width, height)`.
    pub fn output_size(&self, src_w: f64, src_h: f64) -> Result<(f64, f64), String> {
        let size = &self.size;
        let (shortest, longest) = if let Some(n) = size.as_f64().filter(|n| n.fract() == 0.0) {
            (Some(n), Some(self.max_size.unwrap_or(n)))
        } else {
            (size["shortest_edge"].as_f64(), size["longest_edge"].as_f64())
        };
        if shortest.is_some() || longest.is_some() {
            let short = shortest.map_or(1.0, |s| (s / src_w).max(s / src_h));
            let (w, h) = (src_w * short, src_h * short);
            let long = longest.map_or(1.0, |l| (l / w).min(l / h));
            let (mut fw, mut fh) = (fixed2(w * long).floor(), fixed2(h * long).floor());
            if let Some(d) = self.size_divisibility {
                (fw, fh) = divisible(fw, fh, d);
            }
            return Ok((fw, fh));
        }
        if let (Some(mut w), Some(mut h)) = (size["width"].as_f64(), size["height"].as_f64()) {
            if let (true, Some(m)) = (self.keep_aspect_ratio, self.ensure_multiple_of) {
                let (mut sh, mut sw) = (h / src_h, w / src_w);
                if (1.0 - sw).abs() < (1.0 - sh).abs() {
                    sh = sw;
                } else {
                    sw = sh;
                }
                h = multiple_of(sh * src_h, m);
                w = multiple_of(sw * src_w, m);
            }
            return Ok((w, h));
        }
        if let Some(d) = self.size_divisibility {
            return Ok(divisible(src_w, src_h, d));
        }
        Err(format!("Could not resize image due to unsupported `this.size` option in config: {size}"))
    }

    /// `preprocess(image)`: RGB, resized, rescaled and normalised, channels first.
    pub fn preprocess(&self, frame: &Frame) -> Result<Pixels, String> {
        let original = [frame.height as usize, frame.width as usize];
        let (w, h, rgba) = if self.do_resize {
            let (w, h) = self.output_size(f64::from(frame.width), f64::from(frame.height))?;
            let (w, h) = (w as u32, h as u32);
            (w, h, resize(frame, w, h))
        } else {
            (frame.width, frame.height, opaque(frame))
        };
        let (width, height) = (w as usize, h as usize);
        let mut hwc: Vec<f32> = rgba.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).map(f32::from).collect();
        if self.do_rescale {
            for v in &mut hwc {
                *v = (self.rescale_factor * f64::from(*v)) as f32;
            }
        }
        if self.do_normalize {
            let (Some(mean), Some(std)) = (&self.mean, &self.std) else {
                return Err("The image processor normalises without a mean and a deviation".into());
            };
            if mean.len() != 3 || std.len() != 3 {
                return Err(format!(
                    "When set to arrays, the length of `image_mean` ({}) and `image_std` ({}) must match the number of channels in the image (3).",
                    mean.len(),
                    std.len()
                ));
            }
            for px in hwc.chunks_exact_mut(3) {
                for j in 0..3 {
                    px[j] = ((f64::from(px[j]) - mean[j]) / std[j]) as f32;
                }
            }
        }
        if self.do_flip_channel_order {
            for px in hwc.chunks_exact_mut(3) {
                px.swap(0, 2);
            }
        }
        let mut values = vec![0f32; hwc.len()];
        let plane = width * height;
        for (i, px) in hwc.chunks_exact(3).enumerate() {
            for c in 0..3 {
                values[c * plane + i] = px[c];
            }
        }
        Ok(Pixels { values, height, width, original })
    }
}

/// `Math.floor(Number(x.toFixed(2)))`'s inner part: `x` rounded to two decimals as `toFixed` does
/// (the nearest of the two candidates, the larger on a tie).
fn fixed2(x: f64) -> f64 {
    let n = (x * 100.0).floor();
    let (lo, hi) = (n / 100.0, (n + 1.0) / 100.0);
    if (hi - x).abs() <= (x - lo).abs() { hi } else { lo }
}

/// `enforce_size_divisibility`.
fn divisible(w: f64, h: f64, d: f64) -> (f64, f64) {
    ((w / d).floor().max(1.0) * d, (h / d).floor().max(1.0) * d)
}

/// `constraint_to_multiple_of(val, multiple)` (min 0, no max), with `bankers_round`.
fn multiple_of(val: f64, multiple: f64) -> f64 {
    let a = val / multiple;
    let r = (a + 0.5).floor();
    let rounded = if a.abs() % 1.0 == 0.5 { if r % 2.0 == 0.0 { r } else { r - 1.0 } } else { r };
    let x = rounded * multiple;
    if x < 0.0 { a.ceil() * multiple } else { x }
}

/// The picture with every alpha made 255: `rgb()` then `toCanvas()` gives the canvas opaque
/// pixels.
fn opaque(frame: &Frame) -> Vec<u8> {
    let mut rgba = frame.rgba.to_vec();
    for px in rgba.chunks_exact_mut(4) {
        px[3] = 255;
    }
    rgba
}

/// `RawImage.resize(w, h)` in the browser: drawn into a `w × h` canvas and read back.
pub fn resize(frame: &Frame, w: u32, h: u32) -> Vec<u8> {
    struct One(Option<latch_canvas::Image>);
    impl latch_canvas::Images for One {
        fn image(&mut self, _: &latch_value::Value) -> Option<latch_canvas::Image> {
            self.0.take()
        }
    }
    let image = latch_canvas::Image { width: frame.width, height: frame.height, rgba: opaque(frame) };
    let mut surface = latch_canvas::Surface::new(w, h);
    let op = latch_core::canvas::Op::DrawImage(latch_value::Value::Null, 0.0, 0.0, f64::from(w), f64::from(h));
    surface.apply(&op, &mut One(Some(image)), &mut latch_canvas::Fonts::none());
    surface.rgba()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dpt() -> ImageProcessor {
        ImageProcessor::new(&serde_json::json!({
            "do_normalize": true, "do_pad": false, "do_rescale": true, "do_resize": true,
            "ensure_multiple_of": 14, "image_mean": [0.485, 0.456, 0.406], "image_std": [0.229, 0.224, 0.225],
            "keep_aspect_ratio": true, "resample": 3, "rescale_factor": 0.00392156862745098,
            "size": { "height": 518, "width": 518 }
        }))
        .unwrap()
    }

    #[test]
    fn dpt_keeps_the_aspect_in_multiples_of_14() {
        // 640 × 480: the height is scaled less (518 / 480), so the width follows it: 690.67 / 14
        // rounds to 49.
        assert_eq!(dpt().output_size(640.0, 480.0).unwrap(), (686.0, 518.0));
        assert_eq!(dpt().output_size(518.0, 518.0).unwrap(), (518.0, 518.0));
        assert_eq!(multiple_of(2.5 * 14.0, 14.0), 28.0);
        assert_eq!(multiple_of(3.5 * 14.0, 14.0), 56.0);
    }

    #[test]
    fn shortest_and_longest_edges_resize_as_transformers_js_does() {
        let p = ImageProcessor::new(&serde_json::json!({ "size": { "shortest_edge": 800, "longest_edge": 1333 } }))
            .unwrap();
        // The second factor can grow the picture too (1333 / 1066.67 > 1), as the JS does.
        assert_eq!(p.output_size(640.0, 480.0).unwrap(), (1333.0, 999.0));
        assert_eq!(p.output_size(1920.0, 480.0).unwrap(), (1333.0, 333.0));
    }

    #[test]
    fn a_picture_is_rescaled_normalised_and_channels_first() {
        let frame = Frame::new(1, 1, vec![255, 0, 128, 7]).unwrap();
        let p = ImageProcessor::new(&serde_json::json!({
            "do_resize": false, "do_normalize": true, "image_mean": [0.5, 0.5, 0.5], "image_std": [0.5, 0.5, 0.5]
        }))
        .unwrap();
        let px = p.preprocess(&frame).unwrap();
        assert_eq!((px.width, px.height, px.original), (1, 1, [1, 1]));
        let r = (1.0f64 / 255.0 * 128.0) as f32;
        assert_eq!(px.values, vec![1.0, -1.0, ((f64::from(r) - 0.5) / 0.5) as f32]);
    }

    #[test]
    fn options_not_done_yet_are_refused() {
        let e = ImageProcessor::new(&serde_json::json!({ "do_center_crop": true })).unwrap_err();
        assert!(e.contains("center crop"), "{e}");
    }
}

#[cfg(test)]
mod look {
    /// The resize alone, for setting beside Chrome's `drawImage` (LATCH_AI_PICTURE, LATCH_AI_OUT,
    /// LATCH_AI_SIZE=w×h).
    #[test]
    #[ignore]
    fn resize_dump() {
        let img = image::open(std::env::var("LATCH_AI_PICTURE").unwrap()).unwrap().to_rgba8();
        let frame = latch_core::host::Frame::new(img.width(), img.height(), img.into_raw()).unwrap();
        let size = std::env::var("LATCH_AI_SIZE").unwrap();
        let (w, h) = size.split_once('x').unwrap();
        let out = super::resize(&frame, w.parse().unwrap(), h.parse().unwrap());
        std::fs::write(std::path::Path::new(&std::env::var("LATCH_AI_OUT").unwrap()).join("resized.rgba"), out)
            .unwrap();
    }
}
