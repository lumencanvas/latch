//! `_opencv/farneback.json`: opencv.js's `calcOpticalFlowFarneback`, its field bit for bit, against
//! `farneback`. The worker's picture rounds the field to bytes; this checks the floats themselves.
//! Fails without the recording (LATCH_VECTORS_SKIP=1 skips it).

use latch_cv::flow::farneback;

mod common;
use common::base64;

#[test]
fn replay() {
    let Some(doc) = common::recorded("farneback.json") else { return };
    let cases = doc["cases"].as_array().unwrap();
    let mut differ = Vec::new();
    for c in cases {
        let n = |k: &str| c[k].as_u64().unwrap() as usize;
        let (w, h, levels, win) = (n("width"), n("height"), n("levels"), n("win"));
        let (prev, next) = (base64(c["prev"].as_str().unwrap()), base64(c["next"].as_str().unwrap()));
        let want: Vec<u32> = base64(c["output"].as_str().unwrap())
            .chunks(4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        let got: Vec<u32> = farneback(&prev, &next, w, h, levels as i32, win).iter().map(|v| v.to_bits()).collect();
        if got != want {
            let at = got.iter().zip(&want).position(|(a, b)| a != b);
            let shown = at.map(|i| (f32::from_bits(got[i]), f32::from_bits(want[i])));
            differ.push(format!("{w}x{h} levels {levels} win {win}: first at {at:?} {shown:?}"));
        }
    }
    println!("farneback: {} exact of {}", cases.len() - differ.len(), cases.len());
    assert!(differ.is_empty(), "{} differ:\n{}", differ.len(), differ.join("\n"));
}
