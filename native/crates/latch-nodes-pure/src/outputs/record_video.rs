//! `record-video` (registry/outputs/record-video/node.ts): the wired texture (drawn on the node's
//! canvas every frame) or the latest output, recorded with LATCH's sound to a video file
//! ([`Net::record_start`]), or as a PNG sequence zipped as it's taken ([`Net::record_png`], then
//! FFmpeg's stored zip, [`stored_zip`]).
//!
//! In a browser the app holds the takes, its buttons working whether the flow plays or not, and the
//! node gives it each frame ([`Net::take_frame`]). Alone, the rest of this is the node's:
//!
//! A take's file comes as a later frame begins (or at once for the Stop button, which waits for
//! it), then is named, kept, and saved when Auto-download is on. What the app keeps per node
//! (`recordVideoState`) is this module's, so a take finishing after its node is gone (Stop, or
//! deleted) still lands and saves, as the app's does. A native host has no folder picker, so a PNG
//! sequence is always a zip; and no output surface is drawn into a canvas yet, so with nothing
//! wired there's nothing to record.

use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

use latch_core::canvas::{CanvasId, Op};
use latch_core::clock::Clock;
use latch_core::gfx::effect_source;
use latch_core::net::{Net, RecordAsk, TakeFrame, TakePicture, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, TimeZone};
use latch_value::number::{js_max, js_min};
use latch_value::{Blob, Map, Value};

use super::capture::{audio_stream_of, extension_for, file_name_for, release_audio, typed_bool, typed_num, typed_str};
use crate::ffmpeg::stored_zip;

pub const NODES: &[Ported] = &[Ported::new::<RecordVideo>("record-video").faked_tests("they mock the recorder")];

const DEFAULT_NAME: &str = "latch-{date}-{time}";
const NOTHING: &str = "nothing to record yet: play the flow with an output, or wire a texture";
/// `MAX_ZIP_BYTES`.
const MAX_ZIP_BYTES: usize = 1024 * 1024 * 1024;

/// A PNG sequence (`createPngSequence`), into a zip.
#[derive(Default)]
struct Png {
    frames: u32,
    /// The frame being encoded: its PNG's ticket and its name.
    busy: Option<(Ticket, String)>,
    stopped: bool,
    error: Option<String>,
    files: Vec<(String, Vec<u8>)>,
    /// `Date.now()` as each file was added (its header's time).
    added: Vec<f64>,
    bytes: usize,
}

enum Kind {
    Video { take: Ticket, mime: String },
    Png(Png),
}

struct Take {
    kind: Kind,
    audio: Option<(String, String)>,
    started_at: f64,
    /// PNG: when the next frame is due (ms).
    next_frame_at: f64,
}

/// `RecorderState`.
struct State {
    /// Which of the node's states this is: one made after a Stop is another.
    life: u64,
    take: Option<Take>,
    canvas: Option<CanvasId>,
    /// The canvas's size, as last set (a new one is 300 × 150).
    size: (f64, f64),
    last: Option<(Arc<Blob>, String)>,
    last_name: String,
    done_next: bool,
    status: String,
    /// The latest control values, for the buttons and for finishing on Stop.
    controls: Option<Map>,
}

/// A take being finished (`finish(s, take, name, autoDownload)`): waiting for its file.
struct Finishing {
    node: String,
    life: u64,
    take: Take,
    name: String,
    auto: bool,
    file: Option<Arc<Blob>>,
}

/// The module: each node's state, the takes finishing, and the PNGs and files asked for, in the
/// order asked (as they land).
#[derive(Default)]
pub struct Recorders {
    states: HashMap<String, State>,
    finishing: Vec<Finishing>,
    asked: VecDeque<Ticket>,
    lives: u64,
    zone: Option<TimeZone>,
}

/// A reader of `Date.now()` where a take finishes: in a run, between frames, or at Stop.
type Now<'a> = &'a mut dyn FnMut(&mut dyn Net) -> f64;

/// How a take is finished: its file's name template, whether it's saved, and whether a button
/// waits for it (the Stop button's action awaits `finish`).
struct Wait {
    name: String,
    auto: bool,
    button: bool,
}

