//! Segment Anything and Segment Everything as the worker runs SlimSAM (ai.worker.ts `segment`,
//! `segmentEverything`): transformers.js's `SamProcessor` and `SamModel` (an image encoder run
//! once a picture and kept, a prompt decoder each ask), `post_process_masks`, and the app's own
//! grid, filter and paint for every object (services/ai/segmentEverything.ts).

use crate::hub::Fetch;
use crate::image::ImageProcessor;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use latch_core::host::Frame;
use latch_value::number::{js_max, js_min, js_round};
use latch_value::{Map, Value};
use std::sync::Arc;

/// The decoder's low-res mask side (`LOW`).
const LOW: usize = 256;

/// What to find: the object under the points (`x`, `y` 0–1, a label), or every object.
pub enum Ask {
    Points(Vec<(f64, f64, f64)>),
    Everything { per_side: f64, min_score: f64, min_area: f64, max_segments: f64 },
}

/// The kept image embedding (`sam.embedding`): whose it is, and the picture's sizes.
struct Embedding {
    key: String,
    original: [usize; 2],
    reshaped: [usize; 2],
    image: Tensorish,
    positional: Tensorish,
}

pub struct Sam {
    processor: ImageProcessor,
    encoder: Graph,
    decoder: Graph,
    bilinear: Graph,
    /// `pad_size ?? size`: what the decoder's masks are scaled to before the crop.
    pad: (usize, usize),
    embedding: Option<Embedding>,
}

