//! `muse-eeg`: src/renderer/registry/connectivity/muse-eeg/node.ts, on `MuseAdapter`
//! (services/connections/adapters/), `museSignal.ts` (services/ble/muse/) and `EegAligner`
//! (services/eeg/eegBlock.ts).
//!
//! Four electrodes stream 12-bit samples (12 a packet, 256 a second) on their own
//! characteristics. Per channel: a ring of the last 3 s for band powers (Welch, every 200 ms),
//! a blink detector on the frontal pair and a jaw-clench detector on the temporal pair. The
//! aligner hands on every sample, the four channels lined up by packet counter.
//!
//! Notifications are handled when they arrive, stamped with that frame's `performance.now()`
//! (the frame's time); the connect runs off the frame, its result reaching the node after the
//! frame's outputs.

use super::Bluetooth;
use super::adapter::{Adapter, Config};
use super::dsp::{Biquad, band_power, bandpass, welch_psd};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value};

const SERVICE: &str = "0000fe8d-0000-1000-8000-00805f9b34fb";
const CHANNELS: [&str; 4] = ["TP9", "AF7", "AF8", "TP10"];
const BANDS: [(&str, f64, f64); 5] =
    [("delta", 1.0, 4.0), ("theta", 4.0, 8.0), ("alpha", 8.0, 13.0), ("beta", 13.0, 30.0), ("gamma", 30.0, 44.0)];
const FS: f64 = 256.0;
const RING: usize = 768;
const CLENCH_WARMUP: u32 = 256;
const BANDS_INTERVAL_MS: f64 = 200.0;
const NOT_PAIRED: &str = "Muse not paired — open \"Add Bluetooth Device\" and connect the headband";
const NO_DEVICE: &str = "No device — click \"Pair device…\" to connect a Muse";
const UNSUPPORTED: &str = "Web Bluetooth needs Chrome/Edge or the desktop app";

fn muse_uuid(short: &str) -> String {
    format!("273e{short}-4c4d-454d-96be-f03bac821358")
}

fn ctrl() -> String {
    muse_uuid("0001")
}
fn telemetry() -> String {
    muse_uuid("000b")
}
fn eeg_char(ch: usize) -> String {
    muse_uuid(["0003", "0004", "0005", "0006"][ch])
}

// ── museSignal.ts ───────────────────────────────────────────────────────────────────────────────

/// `parseEegNotification`: the packet counter and its samples in µV (none when short).
fn parse_eeg(raw: &[u8]) -> (u16, Vec<f64>) {
    if raw.len() < 20 {
        return (if raw.len() >= 2 { u16::from_be_bytes([raw[0], raw[1]]) } else { 0 }, Vec::new());
    }
    let counter = u16::from_be_bytes([raw[0], raw[1]]);
    let p = &raw[2..20];
    let mut out = Vec::with_capacity(12);
    let mut i = 0;
    while i < p.len() {
        if i % 3 == 0 {
            out.push((u32::from(p[i]) << 4) | (u32::from(p[i + 1]) >> 4));
        } else {
            out.push((u32::from(p[i] & 0xf) << 8) | u32::from(p[i + 1]));
            i += 1;
        }
        i += 1;
    }
    (counter, out.into_iter().map(|r| 0.488_281_25 * (f64::from(r) - 2048.0)).collect())
}

type Bands = [f64; 5];

fn band_powers(signal: &[f64]) -> Bands {
    let psd = welch_psd(signal, FS).expect("640 samples at least");
    BANDS.map(|(_, lo, hi)| band_power(&psd, FS, lo, hi))
}

fn relative(bp: &Bands) -> Bands {
    let total = bp.iter().fold(0.0, |s, b| s + b);
    bp.map(|b| if total > 0.0 { b / total } else { 0.0 })
}

/// `BlinkDetector`.
struct Blink {
    stages: [Biquad; 2],
    threshold: f64,
    last_ms: f64,
}

impl Blink {
    fn new(threshold: f64) -> Self {
        Blink { stages: bandpass(1.0, 10.0, FS), threshold, last_ms: f64::NEG_INFINITY }
    }
    fn push(&mut self, uv: f64, time_ms: f64) -> bool {
        let y = Biquad::chain(&mut self.stages, uv);
        if y.abs() > self.threshold && time_ms - self.last_ms > 300.0 {
            self.last_ms = time_ms;
            return true;
        }
        false
    }
}

/// `ClenchDetector`.
struct Clench {
    stages: [Biquad; 2],
    acc: f64,
}

