//! services/visual/opencv.worker.ts: `runOp` (each op's OpenCV calls), `matToRGBA` (the reply
//! as RGBA), and the per-node state the stateful ops keep between frames.

use crate::Mat;
use crate::border::Border;
use crate::canny::canny;
use crate::color::{gray_to_rgba, rgb_to_gray, rgb_to_rgba};
use crate::morph::{MorphOp, morphology};
use crate::smooth::{gaussian_blur, median_blur};
use crate::thresh::{Kind, adaptive_gaussian, threshold};
use std::collections::HashMap;

/// An op and its params, as the executors send them (engine/executors/opencv.ts).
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
    },
    /// `default: throw new Error(\`Unknown OpenCV op: ${op}\`)`.
    Unknown(String),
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

/// What isn't ported yet (the replay counts these apart).
pub const NOT_NATIVE: &str = "not native yet";

/// The worker's state: optical flow's previous frame and MOG2's model, per node.
#[derive(Default)]
pub struct Worker {
    prev_gray: HashMap<String, Mat>,
}

impl Worker {
    /// `handleProcess`: the op on an RGBA frame, its reply or the error it threw.
    pub fn process(&mut self, _node: &str, op: &Op, src: &Mat) -> Result<Reply, String> {
        assert_eq!(src.cn, 4);
        let (frame, extra) = match op {
            Op::Grayscale => (rgb_to_gray(src), Vec::new()),
            Op::Threshold { mode, threshold: t, invert, block_size, c } => {
                let gray = rgb_to_gray(src);
                let kind = if *invert { Kind::BinaryInv } else { Kind::Binary };
                let out = match mode.as_str() {
                    // Its mean is a float32 GaussianBlur (filter.simd.hpp's float paths): next.
                    "adaptive" => {
                        let _ = (block_size, c, adaptive_gaussian);
                        return Err(NOT_NATIVE.into());
                    }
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
            Op::Unknown(name) => return Err(format!("Unknown OpenCV op: {name}")),
            _ => return Err(NOT_NATIVE.into()),
        };
        Ok(Reply { frame: to_rgba(frame), extra })
    }

    /// `disposeNode(nodeId)`.
    pub fn dispose(&mut self, node: &str) {
        self.prev_gray.remove(node);
    }

    /// `disposeAllNodes()`.
    pub fn dispose_all(&mut self) {
        self.prev_gray.clear();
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
