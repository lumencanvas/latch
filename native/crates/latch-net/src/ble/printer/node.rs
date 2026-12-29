//! `thermal-printer`: src/renderer/registry/connectivity/thermal-printer/node.ts, on
//! `EscPosPrinterAdapter` (services/connections/adapters/).
//!
//! The picture is composed on a 2D canvas as the app composes it, the source drawn in at the print
//! width (or the text laid out in monospace), and read back with `getImageData`: the calls are the
//! app's, logged by the recorders and replayed exactly; the pixels are the canvas's
//! (`latch-canvas`, checked against Chrome's in `native/defs/canvas-pixels/printer-*`). They are
//! dithered and written in the printer's language ([`super::escpos`], [`super::protocols`]).
//!
//! The adapter finds the printer's service among those cheap printers use, then streams a print in
//! 100-byte chunks paced apart, holding while a cat printer asks to pause.
//!
//! Timing, as the browser has it: the connect runs off the frame, its result reaching the node
//! the frame after; a print's first chunk is written in the frame it's pressed (so the node says
//! it's printing), each sleep ending at the next frame.

use super::protocols::{
    JobOptions, PRINTER_PROTOCOLS, PrintStep, build_job, cat_flow_control, feed_job, protocol_from_name,
};
use crate::ble::adapter::{self, Adapter, Config, ServiceInfo, Shared, lock};
use crate::ble::profiles::normalize_uuid;
use crate::ble::task::{Io, Tasks};
use crate::ble::{Bluetooth, bound_id};
use latch_core::canvas::{Canvas2d, ImageData, Op, Prop};
use latch_core::gfx::{Gfx, texture_name};
use latch_core::net::{BleDevice, Net};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_round, js_trim, parse_int, to_js_string, to_number};
use latch_value::{Value, object, same_value, strict_eq};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

const CHUNK: usize = 100;
/// Longest a cat printer may hold a print paused before it's given up on.
const MAX_PAUSE_MS: f64 = 16_000.0;
const NOT_PAIRED: &str =
    "The printer isn't paired — press Pair device… (or open \"Add Bluetooth Device\") and choose it";
const NO_DEVICE: &str = "No device — click \"Pair device…\" to connect a printer";
const UNSUPPORTED: &str = "Web Bluetooth needs Chrome/Edge or the desktop app";

// ── The adapter ─────────────────────────────────────────────────────────────────────────────────

/// `TransportSpec`: a service a printer prints over, its characteristics' usual ids, and the
/// language spoken there. A 16-bit id is written as its hex, as `normalizeUuid` takes it.
struct Transport {
    key: &'static str,
    label: &'static str,
    services: &'static [&'static str],
    write: &'static [&'static str],
    notify: &'static [&'static str],
    /// A separate characteristic for picture data (the MXW01's AE03).
    data: &'static [&'static str],
    protocol: &'static str,
    /// ESC/POS over this transport needs `DC2 n` density first.
    density: bool,
}

const ISSC: &str = "49535343-fe7d-4ae5-8fa9-9fafd205e455";
const NUS: &str = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";

const fn transport(
    key: &'static str,
    label: &'static str,
    services: &'static [&'static str],
    write: &'static [&'static str],
    notify: &'static [&'static str],
    protocol: &'static str,
    density: bool,
) -> Transport {
    Transport { key, label, services, write, notify, data: &[], protocol, density }
}

/// `PRINTER_TRANSPORTS`, in the order they're tried: the vendor-specific services first, generic
/// serial bridges last.
const TRANSPORTS: [Transport; 7] = [
    Transport {
        data: &["ae03"],
        ..transport("cat", "Cat (AE30)", &["ae30", "af30"], &["ae01", "af01"], &["ae02", "af02"], "cat", false)
    },
    transport("phomemo", "Phomemo (FF00)", &["ff00"], &["ff02"], &["ff03", "ff01"], "phomemo", false),
    transport("fff0", "ESC/POS (FFF0)", &["fff0"], &["fff2"], &["fff1"], "escpos", true),
    transport("x18f0", "ESC/POS (18F0)", &["18f0"], &["2af1"], &["2af0"], "escpos", false),
    transport(
        "issc",
        "BLE serial (ISSC)",
        &[ISSC],
        &["49535343-8841-43f4-a8d4-ecbe34729bb3"],
        &["49535343-1e4d-4bd9-ba61-23c647249616"],
        "escpos",
        false,
    ),
    transport(
        "nus",
        "Nordic UART",
        &[NUS],
        &["6e400002-b5a3-f393-e0a9-e50e24dcca9e"],
        &["6e400003-b5a3-f393-e0a9-e50e24dcca9e"],
        "escpos",
        true,
    ),
    transport("hm10", "BLE serial (HM-10)", &["ffe0"], &["ffe1"], &["ffe1"], "escpos", false),
];

