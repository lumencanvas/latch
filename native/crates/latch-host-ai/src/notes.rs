//! Audio to MIDI as the worker's `handleAudioToMidi` runs it (ai.worker.ts): Spotify's Basic Pitch
//! for the notes, @hackbuild/notes 0.1.6 to read them, its drum and tempo finders on the
//! hackbuild-audio-dsp crate (the one @hackbuild/audio-dsp 0.1.2's wasm is built from), and that
//! package's `writeMidi` for the .mid.

use crate::onnx::{Graph, Tensorish};
use hackbuild_audio_dsp::{filters, levels, onset, resample};
use latch_value::number::{js_max, js_min, js_round, to_int32, to_number};
use latch_value::{Map, Value};
use std::cmp::Ordering;
use std::sync::Arc;

/// `BASIC_PITCH_ONNX` in the worker: the model's own ONNX export, by commit and hash.
pub const URL: &str = "https://raw.githubusercontent.com/spotify/basic-pitch/fa5997af0a8210982619003269994a1be25eddf3/basic_pitch/saved_models/icassp_2022/nmp.onnx";
pub const SHA256: &str = "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec";

/// `BP_RATE`, the rate Basic Pitch listens at.
pub const RATE: f64 = 22050.0;
const FFT_HOP: usize = 256;
const WINDOW: usize = 22050 * 2 - FFT_HOP;
const OVERLAP_HALF: usize = 30 * FFT_HOP / 2;
const HOP: usize = WINDOW - 30 * FFT_HOP;
const TRIM: usize = 15;
const ROWS: usize = 172;
const BINS: usize = 88;
const KEPT: usize = ROWS - 2 * TRIM;
/// The worker's `model.batch`: four windows a run, the last run padded with silence.
const BATCH: usize = 4;

/// `bpFrameTime`.
fn frame_time(i: usize) -> f64 {
    let w = i / KEPT;
    (w * HOP + (i - w * KEPT) * FFT_HOP) as f64 / RATE
}

/// `bpFrameCount`.
fn frame_count(samples: usize) -> usize {
    let w = samples / HOP;
    w * KEPT + KEPT.min((samples - w * HOP).div_ceil(FFT_HOP))
}

/// A note or a drum hit, as `Note`: seconds, MIDI number, velocity 0–1.
#[derive(Clone, Debug, PartialEq)]
pub struct Note {
    pub t: f64,
    pub dur: f64,
    pub m: f64,
    pub v: f64,
    pub drum: Option<&'static str>,
}

impl Note {
    fn value(&self) -> Value {
        let mut o = Map::new();
        o.insert("t".into(), Value::Num(self.t));
        o.insert("dur".into(), Value::Num(self.dur));
        o.insert("m".into(), Value::Num(self.m));
        o.insert("v".into(), Value::Num(self.v));
        if let Some(d) = self.drum {
            o.insert("drum".into(), Value::from(d));
        }
        Value::Object(Arc::new(o))
    }
}

