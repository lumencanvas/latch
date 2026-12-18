//! What the audio tap's nodes analyse with (services/audio/analysis.ts: `Loudness`,
//! `KeyDetector`, `FeatureExtractor`), on bellowsjs 1.0.0's own analysers (src/dsp/fft.ts,
//! src/dsp/oversample.ts, src/analysis/{loudness,chroma,onset,descriptors}.ts). Their buffers are
//! `Float32Array`s, so whatever is stored in one is rounded to 32 bits; the arithmetic between is
//! in doubles, as JavaScript's is.

use latch_value::Value;
use latch_value::math::{cos, exp, log, log2, log10, sin, tan};
use latch_value::number::{js_hypot, js_max, js_min, js_pow, js_round};

const PI: f64 = std::f64::consts::PI;

/// A `Float32Array` store.
fn f(x: f64) -> f32 {
    x as f32
}

/// A `Float32Array` read.
fn d(x: f32) -> f64 {
    f64::from(x)
}

// ── dsp/fft.ts ──────────────────────────────────────────────────────────────────────────────────

/// `Fft`: iterative in-place radix-2 Cooley-Tukey.
struct Fft {
    size: usize,
    rev: Vec<usize>,
    cos: Vec<f64>,
    sin: Vec<f64>,
}

impl Fft {
    fn new(size: usize) -> Self {
        let bits = js_round(log2(size as f64)) as u32;
        let rev = (0..size)
            .map(|i| {
                let mut r = 0usize;
                for b in 0..bits {
                    r = (r << 1) | ((i >> b) & 1);
                }
                r
            })
            .collect();
        let half = size >> 1;
        let angle = |i: usize| (-2.0 * PI * i as f64) / size as f64;
        Fft {
            size,
            rev,
            cos: (0..half).map(|i| cos(angle(i))).collect(),
            sin: (0..half).map(|i| sin(angle(i))).collect(),
        }
    }