impl Recorders {
    fn zone(&self) -> TimeZone {
        self.zone.clone().unwrap_or_else(TimeZone::utc)
    }

    fn state(&mut self, id: &str) -> &mut State {
        if !self.states.contains_key(id) {
            let s = self.fresh();
            self.states.insert(id.to_owned(), s);
        }
        self.states.get_mut(id).expect("made")
    }

    fn fresh(&mut self) -> State {
        self.lives += 1;
        State {
            life: self.lives,
            take: None,
            canvas: None,
            size: (300.0, 150.0),
            last: None,
            last_name: String::new(),
            done_next: false,
            status: "ready".into(),
            controls: None,
        }
    }

    /// `finish(s, take, name, autoDownload)` begun: a video's recorder stopped (its file to come),
    /// a sequence stopped (zipped now unless a frame is still encoding). Done at once if it can be.
    fn finish(&mut self, node: &str, life: u64, take: Take, wait: Wait, net: &mut dyn Net, now: Now<'_>) {
        let Wait { name, auto, button } = wait;
        let mut f = Finishing { node: node.to_owned(), life, take, name, auto, file: None };
        match &mut f.take.kind {
            Kind::Video { take, .. } => {
                let ticket = net.record_stop(*take, button);
                *take = ticket;
                // A button waits for the file, which comes at once.
                match net.record_answer(ticket).filter(|_| button) {
                    Some(file) => f.file = file,
                    None => self.asked.push_back(ticket),
                }
            }
            Kind::Png(png) => {
                png.stopped = true;
                if png.busy.is_none() {
                    f.file = Some(zip_of(png, net, now, &self.zone()));
                }
            }
        }
        self.finishing.push(f);
    }

    /// The takes whose files are here, done (`finish`'s rest), in the order begun.
    fn complete(&mut self, net: &mut dyn Net, now: Now<'_>) {
        let zone = self.zone();
        let mut i = 0;
        while i < self.finishing.len() {
            if self.finishing[i].file.is_none() {
                i += 1;
                continue;
            }
            let f = self.finishing.remove(i);
            let file = f.file.expect("checked");
            let (ext, status) = match &f.take.kind {
                Kind::Png(png) => ("zip", png.error.clone().unwrap_or_else(|| format!("saved {} frames", png.frames))),
                Kind::Video { mime, .. } => {
                    let ty = if file.mime.is_empty() { mime.as_str() } else { file.mime.as_str() };
                    (extension_for(ty), String::new())
                }
            };
            let name = file_name_for(&f.name, ext, now(net), &zone);
            let status = match &f.take.kind {
                Kind::Png(_) => status,
                Kind::Video { .. } if f.auto => format!("saved {name}"),
                Kind::Video { .. } => format!("recorded {name}: press Save"),
            };
            if f.auto {
                net.save_file(&name, &file.bytes);
            }
            release_audio(net, f.take.audio);
            if let Some(s) = self.states.get_mut(&f.node).filter(|s| s.life == f.life) {
                s.last = Some((file, name.clone()));
                s.last_name = name;
                s.status = status;
                s.done_next = true;
            }
        }
    }

    /// What landed (a frame's PNG, a take's file), in the order asked, and what it set going.
    fn settle(&mut self, net: &mut dyn Net) {
        while let Some(&ticket) = self.asked.front() {
            let Some(answer) = net.record_answer(ticket) else { break };
            self.asked.pop_front();
            let zone = self.zone();
            let mut between = |n: &mut dyn Net| n.record_date_between_frames();
            // A live take's frame.
            if let Some(png) = self.states.values_mut().find_map(|s| match s.take.as_mut().map(|t| &mut t.kind) {
                Some(Kind::Png(p)) if p.busy.as_ref().is_some_and(|b| b.0 == ticket) => Some(p),
                _ => None,
            }) {
                landed(png, answer, net, &mut between);
                continue;
            }
            let Some(f) = self.finishing.iter_mut().find(|f| match &f.take.kind {
                Kind::Video { take, .. } => *take == ticket,
                Kind::Png(p) => p.busy.as_ref().is_some_and(|b| b.0 == ticket),
            }) else {
                continue;
            };
            match &mut f.take.kind {
                Kind::Video { .. } => f.file = answer,
                Kind::Png(png) => {
                    landed(png, answer, net, &mut between);
                    f.file = Some(zip_of(png, net, &mut between, &zone));
                }
            }
            self.complete(net, &mut between);
        }
    }
}