/// Services every device has that never carry print data (the last-resort search skips them).
const GENERIC_SERVICES: [&str; 4] = ["1800", "1801", "180a", "180f"];

fn same_uuid(a: &str, b: &str) -> bool {
    normalize_uuid(a) == normalize_uuid(b)
}

/// `NAME_TRANSPORT`: the ORGBRO X3 prints over the Nordic UART (`/^(X3|ORGBRO)/i`).
fn name_transport(name: &str) -> Option<&'static str> {
    let starts = |p: &str| name.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p));
    (starts("X3") || starts("ORGBRO")).then_some("nus")
}

/// `PREFERRED_SERVICE[protocolPick]`: the service a protocol chosen by hand points Auto at first.
/// The key is the value as a string, and a name `Object.prototype` has finds that member, which
/// is no service's key (kept, so a change from or to it counts as one).
fn preferred(pick: &Value) -> Option<String> {
    let key = to_js_string(pick);
    match key.as_str() {
        "luck" | "phomemo" => Some("phomemo".into()),
        "cat" | "mxw" => Some("cat".into()),
        k if object::inherited(k).is_some() => Some(format!("Object.prototype.{k}")),
        _ => None,
    }
}

/// The service a printer was found printing over, as the node reports it.
#[derive(Clone)]
struct Spec {
    label: String,
    protocol: &'static str,
    density: bool,
}

struct Found {
    spec: Spec,
    write: String,
    notify: Option<String>,
    data: Option<String>,
}

/// `pick(svc, spec)`: the usual write characteristic, or whatever on that service takes writes
/// (ids vary on some units); likewise for notifications; the data one only by its id.
fn pick(svc: &ServiceInfo, spec: Spec, write: &[&str], notify: &[&str], data: &[&str]) -> Option<Found> {
    let writable = |c: &&adapter::CharInfo| c.has("write") || c.has("writeWithoutResponse");
    let notifies = |c: &&adapter::CharInfo| c.has("notify") || c.has("indicate");
    let chars = &svc.characteristics;
    let w = chars
        .iter()
        .filter(writable)
        .find(|c| write.iter().any(|u| same_uuid(&c.uuid, u)))
        .or_else(|| chars.iter().find(writable))?;
    let n = chars
        .iter()
        .filter(notifies)
        .find(|c| notify.iter().any(|u| same_uuid(&c.uuid, u)))
        .or_else(|| chars.iter().find(notifies));
    let d = chars.iter().filter(writable).find(|c| data.iter().any(|u| same_uuid(&c.uuid, u)));
    Some(Found { spec, write: w.uuid.clone(), notify: n.map(|c| c.uuid.clone()), data: d.map(|c| c.uuid.clone()) })
}

/// A service id as the error and the last resort's label show it (`uuid.slice(4, 8)`).
fn short(uuid: &str) -> String {
    uuid.chars().skip(4).take(4).collect()
}

/// `resolveTransport(services)`: the configured transport, or the first one the printer has (the
/// one its name or the chosen protocol points to first). Failing those, on 'auto', whatever other
/// service takes writes, spoken to as ESC/POS.
fn resolve(services: &[ServiceInfo], pref: &Value, prefer: Option<&str>, name: &str) -> Option<Found> {
    let auto = matches!(pref, Value::Str(s) if s == "auto");
    let first = prefer.or_else(|| name_transport(name));
    // A stable sort putting `first` ahead: the rest keep their order.
    let order: Vec<&Transport> = if auto {
        let (lead, rest): (Vec<&Transport>, Vec<&Transport>) = TRANSPORTS.iter().partition(|t| Some(t.key) == first);
        lead.into_iter().chain(rest).collect()
    } else {
        TRANSPORTS.iter().filter(|t| matches!(pref, Value::Str(s) if s == t.key)).collect()
    };
    for t in order {
        let Some(svc) = services.iter().find(|s| t.services.iter().any(|u| same_uuid(&s.uuid, u))) else { continue };
        let spec = Spec { label: t.label.into(), protocol: t.protocol, density: t.density };
        if let Some(found) = pick(svc, spec, t.write, t.notify, t.data) {
            return Some(found);
        }
    }
    if !auto {
        return None;
    }
    services.iter().filter(|s| !GENERIC_SERVICES.iter().any(|u| same_uuid(&s.uuid, u))).find_map(|svc| {
        let spec = Spec { label: format!("Other service ({})", short(&svc.uuid)), protocol: "escpos", density: false };
        pick(svc, spec, &[], &[], &[])
    })
}

