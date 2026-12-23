//! Pictures in, labels out: image classification (pipelines/image-classification.js) and object
//! detection (pipelines/object-detection.js, DETR's family: DETR, YOLOS, RT-DETR, D-FINE).

use crate::hub::Fetch;
use crate::image::ImageProcessor;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use crate::text::{softmax, top};
use latch_core::host::Frame;
use latch_value::{Map, Value};
use serde_json::Value as Json;
use std::sync::Arc;

/// `id2label[i]`: the label, or `undefined` where the config has none.
fn label(labels: &Json, i: usize) -> Value {
    labels[i.to_string()].as_str().map_or(Value::Undefined, |l| Value::Str(l.to_owned()))
}

/// A model's processor, graph and labels, as both pipelines load them.
struct Loaded {
    processor: ImageProcessor,
    model: Graph,
    labels: Json,
}

fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Loaded, String> {
    let config = fetch.json("config.json")?;
    let processor = ImageProcessor::new(&fetch.json("preprocessor_config.json")?)?;
    let graph = fetch.onnx(&config, "model", "model", dtype.of("model"))?;
    Ok(Loaded { processor, model: Graph::file(&graph)?, labels: config["id2label"].clone() })
}

/// The processor's `pixel_values` for `frame`, `[1, 3, h, w]`.
fn pixel_values(processor: &ImageProcessor, frame: &Frame) -> Result<Tensorish, String> {
    let px = processor.preprocess(frame)?;
    Ok(Tensorish::f32(&[1, 3, px.height, px.width], px.values))
}

/// The `pixel_mask` a graph that takes one gets: DETR's processor's 64 × 64 of ones, else
/// `encoder_forward`'s ones the picture's size.
fn pixel_mask(processor: &ImageProcessor, model: &Graph, pixels: &Tensorish) -> Option<Tensorish> {
    if !model.inputs().iter().any(|n| n == "pixel_mask") {
        return None;
    }
    let (h, w) = if matches!(processor.class.as_str(), "DetrImageProcessor" | "DetrFeatureExtractor") {
        (64, 64)
    } else {
        (pixels.shape[2] as usize, pixels.shape[3] as usize)
    };
    Some(Tensorish::i64(&[1, h, w], vec![1; h * w]))
}

/// Image classification.
pub struct ImageClassifier(Loaded);

impl ImageClassifier {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<ImageClassifier, String> {
        load(fetch, dtype).map(ImageClassifier)
    }

    /// `pipe(image, { top_k })`: `[{ label, score }]`, the `top_k` likeliest (all of them for
    /// `null`), best first.
    pub fn classify(&mut self, frame: &Frame, top_k: &Value) -> Result<Value, String> {
        let m = &mut self.0;
        let pixels = pixel_values(&m.processor, frame)?;
        let mask = pixel_mask(&m.processor, &m.model, &pixels);
        let mut feed = vec![("pixel_values", &pixels)];
        feed.extend(mask.as_ref().map(|t| ("pixel_mask", t)));
        let (_, logits) = Graph::output(m.model.run(&feed)?, "logits")?.floats("logits")?;
        let scores = softmax(&logits);
        // `topk(x, k)`: `Math.min(k, n)`, then `BigInt(k)`, which takes only whole numbers.
        let k = match top_k {
            Value::Undefined | Value::Null => scores.len() as f64,
            v => latch_value::number::js_min(latch_value::number::to_number(v), scores.len() as f64),
        };
        if k.fract() != 0.0 || !k.is_finite() {
            return Err(format!(
                "The number {} cannot be converted to a BigInt because it is not an integer",
                latch_value::number::to_js_string(&Value::Num(k))
            ));
        }
        if k < 0.0 {
            return Err(format!("The model failed: TopK's k is {k}"));
        }
        // ONNX's TopK, largest and sorted: the lower index first among equals.
        let mut order: Vec<usize> = (0..scores.len()).collect();
        order.sort_by(|&a, &b| scores[b].total_cmp(&scores[a]));
        let out = order
            .into_iter()
            .take(k as usize)
            .map(|i| {
                let mut o = Map::new();
                o.insert("label".into(), label(&m.labels, i));
                o.insert("score".into(), Value::Num(f64::from(scores[i])));
                Value::Object(Arc::new(o))
            })
            .collect();
        Ok(Value::Array(Arc::new(out)))
    }
}

/// Object detection: a model with `logits` and `pred_boxes` per query, as DETR's.
pub struct ObjectDetector(Loaded);

impl ObjectDetector {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<ObjectDetector, String> {
        load(fetch, dtype).map(ObjectDetector)
    }

    /// `pipe(image, { threshold })`: `[{ score, label, box: { xmin, ymin, xmax, ymax } }]` in the
    /// picture's pixels, whole numbers, in the model's query order.
    pub fn detect(&mut self, frame: &Frame, threshold: f64) -> Result<Value, String> {
        let m = &mut self.0;
        let pixels = pixel_values(&m.processor, frame)?;
        let mask = pixel_mask(&m.processor, &m.model, &pixels);
        let mut feed = vec![("pixel_values", &pixels)];
        feed.extend(mask.as_ref().map(|t| ("pixel_mask", t)));
        let mut outputs = m.model.run(&feed)?;
        let at = outputs.iter().position(|(n, _)| n == "pred_boxes").ok_or("The model has no pred_boxes")?;
        let (_, boxes) = outputs.swap_remove(at).1.floats("pred_boxes")?;
        let (dims, logits) = Graph::output(outputs, "logits")?.floats("logits")?;
        let [1, queries, classes] = dims[..] else { return Err(format!("The logits are {dims:?}, not [1, n, c]")) };
        let (queries, classes) = (queries as usize, classes as usize);
        let (w, h) = (f64::from(frame.width), f64::from(frame.height));
        let mut out = Vec::new();
        for j in 0..queries {
            let logit = &logits[j * classes..(j + 1) * classes];
            // The last class is "no object", even for models that have none.
            let Some((best, _)) = top(logit).filter(|&(i, _)| i != classes - 1) else { continue };
            let probs = softmax(logit);
            if f64::from(probs[best]) < threshold {
                continue;
            }
            let b = &boxes[j * 4..j * 4 + 4];
            let [cx, cy, bw, bh] = [b[0], b[1], b[2], b[3]].map(f64::from);
            let corners = [(cx - bw / 2.0) * w, (cy - bh / 2.0) * h, (cx + bw / 2.0) * w, (cy + bh / 2.0) * h];
            let mut bx = Map::new();
            for (k, v) in ["xmin", "ymin", "xmax", "ymax"].into_iter().zip(corners) {
                bx.insert(k.into(), Value::Num(f64::from(latch_value::number::to_int32(v))));
            }
            let mut o = Map::new();
            o.insert("score".into(), Value::Num(f64::from(probs[best])));
            o.insert("label".into(), label(&m.labels, best));
            o.insert("box".into(), Value::Object(Arc::new(bx)));
            out.push(Value::Object(Arc::new(o)));
        }
        Ok(Value::Array(Arc::new(out)))
    }
}
