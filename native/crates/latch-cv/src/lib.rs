//! The OpenCV nodes' image operations, as opencv.js 4.9.0 runs them in the app's worker
//! (services/visual/opencv.worker.ts): its scalar code paths (the wasm build has no SIMD and no
//! threads), ported from OpenCV's own source at that release (Apache 2.0), so each op gives the
//! same bytes. Replayed against the worker's recorded replies (tests/unit/vectors/opencv.test.ts).
//!
//! `worker` is the worker's op dispatch (`runOp`) and its per-node state; the modules below it
//! are OpenCV's functions, one per source file.

pub mod border;
pub mod canny;
pub mod color;
pub mod contours;
pub mod drawing;
pub mod features;
pub mod flow;
pub mod mog2;
pub mod morph;
pub mod smooth;
pub mod thresh;
pub mod worker;

/// An 8-bit image: `cn` channels, rows top first, no padding (a continuous `cv::Mat`).
#[derive(Clone, Debug, PartialEq)]
pub struct Mat {
    pub width: usize,
    pub height: usize,
    pub cn: usize,
    pub data: Vec<u8>,
}

impl Mat {
    pub fn new(width: usize, height: usize, cn: usize) -> Mat {
        Mat { width, height, cn, data: vec![0; width * height * cn] }
    }
    pub fn from(width: usize, height: usize, cn: usize, data: Vec<u8>) -> Mat {
        assert_eq!(data.len(), width * height * cn);
        Mat { width, height, cn, data }
    }
    #[inline]
    pub fn at(&self, x: usize, y: usize, c: usize) -> u8 {
        self.data[(y * self.width + x) * self.cn + c]
    }
    pub fn row(&self, y: usize) -> &[u8] {
        let n = self.width * self.cn;
        &self.data[y * n..(y + 1) * n]
    }
}

/// `cvRound`: to nearest, ties to even (the FPU's mode, as `lrint`).
#[inline]
pub fn cv_round(v: f64) -> i32 {
    v.round_ties_even() as i32
}

/// `cvFloor`.
#[inline]
pub fn cv_floor(v: f64) -> i32 {
    v.floor() as i32
}

/// `saturate_cast<uchar>(int)`.
#[inline]
pub fn sat_u8(v: i64) -> u8 {
    v.clamp(0, 255) as u8
}
