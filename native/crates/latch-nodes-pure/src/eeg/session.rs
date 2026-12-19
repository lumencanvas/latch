//! `services/eeg/eegSession.ts`: EEG Classify's working state. Takes recorded per class, windows
//! cut from them, training (cross-validated so a take never sits on both sides), and prediction on
//! the newest window.

use super::biosignal::{self, Bands, Classifier, Epoch};
use super::block::Block;
use super::typed_len;
use latch_value::number::{js_max, js_min, js_round, number_to_string, to_js_string};
use latch_value::{Value, strict_eq};

/// The most windows Train uses: past it they're spread out (overlapping windows add little).
const MAX_WINDOWS: f64 = 400.0;

/// One take: its label, and one run of samples per channel.
pub struct Take {
    pub label: usize,
    pub data: Vec<Vec<f32>>,
}

struct Recording {
    label: usize,
    need: f64,
    chunks: Vec<Vec<Vec<f32>>>,
    got: f64,
}

/// What Train uses (`EegSessionSettings`).
pub struct Settings {
    /// Window length, seconds.
    pub window_sec: f64,
    pub bands: Bands,
    /// Mains notch, Hz (0 for none).
    pub notch: f64,
}

pub struct TrainResult {
    /// Mean cross-validated accuracy, or `None` with too few takes to hold any out.
    pub accuracy: Option<f64>,
    pub windows: usize,
}

/// `EegSession`.
pub struct EegSession {
    takes: Vec<Take>,
    pub fs: f64,
    /// The reader's channel names, as its block gave them, and as `join()` prints them.
    channels: Value,
    joined: String,
    recording: Option<Recording>,
    ring: Vec<Vec<f32>>,
    ring_fill: f64,
    since_proba: f64,
    last_proba: Option<Vec<f64>>,
    pub classifier: Option<Classifier>,
}

impl Default for EegSession {
    fn default() -> Self {
        EegSession {
            takes: Vec::new(),
            fs: 0.0,
            channels: Value::array(Vec::new()),
            joined: String::new(),
            recording: None,
            ring: Vec::new(),
            ring_fill: 0.0,
            since_proba: 0.0,
            last_proba: None,
            classifier: None,
        }
    }
}

impl EegSession {
    /// The reader's channel count (`channels.length`).
    pub fn channel_count(&self) -> usize {
        match &self.channels {
            Value::Array(names) => names.len(),
            _ => 0,
        }
    }

    /// `feed(block, windowSamples)`: one block in. The label of a take that just finished, if one did.
    pub fn feed(&mut self, block: &Block, window_samples: f64) -> Result<Option<usize>, String> {
        let joined = to_js_string(block.channels);
        if block.fs != self.fs || joined != self.joined {
            self.restart(block, joined);
        }
        let n = block.len();
        if n == 0 {
            return Ok(None);
        }
        self.push_ring(&block.data, window_samples)?;
        self.since_proba += n as f64;
        let channels = self.channel_count();
        let Some(rec) = &mut self.recording else { return Ok(None) };
        let room = rec.need - rec.got;
        let used = js_min(room, n as f64);
        rec.chunks.push(block.data.iter().map(|d| d[..used as usize].to_vec()).collect());
        rec.got += used;
        if rec.got < rec.need {
            return Ok(None);
        }
        let data = concat(&rec.chunks, channels, rec.got)?;
        let label = rec.label;
        self.takes.push(Take { label, data });
        self.recording = None;
        Ok(Some(label))
    }

    /// A different reader or channel set: what was recorded no longer fits.
    fn restart(&mut self, block: &Block, joined: String) {
        let had = self.fs != 0.0;
        self.fs = block.fs;
        self.channels = block.channels.clone();
        self.joined = joined;
        self.ring.clear();
        self.ring_fill = 0.0;
        self.last_proba = None;
        self.recording = None;
        if had {
            self.takes.clear();
        }
    }

    fn push_ring(&mut self, data: &[&[f32]], window_samples: f64) -> Result<(), String> {
        if self.ring.len() != data.len() || self.ring.first().map(|r| r.len() as f64) != Some(window_samples) {
            let len = typed_len(window_samples, 4.0)?;
            self.ring = vec![vec![0f32; len]; data.len()];
            self.ring_fill = 0.0;
        }
        let n = data[0].len();
        for (r, d) in self.ring.iter_mut().zip(data) {
            let w = r.len();
            if n >= w {
                r.copy_from_slice(&d[n - w..]);
            } else {
                r.copy_within(n.., 0);
                r[w - n..].copy_from_slice(d);
            }
        }
        self.ring_fill = js_min(window_samples, self.ring_fill + n as f64);
        Ok(())
    }

    /// `startRecording(label, seconds)`.
    pub fn start_recording(&mut self, label: usize, seconds: f64) {
        if self.fs <= 0.0 {
            return;
        }
        let need = js_max(1.0, js_round(seconds * self.fs));
        self.recording = Some(Recording { label, need, chunks: Vec::new(), got: 0.0 });
    }

    /// The label of the take being recorded.
    pub fn recording_label(&self) -> Option<usize> {
        self.recording.as_ref().map(|r| r.label)
    }

    /// 0–1 through the take being recorded.
    pub fn recording_progress(&self) -> f64 {
        self.recording.as_ref().map_or(0.0, |r| r.got / r.need)
    }

    pub fn take_count(&self, label: usize) -> usize {
        self.takes.iter().filter(|t| t.label == label).count()
    }

    pub fn clear(&mut self) {
        self.takes.clear();
        self.recording = None;
    }

