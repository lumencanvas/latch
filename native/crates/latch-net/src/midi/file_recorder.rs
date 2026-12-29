//! `midi-file-recorder`: src/renderer/registry/connectivity/midi-file-recorder/node.ts. A take
//! of what a MIDI controller plays and the notes wired in, written as a .mid
//! ([`super::song::Take`], `SongRecorder`), then downloaded ([`Net::save_file`]) and/or added to
//! the library ([`Net::asset_add`]).
//!
//! The app writes a take Stop ended after its frame (`finish` past its first `await`) and before
//! the next: the next frame shows it written (`done`, the status) and holds the calls. Here the
//! file is made at Stop, named at Stop's `Date.now()` as the app names it, and handed over at the
//! start of the next frame, or at Stop of the flow. A take Stop of the flow ends is written then,
//! on the last frame's clocks (a dispose has none).

use super::song::Take;
use super::{Listener, Message, io};
use latch_core::net::{NO_LIBRARY, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_nodes_pure::files::file_name_for;
use latch_value::Value;
use latch_value::number::js_round;

pub const NODES: &[Ported] = &[Ported::new::<MidiFileRecorder>("midi-file-recorder")];

const DEFAULT_NAME: &str = "latch-midi-{date}-{time}";

/// `settings(s)`: what the controls say, read raw as the app reads its control map.
#[derive(Clone)]
struct Settings {
    bpm: f64,
    name: String,
    auto_download: bool,
    to_assets: bool,
}

impl Settings {
    fn of(ctx: &Ctx<'_>) -> Settings {
        let get = |k: &str| ctx.controls.get(k);
        Settings {
            bpm: match get("bpm") {
                Some(Value::Num(n)) if n.is_finite() => n.clamp(20.0, 300.0),
                _ => 120.0,
            },
            name: match get("filename") {
                Some(Value::Str(s)) => s.clone(),
                _ => DEFAULT_NAME.into(),
            },
            auto_download: !matches!(get("autoDownload"), Some(Value::Bool(false))),
            to_assets: matches!(get("toAssets"), Some(Value::Bool(true))),
        }
    }
}

impl Default for Settings {
    fn default() -> Settings {
        Settings { bpm: 120.0, name: DEFAULT_NAME.into(), auto_download: true, to_assets: false }
    }
}

/// A take made into a file at Stop, handed over after the frame: its name, its bytes (or why
/// bellows couldn't write them), and where it goes.
struct Written {
    name: String,
    file: Result<Vec<u8>, String>,
    settings: Settings,
}

/// A take on its way into the library: its name, and what else was done with it.
struct Adding {
    ticket: Ticket,
    name: String,
    done: Vec<&'static str>,
}

/// `isHigh`.
fn is_high(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Bool(true))) || matches!(v, Some(Value::Num(n)) if *n > 0.0)
}

/// `RecorderState`.
pub struct MidiFileRecorder {
    /// The device listened to ('' = every input; `None` = not listening).
    device: Option<String>,
    listener: Option<Listener>,
    take: Option<Take>,
    /// The take Stop ended this frame, written after it.
    written: Option<Written>,
    adding: Vec<Adding>,
    /// The last take written, for Save: its name and its bytes.
    last: Option<(String, Vec<u8>)>,
    done_next: bool,
    status: String,
    /// The wired note held through Gate, if any.
    gate_note: Option<u8>,
    record_high: bool,
    stop_high: bool,
    /// The last frame's controls, `performance.now()` and `new Date()`: what Stop of the flow
    /// finishes a take with.
    settings: Settings,
    now: f64,
    date: f64,
}

impl Default for MidiFileRecorder {
    fn default() -> MidiFileRecorder {
        MidiFileRecorder {
            device: None,
            listener: None,
            take: None,
            written: None,
            adding: Vec::new(),
            last: None,
            done_next: false,
            status: "ready".into(),
            gate_note: None,
            record_high: false,
            stop_high: false,
            settings: Settings::default(),
            now: 0.0,
            date: f64::NAN,
        }
    }
}