/// `setTimeout(r, ms)`'s delay as the recorder's fake timers take it, and Chrome but for a delay
/// past 2³¹ − 1 ms (the fake's 1, Chrome's wrapped): whole milliseconds, none below 0.
fn timeout(ms: f64) -> f64 {
    if ms > 2_147_483_647.0 {
        1.0
    } else if ms.is_nan() || ms <= 0.0 {
        0.0
    } else {
        ms.trunc()
    }
}

/// What the adapter knows past the base adapter's state, which its chains and the node share.
struct PrinterState {
    /// `config.transport` and `config.prefer`, as the adapter was made with.
    transport: Value,
    prefer: Option<String>,
    /// The printer's advertised name, once found.
    name: String,
    spec: Option<Spec>,
    write: Option<String>,
    data: Option<String>,
    paused: bool,
    printing: bool,
    /// `paceMs`: the delay after each chunk, set every frame.
    pace: f64,
}

#[derive(Clone)]
struct Link {
    a: Shared,
    s: Arc<Mutex<PrinterState>>,
    device_id: Value,
}

impl Link {
    fn st(&self) -> MutexGuard<'_, PrinterState> {
        self.s.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn disposed(&self) -> bool {
        lock(&self.a).disposed()
    }

    /// `ready`: connected, with a characteristic to print through.
    fn ready(&self) -> bool {
        lock(&self.a).status() == "connected" && self.st().write.is_some()
    }

    fn printing(&self) -> bool {
        self.st().printing
    }

    /// `printerProtocol`: its name decides first, then its service.
    fn printer_protocol(&self) -> &'static str {
        let s = self.st();
        protocol_from_name(&s.name).or(s.spec.as_ref().map(|t| t.protocol)).unwrap_or("escpos")
    }

    /// `doConnect`, with what `getDeviceById` found (it answers at once).
    async fn connect(self, io: Io, device: Option<BleDevice>) -> Result<(), String> {
        if self.disposed() {
            return Ok(());
        }
        let Some(device) = device else { return Err(NOT_PAIRED.into()) };
        self.st().name = device.name.unwrap_or_default();
        let (a, id) = (self.a.clone(), device.id);
        io.net(move |net| lock(&a).set_device(net, &id)).await;
        adapter::do_connect(self.a.clone(), io.clone()).await?;
        if self.disposed() {
            return Ok(());
        }
        let services = adapter::discover_services(self.a.clone(), io.clone()).await?;
        let found = {
            let s = self.st();
            resolve(&services, &s.transport, s.prefer.as_deref(), &s.name)
        };
        let Some(found) = found else {
            let seen = services.iter().map(|s| short(&s.uuid)).collect::<Vec<_>>().join(", ");
            let seen = if seen.is_empty() { "none".into() } else { seen };
            return Err(format!(
                "No printer service found (it shows: {seen}). Pair it again from \"Add Bluetooth Device\" so LATCH may use its services"
            ));
        };
        {
            let mut s = self.st();
            s.spec = Some(found.spec);
            s.write = Some(found.write);
            s.data = found.data;
            s.paused = false;
        }
        if let Some(n) = found.notify {
            // Not needed to print.
            let _ = adapter::subscribe(self.a.clone(), io.clone(), n, "raw".into()).await;
        }
        Ok(())
    }

    /// `print(job)`: each step written in paced chunks, then its pause; the chunks wait while a cat
    /// printer has asked to pause. A second print is refused; a disconnect aborts.
    async fn print(self, io: Io, job: Vec<PrintStep>) -> Result<(), String> {
        if !self.ready() {
            return Err("Printer not ready".into());
        }
        let pace = {
            let mut s = self.st();
            if s.printing {
                return Err("A print is already in progress".into());
            }
            s.printing = true;
            js_max(0.0, s.pace)
        };
        let r = self.stream(&io, job, pace).await;
        self.st().printing = false;
        r
    }

    async fn stream(&self, io: &Io, job: Vec<PrintStep>, pace: f64) -> Result<(), String> {
        for step in job {
            for chunk in step.bytes.chunks(CHUNK) {
                let mut waited = 0.0;
                while self.st().paused && waited < MAX_PAUSE_MS {
                    io.sleep(20.0).await;
                    waited += 20.0;
                }
                if self.disposed() || lock(&self.a).status() != "connected" {
                    return Err("Printer disconnected mid-print".into());
                }
                let to = {
                    let s = self.st();
                    match (&s.data, &s.write) {
                        (Some(d), _) if step.data => d.clone(),
                        (_, w) => w.clone().unwrap_or_default(),
                    }
                };
                adapter::write(self.a.clone(), io.clone(), to, Value::bytes(chunk.to_vec()), "raw".into(), true)
                    .await?;
                io.sleep(timeout(pace)).await;
            }
            if let Some(ms) = step.wait_ms.filter(|ms| *ms != 0.0 && !ms.is_nan()) {
                io.sleep(timeout(ms)).await;
            }
        }
        Ok(())
    }

    /// `feed(lines, protocol, width)`: `feedJob`, printed (an error, or a print going, refuses it).
    fn feed_job(lines: &Value, protocol: &str, width: f64) -> Result<Vec<PrintStep>, String> {
        // The MXW01's blank row is `new Uint8Array(Math.ceil(width / 8))`; no other uses the width.
        let cols = (width / 8.0).ceil();
        let cols = if cols.is_nan() { 0.0 } else { cols.trunc() };
        if protocol == "mxw" && !(0.0..=f64::from(u32::MAX)).contains(&cols) {
            return Err(format!("Invalid typed array length: {}", latch_value::number::number_to_string(cols)));
        }
        let width = if protocol == "mxw" { cols as usize * 8 } else { 0 };
        feed_job(protocol, to_number(lines), width)
    }
}

