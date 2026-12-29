//! The native kernel plays bellowsjs's samples: each score in `<vectors>/_audio` (written by
//! tests/unit/vectors/audioKernel.test.ts through the app's WebAssembly kernel) is rendered here and
//! must match it bit for bit, the master and every direct output, block for block. Errors must come
//! where the processor reported them.
//!
//! Except the `vocal-*` scores: bellows-voice's engine plays as TypeScript in the app, on V8's
//! `Math`, and natively as its C++ double build on musl's libm. The C++ computes what the TypeScript
//! computes (bellows-voice's parity tests hold it bit for bit with the TypeScript on musl), so the
//! two part only by the last bits of a transcendental, which a voice's feedback then carries. Those
//! are held to [`VOCAL_RMS`] and [`VOCAL_PEAK`] (bellows-voice's own bound on V8 is 1e-3) and
//! printed; a wrong note, param or voice moves a line by far more.

use latch_audio::{Io, Kernel, Message};
use std::fs;
use std::path::PathBuf;

fn vectors_dir() -> Option<PathBuf> {
    let dir = std::env::var_os("LATCH_VECTORS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors"));
    if dir.join("_audio").is_dir() {
        return Some(dir.join("_audio"));
    }
    assert!(
        std::env::var_os("LATCH_VECTORS_SKIP").is_some(),
        "no audio vectors at {0}/_audio: run `LATCH_VECTORS={0} npx vitest run tests/unit/vectors/audioKernel.test.ts` first (or set LATCH_VECTORS_SKIP=1)",
        dir.display()
    );
    None
}

fn floats(path: &PathBuf) -> Vec<f32> {
    fs::read(path)
        .unwrap_or_else(|e| panic!("{}: {e}", path.display()))
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
}

/// How far a vocal score may stray: the RMS of the difference over the RMS of the recording.
const VOCAL_RMS: f64 = 1e-3;
/// And the largest difference over the recording's peak.
const VOCAL_PEAK: f64 = 1e-2;

/// The processor's error text, without the registry's list (the TypeScript names its engines).
fn short(e: &str) -> &str {
    e.split(" (registered:").next().unwrap_or(e)
}

