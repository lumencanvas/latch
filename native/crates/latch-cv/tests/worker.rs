//! The worker's recorded replies (tests/unit/vectors/opencv.test.ts) replayed: each frame and op
//! through [`latch_cv::worker::Worker`], in order, each reply's bytes and outputs the same. Ops
//! not ported yet are counted, not failed. Only runs with LATCH_VECTORS=<dir>.

use latch_cv::Mat;
use latch_cv::worker::{Extra, NOT_NATIVE, Op, Worker};
use serde_json::Value;
use std::collections::BTreeMap;

fn base64(s: &str) -> Vec<u8> {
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

fn num(p: &Value, k: &str) -> f64 {
    p[k].as_f64().unwrap_or(f64::NAN)
}
fn text(p: &Value, k: &str) -> String {
    p[k].as_str().unwrap_or_default().to_owned()
}
/// JavaScript truthiness of a param.
fn truthy(p: &Value, k: &str) -> bool {
    match &p[k] {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|v| v != 0.0 && !v.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Null => false,
        _ => true,
    }
}

fn op_of(name: &str, p: &Value) -> Op {
    match name {
        "grayscale" => Op::Grayscale,
        "canny" => Op::Canny { low: num(p, "lowThreshold"), high: num(p, "highThreshold") },
        "threshold" => Op::Threshold {
            mode: text(p, "mode"),
            threshold: num(p, "threshold"),
            invert: truthy(p, "invert"),
            block_size: num(p, "blockSize") as usize,
            c: num(p, "c"),
        },
        "blur" => Op::Blur { median: text(p, "mode") == "median", kernel: num(p, "kernel") as usize },
        "morphology" => Op::Morphology {
            operation: text(p, "operation"),
            kernel: num(p, "kernel") as usize,
            iterations: num(p, "iterations") as usize,
        },
        "contours" => Op::Contours {
            threshold: num(p, "threshold"),
            min_area: num(p, "minArea"),
            line_width: num(p, "lineWidth") as i32,
            color: text(p, "color"),
        },
        "corners" => Op::Corners {
            max_corners: num(p, "maxCorners") as i32,
            quality: num(p, "quality"),
            min_distance: num(p, "minDistance"),
            radius: num(p, "radius") as i32,
            color: text(p, "color"),
        },
        "optical-flow" => Op::OpticalFlow { win_size: num(p, "winSize") as i32, levels: num(p, "levels") as i32 },
        "background-subtraction" => Op::BackgroundSubtraction {
            history: num(p, "history") as i32,
            var_threshold: num(p, "varThreshold"),
            detect_shadows: truthy(p, "detectShadows"),
        },
        other => Op::Unknown(other.to_owned()),
    }
}

fn extra_of(v: &Value) -> Vec<(String, Extra)> {
    let Some(o) = v.as_object() else { return Vec::new() };
    let mut out: Vec<(String, Extra)> = o
        .iter()
        .map(|(k, v)| {
            let e = match v {
                Value::Number(n) => Extra::Num(n.as_f64().unwrap()),
                Value::String(s) => Extra::Str(s.clone()),
                Value::Array(a) => Extra::Contours(
                    a.iter().map(|c| ["area", "x", "y", "width", "height"].map(|f| c[f].as_f64().unwrap())).collect(),
                ),
                other => panic!("an extra of {other}"),
            };
            (k.clone(), e)
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

#[test]
fn replay() {
    let Ok(dir) = std::env::var("LATCH_VECTORS") else { return };
    let path = std::path::Path::new(&dir).join("_opencv/worker.json");
    let Ok(text) = std::fs::read_to_string(&path) else {
        eprintln!("no {}", path.display());
        return;
    };
    let doc: Value = serde_json::from_str(&text).unwrap();
    let mut worker = Worker::default();
    // Per op: cases exact, pending (not ported), and the first few that differ.
    let mut tally: BTreeMap<String, (usize, usize, usize)> = BTreeMap::new();
    let mut fails = Vec::new();
    for (i, c) in doc["cases"].as_array().unwrap().iter().enumerate() {
        if let Some(node) = c["dispose"].as_str() {
            worker.dispose(node);
            continue;
        }
        if c["disposeAll"].as_bool() == Some(true) {
            worker.dispose_all();
            continue;
        }
        let name = c["op"].as_str().unwrap();
        let (w, h) = (c["width"].as_u64().unwrap() as usize, c["height"].as_u64().unwrap() as usize);
        let src = Mat::from(w, h, 4, base64(c["input"].as_str().unwrap()));
        let got = worker.process(c["node"].as_str().unwrap(), &op_of(name, &c["params"]), &src);
        let t = tally.entry(name.to_owned()).or_default();
        let ok = match (&got, c.get("output"), c["error"].as_str()) {
            (Err(e), _, _) if e == NOT_NATIVE => {
                t.1 += 1;
                continue;
            }
            (Ok(r), Some(o), _) => {
                let want = base64(o["data"].as_str().unwrap());
                let (ow, oh) = (o["width"].as_u64().unwrap() as usize, o["height"].as_u64().unwrap() as usize);
                let mut extra: Vec<(String, Extra)> = r.extra.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
                extra.sort_by(|a, b| a.0.cmp(&b.0));
                let same = r.frame.width == ow
                    && r.frame.height == oh
                    && r.frame.data == want
                    && extra == extra_of(&o["extra"]);
                if !same && fails.len() < 12 {
                    let diff = r.frame.data.iter().zip(&want).filter(|(a, b)| a != b).count();
                    fails.push(format!(
                        "#{i} {name} {} {w}x{h}: {diff} bytes differ of {} (got {}x{}), extra {:?} vs {:?}",
                        c["params"],
                        want.len(),
                        r.frame.width,
                        r.frame.height,
                        extra,
                        extra_of(&o["extra"])
                    ));
                }
                same
            }
            (Err(e), None, Some(want)) => {
                let same = e == want;
                if !same && fails.len() < 12 {
                    fails.push(format!("#{i} {name}: error {e:?}, want {want:?}"));
                }
                same
            }
            (got, _, want) => {
                if fails.len() < 12 {
                    fails.push(format!("#{i} {name}: got {:?}, want error {want:?}", got.as_ref().map(|_| "a reply")));
                }
                false
            }
        };
        if ok {
            t.0 += 1;
        } else {
            t.2 += 1;
        }
    }
    eprintln!("{:<24} {:>6} {:>8} {:>7}", "op", "exact", "pending", "differ");
    for (op, (e, p, d)) in &tally {
        eprintln!("{op:<24} {e:>6} {p:>8} {d:>7}");
    }
    assert!(fails.is_empty(), "{} cases differ:\n{}", tally.values().map(|t| t.2).sum::<usize>(), fails.join("\n"));
}