// ── Composing the picture ───────────────────────────────────────────────────────────────────────

/// The canvas every printer composes on (`work`): one, as the app's module has, let go at Stop.
/// (The app's second, which a texture is read back into, has no counterpart: the canvas draws the
/// texture itself.)
#[derive(Default)]
struct Scratch {
    work: Option<Canvas2d>,
}

impl latch_core::shared::Shared for Scratch {
    fn dispose_all(&mut self, net: &mut dyn Net) {
        if let (Some(c), Some(g)) = (self.work.take(), net.gfx()) {
            c.free(g);
        }
    }
}

fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// `sourceDims(input)` for what reaches a native node: a texture's size (a side it hasn't taken
/// from the other, a texture with no size a 512 square); nothing for anything else.
fn source_dims(g: &dyn Gfx, image: &Value) -> Option<(f64, f64)> {
    texture_name(image)?;
    Some(match g.texture_size(image) {
        Some((w, h)) if truthy(w) => (w, if truthy(h) { h } else { w }),
        _ => (512.0, 512.0),
    })
}

/// `isLiveSource(input)`: a texture with no size, or a render's output (re-read ten times a second).
fn is_live(g: &dyn Gfx, image: &Value) -> bool {
    texture_name(image).is_some()
        && (!g.texture_size(image).is_some_and(|(w, _)| truthy(w)) || g.is_render_target(image))
}

/// `composeSource(image, text, width, fontPx)` on the shared canvas: the source drawn in at the
/// print width over white, smoothed; else the text; else nothing. `None` too from a host without a
/// 2D canvas.
fn compose(
    work: &mut Option<Canvas2d>,
    g: &mut dyn Gfx,
    image: &Value,
    text: &str,
    width: f64,
    font_px: &Value,
) -> Result<Option<ImageData>, String> {
    if work.is_none() {
        *work = Canvas2d::new(g, "thermal-printer");
    }
    let Some(c) = work.as_mut() else { return Ok(None) };
    if let Some((dw, dh)) = source_dims(g, image).filter(|(dw, _)| *dw > 0.0) {
        let h = js_max(1.0, js_round(width * dh / dw));
        c.set_width(width);
        c.set_height(h);
        c.set(Prop::FillStyle, "#fff");
        c.op(Op::FillRect(0.0, 0.0, width, h));
        c.set(Prop::ImageSmoothingEnabled, true);
        c.set(Prop::ImageSmoothingQuality, "high");
        // `drawInput`: the app reads the texture back at its own size and draws that in.
        c.op(Op::DrawImage(image.clone(), 0.0, 0.0, width, h));
        return c.get_image_data(g, 0.0, 0.0, width, h).map(Some);
    }
    if js_trim(text).is_empty() {
        return Ok(None);
    }
    render_text(c, g, text, width, font_px).map(Some)
}

