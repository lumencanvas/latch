//! `_opencv/eigen32.json`: opencv.js's `cornerMinEigenVal(src, dst, 3, 3)`, bit for bit, against
//! `corner_min_eigen_val`. Corners are whole pixels, so most last-bit differences never reach the
//! worker's pictures; this checks the scores themselves. Only runs with LATCH_VECTORS.

use latch_cv::Mat;
use latch_cv::features::corner_min_eigen_val;
use serde_json::Value;

fn base64(s: &str) -> Vec<u8> {
    let val = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        _ => 63,
    };
    let bytes: Vec<u8> = s.bytes().filter(|&c| c != b'=').collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        let v: Vec<u32> = chunk.iter().map(|&c| u32::from(val(c))).collect();
        let n = v.iter().enumerate().fold(0u32, |n, (i, &d)| n | d << (18 - 6 * i));
        for i in 0..chunk.len() - 1 {
            out.push((n >> (16 - 8 * i)) as u8);
        }
    }
    out
}

#[test]
fn replay() {
    let Ok(dir) = std::env::var("LATCH_VECTORS") else { return };
    let Ok(text) = std::fs::read_to_string(format!("{dir}/_opencv/eigen32.json")) else { return };
    let doc: Value = serde_json::from_str(&text).unwrap();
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
