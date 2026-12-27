//! `record-audio` (registry/outputs/record-audio/node.ts): LATCH's sound, or the wired audio,
//! recorded to a compressed file through the host's recorder ([`Net::record_start`], audio only),
//! or to a 16-bit WAV through a PCM tap of the graph (services/capture/pcmCapture.ts's
//! `latch-pcm-tap` worklet), its blocks joined and written as bellows' `encodeWav` does
//! ([`latch_core::wav::encode16`]).
//!
//! In a browser the app holds the takes, its buttons working whether the flow plays or not, and the
//! node gives it each frame ([`Net::take_frame`]). Alone, the rest of this is the node's:
//!
//! What the app keeps per node (`recordAudioState`) is this module's, so a take that Stop or a
//! deletion ends still lands and saves, as the app's does. A compressed file comes as a later frame
//! begins (at once for the Stop button, which waits for it); a WAV once its tap's last block
//! arrives after it was asked, or 200 ms after. A WAV take starts after the frame that asked (its
//! worklet module loading), and only the 30-minute cap stops one by itself.

use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

use latch_core::clock::Clock;
use latch_core::net::{Net, RecordAsk, TakeFrame, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, TimeZone};
use latch_value::{Blob, Map, Value};

use super::capture::{NO_OUTPUTS, audio_stream_of, extension_for, file_name_for, release_audio, typed_bool, typed_str};
use crate::audio::{audio_node, player::PCM_PROCESSOR};

pub const NODES: &[Ported] = &[Ported::new::<RecordAudio>("record-audio").faked_tests("they mock the recorder")];

const DEFAULT_NAME: &str = "latch-audio-{date}-{time}";
const NOT_STARTED: &str = "can't record: audio hasn't started; play something first";
/// `MAX_WAV_SECONDS`: the longest WAV take kept.
const MAX_WAV_SECONDS: f64 = 30.0 * 60.0;
/// How long `stopRaw` waits for the tap's last block.
const STOP_WAIT_MS: f64 = 200.0;

/// `startPcmCapture`'s capture: its tap, the silent sink pulling it, what it taps, and what it has.
struct Pcm {
    tap: String,
    sink: String,
    source: String,
    left: Vec<f32>,
    right: Vec<f32>,
    rate: f64,
    /// Set when the take stopped itself (the length cap).
    error: Option<String>,
    /// `stopRaw`, asked at `at_ms`: done when a later block comes, or at `due_ms`.
    stop: Option<(f64, f64, bool)>,
}

impl Pcm {
    /// `stopRaw()`: the worklet asked for its partial block.
    fn stop(&mut self, net: &mut dyn Net, now_ms: f64) {
        if self.stop.is_none() {
            net.audio_post(&self.tap, &Value::Str("stop".into()));
            self.stop = Some((now_ms, now_ms + STOP_WAIT_MS, false));
        }
    }

    /// The blocks its port was handed since; whether a stop it was asked is done.
    fn pump(&mut self, net: &mut dyn Net, now_ms: f64) -> bool {
        for post in net.audio_received(&self.tap) {
            let Value::Array(parts) = &post else { continue };
            let (Some(Value::F32(l)), Some(Value::F32(r))) = (parts.first(), parts.get(1)) else { continue };
            if self.left.len() as f64 >= MAX_WAV_SECONDS * self.rate {
                self.error = Some(format!("Stopped: WAV takes are limited to {} minutes", MAX_WAV_SECONDS / 60.0));
                continue;
            }
            self.left.extend_from_slice(l);
            self.right.extend_from_slice(r);
            if let Some((at, _, arrived)) = self.stop.as_mut()
                && now_ms > *at
            {
                *arrived = true;
            }
        }
        self.stop.is_some_and(|(_, due, arrived)| arrived || due <= now_ms)
    }

    /// Its stop done: torn down (`teardown`), and its samples as a WAV file.
    fn finish(self, net: &mut dyn Net) -> Arc<Blob> {
        net.audio_disconnect(&self.source, Some(&self.tap));
        net.audio_disconnect(&self.tap, None);
        net.audio_dispose(&self.sink);
        let bytes = latch_core::wav::encode16(&[&self.left, &self.right], self.rate);
        Arc::new(Blob { mime: "audio/wav".into(), bytes })
    }
}

enum Kind {
    Compressed { take: Ticket, mime: String },
    Wav(Pcm),
}

struct Take {
    kind: Kind,
    /// A compressed take's stream of the graph (`releaseAudio`).
    audio: Option<(String, String)>,
    started_at: f64,
}