/// `renderText(canvas, text, width, fontPx)`: word-wrapped (each word measured as the line grows)
/// in `${fontPx}px monospace`, black on white, 8 px in from the edges.
fn render_text(
    c: &mut Canvas2d,
    g: &mut dyn Gfx,
    text: &str,
    width: f64,
    font_px: &Value,
) -> Result<ImageData, String> {
    const PAD: f64 = 8.0;
    let line_h = js_round(to_number(font_px) * 1.35);
    let font = format!("{}px monospace", to_js_string(font_px));
    c.set(Prop::Font, font.as_str());
    let mut lines: Vec<String> = Vec::new();
    for para in text.split('\n') {
        let mut line = String::new();
        for word in para.split(' ') {
            let trial = if line.is_empty() { word.to_owned() } else { format!("{line} {word}") };
            if c.measure_text(g, &trial) > width - PAD * 2.0 && !line.is_empty() {
                lines.push(std::mem::replace(&mut line, word.to_owned()));
            } else {
                line = trial;
            }
        }
        lines.push(line);
    }
    c.set_width(width);
    c.set_height(js_max(line_h, lines.len() as f64 * line_h + PAD * 2.0));
    let (w, h) = (f64::from(c.width()), f64::from(c.height()));
    c.set(Prop::FillStyle, "#fff");
    c.op(Op::FillRect(0.0, 0.0, w, h));
    c.set(Prop::FillStyle, "#000");
    c.set(Prop::Font, font);
    c.set(Prop::TextBaseline, "top");
    for (i, l) in lines.into_iter().enumerate() {
        c.op(Op::FillText(l, PAD, PAD + i as f64 * line_h));
    }
    c.get_image_data(g, 0.0, 0.0, w, h)
}

/// `Object.is` for what a picture is composed from. Arrays and objects are compared by what they
/// hold: a recording keeps no identity, and the grid hands a case one object every frame.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y.iter()).all(|(p, q)| same(p, q)),
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().zip(y.iter()).all(|((k, p), (l, q))| k == l && same(p, q))
        }
        _ => same_value(a, b),
    }
}

// ── The node ────────────────────────────────────────────────────────────────────────────────────

/// The `.catch`es of the connects and prints the executor set going: the message, with the
/// adapter it was for (one since replaced changes nothing).
type Inbox = Arc<Mutex<Vec<(Shared, String)>>>;

pub struct Printer {
    link: Option<Link>,
    tasks: Tasks,
    inbox: Inbox,
    /// The last frame's time (ms), on the timers' clock.
    now: f64,
    last_connect: f64,
    last_compose: f64,
    source: Option<ImageData>,
    /// `composedFrom`: the source, a texture's version, the text, the width and the font size.
    composed_from: Option<[Value; 5]>,
    width: f64,
    dither: Value,
    threshold: Value,
    /// A press's picture, waiting while the printer connects or prints: the latest press's. (The
    /// preview's Print button, the app's other press, has no counterpart: there's no preview.)
    pending: Option<ImageData>,
    last_print_high: bool,
    last_feed_high: bool,
    status: String,
    error: Value,
}

impl Default for Printer {
    fn default() -> Self {
        Printer {
            link: None,
            tasks: Tasks::default(),
            inbox: Inbox::default(),
            now: 0.0,
            last_connect: 0.0,
            last_compose: 0.0,
            source: None,
            composed_from: None,
            width: 384.0,
            dither: Value::from("floyd"),
            threshold: Value::Num(128.0),
            pending: None,
            last_print_high: false,
            last_feed_high: false,
            status: "idle".into(),
            error: Value::Null,
        }
    }
}

fn or(v: &Value, default: Value) -> Value {
    if v.is_nullish() { default } else { v.clone() }
}

/// A trigger's level: `true`, or a number above 0.
fn high(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n > 0.0,
        _ => false,
    }
}

fn image_data(d: &Option<ImageData>) -> Value {
    d.as_ref().map_or(Value::Null, |d| Value::Opaque(format!("handle:image-data#{}", d.id)))
}

impl Printer {
    fn emit(&self, out: &mut Outputs, connected: bool, ready: bool, printing: bool) {
        out.insert("connected".into(), Value::Bool(connected));
        out.insert("ready".into(), Value::Bool(ready));
        out.insert("printing".into(), Value::Bool(printing));
        out.insert("status".into(), Value::Str(self.status.clone()));
        out.insert("error".into(), self.error.clone());
        out.insert("_source".into(), image_data(&self.source));
        out.insert("_dither".into(), self.dither.clone());
        out.insert("_threshold".into(), self.threshold.clone());
        out.insert("_width".into(), Value::Num(self.width));
    }