impl Clench {
    fn new() -> Self {
        Clench { stages: bandpass(20.0, 45.0, FS), acc: 0.0 }
    }
    fn push(&mut self, uv: f64) {
        let e = Biquad::chain(&mut self.stages, uv);
        self.acc = 0.995 * self.acc + 0.005 * (e * e);
    }
    fn rms(&self) -> f64 {
        self.acc.sqrt()
    }
}

fn contact_from_rms(rms: f64) -> f64 {
    if !rms.is_finite() || rms < 1.5 {
        0.0
    } else if rms > 350.0 {
        (1.0 - (rms - 350.0) / 350.0).max(0.0)
    } else if rms < 8.0 {
        (rms - 1.5) / 6.5
    } else {
        1.0
    }
}

fn ring_rms(ring: &[f64]) -> f64 {
    if ring.is_empty() {
        return 0.0;
    }
    let n = ring.len().min(256);
    let mut sum = 0.0;
    for x in &ring[ring.len() - n..] {
        sum += x * x;
    }
    (sum / n as f64).sqrt()
}

// ── EegAligner ──────────────────────────────────────────────────────────────────────────────────

fn wrap_diff(a: i64, b: i64) -> i64 {
    (((a - b) % 65536 + 98304) % 65536) - 32768
}

const MAX_LAG: i64 = 16;
const MAX_READY: usize = 1024;

/// `EegAligner(4)`: packets lined up by counter across the channels, in counter order; one
/// missing on a channel is given up once 16 newer have come.
#[derive(Default)]
struct Aligner {
    /// Insertion-ordered, as a `Map` iterates.
    pending: Vec<(i64, [Option<Vec<f64>>; 4])>,
    ready: [Vec<f64>; 4],
    newest: Option<i64>,
}

impl Aligner {
    fn push(&mut self, channel: usize, counter: i64, samples: &[f64]) {
        if samples.is_empty() {
            return;
        }
        if let Some(n) = self.newest {
            if wrap_diff(counter, n).abs() > MAX_LAG * 4 {
                self.pending.clear();
                self.newest = Some(counter);
            }
        }
        let at = match self.pending.iter().position(|(k, _)| *k == counter) {
            Some(at) => at,
            None => {
                self.pending.push((counter, Default::default()));
                self.pending.len() - 1
            }
        };
        self.pending[at].1[channel] = Some(samples.to_vec());
        if self.newest.is_none_or(|n| wrap_diff(counter, n) > 0) {
            self.newest = Some(counter);
        }
        self.flush();
    }

    fn flush(&mut self) {
        // Sorted as `[...keys].sort((a, b) => wrapDiff(a, b))`: stable, by insertion.
        let mut keys: Vec<i64> = self.pending.iter().map(|(k, _)| *k).collect();
        for i in 1..keys.len() {
            let mut j = i;
            while j > 0 && wrap_diff(keys[j - 1], keys[j]) > 0 {
                keys.swap(j - 1, j);
                j -= 1;
            }
        }
        let newest = self.newest.unwrap_or(-1);
        for k in keys {
            let at = self.pending.iter().position(|(p, _)| *p == k).expect("a pending key");
            let slot = &self.pending[at].1;
            if slot.iter().all(Option::is_some) {
                let n = slot.iter().map(|s| s.as_ref().map_or(0, Vec::len)).min().unwrap_or(0);
                for (c, s) in slot.iter().enumerate() {
                    self.ready[c].extend_from_slice(&s.as_ref().expect("complete")[..n]);
                }
                self.pending.remove(at);
            } else if wrap_diff(newest, k) > MAX_LAG {
                self.pending.remove(at);
            } else {
                break;
            }
        }
        let len = self.ready[0].len();
        if len > MAX_READY {
            for r in &mut self.ready {
                r.drain(..len - MAX_READY);
            }
        }
    }

    fn take(&mut self) -> Vec<Value> {
        self.ready.iter_mut().map(|r| Value::f32s(std::mem::take(r).into_iter().map(|x| x as f32).collect())).collect()
    }

    fn reset(&mut self) {
        self.pending.clear();
        for r in &mut self.ready {
            r.clear();
        }
        self.newest = None;
    }
}

// ── MuseAdapter ─────────────────────────────────────────────────────────────────────────────────

struct Headband {
    a: Adapter,
    device_id: String,
    preset: Value,
    rings: [Vec<f64>; 4],
    latest: [f64; 4],
    blink: [Blink; 4],
    clench: [Clench; 4],
    blink_threshold: Value,
    clench_factor: f64,
    clench_baseline: [f64; 4],
    clench_samples: [u32; 4],
    blink_flag: bool,
    clench_flag: bool,
    battery: Option<f64>,
    last_bands_at: f64,
    cached: [Bands; 4],
    aligner: Aligner,
}

