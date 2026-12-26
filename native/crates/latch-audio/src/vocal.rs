//! bellows-voice's `vocal` engine, natively: under bellowsjs 1.0's WebAssembly kernel it is a
//! plugin engine, so the glue holds its channel's voices in a TypeScript `VoicePool`
//! (`core/voicepool.ts`) and the module calls back for notes, params and sound. This is that pool,
//! over bellows-voice's C++ `VocalVoice` (its double build, which its own parity tests hold to the
//! TypeScript voice on musl's libm), behind `cpp/vocal.cpp`'s C ABI.

use core::ffi::{c_char, c_int, c_void};
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::ffi::CStr;
use std::sync::OnceLock;

type V = c_void;

unsafe extern "C" {
    fn lv_vocal_param_count() -> c_int;
    fn lv_vocal_param_name(i: c_int) -> *const c_char;
    fn lv_vocal_new(sr: f64, vals: *const f64, label: *const c_char) -> *mut V;
    fn lv_vocal_free(v: *mut V);
    fn lv_vocal_on(v: *mut V, hz: f64, vel: f64) -> c_int;
    fn lv_vocal_off(v: *mut V) -> c_int;
    fn lv_vocal_set(v: *mut V, i: c_int, x: f64) -> c_int;
    fn lv_vocal_active(v: *mut V) -> c_int;
    fn lv_vocal_process(v: *mut V, l: *mut f32, r: *mut f32, from: c_int, to: c_int) -> c_int;
    fn lv_vocal_tap() -> *mut f64;
    fn lv_vocal_tap_values() -> c_int;
}

/// The engine's id, as bellows-voice's worklet script registers it.
pub const ENGINE_ID: &str = "vocal";
/// The engine def's polyphony (`vocalEngine.polyphony`), a pool's size when its message names none.
const DEF_POLYPHONY: f64 = 8.0;
/// Voices a pool is made with at most. The TypeScript makes as many as it is asked for; past this
/// a native host refuses the channel rather than run out of memory.
const MAX_VOICES: f64 = 256.0;

/// The engine's params in the C++'s order (the TypeScript's), and each name's index.
fn params() -> &'static (Vec<String>, HashMap<String, c_int>) {
    static P: OnceLock<(Vec<String>, HashMap<String, c_int>)> = OnceLock::new();
    P.get_or_init(|| {
        let n = unsafe { lv_vocal_param_count() };
        let names: Vec<String> =
            (0..n).map(|i| unsafe { CStr::from_ptr(lv_vocal_param_name(i)) }.to_string_lossy().into_owned()).collect();
        let index = names.iter().enumerate().map(|(i, n)| (n.clone(), i as c_int)).collect();
        (names, index)
    })
}

/// A param's index in the engine, for a name the kernel interned (`-1`: not one of its params).
pub fn param_index(name: &str) -> c_int {
    params().1.get(name).copied().unwrap_or(-1)
}

struct Slot {
    voice: *mut V,
    note: f64,
    start: f64,
    held: bool,
}

impl Slot {
    fn active(&self) -> bool {
        unsafe { lv_vocal_active(self.voice) != 0 }
    }
}

/// `VoicePool` over the engine's voices.
pub struct VoicePool {
    slots: Vec<Slot>,
}

// The pool's voices are its own; a kernel and its pools are used from one thread at a time.
unsafe impl Send for VoicePool {}

