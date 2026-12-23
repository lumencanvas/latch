//! Depth estimation (transformers.js's `DepthEstimationPipeline`, pipelines/depth-estimation.js):
//! the picture through the model's image processor, the predicted depth resized to the picture's
//! size by the library's own bilinear op, then stretched to 0–255 as bytes.

use crate::hub::Fetch;
use crate::image::ImageProcessor;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use latch_core::host::Frame;
use latch_core::net::DepthMap;

pub struct Depth {
    model: Graph,
    processor: ImageProcessor,
    /// `interpolate_4d(…, { mode: 'bilinear' })`.
    bilinear: Graph,
}

impl Depth {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Depth, String> {
        let config = fetch.json("config.json")?;
        let processor = ImageProcessor::new(&fetch.json("preprocessor_config.json")?)?;
        let graph = fetch.onnx(&config, "model", "model", dtype.of("model"))?;
        Ok(Depth {
            model: Graph::file(&graph)?,
            processor,
            bilinear: Graph::bytes(crate::ops_graphs::BILINEAR_INTERPOLATE_4D)?,
        })
    }

    pub fn estimate(&mut self, frame: &Frame) -> Result<DepthMap, String> {
        let px = self.processor.preprocess(frame)?;
        let input = Tensorish::f32(&[1, 3, px.height, px.width], px.values);
        let out = Graph::output(self.model.run(&[("pixel_values", &input)])?, "predicted_depth")?;
        let (shape, depth) = out.floats("predicted_depth")?;
        let [.., h, w] = shape[..] else { return Err("The model's predicted_depth has no height and width".into()) };
        let [oh, ow] = px.original;
        let x = Tensorish::f32(&[1, 1, h as usize, w as usize], depth);
        let s = Tensorish::i64(&[4], vec![1, 1, oh as i64, ow as i64]);
        let (_, prediction) = Graph::output(self.bilinear.run(&[("x", &x), ("s", &s)])?, "y")?.floats("y")?;
        Ok(DepthMap { width: ow as u32, height: oh as u32, channels: 1, data: stretch(&prediction) })
    }
}

/// `prediction.sub(min).div_(max - min).mul_(255).to('uint8')`: each step stored as a float (the
/// divisor a double), then made a byte as a `Uint8Array` makes one (truncated, modulo 256).
fn stretch(prediction: &[f32]) -> Vec<f64> {
    let mut min = f32::INFINITY;
    let mut max = f32::NEG_INFINITY;
    for &v in prediction {
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
    }
    let range = f64::from(max) - f64::from(min);
    prediction
        .iter()
        .map(|&v| {
            let v = (f64::from(v) - f64::from(min)) as f32;
            let v = (f64::from(v) / range) as f32;
            let v = (f64::from(v) * 255.0) as f32;
            f64::from(to_uint8(f64::from(v)))
        })
        .collect()
}

/// ECMAScript's ToUint8.
fn to_uint8(v: f64) -> u8 {
    if !v.is_finite() {
        return 0;
    }
    v.trunc().rem_euclid(256.0) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn depth_is_stretched_to_bytes_as_typed_arrays_make_them() {
        assert_eq!(stretch(&[1.0, 2.0, 3.0]), vec![0.0, 127.0, 255.0]);
        assert_eq!(to_uint8(256.7), 0);
        assert_eq!(to_uint8(-1.5), 255);
        assert_eq!(to_uint8(f64::NAN), 0);
        // A flat map divides 0 by 0: NaN, made 0.
        assert_eq!(stretch(&[4.0, 4.0]), vec![0.0, 0.0]);
    }
}

#[cfg(test)]
mod look {
    /// One precision's map as a PNG, for setting beside Chrome's (LATCH_AI_PICTURE, LATCH_AI_OUT,
    /// LATCH_AI_DTYPE).
    #[test]
    #[ignore]
    fn depth_at_a_precision() {
        let img = image::open(std::env::var("LATCH_AI_PICTURE").unwrap()).unwrap().to_rgba8();
        let frame = latch_core::host::Frame::new(img.width(), img.height(), img.into_raw()).unwrap();
        let dtype = crate::table::Dtype::One(std::env::var("LATCH_AI_DTYPE").unwrap());
        let mut report = |_: f64| {};
        let mut fetch = crate::hub::Fetch {
            model: "onnx-community/depth-anything-v2-small",
            progress: crate::hub::Progress::default(),
            report: &mut report,
        };
        let map = super::Depth::load(&mut fetch, &dtype).unwrap().estimate(&frame).unwrap();
        let bytes: Vec<u8> = map.data.iter().map(|&v| v as u8).collect();
        let out = std::path::Path::new(&std::env::var("LATCH_AI_OUT").unwrap()).join("depth-native-fp32.png");
        image::GrayImage::from_raw(map.width, map.height, bytes).unwrap().save(out).unwrap();
    }
}