fn blinks(threshold: &Value) -> [Blink; 4] {
    std::array::from_fn(|_| Blink::new(to_number(threshold)))
}

impl Headband {
    fn new(a: Adapter, device_id: String, preset: Value, blink_threshold: Value, clench_factor: f64) -> Self {
        Headband {
            a,
            device_id,
            preset,
            rings: Default::default(),
            latest: [0.0; 4],
            blink: blinks(&blink_threshold),
            clench: std::array::from_fn(|_| Clench::new()),
            blink_threshold,
            clench_factor,
            clench_baseline: [0.0; 4],
            clench_samples: [0; 4],
            blink_flag: false,
            clench_flag: false,
            battery: None,
            last_bands_at: 0.0,
            cached: [[0.0; 5]; 4],
            aligner: Aligner::default(),
        }
    }

    /// `doConnect`: the device, the link and the Muse service, then `startMuse`.
    fn connect(&mut self, bt: &mut Bluetooth, net: &mut dyn Net) -> Result<(), String> {
        let id = bt.device_by_id(net, &self.device_id).map(|d| d.id).ok_or_else(|| NOT_PAIRED.to_owned())?;
        self.a.set_device(net, &id);
        self.a.do_connect(net)?;
        // startMuse: fresh detectors, rings and flags per connect.
        self.blink_flag = false;
        self.clench_flag = false;
        self.aligner.reset();
        for ch in 0..4 {
            self.rings[ch].clear();
            self.clench_baseline[ch] = 0.0;
            self.clench_samples[ch] = 0;
        }
        self.blink = blinks(&self.blink_threshold);
        self.clench = std::array::from_fn(|_| Clench::new());
        for ch in 0..4 {
            self.a.subscribe(net, &eeg_char(ch), "raw")?;
        }
        self.a.subscribe(net, &telemetry(), "raw")?;
        let preset = if self.preset.truthy() { to_js_string(&self.preset) } else { "p50".into() };
        for cmd in ["h", &preset, "s"] {
            // A refused control write is let go.
            let _ = self.command(net, cmd);
        }
        self.command(net, "d")
    }

    /// `frameMuseCommand(cmd)` written to the control characteristic.
    fn command(&mut self, net: &mut dyn Net, cmd: &str) -> Result<(), String> {
        let body = format!("{cmd}\n").into_bytes();
        let mut framed = vec![body.len() as u8];
        framed.extend(body);
        self.a.write(net, &ctrl(), &Value::bytes(framed), "raw", true)
    }

    fn on_note(&mut self, uuid: &str, raw: &[u8], now: f64) {
        if uuid == telemetry() {
            if raw.len() >= 4 {
                let v = f64::from(u16::from_be_bytes([raw[2], raw[3]])) / 512.0 / 100.0;
                self.battery = Some(v.clamp(0.0, 1.0));
            }
            return;
        }
        let Some(ch) = (0..4).find(|c| eeg_char(*c) == uuid) else { return };
        let (counter, samples) = parse_eeg(raw);
        if samples.is_empty() {
            return;
        }
        self.aligner.push(ch, i64::from(counter), &samples);
        let (frontal, temporal) = (ch == 1 || ch == 2, ch == 0 || ch == 3);
        for &s in &samples {
            self.rings[ch].push(s);
            if frontal && self.blink[ch].push(s, now) {
                self.blink_flag = true;
            }
            if temporal {
                self.clench[ch].push(s);
                self.clench_samples[ch] += 1;
                if self.clench_samples[ch] < CLENCH_WARMUP {
                    continue;
                }
                let rms = self.clench[ch].rms();
                let base = self.clench_baseline[ch];
                self.clench_baseline[ch] = if base == 0.0 { rms } else { base * 0.999 + rms * 0.001 };
                if self.clench_baseline[ch] > 0.0 && rms > self.clench_baseline[ch] * self.clench_factor {
                    self.clench_flag = true;
                }
            }
        }
        let ring = &mut self.rings[ch];
        if ring.len() > RING {
            ring.drain(..ring.len() - RING);
        }
        self.latest[ch] = samples[samples.len() - 1];
    }

    fn set_thresholds(&mut self, blink: &Value, clench: f64) {
        self.clench_factor = clench;
        if *blink != self.blink_threshold {
            self.blink_threshold = blink.clone();
            self.blink = blinks(blink);
        }
    }

