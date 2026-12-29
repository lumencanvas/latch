//! transformers.js's `ImageProcessor` (image_processors_utils.js) as it runs in the browser: the
//! picture made RGB, resized through a canvas's `drawImage` (the browser's `RawImage.resize`
//! ignores `resample` and draws, so Chrome's bilinear, which `latch-canvas` mirrors), rescaled
//! and normalised in a `Float32Array` (each step's double result stored as a float), channels
//! first.
//!
//! The class is the config's `image_processor_type ?? feature_extractor_type` (a `Fast` suffix
//! dropped), the base processor for a name transformers.js doesn't know. Classes that change how
//! a picture is prepared beyond ConvNeXt's resize, and options this doesn't do yet (a thumbnail,
//! a margin crop), are refused by name, never skipped.

use latch_core::host::Frame;
use serde_json::Value as Json;

/// transformers.js's processors that prepare pictures their own way (`_call`, `preprocess`,
/// `resize`, `pad_image` or a constructor of their own), bar ConvNeXt's and DETR's, which are
/// here.
const NOT_HERE: &[&str] = &[
    "Phi3VImageProcessor",
    "Qwen2VLImageProcessor",
    "Glm46VImageProcessor",
    "Lfm3VlImageProcessor",
    "Gemma4ImageProcessor",
    "Idefics3ImageProcessor",
    "Lfm2VlImageProcessor",
    "GroundingDinoImageProcessor",
    "VitMatteImageProcessor",
    "VLMImageProcessor",
    "EfficientNetImageProcessor",
    "JinaCLIPImageProcessor",
    "PixtralImageProcessor",
    "DonutImageProcessor",
    "DonutFeatureExtractor",
    "NougatImageProcessor",
    "Swin2SRImageProcessor",
];

/// A `preprocessor_config.json`, as the processor reads it.
#[derive(Debug, Clone)]
pub struct ImageProcessor {
    /// The class's name, as the config gives it (`Fast` dropped).
    pub class: String,
    /// ConvNeXt's `crop_pct`: its resize goes to `shortest_edge / crop_pct`, then crops.
    crop_pct: Option<f64>,
    center_crop: Option<Json>,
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
    /// `do_pad`, and `pad_size` (the resize's width and height when it names them and nothing
    /// else says how to pad).
    do_pad: bool,
    pad_size: Json,
}