/// `AudioRecorderState`.
struct State {
    /// Which of the node's states this is: one made after a Stop is another.
    life: u64,
    take: Option<Take>,
    /// A WAV take still starting.
    starting: bool,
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

/// A WAV take asked for in this frame, started after it: what it taps (`None`: a value Tone can't
/// connect), and when it started, as the frame reads it.
struct Starting {
    node: String,
    life: u64,
    source: Option<String>,
    started_at: f64,
}

/// The module: each node's state, the takes finishing, the WAV takes starting, the taps a start
/// stopped at once (its node gone), and the compressed files asked for, in the order asked.
#[derive(Default)]
pub struct Takes {
    states: HashMap<String, State>,
    finishing: Vec<Finishing>,
    starting: Vec<Starting>,
    dropped: Vec<Pcm>,
    asked: VecDeque<Ticket>,
    lives: u64,
    now_ms: f64,
    zone: Option<TimeZone>,
}

/// How a take is finished: its file's name template, whether it's saved, and whether a button
/// waits for it (the Stop button's action awaits `finish`).
struct Wait {
    name: String,
    auto: bool,
    button: bool,
}

/// A reader of `Date.now()` where a take finishes: in a run, or between frames.
type Now<'a> = &'a mut dyn FnMut(&mut dyn Net) -> f64;

/// The controls a take starts with: the executor's, or a button's (`controlsFor(s, given)`).
struct Asked<'a> {
    last: Option<&'a Map>,
    given: Option<&'a Map>,
}

impl Asked<'_> {
    fn str(&self, k: &str, d: &str) -> String {
        typed_str(self.last, self.given, k, d)
    }
    fn bool(&self, k: &str, d: bool) -> bool {
        typed_bool(self.last, self.given, k, d)
    }
}

impl Takes {
    fn fresh(&mut self) -> State {
        self.lives += 1;
        State {
            life: self.lives,
            take: None,
            starting: false,
            last: None,
            last_name: String::new(),
            done_next: false,
            status: "ready".into(),
            controls: None,
        }
    }

    fn state(&mut self, id: &str) -> &mut State {
        if !self.states.contains_key(id) {
            let s = self.fresh();
            self.states.insert(id.to_owned(), s);
        }
        self.states.get_mut(id).expect("made")
    }

    /// `startTake(nodeId, s, c, node)`: a WAV take asked for (made after the frame), or a
    /// compressed one started. A wired value that isn't sound throws for a compressed take.
    fn start(
        &mut self,
        id: &str,
        c: &Asked<'_>,
        node: &Value,
        net: &mut dyn Net,
        clock: &mut dyn Clock,
    ) -> Result<(), NodeError> {
        let s = self.state(id);
        if s.take.is_some() || s.starting {
            return Ok(());
        }
        if c.str("format", "compressed") == "wav" {
            s.starting = true;
            s.status = "starting".into();
            // `node ?? master`, which `Tone.connect` rejects unless it's audio.
            let source =
                if node.is_nullish() { Some("master".to_owned()) } else { audio_node(node).map(str::to_owned) };
            // The capture's `performance.now()`, read as it starts (none when it fails).
            let started_at = if source.is_some() { clock.performance_now() } else { 0.0 };
            let life = s.life;
            self.starting.push(Starting { node: id.to_owned(), life, source, started_at });
            // Its worklet's loading starts here.
            let _ = net.audio_module(PCM_PROCESSOR);
            return Ok(());
        }
        let Some(audio) = audio_stream_of(net, node).map_err(NodeError::new)? else {
            s.status = NOT_STARTED.into();
            return Ok(());
        };
        let tracks = [audio.1.clone()];
        match net.record_start(&RecordAsk { canvas: None, audio: &tracks, video_bits: None }) {
            Ok((take, mime)) => {
                let started_at = clock.performance_now();
                s.take = Some(Take { kind: Kind::Compressed { take, mime }, audio: Some(audio), started_at });
                s.status = "recording".into();
            }
            Err(e) => {
                release_audio(net, Some(audio));
                s.status = format!("can't record: {e}");
            }
        }
        Ok(())
    }

    /// `finish(s, take, name, autoDownload)` begun: a compressed take's recorder stopped (its file
    /// to come, or here at once for a button), a WAV's tap asked for its last block.
    fn finish(&mut self, node: &str, life: u64, take: Take, wait: Wait, net: &mut dyn Net) {
        let Wait { name, auto, button } = wait;
        let mut f = Finishing { node: node.to_owned(), life, take, name, auto, file: None };
        match &mut f.take.kind {
            Kind::Compressed { take, .. } => {
                let ticket = net.record_stop(*take, button);
                *take = ticket;
                match net.record_answer(ticket).filter(|_| button) {
                    Some(file) => f.file = file,
                    None => self.asked.push_back(ticket),
                }
            }
            Kind::Wav(pcm) => pcm.stop(net, self.now_ms),
        }
        self.finishing.push(f);
    }