    /// `compose(state)`: the picture now, on the shared canvas.
    fn compose(
        &mut self,
        ctx: &mut Ctx<'_>,
        at: f64,
        image: &Value,
        text: &str,
        font_size: &Value,
    ) -> Result<(), NodeError> {
        self.last_compose = at;
        let mut work = ctx.shared::<Scratch>().work.take();
        let made = match ctx.net().and_then(|n| n.gfx()) {
            Some(g) => compose(&mut work, g, image, text, self.width, font_size),
            None => Ok(None),
        };
        ctx.shared::<Scratch>().work = work;
        self.source = made.map_err(NodeError::new)?;
        Ok(())
    }

    /// The chains' `.catch`es, for this printer's adapter.
    fn take_inbox(&mut self) {
        let done = std::mem::take(&mut *self.inbox.lock().unwrap_or_else(PoisonError::into_inner));
        for (a, e) in done {
            if self.link.as_ref().is_some_and(|l| Arc::ptr_eq(&a, &l.a)) {
                self.error = Value::Str(e);
            }
        }
    }

    /// A chain whose rejection reports to the inbox (`.catch((e) => state.error = e.message)`).
    fn spawn_reported<F>(&mut self, net: &mut dyn Net, a: &Shared, chain: impl FnOnce(Io) -> F)
    where
        F: std::future::Future<Output = Result<(), String>> + Send + 'static,
    {
        let (a, inbox) = (a.clone(), self.inbox.clone());
        self.tasks.spawn(net, self.now, move |io| {
            let settled = chain(io);
            async move {
                if let Err(e) = settled.await {
                    inbox.lock().unwrap_or_else(PoisonError::into_inner).push((a, e));
                }
            }
        });
    }

    /// `disposePrinter`, then the fresh state the executor makes with no device bound: the picture
    /// and when it was composed kept, not what it was composed from.
    fn unbind(&mut self, net: &mut dyn Net) {
        if let Some(l) = self.link.take() {
            lock(&l.a).dispose(net);
        }
        self.last_connect = 0.0;
        self.composed_from = None;
        self.pending = None;
    }
}