#[test]
fn scores_play_the_modules_samples() {
    let Some(dir) = vectors_dir() else { return };
    let mut names: Vec<_> = fs::read_dir(&dir)
        .expect("the audio vectors")
        .filter_map(|e| e.ok()?.file_name().into_string().ok()?.strip_suffix(".json").map(String::from))
        .collect();
    names.sort();
    assert!(!names.is_empty(), "no scores in {}", dir.display());
    let only = std::env::var("LATCH_AUDIO_SCORES").ok();
    let mut failures = Vec::new();
    println!(
        "{:<26} {:>6} {:>6}  first difference (vocal: RMS and peak of the difference, relative)",
        "score", "blocks", "exact"
    );
    for name in names {
        if only.as_ref().is_some_and(|o| !o.split(',').any(|s| name.contains(s))) {
            continue;
        }
        let json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(format!("{name}.json"))).expect("score"))
                .expect("score json");
        let rate = json["sampleRate"].as_f64().expect("rate");
        let n = json["block"].as_u64().expect("block") as usize;
        let blocks = json["blocks"].as_u64().expect("blocks") as usize;
        let inputs = json["inputs"].as_u64().unwrap_or(0) as usize;
        let outputs = json["outputs"].as_u64().unwrap_or(0) as usize;
        let mut steps: Vec<(usize, Vec<Message>)> = json["steps"]
            .as_array()
            .expect("steps")
            .iter()
            .map(|s| {
                let msgs = s[1]
                    .as_array()
                    .expect("messages")
                    .iter()
                    .map(|m| {
                        Message::from_value(&latch_value::tagged::decode(m).expect("tagged"))
                            .unwrap_or_else(|e| panic!("{name}: {e}"))
                    })
                    .collect();
                (s[0].as_u64().expect("block") as usize, msgs)
            })
            .collect();
        steps.reverse();
        let expected_errors: Vec<(usize, String)> = json["errors"]
            .as_array()
            .expect("errors")
            .iter()
            .map(|e| (e[0].as_u64().expect("block") as usize, short(e[1].as_str().expect("text")).to_string()))
            .collect();
        let want = floats(&dir.join(format!("{name}.f32")));
        let signal = (inputs > 0).then(|| floats(&dir.join(format!("{name}.in.f32"))));

        let mut kernel = Kernel::new(rate, n).expect("kernel");
        let mut errors = Vec::new();
        let (mut exact, mut first) = (0, None::<String>);
        let vocal = name.starts_with("vocal-");
        let (mut diff2, mut want2, mut diff_max, mut peak) = (0f64, 0f64, 0f64, 0f64);
        let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
        for b in 0..blocks {
            while steps.last().is_some_and(|s| s.0 == b) {
                for m in steps.pop().expect("checked").1 {
                    if let Err(e) = kernel.apply(&m) {
                        errors.push((b, short(&e).to_string()));
                    }
                }
            }
            kernel.set_frame((b * n) as f64);
            let ins: Vec<Vec<Vec<f32>>> = (0..inputs)
                .map(|i| match (&signal, i) {
                    (Some(s), 0) => {
                        let total = s.len() / 2;
                        vec![s[b * n..(b + 1) * n].to_vec(), s[total + b * n..total + (b + 1) * n].to_vec()]
                    }
                    _ => Vec::new(),
                })
                .collect();
            let mut outs: Vec<Vec<Vec<f32>>> = vec![vec![vec![0f32; n]; 2]; outputs];
            let io = (inputs > 0 || outputs > 0).then(|| Io { inputs: &ins, outputs: &mut outs });
            kernel.process(&mut l, &mut r, io);
            let mut block_exact = true;
            let got = std::iter::once([&l, &r]).chain(outs.iter().map(|o| [&o[0], &o[1]]));
            for (o, chs) in got.enumerate() {
                for (c, ch) in chs.iter().enumerate() {
                    let at = ((b * (1 + outputs) + o) * 2 + c) * n;
                    for (i, (x, y)) in ch.iter().zip(&want[at..at + n]).enumerate() {
                        let d = f64::from(*x) - f64::from(*y);
                        diff2 += if d.is_nan() { f64::INFINITY } else { d * d };
                        want2 += f64::from(*y) * f64::from(*y);
                        diff_max = diff_max.max(if d.is_nan() { f64::INFINITY } else { d.abs() });
                        peak = peak.max(f64::from(y.abs()));
                        if x.to_bits() != y.to_bits() && !(x.is_nan() && y.is_nan()) {
                            block_exact = false;
                            if first.is_none() {
                                first = Some(format!("block {b} output {o} channel {c} frame {i}: {x:e} not {y:e}"));
                            }
                        }
                    }
                }
            }
            if block_exact {
                exact += 1;
            }
        }
        if vocal {
            let (rms, top) = ((diff2 / want2).sqrt(), diff_max / peak);
            println!("{name:<26} {blocks:>6} {exact:>6}  {rms:.1e} {top:.1e}");
            if !(rms <= VOCAL_RMS && top <= VOCAL_PEAK) || want2 == 0.0 {
                failures.push(format!("{name}: {rms:e} RMS, {top:e} of the peak ({})", first.unwrap_or_default()));
            }
        } else {
            println!("{name:<26} {blocks:>6} {exact:>6}  {}", first.as_deref().unwrap_or(""));
            if exact != blocks {
                failures.push(format!("{name}: {}", first.unwrap_or_default()));
            }
        }
        if errors != expected_errors {
            failures.push(format!("{name}: errors {errors:?}, not {expected_errors:?}"));
        }
    }
    assert!(failures.is_empty(), "{} scores differ:\n{}", failures.len(), failures.join("\n"));
}