impl VoicePool {
    /// `new VoicePool(vocalEngine, sampleRate, params, rng(seed), polyphony)`: each voice made with
    /// the creation params (a non-finite number dropped, so the default) and its PRNG label,
    /// `rng(seed).fork('v' + i)`'s.
    pub fn new(sample_rate: f64, params_in: &Map, seed: &Value, polyphony: Option<f64>) -> Result<VoicePool, String> {
        let n = polyphony.unwrap_or(DEF_POLYPHONY);
        // `for (let i = 0; i < n; i++)`
        let count = if n > 0.0 { n.ceil() } else { 0.0 };
        if count > MAX_VOICES {
            return Err(format!("bellows: a native vocal channel holds at most {MAX_VOICES} voices, not {n}"));
        }
        let vals: Vec<f64> = params()
            .0
            .iter()
            .map(|name| match params_in.get(name) {
                Some(Value::Num(x)) if x.is_finite() => *x,
                _ => f64::NAN,
            })
            .collect();
        let label = latch_value::number::to_js_string(seed);
        let mut pool = VoicePool { slots: Vec::with_capacity(count as usize) };
        for i in 0..count as usize {
            let Some(child) = label_bytes(&format!("{label}::v{i}")) else {
                return Err("bellows: the seed of a vocal channel needs the TypeScript kernel".into());
            };
            let voice = unsafe { lv_vocal_new(sample_rate, vals.as_ptr(), child.as_ptr().cast()) };
            if voice.is_null() {
                return Err(format!("bellows: a native vocal channel can't play at {sample_rate} Hz"));
            }
            pool.slots.push(Slot { voice, note: -1.0, start: 0.0, held: false });
        }
        Ok(pool)
    }

    /// A free voice, then the oldest released, then the oldest held.
    pub fn note_on(&mut self, note: f64, freq: f64, vel: f64, frame: f64) {
        let mut pick = self.slots.iter().position(|s| !s.active());
        if pick.is_none() {
            for (i, s) in self.slots.iter().enumerate() {
                if !s.held && pick.is_none_or(|p| s.start < self.slots[p].start) {
                    pick = Some(i);
                }
            }
        }
        if pick.is_none() {
            for (i, s) in self.slots.iter().enumerate() {
                if pick.is_none_or(|p| s.start < self.slots[p].start) {
                    pick = Some(i);
                }
            }
        }
        let Some(p) = pick else { return };
        let s = &mut self.slots[p];
        s.note = note;
        s.start = frame;
        s.held = true;
        unsafe { lv_vocal_on(s.voice, freq, vel) };
    }

    pub fn note_off(&mut self, note: f64) {
        for s in &mut self.slots {
            if s.held && s.note == note {
                s.held = false;
                unsafe { lv_vocal_off(s.voice) };
            }
        }
    }

    pub fn all_notes_off(&mut self) {
        for s in &mut self.slots {
            if s.held {
                s.held = false;
                unsafe { lv_vocal_off(s.voice) };
            }
        }
    }

    /// `setParam` with the engine's index of the name (`-1`: a name the voice ignores).
    pub fn set_param(&mut self, index: c_int, value: f64) {
        if !value.is_finite() || index < 0 {
            return;
        }
        for s in &self.slots {
            unsafe { lv_vocal_set(s.voice, index, value) };
        }
    }

    /// Adds frames `[from, to)` of every sounding voice into `l` and `r`.
    ///
    /// # Safety
    ///
    /// `l` and `r` hold at least `to` frames.
    pub unsafe fn process(&mut self, l: *mut f32, r: *mut f32, from: c_int, to: c_int) {
        for s in &self.slots {
            if s.active() {
                unsafe { lv_vocal_process(s.voice, l, r, from, to) };
            }
        }
    }
}

impl Drop for VoicePool {
    fn drop(&mut self) {
        for s in &self.slots {
            unsafe { lv_vocal_free(s.voice) };
        }
    }
}

/// A voice's label as the C++ PRNG hashes it, NUL ended: a byte per UTF-16 unit, as `xmur3`
/// reads `charCodeAt`. None for one it can't hash as the TypeScript does (a unit past 255, or a NUL)
/// or that its fork buffers can't hold (160 bytes and over, `VocalVoice::Init`).
fn label_bytes(s: &str) -> Option<Vec<u8>> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() >= 160 || units.iter().any(|&u| u == 0 || u > 255) {
        return None;
    }
    Some(units.into_iter().map(|u| u as u8).chain([0]).collect())
}

/// The articulator probe's rows (`PROBE_SLOTS * FRAME_STRIDE` values), which a voice whose `probe`
/// param names a slot writes as it renders.
pub fn tap() -> &'static [f64] {
    unsafe { std::slice::from_raw_parts(lv_vocal_tap(), lv_vocal_tap_values() as usize) }
}
