//! services/visual/opencv.worker.ts: `runOp` (each op's OpenCV calls), `matToRGBA` (the reply
//! as RGBA), and the per-node state the stateful ops keep between frames.

use crate::Mat;
use crate::border::Border;
use crate::canny::canny;
use crate::color::{gray_to_rgba, rgb_to_gray, rgb_to_rgba};
use crate::contours::{bounding_rect, contour_area, find_external};
use crate::drawing::{Canvas, circle_aa, thick_line};
use crate::features::good_features_to_track;
use crate::flow::{farneback, flow_picture};
use crate::mog2::Mog2;
use crate::morph::{MorphOp, morphology};
use crate::smooth::{gaussian_blur, median_blur};
use crate::thresh::{Kind, adaptive_gaussian, threshold};
use std::collections::HashMap;

/// An op and its params, as the executors send them (packages/engine-ts/src/executors/opencv.ts).
#[derive(Clone, Debug, PartialEq)]
pub enum Op {
    Grayscale,
    Canny {
        low: f64,
        high: f64,
    },
    Threshold {
        mode: String,
        threshold: f64,
        invert: bool,
        block_size: usize,
        c: f64,
    },
    Blur {
        median: bool,
        kernel: usize,
    },
    Morphology {
        operation: String,
        kernel: usize,
        iterations: usize,
    },
    Contours {
        threshold: f64,
        min_area: f64,
        line_width: i32,
        color: String,
    },
    Corners {
        max_corners: i32,
        quality: f64,
        min_distance: f64,
        radius: i32,
        color: String,
    },
    OpticalFlow {
        win_size: i32,
        levels: i32,
    },
    BackgroundSubtraction {
        history: i32,
        var_threshold: f64,
        detect_shadows: bool,
        /// `${history}:${varThreshold}:${detectShadows}` of the raw params: a node's subtractor is
        /// made again when it changes.
        sig: String,
    },
    /// `default: throw new Error(\`Unknown OpenCV op: ${op}\`)`.
    Unknown(String),
}

impl Op {
    /// The op `name` with its params as the worker reads them: `num` a param as a number (what
    /// OpenCV's bindings take), `text` one as a string, `truthy` one as JavaScript tests it.
    pub fn parse(
        name: &str,
        num: impl Fn(&str) -> f64,
        text: impl Fn(&str) -> Option<String>,
        truthy: impl Fn(&str) -> bool,
    ) -> Op {
        let s = |k: &str| text(k).unwrap_or_default();
        match name {
            "grayscale" => Op::Grayscale,
            "canny" => Op::Canny { low: num("lowThreshold"), high: num("highThreshold") },
            "threshold" => Op::Threshold {
                mode: s("mode"),
                threshold: num("threshold"),
                invert: truthy("invert"),
                block_size: num("blockSize") as usize,
                c: num("c"),
            },
            "blur" => Op::Blur { median: text("mode").as_deref() == Some("median"), kernel: num("kernel") as usize },
            "morphology" => Op::Morphology {
                operation: s("operation"),
                kernel: num("kernel") as usize,
                iterations: num("iterations") as usize,
            },
            "contours" => Op::Contours {
                threshold: num("threshold"),
                min_area: num("minArea"),
                line_width: num("lineWidth") as i32,
                color: s("color"),
            },
            "corners" => Op::Corners {
                max_corners: num("maxCorners") as i32,
                quality: num("quality"),
                min_distance: num("minDistance"),
                radius: num("radius") as i32,
                color: s("color"),
            },
            "optical-flow" => Op::OpticalFlow { win_size: num("winSize") as i32, levels: num("levels") as i32 },
            "background-subtraction" => Op::BackgroundSubtraction {
                history: num("history") as i32,
                var_threshold: num("varThreshold"),
                detect_shadows: truthy("detectShadows"),
                sig: ["history", "varThreshold", "detectShadows"]
                    .map(|k| text(k).unwrap_or_else(|| "undefined".into()))
                    .join(":"),
            },
            other => Op::Unknown(other.to_owned()),
        }
    }
}

/// A value of an op's outputs (`extra`).
#[derive(Clone, Debug, PartialEq)]
pub enum Extra {
    Num(f64),
    /// Contours: area, x, y, width, height each.
    Contours(Vec<[f64; 5]>),
    Str(String),
}

/// A reply: the frame (RGBA) and the op's outputs.
#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    pub frame: Mat,
    pub extra: Vec<(&'static str, Extra)>,
}

/// The worker's state: optical flow's previous frame and MOG2's model, per node.
#[derive(Default)]
pub struct Worker {
    prev_gray: HashMap<String, Mat>,
    /// `subtractorByNode`: each node's MOG2 and the params it was made with.
    subtractors: HashMap<String, (String, Mog2)>,
}