/// A comparator's number, as `Array.prototype.sort` reads it.
fn sign(d: f64) -> Ordering {
    if d < 0.0 {
        Ordering::Less
    } else if d > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/// `(a, b) => a.t - b.t || a.m - b.m`.
fn by_time_then_note(a: &Note, b: &Note) -> Ordering {
    let d = a.t - b.t;
    if d != 0.0 && !d.is_nan() { sign(d) } else { sign(a.m - b.m) }
}

/// A preset of `DETAILS`; `None` where the worker's lookup leaves the option out.
#[derive(Clone, Copy, Default)]
struct Detail {
    onset: Option<f64>,
    frame: Option<f64>,
    min_frames: Option<f64>,
    merge_gap: Option<f64>,
    min_dur: Option<f64>,
}

/// `notes.DETAILS[opts.detail] ?? notes.DETAILS.normal`: a name on Object.prototype finds a
/// function there, so every option is left out.
fn detail(name: &Value) -> Detail {
    let preset = |onset, frame, min_frames, merge_gap, min_dur| Detail {
        onset: Some(onset),
        frame: Some(frame),
        min_frames: Some(min_frames),
        merge_gap: Some(merge_gap),
        min_dur: Some(min_dur),
    };
    let normal = preset(0.5, 0.3, 5.0, 0.05, 0.05);
    match latch_value::number::to_js_string(name).as_str() {
        "tight" => preset(0.6, 0.35, 8.0, 0.03, 0.06),
        "normal" => normal,
        "loose" => preset(0.35, 0.22, 3.0, 0.08, 0.03),
        "constructor"
        | "__proto__"
        | "hasOwnProperty"
        | "isPrototypeOf"
        | "propertyIsEnumerable"
        | "toString"
        | "toLocaleString"
        | "valueOf"
        | "__defineGetter__"
        | "__defineSetter__"
        | "__lookupGetter__"
        | "__lookupSetter__" => Detail::default(),
        _ => normal,
    }
}

/// Rows of 88 bins, a frame each.
type Rows = Vec<Vec<f32>>;
/// A drum band: its name, filter chain, minimum gap in seconds, onset sensitivity and gate.
type Band = (&'static str, &'static [(filters::Kind, f64, f64)], f64, f64, f64);

/// `runPitch`: Basic Pitch's note frames and onsets, 88 bins a frame, for `mono` at 22.05 kHz.
fn run_pitch(model: &mut Graph, mono: &[f32], report: &mut dyn FnMut(f64)) -> Result<(Rows, Rows), String> {
    let input = model.inputs().into_iter().next().ok_or("Basic Pitch takes no input")?;
    let windows = 1.max((OVERLAP_HALF + mono.len()).div_ceil(HOP));
    let wanted = frame_count(mono.len());
    let (mut frames, mut onsets) = (Vec::new(), Vec::new());
    let mut w0 = 0;
    while w0 < windows && frames.len() < wanted {
        let nb = BATCH.min(windows - w0);
        let mut buf = vec![0f32; BATCH * WINDOW];
        for b in 0..nb {
            let start = ((w0 + b) * HOP) as isize - OVERLAP_HALF as isize;
            for (j, x) in buf[b * WINDOW..(b + 1) * WINDOW].iter_mut().enumerate() {
                let s = start + j as isize;
                if s >= 0 && (s as usize) < mono.len() {
                    *x = mono[s as usize];
                }
            }
        }
        let x = Tensorish::f32(&[BATCH, WINDOW, 1], buf);
        let out = model.run(&[(input.as_str(), &x)])?;
        // As Basic Pitch's inference.py names them: :1 the note frames, :2 the onsets.
        let take = |name: &str| {
            let t = out.iter().find(|(n, _)| n == name).map(|(_, t)| t);
            t.ok_or_else(|| format!("Basic Pitch gave no {name}"))?.floats_ref(name).map(|(_, d)| d)
        };
        let (note, onset) = (take("StatefulPartitionedCall:1")?, take("StatefulPartitionedCall:2")?);
        'rows: for b in 0..nb {
            for r in TRIM..ROWS - TRIM {
                if frames.len() >= wanted {
                    break 'rows;
                }
                let at = (b * ROWS + r) * BINS;
                frames.push(note[at..at + BINS].to_vec());
                onsets.push(onset[at..at + BINS].to_vec());
            }
        }
        report(js_round(js_min(1.0, frames.len() as f64 / 1.max(wanted) as f64) * 90.0));
        w0 += BATCH;
    }
    Ok((frames, onsets))
}