    /// The takes whose files are here, done (`finish`'s rest), in the order begun.
    fn complete(&mut self, net: &mut dyn Net, now: Now<'_>) {
        let zone = self.zone.clone().unwrap_or_else(TimeZone::utc);
        let mut i = 0;
        while i < self.finishing.len() {
            if self.finishing[i].file.is_none() {
                i += 1;
                continue;
            }
            let f = self.finishing.remove(i);
            let file = f.file.expect("checked");
            let (ext, error) = match &f.take.kind {
                Kind::Wav(pcm) => ("wav", pcm.error.clone()),
                Kind::Compressed { mime, .. } => {
                    let ty = if file.mime.is_empty() { mime.as_str() } else { file.mime.as_str() };
                    (extension_for(ty), None)
                }
            };
            let name = file_name_for(&f.name, ext, now(net), &zone);
            if f.auto {
                net.save_file(&name, &file.bytes);
            }
            let status = error.unwrap_or_else(|| {
                if f.auto { format!("saved {name}") } else { format!("recorded {name}: press Save") }
            });
            release_audio(net, f.take.audio);
            if let Some(s) = self.states.get_mut(&f.node).filter(|s| s.life == f.life) {
                s.last = Some((file, name.clone()));
                s.last_name = name;
                s.status = status;
                s.done_next = true;
            }
        }
    }

    /// What came since: each tap's blocks (a stopped one done made into its file, or let go of),
    /// then the compressed files, in the order asked; and what that set going.
    fn settle(&mut self, net: &mut dyn Net, now: Now<'_>) {
        let now_ms = self.now_ms;
        for s in self.states.values_mut() {
            if let Some(Take { kind: Kind::Wav(pcm), .. }) = s.take.as_mut() {
                pcm.pump(net, now_ms);
            }
        }
        let mut i = 0;
        while i < self.dropped.len() {
            if self.dropped[i].pump(net, now_ms) {
                let _ = self.dropped.remove(i).finish(net);
            } else {
                i += 1;
            }
        }
        for f in &mut self.finishing {
            if let Kind::Wav(pcm) = &mut f.take.kind
                && pcm.pump(net, now_ms)
            {
                let done = std::mem::replace(pcm, Pcm::empty());
                pcm.error.clone_from(&done.error);
                f.file = Some(done.finish(net));
            }
        }
        self.complete(net, now);
        while let Some(&ticket) = self.asked.front() {
            let Some(answer) = net.record_answer(ticket) else { break };
            self.asked.pop_front();
            if let Some(f) = self
                .finishing
                .iter_mut()
                .find(|f| matches!(f.take.kind, Kind::Compressed { take, .. } if take == ticket))
            {
                f.file = answer;
            }
            self.complete(net, now);
        }
    }

    /// Stop, or a deletion: each take finishes and is saved, whatever Auto-download says (it
    /// would be lost with the node's state); the states go.
    fn dispose(&mut self, ids: &[String], net: &mut dyn Net) {
        for id in ids {
            let Some(mut s) = self.states.remove(id) else { continue };
            if let Some(take) = s.take.take() {
                let name = typed_str(s.controls.as_ref(), None, "filename", DEFAULT_NAME);
                self.finish(id, s.life, take, Wait { name, auto: true, button: false }, net);
            }
        }
        self.complete(net, &mut |n: &mut dyn Net| n.record_date_between_frames());
    }
}

impl Pcm {
    /// A capture already made into its file, in its take's place (keeping its error).
    fn empty() -> Self {
        Pcm {
            tap: String::new(),
            sink: String::new(),
            source: String::new(),
            left: Vec::new(),
            right: Vec::new(),
            rate: 0.0,
            error: None,
            stop: None,
        }
    }
}

impl Shared for Takes {
    fn frame_start(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.now_ms = now_ms;
        net.record_frame_start(now_ms);
    }

