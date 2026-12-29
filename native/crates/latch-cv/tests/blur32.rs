//! `_opencv/blur32.json`: opencv.js's float32 GaussianBlur (replicated edges), bit for bit, against
//! `gaussian_blur_f32`. The adaptive threshold rounds its mean, so most last-bit differences never
//! reach the worker's pictures; this checks the floats themselves. Fails without the recording
//! (LATCH_VECTORS_SKIP=1 skips it).

use latch_cv::border::Border;
use latch_cv::smooth::gaussian_blur_f32;

mod common;
use common::base64;

#[test]
fn replay() {
    let Some(doc) = common::recorded("blur32.json") else { return };
    let cases = doc["cases"].as_array().unwrap();
    let mut differ = Vec::new();
    for c in cases {
        let (w, h, k) = (
            c["width"].as_u64().unwrap() as usize,
            c["height"].as_u64().unwrap() as usize,
            c["kernel"].as_u64().unwrap() as usize,
        );
        let src: Vec<f32> = base64(c["input"].as_str().unwrap()).into_iter().map(f32::from).collect();
        let want: Vec<u32> = base64(c["output"].as_str().unwrap())
            .chunks(4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        let got: Vec<u32> = gaussian_blur_f32(&src, w, h, k, Border::Replicate).iter().map(|v| v.to_bits()).collect();
        if got != want {
            let at = got.iter().zip(&want).position(|(a, b)| a != b);
            differ.push(format!("{w}x{h} k{k}: first at {at:?}"));
        }
    }
    println!("float blur: {} exact of {}", cases.len() - differ.len(), cases.len());
    assert!(differ.is_empty(), "{} differ:\n{}", differ.len(), differ.join("\n"));
}