impl MidiFileRecorder {
    /// `startTake(s)`.
    fn start_take(&mut self, ctx: &mut Ctx<'_>) {
        if self.take.is_some() {
            return;
        }
        self.take = Some(Take::new(ctx.performance_now()));
        self.gate_note = None;
        self.status = "recording".into();
    }

    /// `finish` up to its first `await`: an empty take says so at once; any other is made into a
    /// file named at `date`, handed over by [`MidiFileRecorder::hand_over`].
    fn finish(
        &mut self,
        take: &Take,
        settings: Settings,
        end: f64,
        date: impl FnOnce() -> f64,
        zone: &latch_core::TimeZone,
    ) {
        if take.events.is_empty() {
            self.status = "nothing played: no file made".into();
            self.done_next = true;
            return;
        }
        let name = file_name_for(&settings.name, "mid", date(), zone);
        let track = name.strip_suffix(".mid").unwrap_or(&name);
        let file = take.write(settings.bpm, end, track);
        self.written = Some(Written { name, file, settings });
    }

    /// `finish` after its `await`: downloaded, added to the library, or kept for Save.
    fn hand_over(&mut self, w: Written, mut net: Option<&mut dyn Net>) {
        let bytes = match w.file {
            Ok(b) => b,
            Err(e) => return self.failed(&e),
        };
        self.last = Some((w.name.clone(), bytes.clone()));
        let mut done = Vec::new();
        if w.settings.auto_download {
            if let Some(n) = net.as_deref_mut() {
                n.save_file(&w.name, &bytes);
            }
            done.push("saved");
        }
        if w.settings.to_assets {
            let Some(n) = net else { return self.failed(NO_LIBRARY) };
            let ticket = n.asset_add(&w.name, "audio/midi", &bytes);
            self.adding.push(Adding { ticket, name: w.name, done });
            return self.land_added(n);
        }
        self.finished(&w.name, &done);
    }

    /// The takes the library has now, or wouldn't have.
    fn land_added(&mut self, net: &mut dyn Net) {
        for mut a in std::mem::take(&mut self.adding) {
            match net.asset_added(a.ticket) {
                None => self.adding.push(a),
                Some(Ok(_)) => {
                    a.done.push("added to assets");
                    self.finished(&a.name, &a.done);
                }
                Some(Err(e)) => self.failed(&e),
            }
        }
    }

    fn finished(&mut self, name: &str, done: &[&str]) {
        self.status = if done.is_empty() {
            format!("recorded {name}: press Save")
        } else {
            format!("{name}: {}", done.join(", "))
        };
        self.done_next = true;
    }

    fn failed(&mut self, message: &str) {
        self.status = format!("failed: {message}");
        self.done_next = true;
    }
}

impl Node for MidiFileRecorder {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if let Some(net) = ctx.net() {
            self.land_added(net);
        }
        // The take Stop ended last frame, written since.
        if let Some(w) = self.written.take() {
            self.hand_over(w, ctx.net());
        }
        let settings = Settings::of(ctx);
        self.settings = settings.clone();
        let now = ctx.performance_now();
        self.now = now;
        self.date = ctx.new_date();
        let midi = ctx.str("source", "midi") == "midi";
        let in_device = ctx.str("inDevice", "");

        let mut io = io(ctx);
        // What the listener heard since the last frame, stamped as its handler took it then: the
        // event's own time, never later than then; then when it has none.
        if let (Some(l), Some(io)) = (self.listener.as_mut(), io.as_mut()) {
            for (m, at, _) in l.take(io.net) {
                if let Some(take) = self.take.as_mut() {
                    take.add(&m, if at > 0.0 { at.min(now) } else { now });
                }
            }
        }
        let supported = io.as_ref().is_some_and(|io| io.net.midi_supported());
        let device = (midi && supported).then_some(in_device);
        if device != self.device {
            if let (Some(l), Some(io)) = (self.listener.as_mut(), io.as_mut()) {
                l.close(io.net);
            }
            self.listener = match (&device, io.as_mut()) {
                (Some(d), Some(io)) => Some(Listener::new(io, d)),
                _ => None,
            };
            self.device = device;
        }