/// `decodeNotes`.
fn decode_notes(frames: &[Vec<f32>], onsets: &[Vec<f32>], d: Detail) -> Vec<Note> {
    let on = d.onset.unwrap_or(0.5);
    let fr = d.frame.unwrap_or(0.3);
    let min_f = d.min_frames.unwrap_or(5.0);
    let n = frames.len();
    let at = |rows: &[Vec<f32>], i: usize, p: usize| f64::from(rows[i][p]);
    let mut notes = Vec::new();
    for p in 0..BINS {
        let mut i = 0;
        while i < n {
            let o0 = at(onsets, i, p);
            let peak = o0 >= on && (i == 0 || o0 >= at(onsets, i - 1, p)) && (i == n - 1 || o0 >= at(onsets, i + 1, p));
            if !peak {
                i += 1;
                continue;
            }
            let (mut j, mut gap, mut sum, mut cnt) = (i, 0isize, 0.0, 0u32);
            while j < n && gap <= 2 {
                let f = at(frames, j, p);
                if f >= fr {
                    gap = 0;
                    sum += f;
                    cnt += 1;
                } else {
                    gap += 1;
                }
                if j > i && at(onsets, j, p) >= on && at(onsets, j, p) > at(onsets, j - 1, p) {
                    break;
                }
                j += 1;
            }
            // Below `i` when the onset's own frames are under the threshold: no note then.
            let end = j as isize - gap;
            if (end - i as isize) as f64 >= min_f {
                let end = end as usize;
                let v = if cnt > 0 { sum / f64::from(cnt) } else { 0.0 };
                notes.push(Note {
                    t: frame_time(i),
                    dur: js_max(0.03, frame_time(end) - frame_time(i)),
                    m: (p + 21) as f64,
                    v: js_max(0.15, js_min(1.0, v)),
                    drum: None,
                });
            }
            i = (i + 1).max(end.max(0) as usize);
        }
    }
    notes.sort_by(by_time_then_note);
    notes
}

/// `refineNotes(notes, { mergeGap, minDur, harmonics: true })`.
fn refine_notes(notes: &[Note], merge_gap: Option<f64>, min_dur: Option<f64>) -> Vec<Note> {
    let mut out = notes.to_vec();
    out.sort_by(by_time_then_note);
    if let Some(gap) = merge_gap.filter(|g| *g > 0.0) {
        let mut last: std::collections::HashMap<u64, usize> = std::collections::HashMap::new();
        let mut merged: Vec<Note> = Vec::new();
        for n in out {
            match last.get(&n.m.to_bits()) {
                Some(&l) if n.t - (merged[l].t + merged[l].dur) <= gap => {
                    let l = &mut merged[l];
                    l.dur = js_max(l.dur, n.t + n.dur - l.t);
                    l.v = js_max(l.v, n.v);
                }
                _ => {
                    last.insert(n.m.to_bits(), merged.len());
                    merged.push(n);
                }
            }
        }
        out = merged;
        out.sort_by(by_time_then_note);
    }
    let ghost_of =
        |n: &Note, x: &Note| [12.0, 19.0, 24.0].contains(&(n.m - x.m)) && x.v >= n.v * 1.15 && x.dur >= n.dur * 0.6;
    let kept: Vec<Note> = (0..out.len())
        .filter(|&i| {
            let n = &out[i];
            let before = (0..i).rev().take_while(|&j| n.t - out[j].t <= 0.04).any(|j| ghost_of(n, &out[j]));
            let after = (i + 1..out.len()).take_while(|&j| out[j].t - n.t <= 0.04).any(|j| ghost_of(n, &out[j]));
            !before && !after
        })
        .map(|i| out[i].clone())
        .collect();
    match min_dur.filter(|d| *d != 0.0 && !d.is_nan()) {
        Some(d) => kept.into_iter().filter(|n| n.dur >= d).collect(),
        None => kept,
    }
}

/// `envelopeRms`.
fn envelope_rms(x: &[f32], hop: usize) -> Vec<f32> {
    let mut out = vec![0f32; x.len() / hop];
    levels::envelope_rms(x, hop, &mut out);
    out
}

