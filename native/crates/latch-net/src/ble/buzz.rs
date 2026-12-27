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

use super::adapter::{self, Adapter, Config, ServiceInfo, Shared, lock};
use super::profiles::normalize_uuid;
use super::task::{Io, Tasks};
use super::{Bluetooth, bound_id};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::jsstr::{text_decode, trim_end, trim_start};
use latch_value::number::{js_round, to_number};
use latch_value::{Value, json, object};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

const NUS_WRITE: &str = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_NOTIFY: &str = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
const INIT: [&str; 4] = ["auth as developer", "accept", "audio stop", "motors start"];
const PACE_MS: f64 = 32.0;
const PULSE_MS: f64 = 180.0;
const SLEEP_MS: f64 = 30.0;
const NOT_PAIRED: &str = "The Buzz isn't paired — press Pair device… (or open \"Add Bluetooth Device\") and choose it";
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
            if depth == 0
                && let Some(s) = start.take()
                && let Ok(v) = json::parse(&String::from_utf16_lossy(&buf[s..=i]))
            {
                objects.push(v);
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

/// `NeosensoryBuzzAdapter`: its `BleAdapter`, and what the band's own code keeps, which its
/// chains share.
struct Band {
    a: Shared,
    s: Arc<Mutex<BandState>>,
    device_id: Value,
    closed_loop: bool,
}

#[derive(Default)]
struct BandState {
    write_char: Option<String>,
    last_frame_key: String,
    cli: Vec<u16>,
    battery: Option<f64>,
    buttons: u32,
    last_led_key: String,
}

fn st(s: &Arc<Mutex<BandState>>) -> MutexGuard<'_, BandState> {
    s.lock().unwrap_or_else(PoisonError::into_inner)
}

impl BandState {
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
}

/// The band's chains: its adapter and state.
#[derive(Clone)]
struct Link {
    a: Shared,
    s: Arc<Mutex<BandState>>,
}

impl Link {
    fn of(b: &Band) -> Link {
        Link { a: b.a.clone(), s: b.s.clone() }
    }

    /// `ready`.
    fn ready(&self) -> bool {
        lock(&self.a).status() == "connected" && st(&self.s).write_char.is_some()
    }

    fn disposed(&self) -> bool {
        lock(&self.a).disposed()
    }

    /// `sendCommand(cmd)`.
    async fn send(&self, io: &Io, cmd: String) -> Result<(), String> {
        let Some(ch) = st(&self.s).write_char.clone() else { return Err("Buzz not ready".into()) };
        let without_response =
            lock(&self.a).properties(&ch).is_none_or(|p| object::get(&p, "writeWithoutResponse").truthy());
        adapter::write(self.a.clone(), io.clone(), ch, Value::Str(format!("{cmd}\n")), "raw".into(), !without_response)
            .await
    }

    /// `doConnect`, with what `getDeviceById` found (it answers at once).
    async fn connect(self, io: Io, device: Option<String>, closed_loop: bool) -> Result<(), String> {
        if self.disposed() {
            return Ok(());
        }
        let Some(id) = device else { return Err(NOT_PAIRED.to_owned()) };
        let a = self.a.clone();
        io.net(move |net| lock(&a).set_device(net, &id)).await;
        adapter::do_connect(self.a.clone(), io.clone()).await?;
        if self.disposed() {
            return Ok(());
        }
        let services = adapter::discover_services(self.a.clone(), io.clone()).await?;
        if self.disposed() {
            return Ok(());
        }
        let write_char = resolve(&services, &["write", "writeWithoutResponse"], NUS_WRITE);
        st(&self.s).write_char = write_char.clone();
        if write_char.is_none() {
            return Err("No Nordic-UART write characteristic found on this device".into());
        }
        if let Some(n) = resolve(&services, &["notify", "indicate"], NUS_NOTIFY) {
            // Notifications are a nice-to-have.
            let _ = adapter::subscribe(self.a.clone(), io.clone(), n, "raw".into()).await;
        }
        if self.disposed() {
            return Ok(());
        }
        // The developer handshake, paced for the band's small buffer.
        for cmd in INIT {
            if self.disposed() {
                return Ok(());
            }
            self.send(&io, cmd.into()).await?;
            io.sleep(SLEEP_MS).await;
        }
        if closed_loop {
            let _ = self.send(&io, "motors config_lra_mode 1".into()).await;
        }
        st(&self.s).last_frame_key.clear();
        let _ = self.send(&io, "device battery_soc".into()).await;
        Ok(())
    }