/// A frame's PNG landed: written into the zip (`write`), its header's time read now.
fn landed(png: &mut Png, answer: Option<Arc<Blob>>, net: &mut dyn Net, now: Now<'_>) {
    let (_, name) = png.busy.take().expect("a frame encoding");
    let Some(blob) = answer else { return };
    if png.bytes + blob.bytes.len() > MAX_ZIP_BYTES {
        png.error = Some("Stopped: the zip reached 1 GB. Record to a folder for longer sequences.".into());
        png.stopped = true;
        return;
    }
    png.added.push(now(net));
    png.bytes += blob.bytes.len();
    png.files.push((name, blob.bytes.clone()));
}

/// `zipper().end()`: the frames' stored zip, the central directory's times read now.
fn zip_of(png: &Png, net: &mut dyn Net, now: Now<'_>, zone: &TimeZone) -> Arc<Blob> {
    let mut added = png.added.iter().copied();
    let mut read = || added.next().unwrap_or_else(|| now(net));
    Arc::new(Blob { mime: "application/zip".into(), bytes: stored_zip(&png.files, &mut read, zone) })
}

impl Shared for Recorders {
    fn frame_start(&mut self, net: &mut dyn Net, now_ms: f64) {
        net.record_frame_start(now_ms);
    }

    /// Stop: every take finishes and is saved (with Auto-download off it would be lost with the
    /// node's state), each canvas emptied.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        let ids: Vec<String> = self.states.keys().cloned().collect();
        self.dispose(&ids, net);
    }

    /// A deleted node's state, as at Stop.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let ids: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        self.dispose(&ids, net);
    }
}

impl Recorders {
    fn dispose(&mut self, ids: &[String], net: &mut dyn Net) {
        // Stop and a deletion come between frames: what they set going reads the wall clock.
        let mut now = |n: &mut dyn Net| n.record_date_between_frames();
        for id in ids {
            let Some(mut s) = self.states.remove(id) else { continue };
            if let Some(take) = s.take.take() {
                let name = typed_str(s.controls.as_ref(), None, "filename", DEFAULT_NAME);
                self.finish(id, s.life, take, Wait { name, auto: true, button: false }, net, &mut now);
            }
            if let (Some(c), Some(g)) = (s.canvas, net.gfx()) {
                g.canvas_draw(c, &[Op::Width(0.0), Op::Height(0.0)]);
                g.canvas_free(c);
            }
        }
        self.complete(net, &mut now);
    }
}

/// The settings a take starts with: the executor's `ctx` reads, or a button's (`controlsFor`).
struct Settings {
    fps: f64,
    png: bool,
    sound: bool,
    quality: f64,
}

#[derive(Default)]
pub struct RecordVideo;

impl RecordVideo {
    /// `startTake(ctx, s, canvas, audioNode)`.
    fn start(
        s: &mut State,
        set: &Settings,
        canvas: Option<CanvasId>,
        audio: &Value,
        net: &mut dyn Net,
        clock: &mut dyn Clock,
    ) {
        if s.take.is_some() {
            return;
        }
        let fps = js_max(1.0, js_min(60.0, set.fps));
        let Some(canvas) = canvas else {
            s.status = NOTHING.into();
            return;
        };
        if set.png {
            let started_at = clock.performance_now();
            s.take = Some(Take { kind: Kind::Png(Png::default()), audio: None, started_at, next_frame_at: 0.0 });
            s.status = "recording frames".into();
            return;
        }
        // A wired value that isn't sound throws as it's connected, which the take's `try` shows.
        let stream = if set.sound {
            match audio_stream_of(net, audio) {
                Ok(stream) => stream,
                Err(e) => {
                    s.status = format!("can't record: {e}");
                    return;
                }
            }
        } else {
            None
        };
        let tracks: Vec<String> = stream.iter().map(|(_, d)| d.clone()).collect();
        let ask = RecordAsk {
            canvas: Some((canvas, fps, s.size.0, s.size.1)),
            audio: &tracks,
            video_bits: Some(js_max(1.0, set.quality) * 1_000_000.0),
        };
        match net.record_start(&ask) {
            Ok((take, mime)) => {
                let started_at = clock.performance_now();
                s.take = Some(Take { kind: Kind::Video { take, mime }, audio: stream, started_at, next_frame_at: 0.0 });
                s.status = "recording".into();
            }
            Err(message) => {
                release_audio(net, stream);
                s.status = format!("can't record: {message}");
            }
        }
    }
}