        let record_in = is_high(ctx.inputs.get("record"));
        let stop_in = is_high(ctx.inputs.get("stop"));
        let record = ctx.take_press("record");
        let stop = ctx.take_press("stop");
        if record || record_in && !self.record_high {
            self.start_take(ctx);
        }
        if (stop || stop_in && !self.stop_high)
            && let Some(mut take) = self.take.take()
        {
            if let Some(note) = self.gate_note.take() {
                take.add(&Message::NoteOff { channel: 0, note, velocity: 0 }, now);
            }
            let end = ctx.performance_now();
            let zone = ctx.time_zone().clone();
            self.finish(&take, settings, end, || ctx.date_now(), &zone);
        }
        self.record_high = record_in;
        self.stop_high = stop_in;
        if ctx.take_press("save") {
            self.status = match &self.last {
                Some((name, bytes)) => {
                    if let Some(net) = ctx.net() {
                        net.save_file(name, bytes);
                    }
                    format!("{name}: saved")
                }
                None => "nothing recorded yet".into(),
            };
        }

        // Wired notes: Gate on starts Note, off (or a new note while held) ends it.
        if let Some(take) = self.take.as_mut() {
            let gate = is_high(ctx.inputs.get("gate"));
            let note = js_round(ctx.num("note", 60.0)).clamp(0.0, 127.0) as u8;
            let raw = if ctx.inputs.contains_key("velocity") { ctx.num("velocity", 0.8) } else { 0.8 };
            let velocity = js_round(if raw > 1.0 { raw } else { raw * 127.0 }).clamp(1.0, 127.0) as u8;
            if let Some(held) = self.gate_note
                && (!gate || note != held)
            {
                take.add(&Message::NoteOff { channel: 0, note: held, velocity: 0 }, now);
                self.gate_note = None;
            }
            if gate && self.gate_note.is_none() {
                take.add(&Message::NoteOn { channel: 0, note, velocity }, now);
                self.gate_note = Some(note);
            }
        }

        let done = std::mem::take(&mut self.done_next);
        let mut out = Outputs::new();
        let mut set = |k: &str, v: Value| {
            out.insert(k.into(), v);
        };
        set("recording", Value::Bool(self.take.is_some()));
        set("seconds", Value::Num(self.take.as_ref().map_or(0.0, |t| (now - t.started_at) / 1000.0)));
        set("events", Value::Num(self.take.as_ref().map_or(0.0, |t| t.events.len() as f64)));
        set("file", Value::from(self.last.as_ref().map_or("", |(name, _)| name.as_str())));
        set("done", Value::Num(if done { 1.0 } else { 0.0 }));
        set("status", Value::from(self.status.as_str()));
        if let Some(e) = self.listener.as_ref().map(Listener::error).filter(|e| !e.is_empty()) {
            set("_error", Value::from(e));
        }
        Ok(out)
    }

    /// Stop or delete: the listener closed, a take Stop ended handed over, and one still going
    /// finished and written (on the last frame's clocks), its held notes released.
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(mut l) = self.listener.take() {
            l.close(net);
        }
        if let Some(w) = self.written.take() {
            self.hand_over(w, Some(&mut *net));
        }
        if let Some(take) = self.take.take() {
            let (end, date) = (self.now, self.date);
            self.finish(&take, self.settings.clone(), end, || date, latch_core::TimeZone::system());
            if let Some(w) = self.written.take() {
                self.hand_over(w, Some(net));
            }
        }
    }
}
