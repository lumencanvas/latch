//! `@hackbuild/lipsync` 0.1 (his library; JavaScript, so ported): the parts Lip Sync runs. Words go
//! on a viseme timeline (`timeline.js`, shaped from their spelling by `events.js`) sampled with
//! raised-cosine edges and dominance; without words, the level drives the jaw by a fast-attack,
//! slow-release follower and band energies pick a vowel (`level.js`); `driver.js` mixes the two into
//! the five VRM vowels. The tables are `@hackbuild/rig/expressions`'. Its `Float32Array`s are kept
//! as f32 (each store rounds); phonemes, visemes and the other outputs (Oculus, ARKit) aren't used
//! by the node and aren't here.

use latch_value::jsstr::to_lower;
use latch_value::math::cos;
use latch_value::number::{js_max, js_min, js_pow};
use std::f64::consts::PI;

/// `OCULUS_VISEMES`, silence first.
pub const OCULUS: [&str; 15] = ["sil", "PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn", "RR", "aa", "E", "I", "O", "U"];
/// `VRM_VOWELS`.
pub const VOWELS: [&str; 5] = ["aa", "ih", "ou", "ee", "oh"];
const AA: usize = 0;
const IH: usize = 1;
const OU: usize = 2;
const EE: usize = 3;
const OH: usize = 4;

/// `DOMINANCE`, by viseme.
const DOMINANCE: [f64; 15] = [0.6, 3.0, 2.2, 1.0, 0.6, 0.5, 1.4, 0.9, 0.6, 1.0, 1.0, 1.0, 1.0, 1.3, 1.5];
/// `VISEME_TO_VOWELS`, by viseme, in each one's own order.
const VISEME_TO_VOWELS: [&[(usize, f64)]; 15] = [
    &[],
    &[],
    &[(IH, 0.2)],
    &[(IH, 0.3), (AA, 0.1)],
    &[(IH, 0.35), (AA, 0.15)],
    &[(AA, 0.4), (IH, 0.1)],
    &[(IH, 0.45), (OU, 0.2)],
    &[(IH, 0.5)],
    &[(IH, 0.25), (AA, 0.1)],
    &[(OU, 0.4), (OH, 0.1)],
    &[(AA, 1.0)],
    &[(EE, 1.0)],
    &[(IH, 1.0)],
    &[(OH, 1.0)],
    &[(OU, 1.0)],
];
/// `VOWEL_TO_VISEME`, by vowel: aa, I, U, E, O.
const VOWEL_TO_VISEME: [usize; 5] = [10, 12, 14, 11, 13];
/// `JAW`: how far each vowel opens the jaw.
const JAW: [f64; 5] = [1.0, 0.3, 0.25, 0.35, 0.7];
const SECONDS_PER_WEIGHT: f64 = 0.065;

fn viseme(name: &str) -> usize {
    OCULUS.iter().position(|v| *v == name).expect("a viseme of the table")
}

/// `wordToVisemes(word)`: a word's mouth from its spelling, each with its weight (vowels 2).
pub fn word_to_visemes(word: &str) -> Vec<(usize, f64)> {
    let mut w: Vec<u8> = to_lower(word).bytes().filter(u8::is_ascii_lowercase).collect();
    let vowel = |c: u8| b"aeiouy".contains(&c);
    if w.len() > 2 && w.ends_with(b"e") && !vowel(w[w.len() - 2]) && w[..w.len() - 1].iter().any(|&c| vowel(c)) {
        w.pop();
    }
    let di = |a: &[u8]| -> Option<&str> {
        Some(match a {
            b"th" => "TH",
            b"ch" | b"sh" => "CH",
            b"ph" => "FF",
            b"ng" | b"ck" | b"qu" => "kk",
            b"oo" | b"ou" | b"wh" => "U",
            b"ee" | b"ea" => "I",
            b"ow" | b"oa" => "O",
            b"ai" | b"ay" => "E",
            _ => return None,
        })
    };
    let one = |c: u8| -> Option<&str> {
        Some(match c {
            b'a' => "aa",
            b'e' => "E",
            b'i' | b'y' => "I",
            b'o' => "O",
            b'u' | b'w' => "U",
            b'p' | b'b' | b'm' => "PP",
            b'f' | b'v' => "FF",
            b't' | b'd' => "DD",
            b'k' | b'g' | b'c' | b'q' | b'x' | b'h' => "kk",
            b'j' => "CH",
            b's' | b'z' => "SS",
            b'n' | b'l' => "nn",
            b'r' => "RR",
            _ => return None,
        })
    };
    let mut out: Vec<(usize, f64)> = Vec::new();
    let mut push = |v: &str| {
        let v = viseme(v);
        if out.last().is_some_and(|l| l.0 == v) {
            return;
        }
        out.push((v, if matches!(OCULUS[v], "aa" | "E" | "I" | "O" | "U") { 2.0 } else { 1.0 }));
    };
    let mut i = 0;
    while i < w.len() {
        if let Some(two) = w.get(i..i + 2).and_then(di) {
            push(two);
            i += 2;
            continue;
        }
        if let Some(v) = one(w[i]) {
            push(v);
        }
        i += 1;
    }
    out
}

