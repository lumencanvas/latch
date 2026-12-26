//! What the replays share: finding a recording, and its base64.

use serde_json::Value;
use std::path::PathBuf;

/// `_opencv/<name>` (tests/unit/vectors/opencv.test.ts), under LATCH_VECTORS or `native/vectors`.
/// Missing, it fails, unless LATCH_VECTORS_SKIP is set (then the test checks nothing).
pub fn recorded(name: &str) -> Option<Value> {
    let dir = std::env::var_os("LATCH_VECTORS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors"));
    let path = dir.join("_opencv").join(name);
    let Ok(text) = std::fs::read_to_string(&path) else {
        assert!(
            std::env::var_os("LATCH_VECTORS_SKIP").is_some(),
            "no {}: run `LATCH_VECTORS={} npx vitest run tests/unit/vectors/opencv.test.ts` first (or set LATCH_VECTORS_SKIP=1)",
            path.display(),
            dir.display()
        );
        return None;
    };
    Some(serde_json::from_str(&text).unwrap())
}

pub fn base64(s: &str) -> Vec<u8> {
    let val = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        b'/' => 63,
        _ => panic!("not base64: {c}"),
    };
    let b: Vec<u8> = s.bytes().filter(|&c| c != b'=').collect();
    let mut out = Vec::with_capacity(b.len() * 3 / 4);
    for chunk in b.chunks(4) {
        let v: Vec<u32> = chunk.iter().map(|&c| val(c) as u32).collect();
        let n = v.iter().enumerate().fold(0u32, |a, (i, &x)| a | x << (18 - 6 * i));
        out.extend_from_slice(&n.to_be_bytes()[1..chunk.len()]);
    }
    out
}