    /// `vibrate(frame, minByte, maxByte)`.
    async fn vibrate(&self, io: &Io, frame: [Value; 4], min_byte: f64, max_byte: f64) -> Result<(), String> {
        if !self.ready() {
            return Ok(());
        }
        let bytes: Vec<u8> = frame.iter().map(|v| intensity_to_byte(v, min_byte, max_byte)).collect();
        let key = bytes.iter().map(u8::to_string).collect::<Vec<_>>().join(",");
        {
            let mut s = st(&self.s);
            if key == s.last_frame_key {
                return Ok(());
            }
            s.last_frame_key = key;
        }
        self.send(io, format!("motors vibrate {}", base64(&bytes))).await
    }

    /// `setLed(hex)`: what goes wrong is let go.
    async fn set_led(&self, io: &Io, hex: String) {
        if !self.ready() {
            return;
        }
        let Some([r, g, b]) = hex_to_rgb(&hex) else { return };
        let key = format!("{r},{g},{b}");
        {
            let mut s = st(&self.s);
            if key == s.last_led_key {
                return;
            }
            s.last_led_key = key;
        }
        let _ = self.send(io, format!("leds set [[{r},{g},{b}],[{r},{g},{b}],[{r},{g},{b}]] [25,25,25]")).await;
    }

    /// `stopMotors()`.
    async fn stop_motors(&self, io: &Io) {
        st(&self.s).last_frame_key.clear();
        if self.ready() {
            let zero = Value::Num(0.0);
            let _ = self.vibrate(io, [zero.clone(), zero.clone(), zero.clone(), zero], 30.0, 255.0).await;
        }
    }
}

/// The NUS characteristic with one of `props`, else the first with one.
fn resolve(services: &[ServiceInfo], props: &[&str], nus: &str) -> Option<String> {
    let all = || services.iter().flat_map(|s| &s.characteristics).filter(|c| props.iter().any(|p| c.has(p)));
    all().find(|c| normalize_uuid(&c.uuid) == nus).or_else(|| all().next()).map(|c| c.uuid.clone())
}

// ── The node ────────────────────────────────────────────────────────────────────────────────────

/// How the connects and sends the executor set going settled (their `.then`), each with its
/// adapter: one for an adapter since replaced changes nothing.
type Inbox = Arc<Mutex<Vec<(Shared, Result<(), String>)>>>;

pub struct Buzz {
    band: Option<Band>,
    tasks: Tasks,
    inbox: Inbox,
    /// The last frame's time, for what disposing sets going.
    now: f64,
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
            tasks: Tasks::default(),
            inbox: Inbox::default(),
            now: 0.0,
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

    /// `disposeBuzz`: motors stopped, the link let go. The chains run on, as promises do.
    fn dispose_band(&mut self, net: &mut dyn Net) {
        if let Some(b) = self.band.take() {
            let link = Link::of(&b);
            self.tasks.spawn(net, self.now, move |io| async move { link.stop_motors(&io).await });
            lock(&b.a).dispose(net);
        }
    }

    /// The chains' `.then`s, for this band's adapter.
    fn take_inbox(&mut self) {
        let done = std::mem::take(&mut *self.inbox.lock().unwrap_or_else(PoisonError::into_inner));
        for (a, r) in done {
            if self.band.as_ref().is_some_and(|b| Arc::ptr_eq(&a, &b.a)) {
                self.error = match r {
                    Ok(()) => Value::Null,
                    Err(e) => Value::Str(e),
                };
            }
        }
    }

    /// A chain whose `.then` reports to the inbox.
    fn spawn_reported<F>(&mut self, net: &mut dyn Net, a: &Shared, chain: impl FnOnce(Io) -> F)
    where
        F: std::future::Future<Output = Result<(), String>> + Send + 'static,
    {
        let (a, inbox) = (a.clone(), self.inbox.clone());
        self.tasks.spawn(net, self.now, move |io| {
            let settled = chain(io);
            async move {
                let r = settled.await;
                inbox.lock().unwrap_or_else(PoisonError::into_inner).push((a, r));
            }
        });
    }
}

impl Node for Buzz {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let device_id = bound_id(ctx);
        let min = clamp01(&or(ctx.control("minIntensity"), Value::Num(0.12)));
        let max = clamp01(&or(ctx.control("maxIntensity"), Value::Num(1.0)));
        let closed_loop = or(ctx.control("closedLoop"), Value::Bool(false)).truthy();
        // The panel's Test button.
        let tested = ctx.take_press("test");
        let input = |k: &str| ctx.inputs.get(k).cloned().unwrap_or(Value::Undefined);
        let master = clamp01(&or(&input("intensity"), Value::Num(1.0)));
        let led = input("led");
        let pulse = input("pulse");
        let motors_in = input("motors");
        let motor_in: [Value; 4] = std::array::from_fn(|i| input(&format!("motor{}", i + 1)));
        let min_byte = js_round(to_number(&min) * 255.0);
        let max_byte = js_round(to_number(&max) * 255.0);
        let timers_now = ctx.total_time * 1000.0;
        self.now = timers_now;

        let (bt, mut net, clock) = ctx.shared_net::<Bluetooth>();