    fn snapshot(&mut self, now: f64) -> Snapshot {
        if now - self.last_bands_at >= BANDS_INTERVAL_MS {
            self.last_bands_at = now;
            for ch in 0..4 {
                self.cached[ch] = if self.rings[ch].len() >= 640 { band_powers(&self.rings[ch]) } else { [0.0; 5] };
            }
        }
        let mut bands = [0.0; 5];
        for (b, band) in bands.iter_mut().enumerate() {
            let mut sum = 0.0;
            for ch in 0..4 {
                sum += self.cached[ch][b];
            }
            *band = sum / 4.0;
        }
        let ratio = |n: f64, d: f64| if d > 0.0 { n / d } else { 0.0 };
        Snapshot {
            channels: self.latest,
            bands,
            per_channel: self.cached,
            contact: std::array::from_fn(|ch| contact_from_rms(ring_rms(&self.rings[ch]))),
            focus: ratio(bands[3], bands[2]),
            calm: ratio(bands[2], bands[1]),
            battery: self.battery,
        }
    }
}

struct Snapshot {
    channels: [f64; 4],
    bands: Bands,
    per_channel: [Bands; 4],
    contact: [f64; 4],
    focus: f64,
    calm: f64,
    battery: Option<f64>,
}

const IDLE: Snapshot = Snapshot {
    channels: [0.0; 4],
    bands: [0.0; 5],
    per_channel: [[0.0; 5]; 4],
    contact: [0.0; 4],
    focus: 0.0,
    calm: 0.0,
    battery: None,
};

fn per_channel<T: Copy>(values: [T; 4], f: impl Fn(T) -> Value) -> Value {
    Value::object(CHANNELS.iter().zip(values).map(|(k, v)| ((*k).to_owned(), f(v))).collect())
}

fn band_object(b: Bands) -> Value {
    Value::object(BANDS.iter().zip(b).map(|((k, _, _), v)| ((*k).to_owned(), Value::Num(v))).collect())
}

fn emit(
    s: &Snapshot,
    relative_mode: bool,
    status: &str,
    error: Value,
    blink: bool,
    clench: bool,
    eeg: Value,
) -> Outputs {
    let bands = if relative_mode { relative(&s.bands) } else { s.bands };
    let per = if relative_mode { s.per_channel.map(|b| relative(&b)) } else { s.per_channel };
    let battery = s.battery.map_or(Value::Null, Value::Num);
    let contact = per_channel(s.contact, Value::Num);
    let mut out = Outputs::new();
    for (ch, v) in CHANNELS.iter().zip(s.channels) {
        out.insert((*ch).into(), Value::Num(v));
    }
    for ((name, _, _), v) in BANDS.iter().zip(bands) {
        out.insert((*name).into(), Value::Num(v));
    }
    out.insert("focus".into(), Value::Num(s.focus));
    out.insert("calm".into(), Value::Num(s.calm));
    out.insert("blink".into(), Value::Bool(blink));
    out.insert("clench".into(), Value::Bool(clench));
    out.insert("contact".into(), contact.clone());
    out.insert("battery".into(), battery.clone());
    out.insert("eeg".into(), eeg);
    let mut snap = Map::new();
    snap.insert("channels".into(), per_channel(s.channels, Value::Num));
    snap.insert("bands".into(), band_object(bands));
    snap.insert("perChannel".into(), per_channel(per, band_object));
    snap.insert("contact".into(), contact);
    snap.insert("focus".into(), Value::Num(s.focus));
    snap.insert("calm".into(), Value::Num(s.calm));
    snap.insert("battery".into(), battery);
    out.insert("_snapshot".into(), Value::object(snap));
    out.insert("_status".into(), Value::from(status));
    out.insert("_error".into(), error);
    out
}

// ── The node ────────────────────────────────────────────────────────────────────────────────────

#[derive(Default)]
pub struct Muse {
    band: Option<Headband>,
    last_connect: f64,
    error: Option<String>,
}

fn or(v: &Value, default: Value) -> Value {
    if v.is_nullish() { default } else { v.clone() }
}

impl Muse {
    fn dispose_band(&mut self, net: &mut dyn Net) {
        if let Some(mut b) = self.band.take() {
            b.a.dispose(net);
        }
    }
}

impl Node for Muse {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let device_id = match ctx.control("deviceId") {
            v if v.is_nullish() => String::new(),
            v => to_js_string(v),
        };
        let preset = or(ctx.control("preset"), Value::from("p50"));
        let blink_threshold = or(ctx.control("blinkThreshold"), Value::Num(110.0));
        let clench_threshold = to_number(&or(ctx.control("clenchThreshold"), Value::Num(3.0)));
        let relative_mode = matches!(ctx.control("bandMode"), Value::Str(s) if s == "relative");
        let timers_now = ctx.total_time * 1000.0;