impl Node for Printer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let device_id = bound_id(ctx);
        let transport = or(ctx.control("transport"), Value::from("auto"));
        let protocol_pick = or(ctx.control("protocol"), Value::from("auto"));
        let darkness = to_number(&or(ctx.control("darkness"), Value::Num(50.0)));
        // `Number(pace ?? 28) || 28`.
        let pace = match to_number(&or(ctx.control("pace"), Value::Num(28.0))) {
            n if truthy(n) => n,
            _ => 28.0,
        };
        let flip = matches!(ctx.control("flip"), Value::Bool(true));
        let prefer = preferred(&protocol_pick);
        let width = parse_int(&to_js_string(&or(ctx.control("width"), Value::from("384"))), 10.0);
        let dither = or(ctx.control("dither"), Value::from("floyd"));
        let threshold = or(ctx.control("threshold"), Value::Num(128.0));
        let font_size = or(ctx.control("fontSize"), Value::Num(24.0));
        let feed_lines = or(ctx.control("feedLines"), Value::Num(3.0));
        let input = |k: &str| ctx.inputs.get(k).cloned().unwrap_or(Value::Undefined);
        let (image, print, feed) = (input("image"), input("print"), input("feed"));
        let text = ctx.str("text", "");
        let timers_now = ctx.total_time * 1000.0;
        self.now = timers_now;
        self.width = width;
        self.dither = dither.clone();
        self.threshold = threshold.clone();

        // Between frames: the chains whose sleeps ended or answers landed, then the printer's
        // notifications (a cat printer's pause and resume) and a dropped link.
        if let Some(net) = ctx.net() {
            self.tasks.run(net, timers_now);
            self.take_inbox();
            if let Some(l) = &self.link {
                let notes = {
                    let mut ad = lock(&l.a);
                    ad.events(net, timers_now);
                    ad.changes.clear();
                    std::mem::take(&mut ad.notes)
                };
                for (_, bytes) in notes {
                    if let Some(p) = cat_flow_control(&bytes) {
                        l.st().paused = p;
                    }
                }
            }
        }

        let print_high = high(&print);
        let print_edge = ctx.take_press("print") || print_high && !self.last_print_high;
        self.last_print_high = print_high;
        let feed_high = high(&feed);
        let feed_edge = feed_high && !self.last_feed_high;
        self.last_feed_high = feed_high;

        // The picture, re-read when what it's made from changed (or the source is live), ten times
        // a second at most.
        let now_c = ctx.date_now();
        let mut composed_now = false;
        let (version, live) = match ctx.net().and_then(|n| n.gfx()) {
            Some(g) if texture_name(&image).is_some() => (g.texture_version(&image), is_live(g, &image)),
            _ => (0.0, false),
        };
        let from =
            [image.clone(), Value::Num(version), Value::from(text.as_str()), Value::Num(width), font_size.clone()];
        let changed = self.composed_from.as_ref().is_none_or(|b| from.iter().zip(b).any(|(x, y)| !same(x, y)));
        if (changed || live) && now_c - self.last_compose >= 100.0 {
            self.compose(ctx, now_c, &image, &text, &font_size)?;
            composed_now = true;
            self.composed_from = Some(from);
        }

        let mut out = Outputs::new();
        if !ctx.net().is_some_and(|n| n.ble_supported()) {
            self.status = "unsupported".into();
            self.error = Value::from(UNSUPPORTED);
            self.emit(&mut out, false, false, false);
            return Ok(out);
        }

        if !device_id.truthy() {
            if let Some(net) = ctx.net().filter(|_| self.link.is_some()) {
                self.unbind(net);
            }
            self.status = "no device".into();
            self.error = Value::from(NO_DEVICE);
            self.emit(&mut out, false, false, false);
            return Ok(out);
        }

        let now = ctx.date_now();
        let (bt, net, _) = ctx.shared_net::<Bluetooth>();
        let net = net.expect("Web Bluetooth is supported");
        let swap = self.link.as_ref().is_none_or(|l| {
            let s = l.st();
            !strict_eq(&l.device_id, &device_id) || !strict_eq(&s.transport, &transport) || s.prefer != prefer
        });
        if swap {
            if let Some(old) = self.link.take() {
                lock(&old.a).dispose(net);
            }
            let config = Config {
                service_uuid: Value::from(""),
                auto_reconnect: false,
                reconnect_delay: 2000.0,
                max_reconnect_attempts: 0,
            };
            let s = PrinterState {
                transport,
                prefer,
                name: String::new(),
                spec: None,
                write: None,
                data: None,
                paused: false,
                printing: false,
                pace,
            };
            self.link = Some(Link {
                a: adapter::shared(Adapter::new(config, bt.refs())),
                s: Arc::new(Mutex::new(s)),
                device_id: device_id.clone(),
            });
            self.last_connect = 0.0;
            self.error = Value::Null;
            // A print waiting for the printer before is not for this one.
            self.pending = None;
        }
        let link = self.link.clone().expect("a printer");
        // Between prints, without reconnecting.
        link.st().pace = pace;

        // A gesture-free connect, at most every two seconds, off the frame.
        let mut connecting = None;
        if lock(&link.a).can_connect() && now - self.last_connect >= 2000.0 {
            self.last_connect = now;
            lock(&link.a).start_connect();
            connecting = Some(bt.devices());
        }

        let status = lock(&link.a).status();
        let connected = status == "connected";
        let chosen = matches!(&protocol_pick, Value::Str(p) if PRINTER_PROTOCOLS.iter().any(|(v, _)| v == p));
        let protocol = match &protocol_pick {
            Value::Str(p) if chosen => p.clone(),
            _ => link.printer_protocol().to_owned(),
        };
        self.status = status.into();
        let line = if link.ready() {
            let s = link.st();
            let name = if s.name.is_empty() { "Printer" } else { &s.name };
            let label = PRINTER_PROTOCOLS.iter().find(|(v, _)| *v == protocol).map_or(protocol.as_str(), |(_, l)| l);
            let over = s.spec.as_ref().map_or("", |t| t.label.as_str());
            format!("{name} · {label} over {over}")
        } else {
            String::new()
        };
        out.insert("_printer".into(), Value::Str(line));

        // A press takes the picture there and then, and waits while the printer connects or
        // prints; a later press replaces it.
        if print_edge {
            if !composed_now {
                self.compose(ctx, now_c, &image, &text, &font_size)?;
            }
            if self.source.is_some() {
                self.pending.clone_from(&self.source);
            }
        }
        let net = ctx.net().expect("Web Bluetooth is supported");
        let mut printing = link.printing();
        if self.pending.is_some() && link.ready() && !printing {
            let src = self.pending.take().expect("a picture");
            let mode = match &dither {
                Value::Str(s) => s.as_str(),
                // No mode's name: Atkinson, as the comparisons fall through.
                _ => "",
            };
            let options = JobOptions {
                mode,
                threshold: to_number(&threshold),
                darkness,
                feed_lines: to_number(&feed_lines),
                density: link.st().spec.as_ref().is_some_and(|t| t.density),
                flip,
            };
            let job = build_job(&protocol, &src.rgba, src.width as usize, src.height as usize, &options)
                .map_err(NodeError::new)?;
            let l = link.clone();
            self.spawn_reported(net, &link.a, move |io| l.print(io, job));
            printing = true;
        }
        // Feed on a rising edge only, and never mid-print.
        if feed_edge
            && link.ready()
            && !printing
            && let Ok(job) = Link::feed_job(&feed_lines, &protocol, width)
        {
            let l = link.clone();
            self.tasks.spawn(net, timers_now, move |io| async move {
                let _ = l.print(io, job).await;
            });
            printing = true;
        }
        self.emit(&mut out, connected, link.ready(), printing);

        // The rest of `a.connect()`: `doConnect`, from `getDeviceById` on, and how it settles.
        if let Some(devices) = connecting {
            let l = link.clone();
            self.spawn_reported(net, &link.a, move |io| async move {
                let a = l.a.clone();
                let found = devices.find(io.clone(), device_id).await;
                let r = l.connect(io, found).await;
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
        if let Some(l) = self.link.take() {
            lock(&l.a).dispose(net);
        }
        self.tasks.linger(net);
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Printer>("thermal-printer")];

#[cfg(test)]
mod tests {
    use super::*;

    fn char(uuid: &str, props: &[&str]) -> adapter::CharInfo {
        adapter::CharInfo { uuid: normalize_uuid(uuid), properties: props.iter().map(|p| (*p).to_owned()).collect() }
    }

    fn service(uuid: &str, chars: Vec<adapter::CharInfo>) -> ServiceInfo {
        ServiceInfo { uuid: normalize_uuid(uuid), characteristics: chars }
    }

    #[test]
    fn transports_are_tried_in_order_the_name_or_protocol_first() {
        let both = [
            service("ae30", vec![char("ae01", &["write"])]),
            service("ff00", vec![char("ff02", &["write"]), char("ff03", &["notify"])]),
        ];
        let auto = Value::from("auto");
        let label = |f: Option<Found>| f.map(|f| f.spec.label);
        assert_eq!(label(resolve(&both, &auto, None, "D1")).as_deref(), Some("Cat (AE30)"));
        assert_eq!(label(resolve(&both, &auto, Some("phomemo"), "D1")).as_deref(), Some("Phomemo (FF00)"));
        // A protocol whose name `Object.prototype` has points nowhere.
        assert_eq!(preferred(&Value::from("toString")).as_deref(), Some("Object.prototype.toString"));
        assert_eq!(
            label(resolve(&both, &auto, Some("Object.prototype.toString"), "D1")).as_deref(),
            Some("Cat (AE30)")
        );
        let x3 = [
            service("ff00", vec![char("ff02", &["write"])]),
            service(NUS, vec![char(&NUS.replace("0001", "0002"), &["write"])]),
        ];
        assert_eq!(label(resolve(&x3, &auto, None, "x3 pods")).as_deref(), Some("Nordic UART"));
        // Set by hand: that one or none; a number is no transport's name.
        assert!(resolve(&both, &Value::from("hm10"), None, "").is_none());
        assert!(resolve(&both, &Value::Num(0.0), None, "").is_none());
        // The last resort skips the services every device has.
        let odd = [
            service("1800", vec![char("2a00", &["read", "write"])]),
            service("1815", vec![char("2a56", &["writeWithoutResponse"])]),
        ];
        let f = resolve(&odd, &auto, None, "").expect("the other service");
        assert_eq!((f.spec.label.as_str(), f.write), ("Other service (1815)", normalize_uuid("2a56")));
    }

    #[test]
    fn delays_are_whole_milliseconds() {
        assert_eq!([timeout(28.7), timeout(-1.0), timeout(f64::NAN), timeout(3e9)], [28.0, 0.0, 0.0, 1.0]);
        // The MXW01's blank row is as wide as a print's: a width past what a row may have refuses
        // the feed, as the browser's typed array does.
        assert!(Link::feed_job(&Value::Num(1.0), "mxw", -9.0).is_err());
        assert_eq!(Link::feed_job(&Value::Num(0.0), "mxw", f64::NAN).unwrap()[1].bytes.len(), 0);
    }
}
