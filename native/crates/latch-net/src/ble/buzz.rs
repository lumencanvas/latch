//! `neosensory-buzz`: src/renderer/registry/connectivity/neosensory-buzz/node.ts, on
//! `NeosensoryBuzzAdapter` (services/connections/adapters/) and `buzzProtocol.ts`.
//!
//! The band speaks a text CLI over the Nordic UART: four init commands 30 ms apart, then
//! `motors vibrate <base64>` frames (sent on change, at most every 32 ms), `leds set …`, and JSON
//! replies (battery, button) on the notify characteristic.
//!
//! Timing, as the browser has it: the connect runs off the frame up to its first 30 ms sleep, and
//! its result reaches the node after that frame's outputs; each sleep ends at the next frame,
//! whose step (and, after the last, `connected`) is done before the frame's events and the node.

use super::Bluetooth;
use super::adapter::{Adapter, Config, ServiceInfo};
use super::profiles::normalize_uuid;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::jsstr::{text_decode, trim_end, trim_start};
use latch_value::number::{js_round, to_js_string, to_number};
use latch_value::{Value, json, object};

const NUS_WRITE: &str = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_NOTIFY: &str = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
const INIT: [&str; 4] = ["auth as developer", "accept", "audio stop", "motors start"];
const PACE_MS: f64 = 32.0;
const PULSE_MS: f64 = 180.0;
const SLEEP_MS: f64 = 30.0;
const NOT_PAIRED: &str = "Buzz not paired — open \"Add Bluetooth Device\" and connect it";
const NO_DEVICE: &str = "No device — click \"Pair device…\" to connect a Buzz";

// ── Protocol ────────────────────────────────────────────────────────────────────────────────────

fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

/// `intensityToByte(intensity, minByte, maxByte)`.
fn intensity_to_byte(intensity: &Value, min_byte: f64, max_byte: f64) -> u8 {
    let v = match intensity {
        Value::Num(n) if n.is_finite() => clamp(*n, 0.0, 1.0),
        _ => 0.0,
    };
    if v <= 0.0 {
        return 0;
    }
    let lo = clamp(js_round(min_byte), 0.0, 255.0);
    let hi = clamp(js_round(max_byte), 0.0, 255.0);
    clamp(js_round(lo + v * (hi - lo)), 0.0, 255.0) as u8
}