    /// `forward`: no scaling.
    fn forward(&self, re: &mut [f32], im: &mut [f32]) {
        let n = self.size;
        for i in 0..n {
            let j = self.rev[i];
            if j > i {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut len = 2;
        while len <= n {
            let half = len >> 1;
            let step = n / len;
            let mut start = 0;
            while start < n {
                for k in 0..half {
                    let t = k * step;
                    let (wr, wi) = (self.cos[t], self.sin[t]);
                    let (i0, i1) = (start + k, start + k + half);
                    let xr = d(re[i1]) * wr - d(im[i1]) * wi;
                    let xi = d(re[i1]) * wi + d(im[i1]) * wr;
                    re[i1] = f(d(re[i0]) - xr);
                    im[i1] = f(d(im[i0]) - xi);
                    re[i0] = f(d(re[i0]) + xr);
                    im[i0] = f(d(im[i0]) + xi);
                }
                start += len;
            }
            len <<= 1;
        }
    }
}

/// `RealFft`: a real transform through a half-size complex one.
struct RealFft {
    size: usize,
    half: Fft,
    zr: Vec<f32>,
    zi: Vec<f32>,
    tw_cos: Vec<f64>,
    tw_sin: Vec<f64>,
}

impl RealFft {
    fn new(size: usize) -> Self {
        let m = size >> 1;
        let angle = |k: usize| (-2.0 * PI * k as f64) / size as f64;
        RealFft {
            size,
            half: Fft::new(m),
            zr: vec![0.0; m],
            zi: vec![0.0; m],
            tw_cos: (0..=m).map(|k| cos(angle(k))).collect(),
            tw_sin: (0..=m).map(|k| sin(angle(k))).collect(),
        }
    }

    /// `forward(input, outRe, outIm)`: `size / 2 + 1` bins.
    fn forward(&mut self, input: &[f32], out_re: &mut [f32], out_im: &mut [f32]) {
        let m = self.size >> 1;
        for i in 0..m {
            self.zr[i] = input[2 * i];
            self.zi[i] = input[2 * i + 1];
        }
        self.half.forward(&mut self.zr, &mut self.zi);
        let (zr, zi) = (&self.zr, &self.zi);
        out_re[0] = f(d(zr[0]) + d(zi[0]));
        out_im[0] = 0.0;
        out_re[m] = f(d(zr[0]) - d(zi[0]));
        out_im[m] = 0.0;
        for k in 1..=(m >> 1) {
            let j = m - k;
            let er = 0.5 * (d(zr[k]) + d(zr[j]));
            let ei = 0.5 * (d(zi[k]) - d(zi[j]));
            let or = 0.5 * (d(zi[k]) + d(zi[j]));
            let oi = -0.5 * (d(zr[k]) - d(zr[j]));
            let (wr, wi) = (self.tw_cos[k], self.tw_sin[k]);
            let fr = or * wr - oi * wi;
            let fi = or * wi + oi * wr;
            out_re[k] = f(er + fr);
            out_im[k] = f(ei + fi);
            out_re[j] = f(er - fr);
            out_im[j] = f(-ei + fi);
        }
    }
}

/// `hann(n)`: periodic.
fn hann(n: usize) -> Vec<f32> {
    (0..n).map(|i| f(0.5 - 0.5 * cos((2.0 * PI * i as f64) / n as f64))).collect()
}

// ── dsp/oversample.ts (4x, for true peak) ───────────────────────────────────────────────────────

const TAPS: usize = 33;
const CENTER: usize = 16;
const HALF_ODD_TAPS: usize = 16;

/// `designHalfbandOddTaps`: a windowed-sinc half-band's odd taps, scaled to sum to ½.
fn halfband_odd_taps() -> [f64; HALF_ODD_TAPS] {
    let mut h = [0.0; HALF_ODD_TAPS];
    let mut sum = 0.0;
    for (k, hk) in h.iter_mut().enumerate() {
        let n = 2 * k + 1;
        let m = n as f64 - CENTER as f64;
        let a = (PI * m) / 2.0;
        let sinc = sin(a) / a;
        let t = (2.0 * PI * n as f64) / (TAPS - 1) as f64;
        let win = 0.42 - 0.5 * cos(t) + 0.08 * cos(2.0 * t);
        *hk = 0.5 * sinc * win;
        sum += *hk;
    }
    let scale = 0.5 / sum;
    for hk in &mut h {
        *hk *= scale;
    }
    h
}

/// `HalfbandUpStage`: two outputs per input.
struct UpStage {
    hist: [f32; 32],
    pos: usize,
    odd2: [f64; HALF_ODD_TAPS],
}

impl UpStage {
    fn new(h: &[f64; HALF_ODD_TAPS]) -> Self {
        UpStage { hist: [0.0; 32], pos: 0, odd2: h.map(|x| 2.0 * x) }
    }

    fn process(&mut self, input: &[f32], out: &mut [f32]) {
        let mut pos = self.pos;
        let mut o = 0;
        for &x in input {
            self.hist[pos] = x;
            out[o] = self.hist[(pos.wrapping_sub(CENTER >> 1)) & 31];
            o += 1;
            let mut acc = 0.0;
            for k in 0..HALF_ODD_TAPS {
                acc += self.odd2[k] * d(self.hist[(pos.wrapping_sub(k)) & 31]);
            }
            out[o] = f(acc);
            o += 1;
            pos = (pos + 1) & 31;
        }
        self.pos = pos;
    }
}

/// `Oversampler(4, CHUNK)`'s up path: two half-band stages.
struct Oversampler4 {
    up1: UpStage,
    up2: UpStage,
    buf2: Vec<f32>,
    buf4: Vec<f32>,
}

impl Oversampler4 {
    fn new(h: &[f64; HALF_ODD_TAPS]) -> Self {
        Oversampler4 {
            up1: UpStage::new(h),
            up2: UpStage::new(h),
            buf2: vec![0.0; CHUNK * 2],
            buf4: vec![0.0; CHUNK * 4],
        }
    }

    /// `up(input, from, to)`: four samples per input.
    fn up(&mut self, input: &[f32]) -> &[f32] {
        let n = input.len();
        self.up1.process(input, &mut self.buf2[..n * 2]);
        self.up2.process(&self.buf2[..n * 2], &mut self.buf4[..n * 4]);
        &self.buf4[..n * 4]
    }

    fn reset(&mut self) {
        for s in [&mut self.up1, &mut self.up2] {
            s.hist = [0.0; 32];
            s.pos = 0;
        }
    }
}

// ── analysis/loudness.ts ────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    /// `shelfCoeffs`: K-weighting's +4 dB high shelf.
    fn shelf(sample_rate: f64) -> Self {
        let f0 = 1_681.974_450_955_532; // 1681.9744509555319 in the source: the same f64
        let q = 0.7071752369554196;
        let gain_db = 3.999843853973347;
        let k = tan((PI * f0) / sample_rate);
        let vh = js_pow(10.0, gain_db / 20.0);
        let vb = js_pow(vh, 0.4996667741545416);
        let dd = 1.0 + k / q + k * k;
        Biquad {
            b0: (vh + (vb * k) / q + k * k) / dd,
            b1: (2.0 * (k * k - vh)) / dd,
            b2: (vh - (vb * k) / q + k * k) / dd,
            a1: (2.0 * (k * k - 1.0)) / dd,
            a2: (1.0 - k / q + k * k) / dd,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// `highpassCoeffs`: its low cut.
    fn highpass(sample_rate: f64) -> Self {
        let f0 = 38.13547087602444;
        let q = 0.5003270373238773;
        let k = tan((PI * f0) / sample_rate);
        let dd = 1.0 + k / q + k * k;
        Biquad {
            b0: 1.0,
            b1: -2.0,
            b2: 1.0,
            a1: (2.0 * (k * k - 1.0)) / dd,
            a2: (1.0 - k / q + k * k) / dd,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// `process`: in place, direct form II transposed.
    fn process(&mut self, buf: &mut [f32]) {
        let (mut z1, mut z2) = (self.z1, self.z2);
        for v in buf.iter_mut() {
            let x = d(*v);
            let y = self.b0 * x + z1;
            z1 = self.b1 * x - self.a1 * y + z2;
            z2 = self.b2 * x - self.a2 * y;
            *v = f(y);
        }
        self.z1 = z1;
        self.z2 = z2;
    }
}

const SEGMENTS_MOMENTARY: usize = 8;
const SEGMENTS_SHORT: usize = 60;
const BLOCK_HOP: usize = 2;
const LRA_HOP: usize = 15;
const ABS_GATE: f64 = -70.0;
const REL_GATE: f64 = -10.0;
const CHUNK: usize = 1024;

/// `lufsOf`.
fn lufs_of(power: f64) -> f64 {
    if power > 0.0 { -0.691 + 10.0 * log10(power) } else { f64::NEG_INFINITY }
}

/// One channel's K-weighting and true-peak path.
struct Channel {
    shelf: Biquad,
    hp: Biquad,
    ovs: Oversampler4,
    scratch: Vec<f32>,
}

/// `LoudnessMeter(sampleRate, 2)`.
struct LoudnessMeter {
    seg_len: usize,
    left: Channel,
    right: Channel,
    seg_ring: [f64; SEGMENTS_SHORT],
    seg_count: usize,
    block_powers: Vec<f64>,
    seg_accum: f64,
    seg_remaining: usize,
    peak: f64,
}

impl LoudnessMeter {
    fn new(sample_rate: f64) -> Self {
        let h = halfband_odd_taps();
        let channel = || Channel {
            shelf: Biquad::shelf(sample_rate),
            hp: Biquad::highpass(sample_rate),
            ovs: Oversampler4::new(&h),
            scratch: vec![0.0; CHUNK],
        };
        let seg_len = js_round(0.05 * sample_rate) as usize;
        LoudnessMeter {
            seg_len,
            left: channel(),
            right: channel(),
            seg_ring: [0.0; SEGMENTS_SHORT],
            seg_count: 0,
            block_powers: Vec::new(),
            seg_accum: 0.0,
            seg_remaining: seg_len,
            peak: 0.0,
        }
    }

    /// `push(left, right, 0, n)`, in chunks of at most 1024.
    fn push(&mut self, left: &[f32], right: &[f32]) {
        let mut i = 0;
        while i < left.len() {
            let n = (left.len() - i).min(CHUNK);
            self.push_chunk(&left[i..i + n], &right[i..i + n]);
            i += n;
        }
    }

    fn push_chunk(&mut self, left: &[f32], right: &[f32]) {
        let n = left.len();
        let mut peak = self.peak;
        for (ch, input) in [(&mut self.left, left), (&mut self.right, right)] {
            // True peak on the raw signal, before weighting: the oversampled, then the samples.
            for &v in ch.ovs.up(input) {
                let a = d(v).abs();
                if a > peak {
                    peak = a;
                }
            }
            for &v in input {
                let a = d(v).abs();
                if a > peak {
                    peak = a;
                }
            }
            ch.scratch[..n].copy_from_slice(input);
            ch.shelf.process(&mut ch.scratch[..n]);
            ch.hp.process(&mut ch.scratch[..n]);
        }
        self.peak = peak;
        for k in 0..n {
            let (l, r) = (d(self.left.scratch[k]), d(self.right.scratch[k]));
            let mut e = l * l;
            e += r * r;
            self.seg_accum += e;
            self.seg_remaining -= 1;
            if self.seg_remaining == 0 {
                self.finish_segment();
            }
        }
    }

    fn finish_segment(&mut self) {
        self.seg_ring[self.seg_count % SEGMENTS_SHORT] = self.seg_accum;
        self.seg_count += 1;
        self.seg_accum = 0.0;
        self.seg_remaining = self.seg_len;
        let count = self.seg_count;
        if count >= SEGMENTS_MOMENTARY && count.is_multiple_of(BLOCK_HOP) {
            self.block_powers.push(self.trailing_power(SEGMENTS_MOMENTARY));
        }
        // The short-term powers on the 750 ms grid are for the loudness range, which no node reads.
        let _ = LRA_HOP;
    }

    fn trailing_power(&self, segments: usize) -> f64 {
        let mut total = 0.0;
        for i in self.seg_count - segments..self.seg_count {
            total += self.seg_ring[i % SEGMENTS_SHORT];
        }
        total / (segments * self.seg_len) as f64
    }

    fn momentary(&self) -> f64 {
        if self.seg_count < SEGMENTS_MOMENTARY {
            f64::NEG_INFINITY
        } else {
            lufs_of(self.trailing_power(SEGMENTS_MOMENTARY))
        }
    }

    fn short_term(&self) -> f64 {
        if self.seg_count < SEGMENTS_SHORT { f64::NEG_INFINITY } else { lufs_of(self.trailing_power(SEGMENTS_SHORT)) }
    }

    /// The two-stage gate over every 400 ms block since the start or a reset.
    fn integrated(&self) -> f64 {
        let abs: Vec<f64> = self.block_powers.iter().copied().filter(|z| lufs_of(*z) > ABS_GATE).collect();
        if abs.is_empty() {
            return f64::NEG_INFINITY;
        }
        let mut mean = 0.0;
        for z in &abs {
            mean += z;
        }
        mean /= abs.len() as f64;
        let rel = lufs_of(mean) + REL_GATE;
        let (mut gated, mut count) = (0.0, 0usize);
        for z in &abs {
            if lufs_of(*z) > rel {
                gated += z;
                count += 1;
            }
        }
        if count == 0 { f64::NEG_INFINITY } else { lufs_of(gated / count as f64) }
    }

    fn true_peak(&self) -> f64 {
        self.peak
    }

    fn reset(&mut self) {
        self.seg_ring = [0.0; SEGMENTS_SHORT];
        self.seg_count = 0;
        self.block_powers.clear();
        self.seg_accum = 0.0;
        self.seg_remaining = self.seg_len;
        self.peak = 0.0;
        for ch in [&mut self.left, &mut self.right] {
            ch.shelf.z1 = 0.0;
            ch.shelf.z2 = 0.0;
            ch.hp.z1 = 0.0;
            ch.hp.z2 = 0.0;
            ch.ovs.reset();
        }
    }
}

/// `LUFS_FLOOR`.
const LUFS_FLOOR: f64 = -70.0;

/// `lufs` of analysis.ts: floored at −70, not −Infinity.
fn floored(v: f64) -> f64 {
    if v.is_finite() { js_max(LUFS_FLOOR, v) } else { LUFS_FLOOR }
}

/// `Loudness`: a stereo meter.
pub struct Loudness(LoudnessMeter);

impl Loudness {
    pub fn new(sample_rate: f64) -> Self {
        Loudness(LoudnessMeter::new(sample_rate))
    }

    pub fn push(&mut self, l: &[f32], r: &[f32]) {
        self.0.push(l, r);
    }

    /// Momentary, short-term and integrated LUFS (−70 at the quietest), and true peak in dB.
    pub fn values(&self) -> [f64; 4] {
        let tp = self.0.true_peak();
        [
            floored(self.0.momentary()),
            floored(self.0.short_term()),
            floored(self.0.integrated()),
            if tp > 0.0 { 20.0 * log10(tp) } else { f64::NEG_INFINITY },
        ]
    }

    pub fn reset(&mut self) {
        self.0.reset();
    }
}

// ── analysis/chroma.ts ──────────────────────────────────────────────────────────────────────────

const MAJOR_PROFILE: [f64; 12] = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE: [f64; 12] = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const MIN_HZ: f64 = 60.0;
const MAX_HZ: f64 = 5000.0;

/// `ChromaAnalyzer(sampleRate)`: 4096-sample frames every 2048, their pitch-class energies summed
/// until polled.
struct ChromaAnalyzer {
    sample_rate: f64,
    size: usize,
    hop: usize,
    fft: RealFft,
    window: Vec<f32>,
    ring: Vec<f32>,
    fft_in: Vec<f32>,
    re: Vec<f32>,
    im: Vec<f32>,
    mag: Vec<f32>,
    accum: [f64; 12],
    write_pos: usize,
    total: usize,
    next_frame_at: usize,
    frames: usize,
}

impl ChromaAnalyzer {
    fn new(sample_rate: f64) -> Self {
        let (size, hop) = (4096, 2048);
        let bins = (size >> 1) + 1;
        ChromaAnalyzer {
            sample_rate,
            size,
            hop,
            fft: RealFft::new(size),
            window: hann(size),
            ring: vec![0.0; size],
            fft_in: vec![0.0; size],
            re: vec![0.0; bins],
            im: vec![0.0; bins],
            mag: vec![0.0; bins],
            accum: [0.0; 12],
            write_pos: 0,
            total: 0,
            next_frame_at: size,
            frames: 0,
        }
    }

    fn push(&mut self, mono: &[f32]) {
        for &v in mono {
            self.ring[self.write_pos] = v;
            self.write_pos += 1;
            if self.write_pos == self.size {
                self.write_pos = 0;
            }
            self.total += 1;
            if self.total == self.next_frame_at {
                self.process_frame();
                self.next_frame_at += self.hop;
            }
        }
    }

    /// `poll()`: the summed chroma normalised to its largest, and cleared; none without a frame.
    fn poll(&mut self) -> Option<[f32; 12]> {
        if self.frames == 0 {
            return None;
        }
        let mut out = [0f32; 12];
        let mut max = 0.0;
        for &a in &self.accum {
            if a > max {
                max = a;
            }
        }
        if max > 0.0 {
            for (o, a) in out.iter_mut().zip(&self.accum) {
                *o = f(a / max);
            }
        }
        self.accum = [0.0; 12];
        self.frames = 0;
        Some(out)
    }

    fn reset(&mut self) {
        self.ring.fill(0.0);
        self.accum = [0.0; 12];
        self.write_pos = 0;
        self.total = 0;
        self.next_frame_at = self.size;
        self.frames = 0;
    }

    fn process_frame(&mut self) {
        let size = self.size;
        for i in 0..size {
            let mut j = self.write_pos + i;
            if j >= size {
                j -= size;
            }
            self.fft_in[i] = f(d(self.ring[j]) * d(self.window[i]));
        }
        self.fft.forward(&self.fft_in, &mut self.re, &mut self.im);
        let bins = (size >> 1) + 1;
        for k in 0..bins {
            let (r, i) = (d(self.re[k]), d(self.im[k]));
            self.mag[k] = f((r * r + i * i).sqrt());
        }
        let bin_hz = self.sample_rate / size as f64;
        let k_lo = js_max(1.0, (MIN_HZ / bin_hz).ceil()) as usize;
        let k_hi = js_min((bins - 1) as f64, (MAX_HZ / bin_hz).floor()) as usize;
        for k in k_lo..=k_hi {
            let hz = k as f64 * bin_hz;
            let midi = 69.0 + 12.0 * log2(hz / 440.0);
            let pc = ((js_round(midi) as i64 % 12) + 12) % 12;
            let m = d(self.mag[k]);
            self.accum[pc as usize] += m * m;
        }
        self.frames += 1;
    }
}

/// `correlate`: Pearson's r of the chroma against a profile rotated to `rot`.
fn correlate(chroma: &[f32; 12], profile: &[f64; 12], rot: usize) -> f64 {
    let (mut mx, mut my) = (0.0, 0.0);
    for i in 0..12 {
        mx += d(chroma[i]);
        my += profile[i];
    }
    mx /= 12.0;
    my /= 12.0;
    let (mut cov, mut vx, mut vy) = (0.0, 0.0, 0.0);
    for pc in 0..12 {
        let x = d(chroma[pc]) - mx;
        let y = profile[(pc + 12 - rot) % 12] - my;
        cov += x * y;
        vx += x * x;
        vy += y * y;
    }
    let denom = (vx * vy).sqrt();
    if denom > 0.0 { cov / denom } else { 0.0 }
}

/// `keyEstimate`: the best of 24 Krumhansl-Kessler correlations (major before minor at each key).
fn key_estimate(chroma: &[f32; 12]) -> (usize, &'static str, f64) {
    let (mut key, mut mode, mut best) = (0, "major", f64::NEG_INFINITY);
    for k in 0..12 {
        let r = correlate(chroma, &MAJOR_PROFILE, k);
        if r > best {
            (best, key, mode) = (r, k, "major");
        }
        let r = correlate(chroma, &MINOR_PROFILE, k);
        if r > best {
            (best, key, mode) = (r, k, "minor");
        }
    }
    (key, mode, best)
}

const KEY_NAMES: [&str; 12] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/// `KeyDetector`: chroma averaged over a sliding window of time.
pub struct KeyDetector {
    chroma: ChromaAnalyzer,
    avg: [f32; 12],
    weight: f64,
}

impl KeyDetector {
    pub fn new(sample_rate: f64) -> Self {
        KeyDetector { chroma: ChromaAnalyzer::new(sample_rate), avg: [0.0; 12], weight: 0.0 }
    }

    pub fn push(&mut self, l: &[f32], r: &[f32]) {
        let mono = to_mono(l, r);
        self.chroma.push(&mono);
    }

    /// `update(dt, window)`: new chroma folded in, forgetting with time constant `window`.
    pub fn update(&mut self, dt: f64, window: f64) {
        let Some(c) = self.chroma.poll() else { return };
        let mut energy = 0.0;
        for &v in &c {
            energy += d(v);
        }
        // Silence keeps the last estimate.
        if energy.is_nan() || energy <= 1e-9 {
            return;
        }
        let keep = if window > 0.0 { exp(-js_max(0.0, dt) / window) } else { 0.0 };
        for (a, &v) in self.avg.iter_mut().zip(&c) {
            *a = f(d(*a) * keep + d(v) * (1.0 - keep));
        }
        self.weight = self.weight * keep + (1.0 - keep);
    }

    /// `values()`: key, scale, confidence, key number.
    pub fn values(&self) -> (&'static str, &'static str, f64, f64) {
        if self.weight < 1e-6 {
            return ("", "", 0.0, -1.0);
        }
        let (key, mode, r) = key_estimate(&self.avg);
        (KEY_NAMES[key], mode, js_max(0.0, js_min(1.0, r)), key as f64)
    }

    pub fn reset(&mut self) {
        self.chroma.reset();
        self.avg = [0.0; 12];
        self.weight = 0.0;
    }
}

/// `toMono`: the channels' mean, as 32-bit samples.
fn to_mono(l: &[f32], r: &[f32]) -> Vec<f32> {
    l.iter().zip(r).map(|(&a, &b)| f((d(a) + d(b)) * 0.5)).collect()
}

// ── analysis/onset.ts ───────────────────────────────────────────────────────────────────────────

/// `OnsetDetector(sampleRate)`: spectral flux over 1024-sample frames every 256, a peak above
/// 1.5 × the median of the last 21 plus 0.01, at most one per 80 ms.
struct OnsetDetector {
    sample_rate: f64,
    fft: RealFft,
    window: Vec<f32>,
    ring: Vec<f32>,
    fft_in: Vec<f32>,
    re: Vec<f32>,
    im: Vec<f32>,
    mag: Vec<f32>,
    prev_mag: Vec<f32>,
    history: [f64; 21],
    sorted: [f64; 21],
    write_pos: usize,
    total: usize,
    next_frame_at: usize,
    frame_index: usize,
    history_len: usize,
    history_pos: usize,
    flux_prev: f64,
    flux_prev_prev: f64,
    last_onset: f64,
    pending: Vec<f64>,
}

const ONSET_SIZE: usize = 1024;
const ONSET_HOP: usize = 256;
const MEDIAN_WINDOW: usize = 21;

impl OnsetDetector {
    fn new(sample_rate: f64) -> Self {
        let bins = (ONSET_SIZE >> 1) + 1;
        OnsetDetector {
            sample_rate,
            fft: RealFft::new(ONSET_SIZE),
            window: hann(ONSET_SIZE),
            ring: vec![0.0; ONSET_SIZE],
            fft_in: vec![0.0; ONSET_SIZE],
            re: vec![0.0; bins],
            im: vec![0.0; bins],
            mag: vec![0.0; bins],
            prev_mag: vec![0.0; bins],
            history: [0.0; MEDIAN_WINDOW],
            sorted: [0.0; MEDIAN_WINDOW],
            write_pos: 0,
            total: 0,
            next_frame_at: ONSET_SIZE,
            frame_index: 0,
            history_len: 0,
            history_pos: 0,
            flux_prev: 0.0,
            flux_prev_prev: 0.0,
            last_onset: f64::NEG_INFINITY,
            pending: Vec::new(),
        }
    }

    fn push(&mut self, mono: &[f32]) {
        for &v in mono {
            self.ring[self.write_pos] = v;
            self.write_pos += 1;
            if self.write_pos == ONSET_SIZE {
                self.write_pos = 0;
            }
            self.total += 1;
            if self.total == self.next_frame_at {
                self.process_frame();
                self.next_frame_at += ONSET_HOP;
            }
        }
    }

    fn poll(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.pending)
    }

    fn process_frame(&mut self) {
        let bins = (ONSET_SIZE >> 1) + 1;
        for i in 0..ONSET_SIZE {
            let mut j = self.write_pos + i;
            if j >= ONSET_SIZE {
                j -= ONSET_SIZE;
            }
            self.fft_in[i] = f(d(self.ring[j]) * d(self.window[i]));
        }
        self.fft.forward(&self.fft_in, &mut self.re, &mut self.im);
        let mut flux = 0.0;
        for k in 0..bins {
            let (r, i) = (d(self.re[k]), d(self.im[k]));
            let m = (r * r + i * i).sqrt();
            let rise = m - d(self.prev_mag[k]);
            if rise > 0.0 {
                flux += rise;
            }
            self.mag[k] = f(m);
        }
        flux /= bins as f64;
        self.prev_mag.copy_from_slice(&self.mag);
        let n = self.frame_index;
        if n >= 1 {
            let cand = self.flux_prev;
            let thr = 1.5 * self.median() + 0.01;
            if cand > thr && cand >= self.flux_prev_prev && cand > flux {
                let t = ((n - 1) * ONSET_HOP) as f64 / self.sample_rate;
                if t - self.last_onset >= 0.08 {
                    self.pending.push(t);
                    self.last_onset = t;
                }
            }
            self.history[self.history_pos] = cand;
            self.history_pos = (self.history_pos + 1) % MEDIAN_WINDOW;
            if self.history_len < MEDIAN_WINDOW {
                self.history_len += 1;
            }
        }
        self.flux_prev_prev = self.flux_prev;
        self.flux_prev = flux;
        self.frame_index += 1;
    }

    /// `medianOfHistory`: an insertion sort of the history as it lies.
    fn median(&mut self) -> f64 {
        let len = self.history_len;
        if len == 0 {
            return 0.0;
        }
        for i in 0..len {
            let v = self.history[i];
            let mut j = i;
            while j > 0 && self.sorted[j - 1] > v {
                self.sorted[j] = self.sorted[j - 1];
                j -= 1;
            }
            self.sorted[j] = v;
        }
        let mid = len >> 1;
        if len % 2 == 1 { self.sorted[mid] } else { 0.5 * (self.sorted[mid - 1] + self.sorted[mid]) }
    }
}

// ── analysis/descriptors.ts ─────────────────────────────────────────────────────────────────────

fn spectral_centroid(mag: &[f32], sample_rate: f64) -> f64 {
    let bin_hz = sample_rate / ((mag.len() - 1) * 2) as f64;
    let (mut sum, mut weighted) = (0.0, 0.0);
    for (k, &m) in mag.iter().enumerate() {
        sum += d(m);
        weighted += k as f64 * bin_hz * d(m);
    }
    if sum > 0.0 { weighted / sum } else { 0.0 }
}

fn spectral_flatness(mag: &[f32]) -> f64 {
    let eps = 1e-12;
    let n = mag.len() - 1;
    if n < 1 {
        return 0.0;
    }
    let (mut log_sum, mut sum) = (0.0, 0.0);
    for &m in &mag[1..] {
        log_sum += log(d(m) + eps);
        sum += d(m);
    }
    let arith = sum / n as f64;
    if arith <= eps {
        return 0.0;
    }
    exp(log_sum / n as f64) / (arith + eps)
}

fn spectral_rolloff(mag: &[f32], sample_rate: f64, fraction: f64) -> f64 {
    let bin_hz = sample_rate / ((mag.len() - 1) * 2) as f64;
    let mut total = 0.0;
    for &m in mag {
        total += d(m);
    }
    if total <= 0.0 {
        return 0.0;
    }
    let target = fraction * total;
    let mut cum = 0.0;
    for (k, &m) in mag.iter().enumerate() {
        cum += d(m);
        if cum >= target {
            return k as f64 * bin_hz;
        }
    }
    (mag.len() - 1) as f64 * bin_hz
}

fn zcr(buffer: &[f32]) -> f64 {
    if buffer.len() < 2 {
        return 0.0;
    }
    let crossings = buffer.windows(2).filter(|w| (w[0] >= 0.0) != (w[1] >= 0.0)).count();
    crossings as f64 / (buffer.len() - 1) as f64
}

/// `mfccFromSpectrum(mag, sampleRate, { coefficients: 13 })`: 26 mel filters.
fn mfcc(mag: &[f32], sample_rate: f64) -> Vec<f32> {
    const COEFFS: usize = 13;
    const FILTERS: usize = 26;
    let mel_of = |hz: f64| 2595.0 * log10(1.0 + hz / 700.0);
    let hz_of = |mel: f64| 700.0 * (js_pow(10.0, mel / 2595.0) - 1.0);
    let bin_hz = sample_rate / ((mag.len() - 1) * 2) as f64;
    let mel_max = mel_of(sample_rate / 2.0);
    let edges: Vec<f64> = (0..FILTERS + 2).map(|m| hz_of((mel_max * m as f64) / (FILTERS + 1) as f64)).collect();
    let mut log_e = [0.0; FILTERS];
    for (m, le) in log_e.iter_mut().enumerate() {
        let (lo, center, hi) = (edges[m], edges[m + 1], edges[m + 2]);
        let mut e = 0.0;
        let k_lo = js_max(0.0, (lo / bin_hz).ceil());
        let k_hi = js_min((mag.len() - 1) as f64, (hi / bin_hz).floor());
        let mut k = k_lo;
        while k <= k_hi {
            let hz = k * bin_hz;
            let w = if hz < center {
                if center > lo { (hz - lo) / (center - lo) } else { 0.0 }
            } else if hi > center {
                (hi - hz) / (hi - center)
            } else {
                0.0
            };
            if w > 0.0 {
                let mk = d(mag[k as usize]);
                e += w * mk * mk;
            }
            k += 1.0;
        }
        *le = log(e + 1e-10);
    }
    (0..COEFFS)
        .map(|n| {
            let mut acc = 0.0;
            for (m, le) in log_e.iter().enumerate() {
                acc += le * cos((PI * n as f64 * (m as f64 + 0.5)) / FILTERS as f64);
            }
            f(acc)
        })
        .collect()
}

// ── analysis.ts: FeatureExtractor ──────────────────────────────────────────────────────────────

/// `FeatureValues`. `mfcc` is the array as output: the same one until the features change.
pub struct Features {
    pub brightness: f64,
    pub noisiness: f64,
    pub rolloff: f64,
    pub zcr: f64,
    pub onset_strength: f64,
    pub mfcc: Value,
}

impl Default for Features {
    fn default() -> Self {
        Features {
            brightness: 0.0,
            noisiness: 0.0,
            rolloff: 0.0,
            zcr: 0.0,
            onset_strength: 0.0,
            mfcc: Value::array(Vec::new()),
        }
    }
}

/// `FeatureExtractor(sampleRate)`: descriptors of the latest 2048 samples, and onsets.
pub struct FeatureExtractor {
    sample_rate: f64,
    ring: Vec<f32>,
    frame: Vec<f32>,
    window: Vec<f32>,
    fft: RealFft,
    re: Vec<f32>,
    im: Vec<f32>,
    mag: Vec<f32>,
    prev: Vec<f32>,
    onsets: OnsetDetector,
    pos: usize,
    filled: usize,
    fresh: bool,
    last: Features,
}

const FRAME: usize = 2048;

impl FeatureExtractor {
    pub fn new(sample_rate: f64) -> Self {
        let bins = FRAME / 2 + 1;
        FeatureExtractor {
            sample_rate,
            ring: vec![0.0; FRAME],
            frame: vec![0.0; FRAME],
            window: hann(FRAME),
            fft: RealFft::new(FRAME),
            re: vec![0.0; bins],
            im: vec![0.0; bins],
            mag: vec![0.0; bins],
            prev: vec![0.0; bins],
            onsets: OnsetDetector::new(sample_rate),
            pos: 0,
            filled: 0,
            fresh: false,
            last: Features::default(),
        }
    }

    pub fn push(&mut self, l: &[f32], r: &[f32]) {
        let m = to_mono(l, r);
        self.onsets.push(&m);
        for &v in &m {
            self.ring[self.pos] = v;
            self.pos += 1;
            if self.pos == FRAME {
                self.pos = 0;
            }
        }
        self.filled = (self.filled + m.len()).min(FRAME);
        self.fresh = true;
    }

    /// `pollOnsets()`.
    pub fn poll_onsets(&mut self) -> Vec<f64> {
        self.onsets.poll()
    }

    /// `values()`: recomputed only when new audio arrived.
    pub fn values(&mut self) -> &Features {
        if !self.fresh || self.filled < FRAME {
            return &self.last;
        }
        self.fresh = false;
        let n = FRAME;
        for i in 0..n {
            self.frame[i] = self.ring[(self.pos + i) % n];
        }
        let raw = zcr(&self.frame);
        for i in 0..n {
            self.frame[i] = f(d(self.frame[i]) * d(self.window[i]));
        }
        self.fft.forward(&self.frame, &mut self.re, &mut self.im);
        let (mut flux, mut total) = (0.0, 0.0);
        for k in 0..self.mag.len() {
            let m = js_hypot(&[d(self.re[k]), d(self.im[k])]) / (n as f64 / 4.0);
            let dlt = m - d(self.prev[k]);
            if dlt > 0.0 {
                flux += dlt;
            }
            total += m;
            self.prev[k] = f(m);
            self.mag[k] = f(m);
        }
        let silent = total < 1e-6;
        self.last = Features {
            brightness: if silent { 0.0 } else { spectral_centroid(&self.mag, self.sample_rate) },
            noisiness: if silent { 0.0 } else { spectral_flatness(&self.mag) },
            rolloff: if silent { 0.0 } else { spectral_rolloff(&self.mag, self.sample_rate, 0.85) },
            zcr: raw,
            onset_strength: js_min(1.0, flux / 8.0),
            mfcc: Value::array(if silent {
                Vec::new()
            } else {
                mfcc(&self.mag, self.sample_rate).into_iter().map(|c| Value::Num(d(c))).collect()
            }),
        };
        &self.last
    }
}