    /// `epochs(windowSamples)`: windows cut from every take, half a window apart (further apart
    /// past `MAX_WINDOWS`), each take its own trial.
    fn epochs(&self, window_samples: f64) -> Result<Vec<Epoch>, String> {
        let ws = window_samples;
        let total = self.takes.iter().fold(0.0, |n, t| n + js_max(0.0, t.data[0].len() as f64 - ws));
        let step = js_max(js_max(1.0, (ws / 2.0).floor()), (total / MAX_WINDOWS).ceil());
        let mut out = Vec::new();
        for (trial, take) in self.takes.iter().enumerate() {
            let len = take.data[0].len() as f64;
            let mut at = 0.0;
            while at + ws <= len {
                let mut data = vec![0f32; typed_len(take.data.len() as f64 * ws, 4.0)?];
                let (w, a) = (ws as usize, at as usize);
                for (c, ch) in take.data.iter().enumerate() {
                    data[c * w..(c + 1) * w].copy_from_slice(&ch[a..a + w]);
                }
                out.push(Epoch { data, channels: take.data.len(), samples: w, label: take.label, trial: trial as u32 });
                at += step;
            }
        }
        Ok(out)
    }

    /// `train(bs, settings)`: on every take, cross-validated first when each class has two or more.
    pub fn train(&mut self, s: &Settings) -> Result<TrainResult, String> {
        const CLASSES: usize = 2;
        let ws = js_round(s.window_sec * self.fs);
        if (0..CLASSES).any(|k| self.take_count(k) == 0) {
            return Err("Record each state at least once first".to_owned());
        }
        let mut epochs = self.epochs(ws)?;
        if (0..CLASSES).any(|k| !epochs.iter().any(|e| e.label == k)) {
            return Err(format!("Takes must be longer than the window ({} s)", number_to_string(s.window_sec)));
        }
        let mut accuracy = None;
        let fewest = (0..CLASSES).map(|k| self.take_count(k)).min().unwrap_or(0);
        if fewest >= 2 {
            // Folds hold whole takes, dealt round-robin within each class, so every fold has a
            // take of each class and trains on the others. (Training ignores the trials, so the
            // windows carry their folds from here on.)
            let folds = fewest.min(5);
            let mut seen = [0usize; CLASSES];
            let fold_of_take: Vec<u32> = self
                .takes
                .iter()
                .map(|t| {
                    let fold = seen[t.label] % folds;
                    seen[t.label] += 1;
                    fold as u32
                })
                .collect();
            for e in &mut epochs {
                e.trial = fold_of_take[e.trial as usize];
            }
            let acc = biosignal::cross_validate(&epochs, &s.bands, self.fs, CLASSES, folds, s.notch)?;
            let real: Vec<f64> = acc.into_iter().filter(|a| a.is_finite()).collect();
            if !real.is_empty() {
                accuracy = Some(real.iter().fold(0.0, |a, b| a + b) / real.len() as f64);
            }
        }
        let next = biosignal::train(&epochs, &s.bands, self.fs, CLASSES, s.notch)?;
        self.use_classifier(Some(next));
        Ok(TrainResult { accuracy, windows: epochs.len() })
    }

    /// `useClassifier(c)`.
    pub fn use_classifier(&mut self, c: Option<Classifier>) {
        self.classifier = c;
        self.last_proba = None;
        self.since_proba = f64::INFINITY;
    }

    /// `load(bs, json)`: a saved model, as the classifier.
    pub fn load(&mut self, json: &Value) -> Result<(), String> {
        let c = biosignal::load(json)?;
        self.use_classifier(Some(c));
        Ok(())
    }

    /// `predict(windowSamples, hopSamples)`: class probabilities on the newest window, recomputed
    /// once `hop` new samples have come in (the last answer in between). `None` until a model and a
    /// full window exist, or when the model was trained on another channel count or rate.
    pub fn predict(&mut self, window_samples: f64, hop_samples: f64) -> Result<Option<Vec<f64>>, String> {
        let Some(c) = &self.classifier else { return Ok(None) };
        if self.ring_fill < window_samples
            || self.ring.len() as f64 != c.channels
            || !strict_eq(&c.fs, &Value::Num(self.fs))
        {
            return Ok(None);
        }
        if let Some(p) = &self.last_proba
            && self.since_proba < hop_samples
        {
            return Ok(Some(p.clone()));
        }
        let mut data = vec![0f32; typed_len(self.ring.len() as f64 * window_samples, 4.0)?];
        let w = window_samples as usize;
        for (i, r) in self.ring.iter().enumerate() {
            // `data.set(r, i * windowSamples)`.
            let slot = data.get_mut(i * w..i * w + r.len()).ok_or("offset is out of bounds")?;
            slot.copy_from_slice(r);
        }
        let p = c.proba(Epoch { data, channels: self.ring.len(), samples: w, label: 0, trial: 0 })?;
        self.last_proba = Some(p.clone());
        self.since_proba = 0.0;
        Ok(Some(p))
    }
}

/// `concat(chunks, channels, total)`: a take's chunks joined, channel by channel.
fn concat(chunks: &[Vec<Vec<f32>>], channels: usize, total: f64) -> Result<Vec<Vec<f32>>, String> {
    let len = if channels == 0 { 0 } else { typed_len(total, 4.0)? };
    let mut out = vec![vec![0f32; len]; channels];
    let mut at = 0;
    for chunk in chunks {
        for (c, run) in out.iter_mut().enumerate() {
            // `out[c].set(chunk[c], at)`: a block with fewer channels than the reader's (names that
            // join alike) has none to give.
            let part = chunk.get(c).ok_or("Cannot convert undefined or null to object")?;
            run[at..at + part.len()].copy_from_slice(part);
        }
        at += chunk[0].len();
    }
    Ok(out)
}