/// A timed viseme; `id` stands for the object a word's open window holds.
#[derive(Debug, Clone)]
struct Key {
    id: u64,
    viseme: usize,
    start: f64,
    end: f64,
}

/// A word pushed without its end: its keys, stretched when the next event comes early.
#[derive(Debug, Clone)]
struct Open {
    start: f64,
    ids: Vec<u64>,
    /// `w.keys[w.keys.length - 1]?.end`: the word's last key's end.
    last_end: Option<f64>,
}

/// An event Lip Sync pushes.
pub enum Event<'a> {
    /// A word starting at `time`, its length guessed from its spelling.
    Word { time: f64, text: &'a str },
    /// The voice stopped at `time`.
    End { time: f64 },
}

/// `raised(x)`: a raised cosine from 0 to 1.
fn raised(x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    0.5 - 0.5 * cos(PI * x)
}

/// `VisemeTimeline`.
#[derive(Debug, Clone, Default)]
pub struct Timeline {
    keys: Vec<Key>,
    open: Option<Open>,
    next_id: u64,
}

impl Timeline {
    pub fn push(&mut self, e: Event<'_>) {
        let time = match e {
            Event::Word { time, .. } | Event::End { time } => time,
        };
        if let Some(w) = self.open.take() {
            let end = w.last_end.unwrap_or(w.start);
            if time < end && time > w.start {
                let k = (time - w.start) / (end - w.start);
                for key in self.keys.iter_mut().filter(|key| w.ids.contains(&key.id)) {
                    key.start = w.start + (key.start - w.start) * k;
                    key.end = w.start + (key.end - w.start) * k;
                }
            }
        }
        match e {
            Event::Word { time, text } => {
                let guess = word_to_visemes(text).iter().map(|x| x.1).fold(0.0, |s, w| s + w) * SECONDS_PER_WEIGHT;
                let keys = self.add_word(text, time, time + js_max(0.08, guess));
                let last_end = keys.last().map(|k| k.1);
                self.open = Some(Open { start: time, ids: keys.into_iter().map(|k| k.0).collect(), last_end });
            }
            Event::End { time } => {
                for k in &mut self.keys {
                    if k.start >= time {
                        k.end = k.start;
                    } else if k.end > time {
                        k.end = time;
                    }
                }
                self.keys.retain(|k| k.end > k.start);
            }
        }
        self.keys.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    }

    fn add(&mut self, viseme: usize, start: f64, end: f64) -> Option<(u64, f64)> {
        if end.partial_cmp(&start) != Some(std::cmp::Ordering::Greater) {
            return None;
        }
        let id = self.next_id;
        self.next_id += 1;
        self.keys.push(Key { id, viseme, start, end });
        Some((id, end))
    }

    /// `addWord(text, start, end)`: the word's visemes over the time, by weight.
    fn add_word(&mut self, text: &str, start: f64, end: f64) -> Vec<(u64, f64)> {
        let vs = word_to_visemes(text);
        let total = vs.iter().fold(0.0, |s, x| s + x.1);
        let mut out = Vec::new();
        if total == 0.0 {
            return out;
        }
        let mut t = start;
        for (v, weight) in vs {
            let d = ((end - start) * weight) / total;
            if let Some(k) = self.add(v, t, t + d) {
                out.push(k);
            }
            t += d;
        }
        out
    }