/// `drumNotes(dsp, mono, 22050)`: kick, snare and hat hits (no toms) on one 25 ms grid.
fn drum_notes(x: &[f32]) -> Vec<Note> {
    const SR: f64 = 22050.0;
    const HOP: usize = 128;
    let fps = SR / HOP as f64;
    use filters::Kind::{Highpass, Lowpass};
    let bands: [Band; 3] = [
        ("kick", &[(Lowpass, 110.0, 0.9), (Lowpass, 130.0, 0.9)], 0.09, 1.0, 0.1),
        ("snare", &[(Highpass, 250.0, 0.8), (Lowpass, 1800.0, 0.8)], 0.08, 1.1, 0.16),
        ("hat", &[(Highpass, 7000.0, 0.8)], 0.04, 1.25, 0.12),
    ];
    // Each band's envelope, peak and onset frames.
    let found: Vec<(&str, Vec<f32>, f64, Vec<usize>)> = bands
        .iter()
        .map(|&(name, chain, gap, sens, gate)| {
            let mut s = x.to_vec();
            for &(kind, fc, q) in chain {
                let mut out = vec![0f32; s.len()];
                filters::biquad(&s, &filters::coef(kind, fc, SR, q), &mut out);
                s = out;
            }
            let env = envelope_rms(&s, HOP);
            let peak = env.iter().fold(0.0, |m, &v| js_max(m, f64::from(v)));
            let hits = if peak > 1e-6 {
                onset::pick_onsets(&env, fps, gap, sens, gate).iter().map(|h| h.frame).collect()
            } else {
                Vec::new()
            };
            (name, env, peak, hits)
        })
        .collect();
    let near = 1.max(js_round(0.025 * fps) as usize);
    let band = |name: &str| found.iter().find(|b| b.0 == name);
    let abs = |name: &str, f: usize| {
        let Some((_, env, _, _)) = band(name) else { return 0.0 };
        let mut m = 0.0;
        for &e in &env[f.saturating_sub(near)..env.len().min(f + near * 2).max(f.saturating_sub(near))] {
            m = js_max(m, f64::from(e));
        }
        m
    };
    let norm = |name: &str, f: usize| match band(name) {
        Some(&(_, _, peak, _)) if peak > 1e-6 => abs(name, f) / peak,
        _ => 0.0,
    };
    let mut all: Vec<(&str, usize)> = found.iter().flat_map(|(n, _, _, hits)| hits.iter().map(|&f| (*n, f))).collect();
    all.sort_by_key(|h| h.1);
    let mut notes = Vec::new();
    let mut i = 0;
    while i < all.len() {
        let mut last = all[i].1;
        let mut j = i + 1;
        while j < all.len() && all[j].1 - last <= near {
            last = all[j].1;
            j += 1;
        }
        let group = &all[i..j];
        i = j;
        let f0 = group[0].1;
        let has = |name: &str| group.iter().any(|g| g.0 == name);
        let kick = has("kick");
        let snare = has("snare") && (!kick || norm("snare", f0) >= norm("kick", f0) * 0.5);
        let mut emit = |name: &'static str, m: f64, dur: f64| {
            let v = js_max(0.25, js_min(1.0, 0.35 + norm(name, f0) * 0.9));
            notes.push(Note { t: f0 as f64 / fps, dur, m, v, drum: Some(name) });
        };
        if kick {
            emit("kick", 36.0, 0.18);
        }
        if snare {
            emit("snare", 38.0, 0.14);
        }
        if has("hat") {
            emit("hat", 42.0, 0.06);
        }
    }
    notes.sort_by(|a, b| sign(a.t - b.t));
    notes
}

/// `estimateTempo(dsp, mono, 22050).bpm`: onset autocorrelation at 11025 Hz, to 2 decimals.
fn estimate_tempo(mono: &[f32]) -> f64 {
    let mut x = vec![0f32; resample::out_len(mono.len(), RATE, 11025.0)];
    resample::linear(mono, RATE, 11025.0, &mut x);
    let (bpm, _) = onset::estimate_tempo(&envelope_rms(&x, 128), 11025.0 / 128.0);
    js_round(bpm * 100.0) / 100.0
}

/// `fitGridToNotes(dsp, notes)?.bpm`: none when R is under 0.25.
fn fit_grid_to_notes(notes: &[Note]) -> Option<f64> {
    let t: Vec<f64> = notes.iter().map(|n| n.t).collect();
    let w: Vec<f64> = notes.iter().map(|n| n.v).collect();
    let (bpm, _, r) = onset::fit_grid(&t, &w)?;
    (r >= 0.25).then(|| js_round(bpm * 100.0) / 100.0)
}

/// `vlq`, on a 32-bit integer as JavaScript's `>>=` makes it.
fn vlq(n: f64) -> Vec<u8> {
    let mut n = to_int32(n);
    let mut b = vec![(n & 0x7f) as u8];
    n >>= 7;
    while n > 0 {
        b.insert(0, ((n & 0x7f) | 0x80) as u8);
        n >>= 7;
    }
    b
}