impl Sam {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Sam, String> {
        let config = fetch.json("config.json")?;
        let pre = fetch.json("preprocessor_config.json")?;
        let processor = ImageProcessor::new(&pre)?;
        if processor.class != "SamImageProcessor" {
            return Err(format!("{} isn't SAM's image processor", processor.class));
        }
        let pad_size = if pre["pad_size"].is_null() { &pre["size"] } else { &pre["pad_size"] };
        let (Some(pw), Some(ph)) = (pad_size["width"].as_u64(), pad_size["height"].as_u64()) else {
            return Err(format!("SAM's masks scale to {pad_size}, not a width and height"));
        };
        let session = |fetch: &mut Fetch<'_>, name: &str| -> Result<Graph, String> {
            Graph::file(&fetch.onnx(&config, name, name, dtype.of(name))?)
        };
        let encoder = session(fetch, "vision_encoder")?;
        let decoder = session(fetch, "prompt_encoder_mask_decoder")?;
        let bilinear = Graph::bytes(crate::ops_graphs::BILINEAR_INTERPOLATE_4D)?;
        Ok(Sam { processor, encoder, decoder, bilinear, pad: (pw as usize, ph as usize), embedding: None })
    }

    /// `samEmbedding(pipe, image, reuse, key)`: the picture encoded, or the kept one when asked
    /// and it's `key`'s (`canReuseEmbedding`).
    fn embed(&mut self, frame: &Frame, reuse: bool, key: &str) -> Result<&Embedding, String> {
        if !(reuse && self.embedding.as_ref().is_some_and(|e| e.key == key)) {
            let px = self.processor.preprocess(frame)?;
            let pixels = Tensorish::f32(&[1, 3, px.height, px.width], px.values);
            let out = self.encoder.run(&[("pixel_values", &pixels)])?;
            let take = |name: &str| {
                let t = out.iter().find(|(n, _)| n == name).map(|(_, t)| t.clone());
                t.ok_or_else(|| format!("SAM's encoder gave no {name}"))
            };
            self.embedding = Some(Embedding {
                key: key.to_owned(),
                original: px.original,
                reshaped: px.reshaped,
                image: take("image_embeddings")?,
                positional: take("image_positional_embeddings")?,
            });
        }
        Ok(self.embedding.as_ref().expect("set above"))
    }

    /// `sam.model({ ...emb, input_points, input_labels })`: `iou_scores`, `pred_masks`.
    fn decode(&mut self, points: Tensorish, labels: Tensorish) -> Result<(Vec<f32>, Vec<f32>), String> {
        let e = self.embedding.as_ref().ok_or("SAM has no picture encoded")?;
        let feed = [
            ("image_embeddings", &e.image),
            ("image_positional_embeddings", &e.positional),
            ("input_points", &points),
            ("input_labels", &labels),
        ];
        let inputs = self.decoder.inputs();
        let feed: Vec<_> = feed.into_iter().filter(|(n, _)| inputs.iter().any(|i| i == n)).collect();
        let out = self.decoder.run(&feed)?;
        let take = |name: &str| {
            let t = out.iter().find(|(n, _)| n == name).map(|(_, t)| t);
            t.ok_or_else(|| format!("SAM's decoder gave no {name}"))?.floats_ref(name).map(|(_, d)| d.to_vec())
        };
        Ok((take("iou_scores")?, take("pred_masks")?))
    }

    /// `interpolate_4d(x, { mode: 'bilinear', size: [h, w] })` of `[1, c, ..]`.
    fn interpolate(&mut self, x: &Tensorish, c: usize, h: usize, w: usize) -> Result<Vec<f32>, String> {
        let s = Tensorish::i64(&[4], vec![1, c as i64, h as i64, w as i64]);
        Ok(Graph::output(self.bilinear.run(&[("x", x), ("s", &s)])?, "y")?.floats("y")?.1)
    }

    pub fn segment(&mut self, frame: &Frame, ask: &Ask, reuse: bool, key: &str) -> Result<Value, String> {
        let (original, reshaped) = {
            let e = self.embed(frame, reuse, key)?;
            (e.original, e.reshaped)
        };
        match ask {
            Ask::Points(points) => self.points(points, original, reshaped),
            &Ask::Everything { per_side, min_score, min_area, max_segments } => {
                let opts = Options { min_score, min_area, max_segments };
                self.everything(per_side, &opts, original, reshaped)
            }
        }
    }

    /// `segment`: the best of SAM's three masks for the points, the picture's size, and its score.
    fn points(
        &mut self,
        points: &[(f64, f64, f64)],
        original: [usize; 2],
        reshaped: [usize; 2],
    ) -> Result<Value, String> {
        let centre = [(0.5, 0.5, 1.0)];
        let pts = if points.is_empty() { &centre[..] } else { points };
        let [eh, ew] = original.map(|v| v as f64);
        // `reshape_input_points`: [1, 1, P, 2], each in the resized picture's pixels.
        let factors = [reshaped[1] as f64 / ew, reshaped[0] as f64 / eh];
        let xy: Vec<f32> =
            pts.iter().flat_map(|&(x, y, _)| [(x * ew * factors[0]) as f32, (y * eh * factors[1]) as f32]).collect();
        // `add_input_labels`: `BigInt(label)`, whole numbers only.
        let labels = pts
            .iter()
            .map(|&(_, _, l)| {
                if l.is_finite() && l.fract() == 0.0 {
                    Ok(l as i64)
                } else {
                    Err(format!(
                        "The number {} cannot be converted to a BigInt because it is not an integer",
                        latch_value::number::number_to_string(l)
                    ))
                }
            })
            .collect::<Result<Vec<_>, _>>()?;
        let n = pts.len();
        let (iou, masks) = self.decode(Tensorish::f32(&[1, 1, n, 2], xy), Tensorish::i64(&[1, 1, n], labels))?;
        // `post_process_masks`: up to the padded size, cropped to the resize, down to the picture.
        let (pw, ph) = self.pad;
        let low = Tensorish::f32(&[1, 3, LOW, LOW], masks);
        let up = self.interpolate(&low, 3, ph, pw)?;
        let [rh, rw] = reshaped;
        let (rh, rw) = (rh.min(ph), rw.min(pw));
        let mut crop = Vec::with_capacity(3 * rh * rw);
        for m in 0..3 {
            for y in 0..rh {
                crop.extend_from_slice(&up[(m * ph + y) * pw..(m * ph + y) * pw + rw]);
            }
        }
        let [h, w] = original;
        let full = self.interpolate(&Tensorish::f32(&[1, 3, rh, rw], crop), 3, h, w)?;
        let mut best = 0;
        for k in 1..3 {
            if iou.get(k).copied().unwrap_or(0.0) > iou.get(best).copied().unwrap_or(0.0) {
                best = k;
            }
        }
        let data: Vec<u8> =
            full[best * w * h..(best + 1) * w * h].iter().map(|&v| if v > 0.0 { 255 } else { 0 }).collect();
        let mut o = Map::new();
        o.insert("width".into(), Value::Num(w as f64));
        o.insert("height".into(), Value::Num(h as f64));
        o.insert("data".into(), Value::Bytes(Arc::new(data)));
        o.insert("score".into(), Value::Num(iou.get(best).map_or(0.0, |&s| f64::from(s))));
        Ok(Value::object(o))
    }

    /// `segmentEverything`: a grid of point prompts decoded 32 at a time, the masks filtered and
    /// painted into a label map.
    fn everything(
        &mut self,
        per_side: f64,
        opts: &Options,
        original: [usize; 2],
        reshaped: [usize; 2],
    ) -> Result<Value, String> {
        let [h, w] = original;
        let factors = [reshaped[1] as f64 / w as f64, reshaped[0] as f64 / h as f64];
        let pts = grid_points(js_min(16.0, js_max(2.0, per_side)));
        let mut cands = Vec::new();
        for chunk in pts.chunks(32) {
            // [1, one prompt a point, one point each, xy]; labels the default ones.
            let xy: Vec<f32> = chunk
                .iter()
                .flat_map(|&(x, y)| [(x * w as f64 * factors[0]) as f32, (y * h as f64 * factors[1]) as f32])
                .collect();
            let p = chunk.len();
            let (iou, masks) =
                self.decode(Tensorish::f32(&[1, p, 1, 2], xy), Tensorish::i64(&[1, p, 1], vec![1; p]))?;
            for k in 0..p {
                let mut best = 0;
                for m in 1..3 {
                    if iou[k * 3 + m] > iou[k * 3 + best] {
                        best = m;
                    }
                }
                let score = f64::from(iou[k * 3 + best]);
                if under(score, opts.min_score) {
                    continue;
                }
                let from = (k * 3 + best) * LOW * LOW;
                cands.push(Candidate { logits: masks[from..from + LOW * LOW].to_vec(), score });
            }
        }
        let [rh, rw] = reshaped;
        let (vw, vh) = if rh > 0 && rw > 0 {
            (LOW.min(js_round(rw as f64 / 4.0) as usize), LOW.min(js_round(rh as f64 / 4.0) as usize))
        } else {
            valid_region(w, h)
        };
        let kept = pick_segments(cands, vw, vh, opts);
        let (ow, oh) = label_size(w, h);
        let (labels, masks) = paint_labels(&kept, vw, vh, ow, oh);
        let segments = kept
            .iter()
            .map(|s| {
                let mut o = Map::new();
                // SlimSAM's predicted IoU can come out a little over 1: a score is 0–1.
                o.insert("score".into(), Value::Num(js_min(1.0, s.score)));
                o.insert("area".into(), Value::Num(s.count as f64 / (vw * vh) as f64));
                let b = s.bbox;
                let bx = [
                    b[0] as f64 / vw as f64,
                    b[1] as f64 / vh as f64,
                    (b[2] + 1) as f64 / vw as f64,
                    (b[3] + 1) as f64 / vh as f64,
                ];
                o.insert("box".into(), Value::array(bx.into_iter().map(Value::Num).collect()));
                Value::object(o)
            })
            .collect();
        let mut o = Map::new();
        o.insert("width".into(), Value::Num(ow as f64));
        o.insert("height".into(), Value::Num(oh as f64));
        o.insert("labels".into(), Value::Bytes(Arc::new(labels)));
        o.insert("masks".into(), Value::array(masks.into_iter().map(|m| Value::Bytes(Arc::new(m))).collect()));
        o.insert("segments".into(), Value::array(segments));
        Ok(Value::object(o))
    }
}