        let (bt, mut net, mut clock) = ctx.shared_net::<Bluetooth>();

        // Between frames: the headband's link and what it sent, stamped with this frame's time.
        if let (Some(net), Some(mut b)) = (net.as_deref_mut(), self.band.take()) {
            b.a.tick(net, timers_now);
            b.a.changes.clear();
            for (uuid, bytes) in std::mem::take(&mut b.a.notes) {
                b.on_note(&uuid, &bytes, timers_now);
            }
            self.band = Some(b);
        }

        let Some(net) = net.filter(|n| n.ble_supported()) else {
            return Ok(emit(&IDLE, relative_mode, "unsupported", Value::from(UNSUPPORTED), false, false, Value::Null));
        };

        if device_id.is_empty() {
            if self.band.is_some() {
                self.dispose_band(net);
                *self = Muse::default();
            }
            return Ok(emit(&IDLE, relative_mode, "no device", Value::from(NO_DEVICE), false, false, Value::Null));
        }

        if self.band.as_ref().is_none_or(|b| b.device_id != device_id || b.preset != preset) {
            self.dispose_band(net);
            let config = Config {
                service_uuid: Value::from(SERVICE),
                auto_reconnect: false,
                reconnect_delay: 2000.0,
                max_reconnect_attempts: 0,
            };
            self.band = Some(Headband::new(
                Adapter::new(config, bt.refs()),
                device_id.clone(),
                preset.clone(),
                blink_threshold.clone(),
                clench_threshold,
            ));
            self.last_connect = 0.0;
            self.error = None;
        }
        let mut b = self.band.take().expect("a headband");
        b.set_thresholds(&blink_threshold, clench_threshold);
        let now = clock.as_mut().map_or(0.0, |c| c.date_now());
        let starting = b.a.can_connect() && now - self.last_connect >= 2000.0;
        if starting {
            self.last_connect = now;
            b.a.start_connect();
        }

        let out = if b.a.status() != "connected" {
            b.blink_flag = false;
            b.clench_flag = false;
            b.aligner.take();
            let error = self.error.clone().map_or(Value::Null, Value::Str);
            emit(&IDLE, relative_mode, b.a.status(), error, false, false, Value::Null)
        } else {
            self.error = None;
            let perf = clock.as_mut().map_or(0.0, |c| c.performance_now());
            let snapshot = b.snapshot(perf);
            let mut eeg = Map::new();
            eeg.insert("kind".into(), Value::from("eeg"));
            eeg.insert("fs".into(), Value::Num(FS));
            eeg.insert("channels".into(), Value::array(CHANNELS.iter().map(|c| Value::from(*c)).collect()));
            eeg.insert("data".into(), Value::array(b.aligner.take()));
            let blink = std::mem::take(&mut b.blink_flag);
            let clench = std::mem::take(&mut b.clench_flag);
            emit(&snapshot, relative_mode, "connected", Value::Null, blink, clench, Value::object(eeg))
        };

        // Off the frame: the connect, and how it settled.
        if starting {
            match b.connect(bt, net) {
                Ok(()) => b.a.connect_done(),
                Err(e) => {
                    b.a.connect_failed(&e);
                    self.error = Some(e);
                }
            }
        }
        b.a.changes.clear();
        self.band = Some(b);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.dispose_band(net);
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Muse>("muse-eeg")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packets_and_alignment() {
        // 0x800 and 0x801, then 0xfff and 0x000, …
        let mut raw = vec![0, 7];
        raw.extend([0x80, 0x08, 0x01, 0xff, 0xf0, 0x00]);
        raw.extend([0u8; 12]);
        let (counter, uv) = parse_eeg(&raw);
        assert_eq!(counter, 7);
        assert_eq!(&uv[..4], &[0.0, 0.488_281_25, 0.488_281_25 * 2047.0, -1000.0]);
        assert_eq!(parse_eeg(&[1, 2, 3]), (258, vec![]));

        let mut a = Aligner::default();
        for ch in 0..4 {
            if ch != 2 {
                a.push(ch, 65535, &[1.0]);
            }
            a.push(ch, 0, &[2.0, 3.0]);
        }
        // 65535 waits for AF8, so 0 waits too.
        assert_eq!(a.ready[0].len(), 0);
        for c in 1..=17 {
            for ch in 0..4 {
                a.push(ch, c, &[c as f64]);
            }
        }
        // Given up on 65535 once 17 (16 newer) arrived: 0 and 1..=17 went out.
        assert_eq!(a.ready[1].len(), 19);
        assert_eq!(wrap_diff(0, 65535), 1);
    }
}
