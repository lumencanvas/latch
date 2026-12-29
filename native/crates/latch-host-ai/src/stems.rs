//! Split Stems as the worker's `handleStems` runs it (ai.worker.ts): htdemucs from StemSplitio's
//! waveform-only export (@hackbuild/stems' `ortSeparator`), over segments of 343980 samples with
//! @hackbuild/audio-dsp's `planSegments` and `OverlapAdd` crossfading them.

use crate::onnx::{Graph, Tensorish};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// `STEM_BASE`, pinned by commit.
const BASE: &str = "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/";

/// `STEM_PINS[quality] ?? STEM_PINS.fast`: the export's file and its hash.
pub fn pin(quality: &str) -> (String, &'static str) {
    let (file, sha) = match quality {
        "best" => ("htdemucs.onnx", "68d0bf16428ef66e692cdff8a9ccf28f1ef3f69440d57e58605a4cc55fcc5e74"),
        _ => ("htdemucs_fp16weights.onnx", "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"),
    };
    (format!("{BASE}{file}"), sha)
}

/// The model slot of a quality: one session a file, as `stemSessions` keeps them.
pub fn model_of(quality: &str) -> &'static str {
    if quality == "best" { "htdemucs-best" } else { "htdemucs-fast" }
}

/// `SEGMENT`: 7.8 s at 44.1 kHz.
const SEGMENT: usize = 343980;
const TRACKS: usize = 4;
const CHANNELS: usize = 2;

/// One segment of `planSegments`: where it starts and how many real samples it holds.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Segment {
    start: usize,
    len: usize,
}

/// `planSegments(total, size, overlap)`: the segments and the crossfade.
fn plan_segments(total: usize, size: usize, overlap: f64) -> (Vec<Segment>, usize) {
    let ov = js_max(0.0, js_min(0.6, overlap));
    let stride = 1.max((size as f64 * (1.0 - ov)).floor() as usize);
    let fade = 1.max((size - stride.min(size)).min((size as f64 * 0.25).floor() as usize));
    let mut segments = Vec::new();
    let mut start = 0;
    // Up to the first segment that reaches the end.
    while start < total {
        segments.push(Segment { start, len: size.min(total - start) });
        if start + size >= total {
            break;
        }
        start += stride;
    }
    if segments.is_empty() {
        segments.push(Segment { start: 0, len: 0 });
    }
    (segments, fade)
}

/// `fadeWeight`.
fn fade_weight(i: usize, len: usize, fade: usize) -> f64 {
    let (i, len, fade) = (i as f64, len as f64, fade as f64);
    js_max(1e-4, js_min(js_min(i / fade, 1.0), js_min((len - i) / fade, 1.0)))
}

/// `OverlapAdd`: the weighted sum of each stem's channels, and the weights (Float32Arrays).
struct OverlapAdd {
    out: Vec<Vec<f32>>,
    w: Vec<f32>,
    fade: usize,
}

impl OverlapAdd {
    fn new(total: usize, fade: usize) -> OverlapAdd {
        OverlapAdd { out: vec![vec![0f32; total]; TRACKS * CHANNELS], w: vec![0f32; total], fade }
    }

    /// `add(seg, data, stride)`: `data` is [track][channel][stride].
    fn add(&mut self, seg: Segment, data: &[f32], stride: usize) {
        for i in 0..seg.len {
            let w = fade_weight(i, seg.len, self.fade);
            let at = seg.start + i;
            self.w[at] = (f64::from(self.w[at]) + w) as f32;
            for (row, out) in self.out.iter_mut().enumerate() {
                out[at] = (f64::from(out[at]) + f64::from(data[row * stride + i]) * w) as f32;
            }
        }
    }

    /// `finish()`: each stem `[left, right]`.
    fn finish(mut self) -> Vec<[Vec<f32>; 2]> {
        for ch in &mut self.out {
            for (x, &w) in ch.iter_mut().zip(&self.w) {
                if w > 0.0 {
                    *x = (f64::from(*x) / f64::from(w)) as f32;
                }
            }
        }
        let mut rows = self.out.into_iter();
        (0..TRACKS).map(|_| [rows.next().unwrap_or_default(), rows.next().unwrap_or_default()]).collect()
    }
}