/// `SegmentOptions` as the worker passes them (stability and mask IoU at their defaults).
struct Options {
    min_score: f64,
    min_area: f64,
    max_segments: f64,
}

struct Candidate {
    logits: Vec<f32>,
    score: f64,
}

/// `KeptSegment`.
struct Kept {
    logits: Vec<f32>,
    score: f64,
    count: usize,
    /// Inclusive, in valid low-res pixels.
    bbox: [i64; 4],
    bits: Vec<u8>,
}

/// `gridPoints(perSide)`: the centres of an n × n grid (none for NaN, as the loop runs none).
fn grid_points(per_side: f64) -> Vec<(f64, f64)> {
    let n = js_max(1.0, per_side.floor());
    if n.is_nan() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for j in 0..n as usize {
        for i in 0..n as usize {
            out.push(((i as f64 + 0.5) / n, (j as f64 + 0.5) / n));
        }
    }
    out
}

/// `validRegion(width, height)`.
fn valid_region(width: usize, height: usize) -> (usize, usize) {
    let long = width.max(height).max(1) as f64;
    let side = |v: usize| 1.max(LOW.min(js_round(LOW as f64 * v as f64 / long) as usize));
    (side(width), side(height))
}

/// `labelSize(width, height)`: at most 512 on the long side.
fn label_size(width: usize, height: usize) -> (usize, usize) {
    let scale = js_min(1.0, 512.0 / width.max(height).max(1) as f64);
    (1.max(js_round(width as f64 * scale) as usize), 1.max(js_round(height as f64 * scale) as usize))
}