/// `blitToCanvas(texture, canvas)`: sized to the texture where it isn't already, cleared, and the
/// texture drawn over it; nothing for a texture with a side of 0.
fn blit(g: &mut dyn latch_core::gfx::Gfx, s: &mut State, canvas: CanvasId, texture: &Value) {
    let Some((w, h)) = g.texture_size(texture) else { return };
    if w == 0.0 || h == 0.0 || w.is_nan() || h.is_nan() {
        return;
    }
    let mut ops = Vec::new();
    if s.size.0 != w {
        ops.push(Op::Width(w));
    }
    if s.size.1 != h {
        ops.push(Op::Height(h));
    }
    s.size = (w, h);
    ops.push(Op::ClearRect(0.0, 0.0, w, h));
    ops.push(Op::DrawImage(texture.clone(), 0.0, 0.0, w, h));
    g.canvas_draw(canvas, &ops);
}

/// The wired texture copied to the node's canvas (as it was last, if it can't be drawn); none
/// without one.
fn wired_canvas(net: &mut dyn Net, id: &str, s: &mut State, texture: &Value) -> Option<CanvasId> {
    if !texture.truthy() {
        return None;
    }
    if let Some(g) = net.gfx()
        && let Some((tex, ..)) = effect_source(g, id, texture)
    {
        if s.canvas.is_none() {
            s.canvas = g.canvas_new(id);
        }
        if let Some(c) = s.canvas {
            blit(g, s, c, &tex);
        }
    }
    s.canvas
}

impl Node for RecordVideo {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let record_pressed = ctx.take_press("record");
        let stop_pressed = ctx.take_press("stop");
        let save_pressed = ctx.take_press("save");
        let controls = ctx.controls.clone();
        let texture = ctx.input("texture").clone();
        let audio_in = ctx.input("audio").clone();
        let set = Settings {
            fps: ctx.num("fps", 30.0),
            png: ctx.str("format", "auto") == "png",
            sound: ctx.bool("sound", true),
            quality: ctx.num("quality", 8.0),
        };
        let name = ctx.str("filename", DEFAULT_NAME);
        let auto = ctx.bool("autoDownload", true);
        let record = ctx.trig("record");
        let stop = ctx.trig("stop");
        let (module, net, clock) = ctx.shared_net::<Recorders>();
        let (Some(net), Some(clock)) = (net, clock) else {
            return Err(NodeError::new("record-video runs with a host"));
        };
        if net.holds_takes() {
            let video = TakePicture {
                canvas: wired_canvas(net, &id, module.state(&id), &texture),
                fps: set.fps,
                format: (if set.png { "png" } else { "auto" }).into(),
                sound: set.sound,
                quality: set.quality,
                file_name: name,
                auto_download: auto,
            };
            let frame = TakeFrame { record, stop, audio: &audio_in, controls: &controls, video: Some(video) };
            let take = net.take_frame(&id, &frame).map_err(NodeError::new)?;
            let mut out = take.outputs();
            // The take itself, after its file's name.
            let at = out.get_index_of("file").map_or(out.len(), |i| i + 1);
            out.shift_insert(at, "take".into(), take.take);
            return Ok(out);
        }
        module.zone = Some(clock.time_zone().clone());
        // What landed since: each file's continuation, before anything reads the state.
        module.settle(net);

