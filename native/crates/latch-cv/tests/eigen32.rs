//! `_opencv/eigen32.json`: opencv.js's `cornerMinEigenVal(src, dst, 3, 3)`, bit for bit, against
//! `corner_min_eigen_val`. Corners are whole pixels, so most last-bit differences never reach the
//! worker's pictures; this checks the scores themselves. Fails without the recording
//! (LATCH_VECTORS_SKIP=1 skips it).

use latch_cv::Mat;
use latch_cv::features::corner_min_eigen_val;

mod common;
use common::base64;

#[test]
fn replay() {
    let Some(doc) = common::recorded("eigen32.json") else { return };
    let cases = doc["cases"].as_array().unwrap();
    let mut differ = Vec::new();
    for c in cases {
        let (w, h) = (c["width"].as_u64().unwrap() as usize, c["height"].as_u64().unwrap() as usize);
        let src = Mat::from(w, h, 1, base64(c["input"].as_str().unwrap()));
        let want: Vec<u32> = base64(c["output"].as_str().unwrap())
            .chunks(4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        let got: Vec<u32> = corner_min_eigen_val(&src).iter().map(|v| v.to_bits()).collect();
        if got != want {
            let at = got.iter().zip(&want).position(|(a, b)| a != b);
            differ.push(format!("{w}x{h}: first at {at:?}"));
        }
    }
    println!("min eigenvalue: {} exact of {}", cases.len() - differ.len(), cases.len());
    assert!(differ.is_empty(), "{} differ:\n{}", differ.len(), differ.join("\n"));
}