/// One track chunk of `writeMidi`: its events by tick, then order.
fn chunk(mut events: Vec<(f64, u8, Vec<f64>)>) -> Vec<u8> {
    events.sort_by(|a, b| {
        let d = a.0 - b.0;
        if d != 0.0 && !d.is_nan() { sign(d) } else { a.1.cmp(&b.1) }
    });
    let mut data = Vec::new();
    let mut last = 0.0;
    for (tick, _, bytes) in events {
        data.extend(vlq(js_max(0.0, js_round(tick - last))));
        last = tick;
        // `new Uint8Array(out)`: each number taken mod 256.
        data.extend(bytes.iter().map(|&b| to_int32(b) as u8));
    }
    data.extend(vlq(0.0));
    data.extend([0xff, 0x2f, 0x00]);
    let l = data.len() as u32;
    let mut out = b"MTrk".to_vec();
    out.extend(l.to_be_bytes());
    out.extend(data);
    out
}

/// `writeMidi(tracks, bpm)`: format 1, a tempo track then each `(name, notes, drums)`.
fn write_midi(tracks: &[(&str, &[Note], bool)], bpm: f64) -> Vec<u8> {
    const TPQ: f64 = 480.0;
    let count = tracks.len() + 1;
    let mut out = b"MThd".to_vec();
    out.extend([0, 0, 0, 6, 0, 1, (count >> 8) as u8, count as u8, (480u16 >> 8) as u8, 480u16 as u8]);
    let us = to_int32(js_round(60_000_000.0 / bpm));
    let tempo = vec![255.0, 81.0, 3.0, f64::from((us >> 16) & 255), f64::from((us >> 8) & 255), f64::from(us & 255)];
    out.extend(chunk(vec![(0.0, 0, tempo), (0.0, 1, vec![255.0, 88.0, 4.0, 4.0, 2.0, 24.0, 8.0])]));
    let beats = |sec: f64| sec * bpm / 60.0;
    let mut chan = 0u8;
    for &(name, notes, drums) in tracks {
        let ch = if drums {
            9
        } else {
            if chan == 9 {
                chan += 1;
            }
            chan
        };
        if !drums {
            chan = 15.min(chan + 1);
        }
        let mut ev = vec![(
            0.0,
            0,
            [255.0, 3.0, name.encode_utf16().count() as f64]
                .into_iter()
                .chain(name.encode_utf16().map(|c| f64::from(c & 127)))
                .collect(),
        )];
        if !drums {
            ev.push((0.0, 1, vec![f64::from(0xc0 | ch), 0.0]));
        }
        for n in notes {
            if n.t < -1e-6 {
                continue;
            }
            let b = js_max(0.0, beats(n.t));
            let on = js_round(b * TPQ);
            let off = js_max(on + 1.0, js_round((b + beats(n.dur)) * TPQ));
            let m = js_max(0.0, js_min(127.0, js_round(n.m)));
            let vel = js_max(1.0, js_min(127.0, js_round(n.v * 127.0)));
            ev.push((on, 2, vec![f64::from(0x90 | ch), m, vel]));
            ev.push((off, 1, vec![f64::from(0x80 | ch), m, 0.0]));
        }
        out.extend(chunk(ev));
    }
    out
}

/// Basic Pitch, loaded.
pub struct AudioToMidi {
    model: Graph,
}

impl AudioToMidi {
    pub fn new(model: Graph) -> AudioToMidi {
        AudioToMidi { model }
    }