fn base64(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(A[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// `extractJsonObjects(buffer)` over UTF-16 code units: each balanced `{…}` parsed (a bad one
/// skipped), and the unfinished tail kept.
fn extract_json_objects(buf: &[u16]) -> (Vec<Value>, Vec<u16>) {
    let (mut objects, mut depth, mut start, mut in_str, mut esc) = (Vec::new(), 0usize, None, false, false);
    for (i, &c) in buf.iter().enumerate() {
        if in_str {
            if esc {
                esc = false;
            } else if c == u16::from(b'\\') {
                esc = true;
            } else if c == u16::from(b'"') {
                in_str = false;
            }
            continue;
        }
        if c == u16::from(b'"') {
            in_str = true;
        } else if c == u16::from(b'{') {
            if depth == 0 {
                start = Some(i);
            }
            depth += 1;
        } else if c == u16::from(b'}') && depth > 0 {
            depth -= 1;
            if depth == 0 {
                if let Some(s) = start.take() {
                    if let Ok(v) = json::parse(&String::from_utf16_lossy(&buf[s..=i])) {
                        objects.push(v);
                    }
                }
            }
        }
    }
    let rest = match start {
        Some(s) if depth > 0 || in_str => buf[s..].to_vec(),
        _ => Vec::new(),
    };
    (objects, rest)
}

/// `readCliEvent(obj)`: (battery %, button pressed).
fn read_cli_event(obj: &Value) -> (Option<f64>, bool) {
    if !matches!(obj, Value::Object(_) | Value::Array(_)) {
        return (None, false);
    }
    let pick = |keys: &[&str]| {
        keys.iter().map(|k| object::get(obj, k).into_owned()).find(|v| !v.is_nullish()).unwrap_or(Value::Undefined)
    };
    let pct = |n: f64| clamp(js_round(n), 0.0, 100.0);
    let battery = match pick(&["battery_soc", "battery", "percentage"]) {
        Value::Num(n) => Some(pct(n)),
        b @ (Value::Object(_) | Value::Array(_)) => match object::get(&b, "percentage").into_owned() {
            Value::Num(n) => Some(pct(n)),
            _ => None,
        },
        _ => None,
    };
    let button = match pick(&["button", "buttons"]) {
        Value::Num(n) => n > 0.0,
        v => v.truthy(),
    };
    (battery, button)
}

/// `hexToRgb(hex)`.
fn hex_to_rgb(hex: &str) -> Option<[u8; 3]> {
    let s = trim_end(trim_start(hex));
    let h = s.strip_prefix('#').unwrap_or(s);
    if !(h.len() == 3 || h.len() == 6) || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let h: String = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.to_owned() };
    let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([byte(0)?, byte(2)?, byte(4)?])
}

// ── The adapter ─────────────────────────────────────────────────────────────────────────────────

/// `NeosensoryBuzzAdapter`.
struct Band {
    a: Adapter,
    device_id: String,
    closed_loop: bool,
    write_char: Option<String>,
    last_frame_key: String,
    cli: Vec<u16>,
    battery: Option<f64>,
    buttons: u32,
    last_led_key: String,
    /// The init command to send next, and when its sleep ends.
    init: Option<(usize, f64)>,
}

impl Band {
    fn ready(&self) -> bool {
        self.a.status() == "connected" && self.write_char.is_some()
    }

    fn send(&mut self, net: &mut dyn Net, cmd: &str) -> Result<(), String> {
        let Some(ch) = self.write_char.clone() else { return Err("Buzz not ready".into()) };
        let without_response = self.a.properties(&ch).is_none_or(|p| object::get(&p, "writeWithoutResponse").truthy());
        self.a.write(net, &ch, &Value::Str(format!("{cmd}\n")), "raw", !without_response)
    }

    /// `doConnect` up to its first sleep.
    fn connect(&mut self, bt: &mut Bluetooth, net: &mut dyn Net, now: f64) -> Result<(), String> {
        let id = bt.device_by_id(net, &self.device_id).map(|d| d.id).ok_or_else(|| NOT_PAIRED.to_owned())?;
        self.a.set_device(net, &id);
        self.a.do_connect(net)?;
        let services = self.a.discover_services(net)?;
        self.write_char = resolve(&services, &["write", "writeWithoutResponse"], NUS_WRITE);
        if self.write_char.is_none() {
            return Err("No Nordic-UART write characteristic found on this device".into());
        }
        if let Some(n) = resolve(&services, &["notify", "indicate"], NUS_NOTIFY) {
            // Notifications are a nice-to-have.
            let _ = self.a.subscribe(net, &n, "raw");
        }
        self.send(net, INIT[0])?;
        self.init = Some((1, now + SLEEP_MS));
        Ok(())
    }

    /// The step after a sleep: the next init command, or the rest of `doConnect` (`Some` when it
    /// has settled).
    fn resume(&mut self, net: &mut dyn Net, now: f64) -> Option<Result<(), String>> {
        let (next, due) = self.init?;
        if due > now + 1e-6 {
            return None;
        }
        self.init = None;
        if next < INIT.len() {
            if let Err(e) = self.send(net, INIT[next]) {
                return Some(Err(e));
            }
            self.init = Some((next + 1, now + SLEEP_MS));
            return None;
        }
        if self.closed_loop {
            let _ = self.send(net, "motors config_lra_mode 1");
        }
        self.last_frame_key.clear();
        let _ = self.send(net, "device battery_soc");
        Some(Ok(()))
    }

    fn on_notify(&mut self, bytes: &[u8]) {
        self.cli.extend(text_decode(bytes).encode_utf16());
        if self.cli.len() > 4096 {
            self.cli.drain(..self.cli.len() - 2048);
        }
        let (objects, rest) = extract_json_objects(&self.cli);
        self.cli = rest;
        for obj in objects {
            let (battery, button) = read_cli_event(&obj);
            if battery.is_some() {
                self.battery = battery;
            }
            if button {
                self.buttons += 1;
            }
        }
    }

    fn vibrate(&mut self, net: &mut dyn Net, frame: &[Value; 4], min_byte: f64, max_byte: f64) -> Result<(), String> {
        if !self.ready() {
            return Ok(());
        }
        let bytes: Vec<u8> = frame.iter().map(|v| intensity_to_byte(v, min_byte, max_byte)).collect();
        let key = bytes.iter().map(u8::to_string).collect::<Vec<_>>().join(",");
        if key == self.last_frame_key {
            return Ok(());
        }
        self.last_frame_key = key;
        self.send(net, &format!("motors vibrate {}", base64(&bytes)))
    }

    fn set_led(&mut self, net: &mut dyn Net, hex: &str) {
        if !self.ready() {
            return;
        }
        let Some([r, g, b]) = hex_to_rgb(hex) else { return };
        let key = format!("{r},{g},{b}");
        if key == self.last_led_key {
            return;
        }
        self.last_led_key = key;
        let _ = self.send(net, &format!("leds set [[{r},{g},{b}],[{r},{g},{b}],[{r},{g},{b}]] [25,25,25]"));
    }

    fn stop_motors(&mut self, net: &mut dyn Net) {
        self.last_frame_key.clear();
        if self.ready() {
            let zero = Value::Num(0.0);
            let _ = self.vibrate(net, &[zero.clone(), zero.clone(), zero.clone(), zero], 30.0, 255.0);
        }
    }
}

/// The NUS characteristic with one of `props`, else the first with one.
fn resolve(services: &[ServiceInfo], props: &[&str], nus: &str) -> Option<String> {
    let all = || services.iter().flat_map(|s| &s.characteristics).filter(|c| props.iter().any(|p| c.has(p)));
    all().find(|c| normalize_uuid(&c.uuid) == nus).or_else(|| all().next()).map(|c| c.uuid.clone())
}

// ── The node ────────────────────────────────────────────────────────────────────────────────────

pub struct Buzz {
    band: Option<Band>,
    last_connect: f64,
    last_send: f64,
    motors: [Value; 4],
    battery: Value,
    last_pulse_high: bool,
    pulse_until: f64,
    last_led: String,
    status: String,
    error: Value,
}

impl Default for Buzz {
    fn default() -> Self {
        Buzz::fresh("idle", Value::Null)
    }
}

fn zeros() -> [Value; 4] {
    std::array::from_fn(|_| Value::Num(0.0))
}

/// `clamp01(x)`: compared as numbers, the value itself when within 0..1 (or not a number).
fn clamp01(x: &Value) -> Value {
    let n = to_number(x);
    if n < 0.0 {
        Value::Num(0.0)
    } else if n > 1.0 {
        Value::Num(1.0)
    } else {
        x.clone()
    }
}

fn or(v: &Value, default: Value) -> Value {
    if v.is_nullish() { default } else { v.clone() }
}

impl Buzz {
    fn fresh(status: &str, error: Value) -> Self {
        Buzz {
            band: None,
            last_connect: 0.0,
            last_send: 0.0,
            motors: zeros(),
            battery: Value::Null,
            last_pulse_high: false,
            pulse_until: 0.0,
            last_led: String::new(),
            status: status.into(),
            error,
        }
    }

    fn emit(&self, connected: bool, button: bool) -> Outputs {
        let mut out = Outputs::new();
        let motors = Value::array(self.motors.to_vec());
        out.insert("connected".into(), Value::Bool(connected));
        out.insert("battery".into(), self.battery.clone());
        out.insert("button".into(), Value::Bool(button));
        out.insert("status".into(), Value::Str(self.status.clone()));
        out.insert("error".into(), self.error.clone());
        out.insert("_motors".into(), motors);
        out.insert("_battery".into(), self.battery.clone());
        out.insert("_status".into(), Value::Str(self.status.clone()));
        out
    }

    /// `disposeBuzz`: motors stopped, the link let go.
    fn dispose_band(&mut self, net: &mut dyn Net) {
        if let Some(mut b) = self.band.take() {
            b.stop_motors(net);
            b.a.dispose(net);
        }
    }

    /// How a connect settled, as its `.then` reports it.
    fn settled(&mut self, r: Result<(), String>) {
        self.error = match r {
            Ok(()) => Value::Null,
            Err(e) => Value::Str(e),
        };
    }
}

impl Node for Buzz {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let device_id = match ctx.control("deviceId") {
            v if v.is_nullish() => String::new(),
            v => to_js_string(v),
        };
        let min = clamp01(&or(ctx.control("minIntensity"), Value::Num(0.12)));
        let max = clamp01(&or(ctx.control("maxIntensity"), Value::Num(1.0)));
        let closed_loop = or(ctx.control("closedLoop"), Value::Bool(false)).truthy();
        let input = |k: &str| ctx.inputs.get(k).cloned().unwrap_or(Value::Undefined);
        let master = clamp01(&or(&input("intensity"), Value::Num(1.0)));
        let led = input("led");
        let pulse = input("pulse");
        let motors_in = input("motors");
        let motor_in: [Value; 4] = std::array::from_fn(|i| input(&format!("motor{}", i + 1)));
        let min_byte = js_round(to_number(&min) * 255.0);
        let max_byte = js_round(to_number(&max) * 255.0);
        let timers_now = ctx.total_time * 1000.0;

        let (bt, mut net, clock) = ctx.shared_net::<Bluetooth>();

        // Between frames: a sleep that ended (its step done first), then the band's events.
        if let (Some(net), Some(mut b)) = (net.as_deref_mut(), self.band.take()) {
            if let Some(r) = b.resume(net, timers_now) {
                match &r {
                    Ok(()) => b.a.connect_done(),
                    Err(e) => b.a.connect_failed(e),
                }
                self.settled(r);
            }
            b.a.tick(net, timers_now);
            b.a.changes.clear();
            for (_, bytes) in std::mem::take(&mut b.a.notes) {
                b.on_notify(&bytes);
            }
            self.band = Some(b);
        }

        let pulse_high = match pulse {
            Value::Bool(true) => true,
            Value::Num(n) => n > 0.0,
            _ => false,
        };
        let pulse_edge = pulse_high && !self.last_pulse_high;
        self.last_pulse_high = pulse_high;

        let Some(net) = net.filter(|n| n.ble_supported()) else {
            self.status = "unsupported".into();
            self.error = Value::from("Web Bluetooth needs Chrome/Edge or the desktop app");
            self.motors = zeros();
            return Ok(self.emit(false, false));
        };

        if device_id.is_empty() {
            if self.band.is_some() {
                self.dispose_band(net);
                *self = Buzz::fresh("no device", Value::from(NO_DEVICE));
                self.last_pulse_high = pulse_high;
            } else {
                self.status = "no device".into();
                self.error = Value::from(NO_DEVICE);
                self.motors = zeros();
            }
            return Ok(self.emit(false, false));
        }

        if self.band.as_ref().is_none_or(|b| b.device_id != device_id || b.closed_loop != closed_loop) {
            if let Some(mut old) = self.band.take() {
                old.a.dispose(net);
            }
            let config = Config {
                service_uuid: Value::from(""),
                auto_reconnect: false,
                reconnect_delay: 2000.0,
                max_reconnect_attempts: 0,
            };
            self.band = Some(Band {
                a: Adapter::new(config, bt.refs()),
                device_id: device_id.clone(),
                closed_loop,
                write_char: None,
                last_frame_key: String::new(),
                cli: Vec::new(),
                battery: None,
                buttons: 0,
                last_led_key: String::new(),
                init: None,
            });
            self.last_connect = 0.0;
            self.last_led.clear();
            self.error = Value::Null;
        }
        let mut b = self.band.take().expect("a band");
        let now = clock.map_or(0.0, |c| c.date_now());
        let mut starting = false;
        if b.a.can_connect() && now - self.last_connect >= 2000.0 {
            self.last_connect = now;
            b.a.start_connect();
            starting = true;
        }
        let connected = b.a.status() == "connected";
        self.status = b.a.status().into();
        self.battery = b.battery.map_or(Value::Null, Value::Num);

        let product = |x: &Value| Value::Num(to_number(&clamp01(x)) * to_number(&master));
        let mut frame: [Value; 4] = match &motors_in {
            Value::Array(items) => std::array::from_fn(|i| {
                let n = to_number(items.get(i).unwrap_or(&Value::Undefined));
                product(&Value::Num(if n.is_nan() { 0.0 } else { n }))
            }),
            _ => std::array::from_fn(|i| product(&or(&motor_in[i], Value::Num(0.0)))),
        };
        if pulse_edge {
            self.pulse_until = self.pulse_until.max(now + PULSE_MS);
        }
        if now < self.pulse_until {
            let p = if to_number(&master) > 0.0 { master.clone() } else { Value::Num(1.0) };
            frame = std::array::from_fn(|_| p.clone());
        }

        let mut button = false;
        let mut sent = None;
        if connected {
            self.motors = frame.clone();
            button = std::mem::take(&mut b.buttons) > 0;
            if now - self.last_send >= PACE_MS {
                self.last_send = now;
                sent = Some(b.vibrate(net, &frame, min_byte, max_byte));
            }
            if let Value::Str(hex) = &led {
                if !hex.is_empty() && *hex != self.last_led {
                    self.last_led = hex.clone();
                    b.set_led(net, hex);
                }
            }
        } else {
            self.motors = zeros();
        }
        let out = self.emit(connected, button);

        // Off the frame: the connect up to its first sleep, and the send's outcome.
        if starting {
            if let Err(e) = b.connect(bt, net, timers_now) {
                b.init = None;
                b.a.connect_failed(&e);
                self.settled(Err(e));
            }
        }
        if let Some(r) = sent {
            self.settled(r);
        }
        b.a.changes.clear();
        self.band = Some(b);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.dispose_band(net);
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Buzz>("neosensory-buzz")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protocol() {
        assert_eq!(base64(&[0, 255, 0, 0]), "AP8AAA==");
        assert_eq!(base64(&[143, 87, 0, 143]), "j1cAjw==");
        assert_eq!(base64(&[1, 2, 3]), "AQID");
        assert_eq!(intensity_to_byte(&Value::Num(0.5), 31.0, 255.0), 143);
        assert_eq!(intensity_to_byte(&Value::from("0.5"), 31.0, 255.0), 0);
        assert_eq!(hex_to_rgb(" #f80 "), Some([255, 136, 0]));
        assert_eq!(hex_to_rgb("zz"), None);
        let units: Vec<u16> = r#"x{"a":"}"}{"b":{"c":1}}{"d"#.encode_utf16().collect();
        let (objs, rest) = extract_json_objects(&units);
        assert_eq!(objs.len(), 2);
        assert_eq!(String::from_utf16_lossy(&rest), r#"{"d"#);
        let (bat, btn) = read_cli_event(&json::parse(r#"{"battery":{"percentage":101},"buttons":0}"#).unwrap());
        assert_eq!((bat, btn), (Some(100.0), false));
    }
}