/// `pickSegments`: those that pass, best score first, near-duplicates dropped, at most
/// `maxSegments`, largest first.
fn pick_segments(cands: Vec<Candidate>, vw: usize, vh: usize, opts: &Options) -> Vec<Kept> {
    let (min_stability, nms_iou) = (0.9, 0.7);
    let total = vw * vh;
    let mut passed = Vec::new();
    for c in cands {
        if under(c.score, opts.min_score) {
            continue;
        }
        let mut bits = vec![0u8; total];
        let (mut count, mut hi, mut lo) = (0usize, 0usize, 0usize);
        let (mut x0, mut y0, mut x1, mut y1) = (vw as i64, vh as i64, -1i64, -1i64);
        for y in 0..vh {
            for x in 0..vw {
                let v = c.logits[y * LOW + x];
                if v > -1.0 {
                    lo += 1;
                }
                if v > 1.0 {
                    hi += 1;
                }
                if v > 0.0 {
                    bits[y * vw + x] = 1;
                    count += 1;
                    let (x, y) = (x as i64, y as i64);
                    x0 = x0.min(x);
                    x1 = x1.max(x);
                    y0 = y0.min(y);
                    y1 = y1.max(y);
                }
            }
        }
        if count == 0 || (count as f64 / total as f64) < opts.min_area {
            continue;
        }
        if lo == 0 || (hi as f64 / lo as f64) < min_stability {
            continue;
        }
        passed.push(Kept { logits: c.logits, score: c.score, count, bbox: [x0, y0, x1, y1], bits });
    }
    passed.sort_by(|a, b| order(b.score - a.score));
    let cap = js_max(0.0, opts.max_segments.floor());
    let mut kept: Vec<Kept> = Vec::new();
    for s in passed {
        if kept.len() as f64 >= cap {
            break;
        }
        if !kept.iter().any(|k| mask_iou(&s, k, vw) > nms_iou) {
            kept.push(s);
        }
    }
    kept.sort_by_key(|k| std::cmp::Reverse(k.count));
    kept
}

/// `!(score >= min)`: under it, or either not a number.
fn under(score: f64, min: f64) -> bool {
    !matches!(score.partial_cmp(&min), Some(std::cmp::Ordering::Greater | std::cmp::Ordering::Equal))
}

/// A comparator's number, as `Array.prototype.sort` reads it.
fn order(d: f64) -> std::cmp::Ordering {
    if d < 0.0 {
        std::cmp::Ordering::Less
    } else if d > 0.0 {
        std::cmp::Ordering::Greater
    } else {
        std::cmp::Ordering::Equal
    }
}

/// `maskIou`, inside the boxes' overlap.
fn mask_iou(a: &Kept, b: &Kept, vw: usize) -> f64 {
    let (ix0, iy0) = (a.bbox[0].max(b.bbox[0]), a.bbox[1].max(b.bbox[1]));
    let (ix1, iy1) = (a.bbox[2].min(b.bbox[2]), a.bbox[3].min(b.bbox[3]));
    if ix0 > ix1 || iy0 > iy1 {
        return 0.0;
    }
    let mut inter = 0usize;
    for y in iy0..=iy1 {
        for x in ix0..=ix1 {
            let i = y as usize * vw + x as usize;
            inter += usize::from(a.bits[i] & b.bits[i]);
        }
    }
    inter as f64 / (a.count + b.count - inter) as f64
}