        // Between frames: the chains whose sleeps ended or answers landed, then the band's events.
        if let Some(net) = net.as_deref_mut() {
            self.tasks.run(net, timers_now);
            self.take_inbox();
            if let Some(b) = &self.band {
                let notes = {
                    let mut ad = lock(&b.a);
                    ad.events(net, timers_now);
                    ad.changes.clear();
                    std::mem::take(&mut ad.notes)
                };
                let mut s = st(&b.s);
                for (_, bytes) in notes {
                    s.on_notify(&bytes);
                }
            }
        }

        let pulse_high = match pulse {
            Value::Bool(true) => true,
            Value::Num(n) => n > 0.0,
            _ => false,
        };
        let pulse_edge = tested || pulse_high && !self.last_pulse_high;
        self.last_pulse_high = pulse_high;

        let Some(net) = net.filter(|n| n.ble_supported()) else {
            self.status = "unsupported".into();
            self.error = Value::from("Web Bluetooth needs Chrome/Edge or the desktop app");
            self.motors = zeros();
            return Ok(self.emit(false, false));
        };

        if !device_id.truthy() {
            if self.band.is_some() {
                self.dispose_band(net);
                let (tasks, inbox) = (std::mem::take(&mut self.tasks), self.inbox.clone());
                *self = Buzz::fresh("no device", Value::from(NO_DEVICE));
                (self.tasks, self.inbox, self.now) = (tasks, inbox, timers_now);
                self.last_pulse_high = pulse_high;
            } else {
                self.status = "no device".into();
                self.error = Value::from(NO_DEVICE);
                self.motors = zeros();
            }
            return Ok(self.emit(false, false));
        }

        if self.band.as_ref().is_none_or(|b| b.device_id != device_id || b.closed_loop != closed_loop) {
            if let Some(old) = self.band.take() {
                lock(&old.a).dispose(net);
            }
            let config = Config {
                service_uuid: Value::from(""),
                auto_reconnect: false,
                reconnect_delay: 2000.0,
                max_reconnect_attempts: 0,
            };
            self.band = Some(Band {
                a: adapter::shared(Adapter::new(config, bt.refs())),
                s: Arc::default(),
                device_id: device_id.clone(),
                closed_loop,
            });
            self.last_connect = 0.0;
            self.last_led.clear();
            self.error = Value::Null;
        }
        let link = Link::of(self.band.as_ref().expect("a band"));
        let now = clock.map_or(0.0, |c| c.date_now());
        let mut starting = false;
        if lock(&link.a).can_connect() && now - self.last_connect >= 2000.0 {
            self.last_connect = now;
            lock(&link.a).start_connect();
            starting = true;
        }
        let status = lock(&link.a).status();
        let connected = status == "connected";
        self.status = status.into();
        self.battery = st(&link.s).battery.map_or(Value::Null, Value::Num);

        let product = |x: &Value| Value::Num(to_number(&clamp01(x)) * to_number(&master));
        let mut frame: [Value; 4] = match &motors_in {
            Value::Array(items) => std::array::from_fn(|i| {
                // `Number(arr[i]) || 0`: NaN and -0 are both 0.
                let n = to_number(items.get(i).unwrap_or(&Value::Undefined));
                product(&Value::Num(if n.is_nan() || n == 0.0 { 0.0 } else { n }))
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
        if connected {
            self.motors = frame.clone();
            button = std::mem::take(&mut st(&link.s).buttons) > 0;
            if now - self.last_send >= PACE_MS {
                self.last_send = now;
                let l = link.clone();
                self.spawn_reported(
                    net,
                    &link.a,
                    move |io| async move { l.vibrate(&io, frame, min_byte, max_byte).await },
                );
            }
            if let Value::Str(hex) = &led
                && !hex.is_empty()
                && *hex != self.last_led
            {
                self.last_led = hex.clone();
                let (l, hex) = (link.clone(), hex.clone());
                self.tasks.spawn(net, timers_now, move |io| async move { l.set_led(&io, hex).await });
            }
        } else {
            self.motors = zeros();
        }
        let out = self.emit(connected, button);

        // The rest of `a.connect()`: `doConnect`, from getDeviceById on, and how it settles.
        if starting {
            let (l, devices) = (link.clone(), bt.devices());
            self.spawn_reported(net, &link.a, move |io| async move {
                let a = l.a.clone();
                let found = devices.find(io.clone(), device_id).await.map(|d| d.id);
                let r = l.connect(io, found, closed_loop).await;
                match &r {
                    Ok(()) => lock(&a).connect_done(),
                    Err(e) => lock(&a).connect_failed(e),
                }
                r
            });
        }
        self.take_inbox();
        lock(&link.a).changes.clear();
        Ok(out)
    }

    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.tasks.run(net, now_ms);
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.dispose_band(net);
        self.tasks.linger(net);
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