    pub fn prune(&mut self, t: f64) {
        let keep = 0.5;
        let k = self.keys.iter().take_while(|k| k.end < t - keep).count();
        self.keys.drain(..k);
    }

    pub fn clear(&mut self) {
        self.keys.clear();
        self.open = None;
    }

    /// `sample(t, out, blend)`: the visemes at `t` into `out`, and how much of the mouth they cover.
    pub fn sample(&self, t: f64, out: &mut [f32; 15], blend: f64) -> f64 {
        out.fill(0.0);
        let h = blend / 2.0;
        let mut dom = 0.0;
        let mut cover: f64 = 0.0;
        for k in &self.keys {
            if k.start - h > t {
                break;
            }
            if k.end + h < t {
                continue;
            }
            let len = k.end - k.start;
            let edge = js_min(h, len / 2.0 + 1e-6);
            let env = js_min(raised((t - (k.start - edge)) / (2.0 * edge)), raised((k.end + edge - t) / (2.0 * edge)));
            if env <= 0.0 {
                continue;
            }
            let d = env * DOMINANCE[k.viseme];
            out[k.viseme] = (f64::from(out[k.viseme]) + d) as f32;
            dom += d;
            cover = js_max(cover, env);
        }
        if dom > 0.0 {
            for o in out.iter_mut() {
                *o = ((f64::from(*o) / dom) * js_min(1.0, cover)) as f32;
            }
        }
        cover
    }
}

/// `rms(samples)` of a `Float32Array`.
pub fn rms(samples: &[f32]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let s = samples.iter().fold(0.0, |s, &v| s + f64::from(v) * f64::from(v));
    (s / samples.len() as f64).sqrt()
}

/// Band energies, low, mid and high.
#[derive(Debug, Clone, Copy)]
pub struct Bands {
    low: f64,
    mid: f64,
    high: f64,
}

/// `bandsFromSpectrum(spectrum, sampleRate, fftSize)` of a byte spectrum.
pub fn bands_from_spectrum(spectrum: &[u8], sample_rate: f64, fft_size: f64) -> Bands {
    let hz = sample_rate / fft_size;
    let lin = |i: usize| f64::from(spectrum[i]) / 255.0;
    let band = |a: f64, b: f64| {
        let mut s = 0.0;
        let i0 = js_max(0.0, (a / hz).floor());
        let i1 = js_min(spectrum.len() as f64 - 1.0, (b / hz).ceil());
        let mut i = i0;
        while i <= i1 {
            s += js_pow(lin(i as usize), 2.0);
            i += 1.0;
        }
        s / js_max(1.0, i1 - i0 + 1.0)
    };
    Bands { low: band(250.0, 900.0), mid: band(900.0, 2200.0), high: band(2200.0, 4500.0) }
}

/// `vowelFromBands(b)`: a rough vowel from where the energy is.
fn vowel_from_bands(b: Bands) -> [f64; 5] {
    let total = b.low + b.mid + b.high + 1e-12;
    let lo = b.low / total;
    let mi = b.mid / total;
    let hi = b.high / total;
    let front = js_max(0.0, hi - 0.2) / 0.8;
    let round = js_max(0.0, lo - 0.55) / 0.45 * js_max(0.0, 1.0 - mi * 2.0);
    let mut out = [0.0; 5];
    out[EE] = front * 0.7;
    out[IH] = front * 0.3;
    out[OH] = round * 0.6;
    out[OU] = round * 0.4;
    out[AA] = js_max(0.0, 1.0 - front - round);
    out
}

/// `follow(cur, goal, dt, rise, fall)`: towards `goal` with a half-life.
fn follow(cur: f64, goal: f64, dt: f64, rise: f64, fall: f64) -> f64 {
    let hl = if goal > cur { rise } else { fall };
    goal + (cur - goal) * js_pow(2.0, -dt / js_max(1e-6, hl))
}

/// `visemesToVowels(v)`.
fn visemes_to_vowels(v: &[f32; 15]) -> [f64; 5] {
    let mut out = [0.0; 5];
    for (i, &w) in v.iter().enumerate() {
        let w = f64::from(w);
        if w == 0.0 || w.is_nan() {
            continue;
        }
        for &(vowel, k) in VISEME_TO_VOWELS[i] {
            out[vowel] += w * k;
        }
    }
    out.map(|x| js_min(1.0, x))
}