impl Worker {
    /// `handleProcess`: the op on an RGBA frame, its reply or the error it threw.
    pub fn process(&mut self, node: &str, op: &Op, src: &Mat) -> Result<Reply, String> {
        assert_eq!(src.cn, 4);
        let (frame, extra) = match op {
            Op::Grayscale => (rgb_to_gray(src), Vec::new()),
            Op::Threshold { mode, threshold: t, invert, block_size, c } => {
                let gray = rgb_to_gray(src);
                let kind = if *invert { Kind::BinaryInv } else { Kind::Binary };
                let out = match mode.as_str() {
                    "adaptive" => adaptive_gaussian(&gray, 255.0, kind, *block_size, *c),
                    "otsu" => threshold(&gray, 0.0, 255.0, kind, true),
                    _ => threshold(&gray, *t, 255.0, kind, false),
                };
                (out, Vec::new())
            }
            Op::Blur { median: true, kernel } => (median_blur(src, *kernel), Vec::new()),
            Op::Blur { median: false, kernel } => (gaussian_blur(src, *kernel, Border::Reflect101), Vec::new()),
            Op::Morphology { operation, kernel, iterations } => {
                let op = match operation.as_str() {
                    "erode" => MorphOp::Erode,
                    "dilate" => MorphOp::Dilate,
                    "open" => MorphOp::Open,
                    "close" => MorphOp::Close,
                    _ => MorphOp::Gradient,
                };
                (morphology(src, op, *kernel, *iterations), Vec::new())
            }
            Op::Canny { low, high } => (canny(&rgb_to_gray(src), *low, *high), Vec::new()),
            Op::Contours { threshold: t, min_area, line_width, color } => {
                let binary = threshold(&rgb_to_gray(src), *t, 255.0, Kind::Binary, false);
                let mut out = src.clone();
                let mut found = Vec::new();
                let rgba = hex_to_scalar(color);
                for pts in find_external(&binary) {
                    let area = contour_area(&pts);
                    if area >= *min_area {
                        // `drawContours(…, i, color, lineWidth, LINE_8, hierarchy, 0)`: the closed
                        // polygon, a `ThickLine` per side, round joins.
                        let mut cv = Canvas { img: &mut out, color: rgba };
                        for (i, &a) in pts.iter().enumerate() {
                            let b = pts[(i + 1) % pts.len()];
                            thick_line(&mut cv, a, b, *line_width as i64, 2, 0);
                        }
                        let (x, y, w, h) = bounding_rect(&pts);
                        found.push([area, x as f64, y as f64, w as f64, h as f64]);
                    }
                }
                let count = found.len() as f64;
                return Ok(Reply {
                    frame: out,
                    extra: vec![("contours", Extra::Contours(found)), ("count", Extra::Num(count))],
                });
            }
            Op::Corners { max_corners, quality, min_distance, radius, color } => {
                let corners = good_features_to_track(&rgb_to_gray(src), *max_corners, *quality, *min_distance);
                // `circle(src, (x, y), radius, color, 2, LINE_AA, 0)` at each, in order.
                let mut out = src.clone();
                let mut cv = Canvas { img: &mut out, color: hex_to_scalar(color) };
                for &p in &corners {
                    circle_aa(&mut cv, p, i64::from(*radius), 2);
                }
                let count = corners.len() as f64;
                return Ok(Reply { frame: out, extra: vec![("count", Extra::Num(count))] });
            }
            Op::OpticalFlow { win_size, levels } => {
                let gray = rgb_to_gray(src);
                // The first frame, or a new size: kept as the last frame, the source passed through.
                let Some(prev) = self.prev_gray.get(node).filter(|p| (p.width, p.height) == (gray.width, gray.height))
                else {
                    self.prev_gray.insert(node.to_owned(), gray);
                    return Ok(Reply { frame: src.clone(), extra: vec![("motion", Extra::Num(0.0))] });
                };
                let flow =
                    farneback(&prev.data, &gray.data, gray.width, gray.height, *levels, (*win_size).max(0) as usize);
                let (rgba, motion) = flow_picture(&flow, gray.width, gray.height);
                self.prev_gray.insert(node.to_owned(), gray);
                let frame = Mat::from(src.width, src.height, 4, rgba);
                return Ok(Reply { frame, extra: vec![("motion", Extra::Num(motion))] });
            }
            Op::BackgroundSubtraction { history, var_threshold, detect_shadows, sig } => {
                let entry = self
                    .subtractors
                    .entry(node.to_owned())
                    .or_insert_with(|| (sig.clone(), Mog2::new(*history, *var_threshold, *detect_shadows)));
                if entry.0 != *sig {
                    *entry = (sig.clone(), Mog2::new(*history, *var_threshold, *detect_shadows));
                }
                // `cvtColor(src, rgb, COLOR_RGBA2RGB)`, then `apply(rgb, fg)`.
                let rgb: Vec<u8> = src.data.chunks(4).flat_map(|p| [p[0], p[1], p[2]]).collect();
                let fg = entry.1.apply(&rgb, src.width, src.height, 3);
                let total = src.width * src.height;
                let ratio = if total > 0 { fg.iter().filter(|&&v| v != 0).count() as f64 / total as f64 } else { 0.0 };
                (Mat::from(src.width, src.height, 1, fg), vec![("foreground", Extra::Num(ratio))])
            }
            Op::Unknown(name) => return Err(format!("Unknown OpenCV op: {name}")),
        };
        Ok(Reply { frame: to_rgba(frame), extra })
    }

    /// `disposeNode(nodeId)`.
    pub fn dispose(&mut self, node: &str) {
        self.prev_gray.remove(node);
        self.subtractors.remove(node);
    }

    /// `disposeAllNodes()`.
    pub fn dispose_all(&mut self) {
        self.prev_gray.clear();
        self.subtractors.clear();
    }
}

/// `matToRGBA(mat)`.
pub fn to_rgba(m: Mat) -> Mat {
    match m.cn {
        1 => gray_to_rgba(&m),
        3 => rgb_to_rgba(&m),
        _ => m,
    }
}

/// `hexToScalar(hex)`: `#rrggbb` as RGBA, green when it isn't one.
pub fn hex_to_scalar(hex: &str) -> [u8; 4] {
    // `/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i`
    let h = hex.strip_prefix('#').unwrap_or(hex).as_bytes();
    if h.len() == 6 && h.iter().all(u8::is_ascii_hexdigit) {
        let d = |c: u8| (c as char).to_digit(16).unwrap() as u8;
        return [d(h[0]) * 16 + d(h[1]), d(h[2]) * 16 + d(h[3]), d(h[4]) * 16 + d(h[5]), 255];
    }
    [0, 255, 0, 255]
}
