//! YOLO (v8, v9, GELAN, v10) on a raw session, as the worker runs it (`handleYoloInfer`,
//! services/ai/yolo.ts): the picture letterboxed to 640 × 640 on grey through a canvas, the
//! model, then each anchor's best class over the threshold and per-class NMS (v10 is NMS-free:
//! its rows are already boxes), mapped back to the picture's pixels.

use crate::onnx::{Graph, Tensorish};
use latch_core::canvas::{Op, Prop};
use latch_core::host::Frame;
use latch_value::{Map, Value};
use std::sync::{Arc, OnceLock};

const SIZE: u32 = 640;

/// COCO's 80 names (`COCO_LABELS`, native/defs/detection.json).
fn coco() -> &'static [String] {
    static C: OnceLock<Vec<String>> = OnceLock::new();
    C.get_or_init(|| {
        let json: serde_json::Value =
            serde_json::from_str(include_str!("../../../defs/detection.json")).expect("detection.json is JSON");
        json["coco"].as_array().into_iter().flatten().filter_map(|v| v.as_str().map(str::to_owned)).collect()
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct YoloBox {
    pub label: String,
    pub score: f64,
    pub xmin: f64,
    pub ymin: f64,
    pub xmax: f64,
    pub ymax: f64,
}

/// `letterboxToTensor`: `[1, 3, 640, 640]` RGB / 255, and the scale and padding to map back.
fn letterbox(frame: &Frame) -> (Vec<f32>, f64, f64, f64) {
    struct One(Option<latch_canvas::Image>);
    impl latch_canvas::Images for One {
        fn image(&mut self, _: &Value) -> Option<latch_canvas::Image> {
            self.0.take()
        }
    }
    let (w, h) = (f64::from(frame.width), f64::from(frame.height));
    let size = f64::from(SIZE);
    let scale = (size / w).min(size / h);
    let (nw, nh) = ((w * scale + 0.5).floor(), (h * scale + 0.5).floor());
    let (pad_x, pad_y) = ((size - nw) / 2.0, (size - nh) / 2.0);
    // putImageData keeps the pixels as they are, alpha too.
    let image = latch_canvas::Image { width: frame.width, height: frame.height, rgba: frame.rgba.to_vec() };
    let mut surface = latch_canvas::Surface::new(SIZE, SIZE);
    let mut images = One(Some(image));
    let mut fonts = latch_canvas::Fonts::none();
    surface.apply(&Op::Set(Prop::FillStyle, Value::Str("rgb(114,114,114)".into())), &mut images, &mut fonts);
    surface.apply(&Op::FillRect(0.0, 0.0, size, size), &mut images, &mut fonts);
    surface.apply(&Op::DrawImage(Value::Null, pad_x, pad_y, nw, nh), &mut images, &mut fonts);
    let d = surface.rgba();
    let area = (SIZE * SIZE) as usize;
    let mut tensor = vec![0f32; 3 * area];
    for i in 0..area {
        for c in 0..3 {
            tensor[c * area + i] = (f64::from(d[i * 4 + c]) / 255.0) as f32;
        }
    }
    (tensor, scale, pad_x, pad_y)
}

fn label(i: usize) -> String {
    coco().get(i).cloned().unwrap_or_else(|| i.to_string())
}

/// `parseYoloOutput`: `[1, 4 + classes, anchors]` or `[1, anchors, 4 + classes]`.
fn parse(data: &[f32], dims: &[i64], threshold: f64, scale: f64, pad_x: f64, pad_y: f64) -> Vec<YoloBox> {
    let (d1, d2) = (dims[dims.len() - 2] as usize, dims[dims.len() - 1] as usize);
    let expected = coco().len() + 4;
    let channels_major = if d1 == expected || d2 == expected { d1 == expected } else { d1 <= d2 };
    let (attrs, anchors) = if channels_major { (d1, d2) } else { (d2, d1) };
    let classes = coco().len();
    let at = |a: usize, attr: usize| -> f64 {
        let i = if channels_major { attr * anchors + a } else { a * attrs + attr };
        data.get(i).map_or(f64::NAN, |&v| f64::from(v))
    };
    let mut out = Vec::new();
    for a in 0..anchors {
        let (mut best, mut best_score) = (0, 0.0);
        for c in 0..classes {
            let s = at(a, 4 + c);
            if s > best_score {
                best_score = s;
                best = c;
            }
        }
        if best_score < threshold {
            continue;
        }
        let (cx, cy, w, h) = (at(a, 0), at(a, 1), at(a, 2), at(a, 3));
        out.push(YoloBox {
            label: label(best),
            score: best_score,
            xmin: (cx - w / 2.0 - pad_x) / scale,
            ymin: (cy - h / 2.0 - pad_y) / scale,
            xmax: (cx + w / 2.0 - pad_x) / scale,
            ymax: (cy + h / 2.0 - pad_y) / scale,
        });
    }
    out
}

/// `parseYolov10Output`: `[1, 300, 6]` rows of x1 y1 x2 y2, score and class.
fn parse_v10(data: &[f32], dims: &[i64], threshold: f64, scale: f64, pad_x: f64, pad_y: f64) -> Vec<YoloBox> {
    let (rows, stride) = (dims[dims.len() - 2] as usize, dims[dims.len() - 1] as usize);
    let v = |i: usize| data.get(i).map_or(f64::NAN, |&v| f64::from(v));
    (0..rows)
        .filter_map(|r| {
            let b = r * stride;
            let score = v(b + 4);
            // `score < threshold` skips; NaN doesn't, as in the JS.
            if score < threshold {
                return None;
            }
            let class = (v(b + 5) + 0.5).floor();
            let label = if class >= 0.0 && class.is_finite() {
                label(class as usize)
            } else {
                latch_value::number::to_js_string(&Value::Num(class))
            };
            Some(YoloBox {
                label,
                score,
                xmin: (v(b) - pad_x) / scale,
                ymin: (v(b + 1) - pad_y) / scale,
                xmax: (v(b + 2) - pad_x) / scale,
                ymax: (v(b + 3) - pad_y) / scale,
            })
        })
        .collect()
}

fn iou(a: &YoloBox, b: &YoloBox) -> f64 {
    let iw = (a.xmax.min(b.xmax) - a.xmin.max(b.xmin)).max(0.0);
    let ih = (a.ymax.min(b.ymax) - a.ymin.max(b.ymin)).max(0.0);
    let inter = iw * ih;
    if inter.is_nan() || inter <= 0.0 {
        return 0.0;
    }
    let area = |x: &YoloBox| (x.xmax - x.xmin).max(0.0) * (x.ymax - x.ymin).max(0.0);
    let union = area(a) + area(b) - inter;
    if union > 0.0 { inter / union } else { 0.0 }
}

/// `nms(boxes, iou, 300)`: per class (in the order classes first appear), highest first.
fn nms(boxes: Vec<YoloBox>, threshold: f64) -> Vec<YoloBox> {
    let mut classes: Vec<(String, Vec<YoloBox>)> = Vec::new();
    for b in boxes {
        match classes.iter_mut().find(|(l, _)| *l == b.label) {
            Some((_, v)) => v.push(b),
            None => classes.push((b.label.clone(), vec![b])),
        }
    }
    let mut kept = Vec::new();
    for (_, mut arr) in classes {
        arr.sort_by(|x, y| y.score.partial_cmp(&x.score).unwrap_or(std::cmp::Ordering::Equal));
        let mut suppressed = vec![false; arr.len()];
        for i in 0..arr.len() {
            if suppressed[i] {
                continue;
            }
            for j in i + 1..arr.len() {
                if !suppressed[j] && iou(&arr[i], &arr[j]) > threshold {
                    suppressed[j] = true;
                }
            }
            kept.push(arr[i].clone());
        }
    }
    kept.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    kept.truncate(300);
    kept
}

pub struct Yolo {
    model: Graph,
}

impl Yolo {
    pub fn new(model: Graph) -> Yolo {
        Yolo { model }
    }

    /// The boxes, as the worker answers them: `[{ label, score, box: { xmin, ymin, xmax, ymax } }]`.
    pub fn detect(&mut self, frame: &Frame, threshold: f64, iou_threshold: f64) -> Result<Value, String> {
        let (tensor, scale, pad_x, pad_y) = letterbox(frame);
        let input = self.model.inputs().into_iter().next().ok_or("The YOLO model has no input")?;
        let x = Tensorish::f32(&[1, 3, SIZE as usize, SIZE as usize], tensor);
        let outputs = self.model.run(&[(input.as_str(), &x)])?;
        let (_, first) = outputs.into_iter().next().ok_or("The YOLO model has no output")?;
        let (dims, data) = first.floats("output")?;
        let boxes = if dims.last() == Some(&6) {
            parse_v10(&data, &dims, threshold, scale, pad_x, pad_y)
        } else {
            nms(parse(&data, &dims, threshold, scale, pad_x, pad_y), iou_threshold)
        };
        Ok(Value::Array(Arc::new(boxes.into_iter().map(answer).collect())))
    }
}

fn answer(b: YoloBox) -> Value {
    let mut bx = Map::new();
    bx.insert("xmin".into(), Value::Num(b.xmin));
    bx.insert("ymin".into(), Value::Num(b.ymin));
    bx.insert("xmax".into(), Value::Num(b.xmax));
    bx.insert("ymax".into(), Value::Num(b.ymax));
    let mut m = Map::new();
    m.insert("label".into(), Value::Str(b.label));
    m.insert("score".into(), Value::Num(b.score));
    m.insert("box".into(), Value::Object(Arc::new(bx)));
    Value::Object(Arc::new(m))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b(label: &str, score: f64, x: f64) -> YoloBox {
        YoloBox { label: label.into(), score, xmin: x, ymin: 0.0, xmax: x + 10.0, ymax: 10.0 }
    }

    #[test]
    fn nms_keeps_the_best_of_overlaps_per_class() {
        let kept = nms(vec![b("cat", 0.5, 0.0), b("dog", 0.9, 0.0), b("cat", 0.8, 1.0), b("cat", 0.7, 50.0)], 0.45);
        let got: Vec<(&str, f64)> = kept.iter().map(|k| (k.label.as_str(), k.score)).collect();
        assert_eq!(got, vec![("dog", 0.9), ("cat", 0.8), ("cat", 0.7)]);
    }

    #[test]
    fn anchors_are_read_either_way_round_and_mapped_back() {
        // 84 × 1: one anchor, channels major, a person (class 0) at 0.9.
        let mut data = vec![0f32; 84];
        data[..4].copy_from_slice(&[320.0, 320.0, 100.0, 50.0]);
        data[4] = 0.9;
        let boxes = parse(&data, &[1, 84, 1], 0.25, 0.5, 0.0, 80.0);
        assert_eq!(boxes.len(), 1);
        assert_eq!((boxes[0].label.as_str(), boxes[0].xmin, boxes[0].ymin), ("person", 540.0, 430.0));
        assert!((boxes[0].score - 0.9).abs() < 1e-6);
    }

    #[test]
    fn the_letterbox_pads_with_grey() {
        let frame = Frame::new(2, 1, vec![255, 0, 0, 255, 255, 0, 0, 255]).unwrap();
        let (t, scale, px, py) = letterbox(&frame);
        assert_eq!((scale, px, py), (320.0, 0.0, 160.0));
        let area = 640 * 640;
        assert_eq!(t[0], (114.0f64 / 255.0) as f32);
        // Row 320 is inside the picture: red.
        assert_eq!((t[320 * 640 + 5], t[area + 320 * 640 + 5]), (1.0, 0.0));
    }
}