    /// `audioToMidi(mono, opts)`: `{ notes, drums, bpm, midi }`, its progress 0–90 to `report`
    /// as it listens.
    pub fn convert(&mut self, mono: &[f32], opts: &Value, report: &mut dyn FnMut(f64)) -> Result<Value, String> {
        let opt = |k: &str| latch_value::object::get(opts, k).into_owned();
        let d = detail(&opt("detail"));
        let pitched = if opt("melody").truthy() {
            let (frames, onsets) = run_pitch(&mut self.model, mono, report)?;
            refine_notes(&decode_notes(&frames, &onsets, d), d.merge_gap, d.min_dur)
        } else {
            Vec::new()
        };
        let hits = if opt("drums").truthy() { drum_notes(mono) } else { Vec::new() };
        // The audio's own beat first: a grid fitted to the found notes drifts with stray hits.
        let tempo = to_number(&opt("tempo"));
        let bpm = if tempo > 0.0 {
            tempo
        } else {
            let found = estimate_tempo(mono);
            if found != 0.0 && !found.is_nan() {
                found
            } else {
                fit_grid_to_notes(&pitched).filter(|b| *b != 0.0 && !b.is_nan()).unwrap_or(120.0)
            }
        };
        let mut tracks: Vec<(&str, &[Note], bool)> = Vec::new();
        if !pitched.is_empty() {
            tracks.push(("Notes", &pitched, false));
        }
        if !hits.is_empty() {
            tracks.push(("Drums", &hits, true));
        }
        let midi = write_midi(&tracks, bpm);
        let mut o = Map::new();
        o.insert("notes".into(), Value::array(pitched.iter().map(Note::value).collect()));
        o.insert("drums".into(), Value::array(hits.iter().map(Note::value).collect()));
        o.insert("bpm".into(), Value::Num(bpm));
        o.insert("midi".into(), Value::Bytes(Arc::new(midi)));
        Ok(Value::object(o))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_step_by_the_hop_inside_a_window_and_by_windows_across() {
        assert_eq!(frame_time(0), 0.0);
        assert_eq!(frame_time(1), 256.0 / 22050.0);
        assert_eq!(frame_time(KEPT), HOP as f64 / 22050.0);
        assert_eq!(frame_count(0), 0);
        assert_eq!(frame_count(HOP), KEPT);
        assert_eq!(frame_count(HOP + 1), KEPT + 1);
    }

    #[test]
    fn a_held_note_after_an_onset_is_one_note() {
        let mut frames = vec![vec![0f32; BINS]; 40];
        let mut onsets = vec![vec![0f32; BINS]; 40];
        for f in frames.iter_mut().skip(10).take(20) {
            f[48] = 0.9;
        }
        onsets[10][48] = 0.9;
        let notes = decode_notes(&frames, &onsets, detail(&Value::from("normal")));
        assert_eq!(notes.len(), 1);
        assert_eq!((notes[0].m, notes[0].t), (69.0, frame_time(10)));
        assert!((notes[0].v - f64::from(0.9f32)).abs() < 1e-12);
    }

    #[test]
    fn an_onset_over_quiet_frames_is_no_note() {
        let frames = vec![vec![0f32; BINS]; 4];
        let mut onsets = vec![vec![0f32; BINS]; 4];
        onsets[0][10] = 0.9;
        onsets[1][10] = 0.95;
        assert!(decode_notes(&frames, &onsets, detail(&Value::from("loose"))).is_empty());
    }

    #[test]
    fn an_octave_ghost_under_a_louder_note_goes() {
        let n = |m: f64, v: f64| Note { t: 1.0, dur: 0.5, m, v, drum: None };
        let kept = refine_notes(&[n(60.0, 0.9), n(72.0, 0.5)], Some(0.05), Some(0.05));
        assert_eq!(kept, vec![n(60.0, 0.9)]);
    }

    #[test]
    fn the_midi_file_is_a_tempo_track_and_one_per_input() {
        let note = Note { t: 0.5, dur: 0.25, m: 60.0, v: 0.5, drum: None };
        let midi = write_midi(&[("Notes", std::slice::from_ref(&note), false)], 120.0);
        assert_eq!(&midi[..14], &[0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 1, 0xe0]);
        // 500000 µs a beat.
        assert_eq!(&midi[22..29], &[0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20]);
        // The note on at beat 1 (480 ticks: 0x83 0x60), velocity 64.
        let on = midi.windows(5).position(|w| w == [0x83, 0x60, 0x90, 60, 64]);
        assert!(on.is_some(), "{midi:02x?}");
        assert_eq!(vlq(0x0fffffff as f64), vec![0xff, 0xff, 0xff, 0x7f]);
    }
}