/// `paintLabels`: the label map (0 none, k + 1 segment k, later ones over earlier) and each
/// segment's whole mask as a bitset, the logits sampled bilinearly.
fn paint_labels(segments: &[Kept], vw: usize, vh: usize, ow: usize, oh: usize) -> (Vec<u8>, Vec<Vec<u8>>) {
    let mut labels = vec![0u8; ow * oh];
    let mut masks = Vec::new();
    let (sx, sy) = (vw as f64 / ow as f64, vh as f64 / oh as f64);
    let (vw1, vh1) = ((vw - 1) as f64, (vh - 1) as f64);
    for (k, s) in segments.iter().enumerate() {
        let label = 255.min(k + 1) as u8;
        let mut bits = vec![0u8; (ow * oh + 7) >> 3];
        let b = s.bbox.map(|v| v as f64);
        let ox0 = js_max(0.0, ((b[0] - 1.0) / sx).floor());
        let ox1 = js_min((ow - 1) as f64, ((b[2] + 2.0) / sx).ceil());
        let oy0 = js_max(0.0, ((b[1] - 1.0) / sy).floor());
        let oy1 = js_min((oh - 1) as f64, ((b[3] + 2.0) / sy).ceil());
        let mut oy = oy0;
        while oy <= oy1 {
            let v = js_min(vh1, js_max(0.0, (oy + 0.5) * sy - 0.5));
            let v0 = v.floor();
            let v1 = js_min(vh1, v0 + 1.0);
            let fv = v - v0;
            let mut ox = ox0;
            while ox <= ox1 {
                let u = js_min(vw1, js_max(0.0, (ox + 0.5) * sx - 0.5));
                let u0 = u.floor();
                let u1 = js_min(vw1, u0 + 1.0);
                let fu = u - u0;
                let l = |r: f64, c: f64| f64::from(s.logits[r as usize * LOW + c as usize]);
                let top = l(v0, u0) * (1.0 - fu) + l(v0, u1) * fu;
                let bot = l(v1, u0) * (1.0 - fu) + l(v1, u1) * fu;
                if top * (1.0 - fv) + bot * fv > 0.0 {
                    let i = oy as usize * ow + ox as usize;
                    labels[i] = label;
                    bits[i >> 3] |= 1 << (i & 7);
                }
                ox += 1.0;
            }
            oy += 1.0;
        }
        masks.push(bits);
    }
    (labels, masks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_grid_is_cell_centres_row_by_row() {
        assert_eq!(grid_points(2.0), vec![(0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75)]);
        assert!(grid_points(f64::NAN).is_empty());
        assert_eq!((valid_region(640, 480), label_size(1024, 768)), ((256, 192), (512, 384)));
    }

    fn square(x0: usize, y0: usize, side: usize, score: f64) -> Candidate {
        let mut logits = vec![-5f32; LOW * LOW];
        for y in y0..y0 + side {
            for x in x0..x0 + side {
                logits[y * LOW + x] = 5.0;
            }
        }
        Candidate { logits, score }
    }

    #[test]
    fn duplicates_go_and_the_largest_comes_first() {
        let opts = Options { min_score: 0.5, min_area: 0.0, max_segments: 10.0 };
        let cands = vec![square(0, 0, 4, 0.9), square(0, 0, 4, 0.8), square(10, 10, 8, 0.7), square(30, 30, 2, 0.4)];
        let kept = pick_segments(cands, 64, 64, &opts);
        assert_eq!(kept.iter().map(|k| (k.count, k.score)).collect::<Vec<_>>(), vec![(64, 0.7), (16, 0.9)]);
        let (labels, masks) = paint_labels(&kept, 64, 64, 64, 64);
        assert_eq!((labels[0], labels[10 * 64 + 10], labels[63 * 64 + 63]), (2, 1, 0));
        assert_eq!(masks[1][0] & 1, 1);
    }
}