    /// What lands between frames for a live host (in a replay, only before a Stop).
    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.now_ms = now_ms;
        self.settle(net, &mut |n: &mut dyn Net| n.record_date_between_frames());
    }

    /// After the frame: the WAV takes asked for start (`startPcmCapture`, its module loaded): the
    /// tap and a silent sink to pull it, then what it taps into it, which a value that isn't audio
    /// fails. A take whose node's state is gone by then is stopped at once.
    fn after_frame(&mut self, net: &mut dyn Net) {
        if self.starting.is_empty() {
            return;
        }
        match net.audio_module(PCM_PROCESSOR) {
            Ok(true) => {}
            Ok(false) => return,
            Err(e) => {
                for start in std::mem::take(&mut self.starting) {
                    if let Some(s) = self.states.get_mut(&start.node).filter(|s| s.life == start.life) {
                        s.starting = false;
                        s.status = format!("can't record: {e}");
                    }
                }
                return;
            }
        }
        for start in std::mem::take(&mut self.starting) {
            let mut opts = Map::new();
            opts.insert("processor".into(), Value::Str(PCM_PROCESSOR.into()));
            let tap = net.audio_new("worklet", &Value::Object(Arc::new(opts)));
            let sink = net.audio_new("Gain", &Value::Num(0.0));
            net.audio_connect(&sink, "destination", 0, 0);
            let rate = net.audio_sample_rate();
            let current = self.states.get_mut(&start.node).filter(|s| s.life == start.life);
            let Some(source) = start.source else {
                if let Some(s) = current {
                    s.starting = false;
                    s.status = format!("can't record: {NO_OUTPUTS}");
                }
                continue;
            };
            net.audio_connect(&source, &tap, 0, 0);
            net.audio_connect(&tap, &sink, 0, 0);
            let mut pcm = Pcm { tap, sink, source, left: Vec::new(), right: Vec::new(), rate, error: None, stop: None };
            match current {
                Some(s) => {
                    s.starting = false;
                    s.take = Some(Take { kind: Kind::Wav(pcm), audio: None, started_at: start.started_at });
                    s.status = "recording WAV".into();
                }
                None => {
                    pcm.stop(net, self.now_ms);
                    self.dropped.push(pcm);
                }
            }
        }
    }

    fn dispose_all(&mut self, net: &mut dyn Net) {
        let ids: Vec<String> = self.states.keys().cloned().collect();
        self.dispose(&ids, net);
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let ids: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        self.dispose(&ids, net);
    }
}

#[derive(Default)]
pub struct RecordAudio;

impl Node for RecordAudio {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let record_pressed = ctx.take_press("record");
        let stop_pressed = ctx.take_press("stop");
        let save_pressed = ctx.take_press("save");
        let controls = ctx.controls.clone();
        let audio_in = ctx.input("audio").clone();
        let record = ctx.trig("record");
        let stop = ctx.trig("stop");
        let (module, net, clock) = ctx.shared_net::<Takes>();
        let (Some(net), Some(clock)) = (net, clock) else {
            return Err(NodeError::new("record-audio runs with a host"));
        };
        if net.holds_takes() {
            let frame = TakeFrame { record, stop, audio: &audio_in, controls: &controls, video: None };
            return net.take_frame(&id, &frame).map(|t| t.outputs()).map_err(NodeError::new);
        }
        module.zone = Some(clock.time_zone().clone());
        // What came since the last frame, before anything reads the state.
        module.settle(net, &mut |n: &mut dyn Net| n.record_date_between_frames());

        // The buttons (actions), which run before the frame, on the frame's controls; Record takes
        // LATCH's sound, whatever is wired.
        if record_pressed && module.states.get(&id).is_none_or(|s| s.take.is_none()) {
            let last = module.state(&id).controls.clone();
            let c = Asked { last: last.as_ref(), given: Some(&controls) };
            // What it throws shows on its button, not on the node.
            let _ = module.start(&id, &c, &Value::Null, net, &mut *clock);
        }
        if stop_pressed
            && let Some(s) = module.states.get_mut(&id)
            && let Some(take) = s.take.take()
        {
            let (life, last) = (s.life, s.controls.clone());
            let c = Asked { last: last.as_ref(), given: Some(&controls) };
            let (name, auto) = (c.str("filename", DEFAULT_NAME), c.bool("autoDownload", true));
            module.finish(&id, life, take, Wait { name, auto, button: true }, net);
            module.complete(net, &mut |_: &mut dyn Net| clock.date_now());
        }
        if save_pressed && let Some((file, name)) = module.states.get(&id).and_then(|s| s.last.clone()) {
            net.save_file(&name, &file.bytes);
        }

        let s = module.state(&id);
        s.controls = Some(controls.clone());
        let life = s.life;
        let c = Asked { last: Some(&controls), given: None };
        if record {
            module.start(&id, &c, &audio_in, net, &mut *clock)?;
        }
        let s = module.state(&id);
        let capped = matches!(s.take.as_ref(), Some(Take { kind: Kind::Wav(p), .. }) if p.error.is_some());
        if (stop || capped)
            && let Some(take) = s.take.take()
        {
            let (name, auto) = (c.str("filename", DEFAULT_NAME), c.bool("autoDownload", true));
            module.finish(&id, life, take, Wait { name, auto, button: false }, net);
        }

        let s = module.state(&id);
        let done = std::mem::take(&mut s.done_next);
        let mut out = Outputs::new();
        out.insert("recording".into(), Value::Bool(s.take.is_some()));
        let seconds = s.take.as_ref().map_or(0.0, |t| (clock.performance_now() - t.started_at) / 1000.0);
        out.insert("seconds".into(), Value::Num(seconds));
        out.insert("file".into(), Value::from(s.last_name.as_str()));
        out.insert("done".into(), Value::Num(if done { 1.0 } else { 0.0 }));
        out.insert("status".into(), Value::from(s.status.as_str()));
        Ok(out)
    }
}