        // The buttons (actions), which run before the frame, on the frame's controls.
        if record_pressed && module.states.get(&id).is_none_or(|s| s.take.is_none()) {
            let s = module.state(&id);
            let last = s.controls.clone();
            let (l, g) = (last.as_ref(), Some(&controls));
            let set = Settings {
                fps: typed_num(l, g, "fps", 30.0),
                png: typed_str(l, g, "format", "auto") == "png",
                sound: typed_bool(l, g, "sound", true),
                quality: typed_num(l, g, "quality", 8.0),
            };
            let canvas = s.canvas;
            RecordVideo::start(s, &set, canvas, &Value::Null, net, &mut *clock);
        }
        if stop_pressed
            && let Some(s) = module.states.get_mut(&id)
            && let Some(take) = s.take.take()
        {
            let last = s.controls.clone();
            let (l, g) = (last.as_ref(), Some(&controls));
            let wait = Wait {
                name: typed_str(l, g, "filename", DEFAULT_NAME),
                auto: typed_bool(l, g, "autoDownload", true),
                button: true,
            };
            let life = s.life;
            module.finish(&id, life, take, wait, net, &mut |_: &mut dyn Net| clock.date_now());
            module.complete(net, &mut |_: &mut dyn Net| clock.date_now());
        }
        if save_pressed && let Some((file, name)) = module.states.get(&id).and_then(|s| s.last.clone()) {
            net.save_file(&name, &file.bytes);
        }

        let s = module.state(&id);
        s.controls = Some(controls);
        // `sourceCanvas`: the wired texture copied into the node's canvas, or the latest output
        // (none natively).
        let canvas = wired_canvas(net, &id, s, &texture);

        if record {
            RecordVideo::start(s, &set, canvas, &audio_in, net, &mut *clock);
        }
        let life = s.life;
        let mut stopped: Option<Take> = None;
        let mut encoding = None;
        if let (Some(take), Some(canvas)) = (s.take.as_mut(), canvas)
            && let Kind::Png(png) = &mut take.kind
        {
            let now = clock.performance_now();
            if now >= take.next_frame_at {
                // `addFrame(canvas)`.
                if !png.stopped && png.busy.is_none() {
                    png.frames += 1;
                    let ticket = net.record_png(canvas, s.size.0, s.size.1);
                    png.busy = Some((ticket, format!("frame-{:05}.png", png.frames)));
                    encoding = Some(ticket);
                }
                take.next_frame_at = js_max(now, take.next_frame_at) + 1000.0 / js_max(1.0, js_min(60.0, set.fps));
            }
            if png.error.is_some() {
                stopped = s.take.take();
            }
        }
        module.asked.extend(encoding);
        if let Some(take) = stopped {
            module.finish(
                &id,
                life,
                take,
                Wait { name: name.clone(), auto, button: false },
                net,
                &mut |_: &mut dyn Net| clock.date_now(),
            );
        }
        let s = module.states.get_mut(&id).expect("made");
        if stop && let Some(take) = s.take.take() {
            module.finish(&id, life, take, Wait { name, auto, button: false }, net, &mut |_: &mut dyn Net| {
                clock.date_now()
            });
        }

        let s = module.states.get_mut(&id).expect("made");
        let done = std::mem::take(&mut s.done_next);
        let mut out = Outputs::new();
        out.insert("recording".into(), Value::Bool(s.take.is_some()));
        let seconds = s.take.as_ref().map_or(0.0, |t| (clock.performance_now() - t.started_at) / 1000.0);
        out.insert("seconds".into(), Value::Num(seconds));
        out.insert("file".into(), Value::from(s.last_name.as_str()));
        out.insert("take".into(), s.last.as_ref().map_or(Value::Null, |(b, _)| Value::Blob(b.clone())));
        out.insert("done".into(), Value::Num(if done { 1.0 } else { 0.0 }));
        out.insert("status".into(), Value::from(s.status.as_str()));
        // After the frame: a sequence zipped in it finishes (`await png.stop()` resumes).
        module.complete(net, &mut |_: &mut dyn Net| clock.date_now());
        Ok(out)
    }
}