/// htdemucs, loaded.
pub struct Stems {
    model: Graph,
}

impl Stems {
    pub fn new(model: Graph) -> Result<Stems, String> {
        if model.inputs().len() > 1 {
            return Err("this htdemucs export needs a spectrogram input; use a waveform only export (StemSplitio htdemucs-onnx)".into());
        }
        Ok(Stems { model })
    }

    /// One segment's stems: `[tracks][2][samples]` flat, as `ortSeparator`'s `separate`.
    fn separate(&mut self, left: &[f32], right: &[f32]) -> Result<(Vec<f32>, usize, usize), String> {
        let input = self.model.inputs().into_iter().next().ok_or("htdemucs takes no input")?;
        let mut wf = Vec::with_capacity(2 * left.len());
        wf.extend_from_slice(left);
        wf.extend_from_slice(right);
        let x = Tensorish::f32(&[1, 2, left.len()], wf);
        for (name, t) in self.model.run(&[(input.as_str(), &x)])? {
            let (dims, data) = t.floats(&name).unwrap_or_default();
            if dims.len() == 4 && dims[2] == 2 {
                return Ok((data, dims[1] as usize, dims[3] as usize));
            }
        }
        Err("this model has no time domain output tensor".into())
    }

    /// `separateStems(left, right, quality)`: drums, bass, other and vocals, each `[left, right]`,
    /// its progress 50–100 to `report` as segments land; `stopped` asked between them.
    pub fn split(
        &mut self,
        left: &[f32],
        right: &[f32],
        quality: &str,
        stopped: &AtomicBool,
        report: &mut dyn FnMut(f64),
    ) -> Result<Value, String> {
        let (segments, fade) = plan_segments(left.len(), SEGMENT, if quality == "best" { 0.4 } else { 0.1 });
        let mut acc = OverlapAdd::new(left.len(), fade);
        for (k, sg) in segments.iter().enumerate() {
            if stopped.load(Ordering::Relaxed) {
                return Err("stopped".into());
            }
            let take = |x: &[f32]| {
                let mut s = vec![0f32; SEGMENT];
                let part = x.get(sg.start..(sg.start + sg.len).min(x.len())).unwrap_or_default();
                s[..part.len()].copy_from_slice(part);
                s
            };
            let (data, tracks, samples) = self.separate(&take(left), &take(right))?;
            if tracks != TRACKS {
                return Err(format!("this model returns {tracks} stems, not 4"));
            }
            acc.add(*sg, &data, samples);
            report(50.0 + js_round(50.0 * (k + 1) as f64 / segments.len() as f64));
        }
        if stopped.load(Ordering::Relaxed) {
            return Err("stopped".into());
        }
        let stems =
            acc.finish().into_iter().map(|[l, r]| Value::array(vec![Value::F32(Arc::new(l)), Value::F32(Arc::new(r))]));
        Ok(Value::array(stems.collect()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn segments_stop_at_the_first_that_reaches_the_end() {
        let (segs, fade) = plan_segments(1000, 400, 0.1);
        assert_eq!(fade, 40);
        let starts: Vec<_> = segs.iter().map(|s| (s.start, s.len)).collect();
        assert_eq!(starts, vec![(0, 400), (360, 400), (720, 280)]);
        assert_eq!(plan_segments(0, 400, 0.4).0, vec![Segment { start: 0, len: 0 }]);
        // 40 percent: a stride of 240 and a fade of a quarter.
        assert_eq!(plan_segments(1000, 400, 0.4).1, 100);
    }

    #[test]
    fn overlapping_segments_of_one_signal_add_back_to_it() {
        let (segs, fade) = plan_segments(10, 6, 0.4);
        let mut acc = OverlapAdd::new(10, fade);
        for sg in &segs {
            // Every stem and channel the input itself, 1..=10.
            let mut data = vec![0f32; TRACKS * CHANNELS * 6];
            for row in 0..TRACKS * CHANNELS {
                for i in 0..sg.len {
                    data[row * 6 + i] = (sg.start + i + 1) as f32;
                }
            }
            acc.add(*sg, &data, 6);
        }
        let stems = acc.finish();
        for (i, x) in stems[3][1].iter().enumerate() {
            assert!((x - (i + 1) as f32).abs() < 1e-5, "{i}: {x}");
        }
    }
}