/// What [`ImageProcessor::preprocess`] makes: `pixel_values` `[3, height, width]` (padded), and
/// the sizes before resizing and after it (`original_size`, `reshaped_input_size`: `[height,
/// width]`).
pub struct Pixels {
    pub values: Vec<f32>,
    pub height: usize,
    pub width: usize,
    pub original: [usize; 2],
    pub reshaped: [usize; 2],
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
        let processor = ImageProcessor::base(config)?;
        if NOT_HERE.contains(&processor.class.as_str()) {
            return Err(format!("The native host doesn't prepare pictures as {} does yet", processor.class));
        }
        Ok(processor)
    }

    /// The base class's `preprocess` with the config's options, for a class whose own `_call`
    /// starts from it (Idefics3's).
    pub fn base(config: &Json) -> Result<ImageProcessor, String> {
        let class = config["image_processor_type"].as_str().or_else(|| config["feature_extractor_type"].as_str());
        let class = class.map(|c| c.strip_suffix("Fast").unwrap_or(c)).unwrap_or("ImageProcessor").to_owned();
        let size = if config["size"].is_null() { config["image_size"].clone() } else { config["size"].clone() };
        let size_divisibility = config["size_divisibility"].as_f64().or_else(|| config["size_divisor"].as_f64());
        let do_pad = truthy(&config["do_pad"]);
        let mut pad_size = config["pad_size"].clone();
        if do_pad && !truthy(&pad_size) && size_divisibility.is_none() && truthy(&size) {
            let named = |k: &str| !matches!(size.get(k), None | Some(Json::Null));
            if named("width") && named("height") {
                pad_size = size.clone();
            }
        }
        for (key, what) in [("do_thumbnail", "a thumbnail"), ("do_crop_margin", "a margin crop")] {
            if truthy(&config[key]) {
                return Err(format!(
                    "This model's image processor asks for {what}, which the native host doesn't do yet"
                ));
            }
        }
        let convnext = matches!(class.as_str(), "ConvNextImageProcessor" | "ConvNextFeatureExtractor");
        Ok(ImageProcessor {
            class,
            crop_pct: convnext.then(|| config["crop_pct"].as_f64().unwrap_or(224.0 / 256.0)),
            center_crop: truthy(&config["do_center_crop"]).then(|| config["crop_size"].clone()),
            mean: numbers(if config["image_mean"].is_null() { &config["mean"] } else { &config["image_mean"] }),
            std: numbers(if config["image_std"].is_null() { &config["std"] } else { &config["image_std"] }),
            do_rescale: config["do_rescale"].as_bool().unwrap_or(true),
            rescale_factor: config["rescale_factor"].as_f64().unwrap_or(1.0 / 255.0),
            do_normalize: config["do_normalize"].as_bool().unwrap_or(false),
            do_resize: config["do_resize"].as_bool().unwrap_or(!size.is_null()),
            size,
            size_divisibility,
            keep_aspect_ratio: config["keep_aspect_ratio"].as_bool().unwrap_or(false),
            ensure_multiple_of: config["ensure_multiple_of"].as_f64(),
            max_size: config["max_size"].as_f64(),
            do_flip_channel_order: config["do_flip_channel_order"].as_bool().unwrap_or(false),
            do_pad,
            pad_size,
        })
    }

    /// `get_resize_output_image_size(image, this.size)`: `(width, height)`.
    pub fn output_size(&self, src_w: f64, src_h: f64) -> Result<(f64, f64), String> {
        self.output_size_of(&self.size, src_w, src_h)
    }

    /// `get_resize_output_image_size(image, size)`.
    fn output_size_of(&self, size: &Json, src_w: f64, src_h: f64) -> Result<(f64, f64), String> {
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

    /// `this.resize(image)`: the base class's to `get_resize_output_image_size`, ConvNeXt's to
    /// `floor(shortest_edge / crop_pct)` and a center crop to `shortest_edge` square (or straight
    /// to that square from 384 up).
    fn resize(&self, frame: &Frame) -> Result<(u32, u32, Vec<u8>), String> {
        let (src_w, src_h) = (f64::from(frame.width), f64::from(frame.height));
        let Some(pct) = self.crop_pct else {
            let (w, h) = self.output_size(src_w, src_h)?;
            return Ok((w as u32, h as u32, resize(frame, w as u32, h as u32)));
        };
        let Some(edge) = self.size["shortest_edge"].as_f64() else {
            return Err("Size dictionary must contain 'shortest_edge' key.".into());
        };
        if edge < 384.0 {
            let short = serde_json::json!({ "shortest_edge": (edge / pct).floor() });
            let (w, h) = self.output_size_of(&short, src_w, src_h)?;
            let resized = resize(frame, w as u32, h as u32);
            Ok((edge as u32, edge as u32, center_crop(resized, w as u32, h as u32, edge as u32, edge as u32)))
        } else {
            Ok((edge as u32, edge as u32, resize(frame, edge as u32, edge as u32)))
        }
    }

    /// `preprocess(image)`: RGB, resized, center-cropped, rescaled and normalised, channels first.
    pub fn preprocess(&self, frame: &Frame) -> Result<Pixels, String> {
        let original = [frame.height as usize, frame.width as usize];
        let (mut w, mut h, mut rgba) =
            if self.do_resize { self.resize(frame)? } else { (frame.width, frame.height, opaque(frame)) };
        if let Some(crop) = &self.center_crop {
            // `Number.isInteger(crop_size)` ? that square : its `width` and `height`.
            let (cw, ch) = match crop.as_f64() {
                Some(n) if n.fract() == 0.0 => (n, n),
                _ => match (crop["width"].as_f64(), crop["height"].as_f64()) {
                    (Some(cw), Some(ch)) => (cw, ch),
                    _ => return Err(format!("The image processor crops to {crop}, not a size")),
                },
            };
            rgba = center_crop(rgba, w, h, cw as u32, ch as u32);
            (w, h) = (cw as u32, ch as u32);
        }
        let (mut width, mut height) = (w as usize, h as usize);
        let reshaped = [height, width];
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
        // Padding after rescaling and normalising: zeros right and below.
        if self.do_pad {
            let to = if truthy(&self.pad_size) {
                Some(match &self.pad_size {
                    Json::Number(n) => (n.as_f64().unwrap_or(0.0), n.as_f64().unwrap_or(0.0)),
                    Json::String(s) if s == "square" => {
                        let side = width.max(height) as f64;
                        (side, side)
                    }
                    p => (p["width"].as_f64().unwrap_or(f64::NAN), p["height"].as_f64().unwrap_or(f64::NAN)),
                })
            } else {
                self.size_divisibility.map(|d| ((width as f64 / d).ceil() * d, (height as f64 / d).ceil() * d))
            };
            if let Some((pw, ph)) = to
                && (pw != width as f64 || ph != height as f64)
            {
                if !(pw.is_finite() && ph.is_finite() && pw >= width as f64 && ph >= height as f64) {
                    return Err(format!("The image processor pads a {width}×{height} picture to {pw}×{ph}"));
                }
                let (pw, ph) = (pw as usize, ph as usize);
                let mut padded = vec![0f32; pw * ph * 3];
                for (row, line) in hwc.chunks_exact(width * 3).enumerate() {
                    padded[row * pw * 3..row * pw * 3 + width * 3].copy_from_slice(line);
                }
                (hwc, width, height) = (padded, pw, ph);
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
        Ok(Pixels { values, height, width, original, reshaped })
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

/// A config's flag as JavaScript's `if` reads it.
fn truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
        Json::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// One `drawImage` of an opaque `w × h` picture onto a fresh `out_w × out_h` canvas, read back.
fn draw(rgba: Vec<u8>, w: u32, h: u32, out_w: u32, out_h: u32, op: latch_core::canvas::Op) -> Vec<u8> {
    struct One(Option<latch_canvas::Image>);
    impl latch_canvas::Images for One {
        fn image(&mut self, _: &latch_value::Value) -> Option<latch_canvas::Image> {
            self.0.take()
        }
    }
    let image = latch_canvas::Image { width: w, height: h, rgba };
    let mut surface = latch_canvas::Surface::new(out_w, out_h);
    surface.apply(&op, &mut One(Some(image)), &mut latch_canvas::Fonts::none());
    surface.rgba()
}

/// `RawImage.resize(w, h)` in the browser: drawn into a `w × h` canvas and read back.
pub fn resize(frame: &Frame, w: u32, h: u32) -> Vec<u8> {
    let op = latch_core::canvas::Op::DrawImage(latch_value::Value::Null, 0.0, 0.0, f64::from(w), f64::from(h));
    draw(opaque(frame), frame.width, frame.height, w, h, op)
}

/// `RawImage.center_crop(cw, ch)` in the browser: the picture drawn onto a `cw × ch` canvas from
/// half the difference in (a half pixel when it's odd, which Chrome samples between pixels), or
/// drawn that far in where the crop is the larger, the rest left transparent (black once the
/// alpha is dropped).
pub fn center_crop(rgba: Vec<u8>, w: u32, h: u32, cw: u32, ch: u32) -> Vec<u8> {
    if w == cw && h == ch {
        return rgba;
    }
    let dw = (f64::from(w) - f64::from(cw)) / 2.0;
    let dh = (f64::from(h) - f64::from(ch)) / 2.0;
    let (sx, dx) = if dw >= 0.0 { (dw, 0.0) } else { (0.0, -dw) };
    let (sy, dy) = if dh >= 0.0 { (dh, 0.0) } else { (0.0, -dh) };
    let (fw, fh) = (f64::from(cw), f64::from(ch));
    let op = latch_core::canvas::Op::DrawImageCrop(latch_value::Value::Null, [sx, sy, fw, fh], [dx, dy, fw, fh]);
    draw(rgba, w, h, cw, ch, op)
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
    fn convnext_resizes_past_the_crop_then_crops() {
        // resnet-50's: shortest edge 224 / 0.875 = 256, then the middle 224 square.
        let p = ImageProcessor::new(&serde_json::json!({
            "crop_pct": 0.875, "do_resize": true, "size": { "shortest_edge": 224 },
            "image_processor_type": "ConvNextFeatureExtractor", "do_normalize": false
        }))
        .unwrap();
        let frame = Frame::new(400, 300, vec![200; 400 * 300 * 4]).unwrap();
        let px = p.preprocess(&frame).unwrap();
        assert_eq!((px.width, px.height), (224, 224));
        assert!(px.values.iter().all(|&v| (v - 200.0 / 255.0).abs() < 1e-6));
    }

    #[test]
    fn a_center_crop_larger_than_the_picture_is_black_around_it() {
        let crop = center_crop(vec![255; 2 * 2 * 4], 2, 2, 4, 4);
        let at = |x: usize, y: usize| crop[(y * 4 + x) * 4];
        assert_eq!((at(0, 0), at(1, 1), at(2, 2), at(3, 3)), (0, 255, 255, 0));
    }

    #[test]
    fn options_not_done_yet_are_refused() {
        let e =
            ImageProcessor::new(&serde_json::json!({ "image_processor_type": "Swin2SRImageProcessor" })).unwrap_err();
        assert!(e.contains("Swin2SRImageProcessor"), "{e}");
        let e = ImageProcessor::new(&serde_json::json!({ "do_thumbnail": true })).unwrap_err();
        assert!(e.contains("thumbnail"), "{e}");
    }

    #[test]
    fn sam_pads_its_resize_below_and_right_with_zeros() {
        let p = ImageProcessor::new(&serde_json::json!({
            "image_processor_type": "SamImageProcessor", "do_pad": true, "do_resize": true, "do_rescale": true,
            "do_normalize": false, "size": { "longest_edge": 4 }, "pad_size": { "width": 4, "height": 4 },
        }))
        .unwrap();
        let frame = Frame { width: 2, height: 1, rgba: vec![255u8; 8].into() };
        let px = p.preprocess(&frame).unwrap();
        assert_eq!((px.original, px.reshaped, px.width, px.height), ([1, 2], [2, 4], 4, 4));
        // The red plane: the top two rows the picture, the rest zeros.
        assert_eq!(px.values[..16], [[1f32; 8], [0.0; 8]].concat()[..]);
        // DETR's padding has nothing to pad to; a resize to a width and height pads to it.
        let detr = ImageProcessor::new(&serde_json::json!({ "do_pad": true, "size": { "shortest_edge": 4 } })).unwrap();
        assert_eq!(detr.preprocess(&frame).unwrap().width, 8);
    }
}

#[cfg(test)]
mod look {
    /// A processor's `pixel_values` as little-endian floats, for setting beside transformers.js's
    /// in Chrome (LATCH_AI_PICTURE, LATCH_AI_OUT, LATCH_AI_PRE: a `preprocessor_config.json`;
    /// one with `do_rescale` and `do_normalize` false gives the bare resize).
    #[test]
    #[ignore]
    fn pixels_dump() {
        let img = image::open(std::env::var("LATCH_AI_PICTURE").unwrap()).unwrap().to_rgba8();
        let frame = latch_core::host::Frame::new(img.width(), img.height(), img.into_raw()).unwrap();
        let config = std::fs::read_to_string(std::env::var("LATCH_AI_PRE").unwrap()).unwrap();
        let processor = super::ImageProcessor::new(&serde_json::from_str(&config).unwrap()).unwrap();
        let px = processor.preprocess(&frame).unwrap();
        println!("pixels {}×{}", px.width, px.height);
        let bytes: Vec<u8> = px.values.iter().flat_map(|v| v.to_le_bytes()).collect();
        let out = std::path::Path::new(&std::env::var("LATCH_AI_OUT").unwrap()).join("pixels.f32");
        std::fs::write(out, bytes).unwrap();
    }
}