/// Where a frame's mouth came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Timeline,
    Energy,
    Silent,
}

/// `LipFrame`.
#[derive(Debug, Clone)]
pub struct Frame {
    pub visemes: [f32; 15],
    pub vowels: [f64; 5],
    pub open: f64,
    pub source: Source,
}

/// `LipSync` with its default options but `gain`, which the node sets.
#[derive(Debug, Clone)]
pub struct LipSync {
    timeline: Timeline,
    pub gain: f64,
    level: f64,
    bands: Option<Bands>,
    env: f64,
    raw: [f32; 15],
    pub frame: Frame,
}

const LEAD: f64 = 0.04;
const BLEND: f64 = 0.07;
const RISE: f64 = 0.02;
const FALL: f64 = 0.06;
const GATE: f64 = 0.015;
const STRENGTH: f64 = 1.0;

impl Default for LipSync {
    fn default() -> LipSync {
        LipSync {
            timeline: Timeline::default(),
            gain: 6.0,
            level: 0.0,
            bands: None,
            env: 0.0,
            raw: [0.0; 15],
            frame: Frame { visemes: [0.0; 15], vowels: [0.0; 5], open: 0.0, source: Source::Silent },
        }
    }
}

impl LipSync {
    pub fn push(&mut self, e: Event<'_>) {
        self.timeline.push(e);
    }

    pub fn set_level(&mut self, level: f64, bands: Option<Bands>) {
        self.level = js_max(0.0, level);
        self.bands = bands;
    }

    pub fn stop(&mut self) {
        self.timeline.clear();
        self.level = 0.0;
        self.bands = None;
    }

    pub fn update(&mut self, t: f64, dt: f64) -> &Frame {
        let cover = self.timeline.sample(t + LEAD, &mut self.raw, BLEND);
        let goal = if cover > 0.01 {
            self.frame.source = Source::Timeline;
            visemes_to_vowels(&self.raw)
        } else if self.level > GATE {
            self.frame.source = Source::Energy;
            self.raw.fill(0.0);
            let shape = self.bands.map_or([0.8, 0.0, 0.0, 0.0, 0.2], vowel_from_bands);
            let open = js_min(1.0, (self.level - GATE) * self.gain);
            let goal = shape.map(|s| s * open);
            for (k, g) in goal.iter().enumerate() {
                self.raw[VOWEL_TO_VISEME[k]] = *g as f32;
            }
            goal
        } else {
            self.frame.source = Source::Silent;
            self.raw.fill(0.0);
            [0.0; 5]
        };
        let f = &mut self.frame;
        for (v, &r) in f.visemes.iter_mut().zip(&self.raw) {
            *v = follow(f64::from(*v), f64::from(r) * STRENGTH, dt, RISE, FALL) as f32;
        }
        let mut jaw = 0.0;
        for k in 0..5 {
            f.vowels[k] = follow(f.vowels[k], goal[k] * STRENGTH, dt, RISE, FALL);
            jaw = js_max(jaw, f.vowels[k] * JAW[k]);
        }
        self.env = follow(self.env, jaw, dt, RISE, FALL);
        f.open = js_min(1.0, self.env);
        self.timeline.prune(t);
        &self.frame
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_take_their_mouths_from_their_spelling() {
        let names = |w: &str| word_to_visemes(w).iter().map(|v| OCULUS[v.0]).collect::<Vec<_>>();
        assert_eq!(names("Hello"), ["kk", "E", "nn", "O"]);
        assert_eq!(names("make"), ["PP", "aa", "kk"]);
        assert_eq!(names("thought"), ["TH", "U", "kk", "DD"]);
        assert_eq!(names("I'm"), ["I", "PP"]);
    }

    #[test]
    fn a_word_closes_by_its_end() {
        let mut t = Timeline::default();
        t.push(Event::Word { time: 0.0, text: "mama" });
        let mut out = [0.0; 15];
        assert!(t.sample(0.1, &mut out, 0.07) > 0.0);
        t.push(Event::End { time: 0.05 });
        assert_eq!(t.sample(1.0, &mut out, 0.07), 0.0);
    }
}
