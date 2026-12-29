//! registry/ai/speech-recognition (Speech to Text): what an audio node carries, heard through
//! AudioBufferService ([`AudioBufferService`]) and transcribed by the AI service's speech model
//! ([`Net::ai_transcribe`]) on a trigger (Manual), in chunks (Continuous), when the level drops
//! after speech (VAD), or for each whole thing someone says (Voice: `voice.ts`, on `@hackbuild/listen`'s
//! machine, [`super::listen`], with Silero's probabilities from [`Net::ai_vad_probs`] or the level).
//!
//! It keeps what the page keeps in registry/ai/shared.ts: `sttState` (the service and the run's
//! own state), the `nodeCache` keys it reads (`:text`, `:partial`, `:loading`, `:sttError`,
//! `:sttTrigPending`), its operation in `pendingOperations`, and its node states (`voiceStates`,
//! `wasSpeaking`), all cleared on Stop and when the node goes.

use super::audio_buffer::AudioBufferService;
use super::depth::AiModule;
use super::listen::{Energy, FRAME, VadEvent, VadMachine};
use crate::audio::audio_node;
use indexmap::IndexMap;
use latch_core::net::{AiModel, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_trim, to_number};
use latch_value::{Value, strict_eq};
use std::collections::{HashMap, HashSet, VecDeque};

pub const NODES: &[Ported] = &[Ported::new::<SpeechRecognition>("speech-recognition")];

const TASK: &str = "automatic-speech-recognition";
/// Whisper's rate.
const RATE: f64 = 16000.0;
/// `MAX_QUEUE`: frames held while Silero is busy, 30 s; then the oldest go.
const MAX_QUEUE: usize = (30 * 16000_usize).div_ceil(FRAME);

/// `STTNodeState`.
struct SttState {
    service: AudioBufferService,
    connected_node: Option<String>,
    connecting: bool,
    last_chunk_time: f64,
    vad_was_speaking: bool,
    full_text: String,
    /// Which state this is (a run that lands after Stop finds a new one).
    made: u64,
}

/// The `nodeCache` keys the node keeps.
#[derive(Default)]
struct SttCache {
    text: Option<Value>,
    partial: Option<Value>,
    loading: bool,
    error: Option<String>,
    trig_pending: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Detector {
    Silero,
    Level,
}

/// `VoiceState`.
struct VoiceState {
    key: String,
    chosen: Detector,
    detector: Detector,
    pause: Value,
    machine: VadMachine,
    energy: Energy,
    pending: Vec<f32>,
    queue: VecDeque<Vec<f32>>,
    /// The batch Silero is hearing, and its answer's ticket.
    in_flight: Option<(Ticket, Vec<Vec<f32>>)>,
    events: Vec<VadEvent>,
    heard: bool,
    utterances: VecDeque<Vec<f32>>,
    error: String,
}

impl VoiceState {
    /// `newVoiceState(key, detector, pauseMs)`.
    fn new(key: String, detector: Detector, pause: Value) -> Self {
        VoiceState {
            key,
            chosen: detector,
            detector,
            machine: VadMachine::new(to_number(&pause)),
            pause,
            energy: Energy::default(),
            pending: Vec::new(),
            queue: VecDeque::new(),
            in_flight: None,
            events: Vec::new(),
            heard: false,
            utterances: VecDeque::new(),
            error: String::new(),
        }
    }

    /// Silero's answer to the batch in flight, once it lands: its probabilities fed to the
    /// machine, or (no Silero) the level from then on.
    fn settle(&mut self, net: &mut dyn Net) {
        let Some((ticket, _)) = &self.in_flight else { return };
        let Some(answer) = net.ai_infer_answer(*ticket) else { return };
        let (_, batch) = self.in_flight.take().expect("a batch in flight");
        match answer {
            Ok(probs) => {
                self.error.clear();
                let probs = match probs {
                    Value::Array(a) => a.to_vec(),
                    _ => Vec::new(),
                };
                for (i, f) in batch.into_iter().enumerate() {
                    let p = probs.get(i).filter(|p| !p.is_nullish()).map_or(0.0, to_number);
                    self.events.extend(self.machine.process(p, f));
                }
            }
            Err(e) => {
                self.error = format!("Silero VAD unavailable, using the level instead: {e}");
                self.detector = Detector::Level;
                for f in batch {
                    let p = self.energy.prob(&f);
                    self.events.extend(self.machine.process(p, f));
                }
            }
        }
    }

    /// `voiceStep(st, samples, talking, probs)`: one engine frame, the new samples fed and what
    /// the machine heard read: (Speech Start, Barge In, Speaking).
    fn step(&mut self, net: &mut dyn Net, samples: &[f32], talking: bool) -> (bool, bool, bool) {
        self.machine.set_talking(talking);
        let mut all = std::mem::take(&mut self.pending);
        all.extend_from_slice(samples);
        let whole = all.len() / FRAME * FRAME;
        self.pending = all.split_off(whole);
        let fresh: Vec<Vec<f32>> = all.chunks(FRAME).map(<[f32]>::to_vec).collect();
        if self.detector == Detector::Level {
            for f in fresh {
                let p = self.energy.prob(&f);
                self.events.extend(self.machine.process(p, f));
            }
        } else {
            self.queue.extend(fresh);
            while self.queue.len() > MAX_QUEUE {
                self.queue.pop_front();
            }
            if self.in_flight.is_none() && !self.queue.is_empty() {
                let batch: Vec<Vec<f32>> = self.queue.drain(..).collect();
                let ticket = net.ai_vad_probs(&self.key, &batch.concat());
                self.in_flight = Some((ticket, batch));
            }
        }
        let (mut start, mut barge) = (false, false);
        for e in std::mem::take(&mut self.events) {
            match e {
                VadEvent::Confirmed(t) => {
                    self.heard = true;
                    start = true;
                    barge |= t;
                }
                VadEvent::End(audio) => {
                    self.heard = false;
                    self.utterances.push_back(audio);
                }
                VadEvent::Misfire => self.heard = false,
                VadEvent::Start => {}
            }
        }
        (start, barge, self.heard)
    }
}

/// A transcription in flight: whose, its ticket, whether in Continuous mode, and the state it was
/// asked from (what its text adds to).
struct Run {
    node: String,
    ticket: Ticket,
    continuous: bool,
    made: u64,
    full_text: String,
}

/// Speech Recognition's part of the AI module. The states and voices keep the order they were
/// made in, as the page's Maps do (Stop lets them go in it).
#[derive(Default)]
pub struct SttModule {
    states: IndexMap<String, SttState>,
    cache: HashMap<String, SttCache>,
    voices: IndexMap<String, VoiceState>,
    was_speaking: HashMap<String, bool>,
    /// Connections made this frame, whose promise settles before the next.
    connects: Vec<(String, Result<(), String>)>,
    runs: Vec<Run>,
    /// `voiceStreams`: never restarted, as a page's isn't.
    voice_streams: u64,
    made: u64,
}

impl SttModule {
    fn cache(&mut self, id: &str) -> &mut SttCache {
        self.cache.entry(id.to_owned()).or_default()
    }

    /// `voiceStates.delete(id)`: its Silero state freed.
    fn drop_voice(&mut self, id: &str, net: &mut dyn Net) {
        if let Some(v) = self.voices.shift_remove(id) {
            net.ai_vad_release(&v.key);
        }
    }

    /// What settled since the node last ran: its connection's promise, its transcription.
    fn settle(&mut self, id: &str, net: &mut dyn Net, pending: &mut HashSet<String>, disposed: &HashSet<String>) {
        for (node, result) in std::mem::take(&mut self.connects) {
            if let Some(state) = self.states.get_mut(&node) {
                state.connecting = false;
                if result.is_err() {
                    state.connected_node = None;
                }
            }
        }
        for run in std::mem::take(&mut self.runs) {
            let Some(answer) = net.ai_infer_answer(run.ticket) else {
                self.runs.push(run);
                continue;
            };
            pending.remove(&run.node);
            if disposed.contains(&run.node) {
                continue;
            }
            let outcome = match answer {
                Ok(text) if run.continuous => match &text {
                    Value::Str(t) => {
                        self.cache(&run.node).partial = Some(text.clone());
                        if js_trim(t).is_empty() {
                            Ok(())
                        } else {
                            let full =
                                if run.full_text.is_empty() { t.clone() } else { format!("{} {t}", run.full_text) };
                            if let Some(s) = self.states.get_mut(&run.node).filter(|s| s.made == run.made) {
                                s.full_text.clone_from(&full);
                            }
                            self.cache(&run.node).text = Some(Value::Str(full));
                            Ok(())
                        }
                    }
                    _ => {
                        self.cache(&run.node).partial = Some(text.clone());
                        Err("text.trim is not a function".to_owned())
                    }
                },
                Ok(text) => {
                    let c = self.cache(&run.node);
                    c.text = Some(text.clone());
                    c.partial = Some(text);
                    Ok(())
                }
                Err(e) => Err(e),
            };
            let c = self.cache(&run.node);
            c.loading = false;
            c.error = outcome.err();
        }
        if let Some(v) = self.voices.get_mut(id) {
            v.settle(net);
        }
    }

    /// `disposeAllAINodes`' part: every capture let go of, then the node states' (Silero freed).
    pub(super) fn dispose_all(&mut self, net: &mut dyn Net) -> Vec<String> {
        let ids: Vec<String> = self.states.keys().cloned().collect();
        for (_, mut state) in self.states.drain(..) {
            state.service.disconnect(net);
        }
        self.cache.clear();
        self.connects.clear();
        for (_, v) in self.voices.drain(..) {
            net.ai_vad_release(&v.key);
        }
        self.was_speaking.clear();
        ids
    }

    /// What removed nodes kept.
    pub(super) fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        self.states.retain(|id, state| {
            let keep = valid(id);
            if !keep {
                state.service.disconnect(net);
            }
            keep
        });
        self.cache.retain(|id, _| valid(id));
        let gone: Vec<String> = self.voices.keys().filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            self.drop_voice(&id, net);
        }
        self.was_speaking.retain(|id, _| valid(id));
    }
}

/// `x ?? fallback`.
fn or(v: &Value, fallback: f64) -> Value {
    if v.is_nullish() { Value::Num(fallback) } else { v.clone() }
}

fn is_mode(mode: &Value, name: &str) -> bool {
    matches!(mode, Value::Str(m) if m == name)
}

#[derive(Default)]
pub struct SpeechRecognition;

impl Node for SpeechRecognition {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let audio = ctx.input("audio").clone();
        let trigger = ctx.input("trigger").clone();
        let talking = ctx.input("talking").truthy();
        // `(mode as string) ?? 'manual'`: anything else matches no mode.
        let mode = match ctx.control("mode") {
            v if v.is_nullish() => Value::Str("manual".into()),
            v => v.clone(),
        };
        let buffer_duration = or(ctx.control("bufferDuration"), 5.0);
        let vad_threshold = or(ctx.control("vadThreshold"), 0.01);
        let vad_silence = or(ctx.control("vadSilenceDuration"), 500.0);
        let chunk_interval = or(ctx.control("chunkInterval"), 3000.0);
        let level = matches!(ctx.control("detector"), Value::Str(d) if d == "level");
        let model = super::infer::model_id(ctx);
        let (ai, net, clock) = ctx.shared_net::<AiModule>();
        let (Some(net), Some(clock)) = (net, clock) else {
            return Err(NodeError::new("Speech to Text runs with a host"));
        };

        let mut out = Outputs::new();
        out.insert("speechStart".into(), Value::Bool(false));
        out.insert("bargeIn".into(), Value::Bool(false));
        // What landed comes first (its operation done, no longer pending), as in a page.
        {
            let (stt, pending, disposed) = ai.stt_parts();
            stt.settle(&id, net, pending, disposed);
        }
        let fired = ai.trigger_fired(&id, &trigger);
        let (stt, pending, _) = ai.stt_parts();
        if fired {
            stt.cache(&id).trig_pending = true;
        }

        let loaded = net.ai_model(TASK, &model) == AiModel::Loaded;
        net.ai_model_need(&id, (!loaded).then_some((TASK, model.as_str())));

        if !stt.states.contains_key(&id) {
            stt.made += 1;
            let made = stt.made;
            stt.states.insert(
                id.clone(),
                SttState {
                    service: AudioBufferService::default(),
                    connected_node: None,
                    connecting: false,
                    last_chunk_time: 0.0,
                    vad_was_speaking: false,
                    full_text: String::new(),
                    made,
                },
            );
        }
        let now = clock.date_now();
        let state = stt.states.get_mut(&id).expect("made above");
        // The chunks the capture was handed since the last frame, heard as they came: before this
        // frame's settings, as `onaudioprocess` runs before the node.
        state.service.pump(net, now);
        state.service.set_vad(to_number(&vad_threshold), to_number(&vad_silence));

        let mut has_source = false;
        if let Some(node) = audio_node(&audio) {
            has_source = true;
            if state.connected_node.as_deref() != Some(node) && !state.connecting {
                state.connecting = true;
                state.connected_node = Some(node.to_owned());
                let result = state.service.connect_source(net, node, to_number(&buffer_duration), RATE);
                // `connectSource(…, { vadThreshold, vadSilenceDuration })`.
                state.service.set_vad(to_number(&vad_threshold), to_number(&vad_silence));
                stt.connects.push((id.clone(), result));
            }
        } else if audio.is_nullish() && state.connected_node.is_some() {
            state.service.disconnect(net);
            state.connected_node = None;
        }

        let state = stt.states.get_mut(&id).expect("made above");
        // `getCached(key, '')`: undefined is the default.
        let cached = |stt: &mut SttModule, out: &mut Outputs| {
            let c = stt.cache(&id);
            let or_empty = |v: &Option<Value>| match v {
                Some(Value::Undefined) | None => Value::Str(String::new()),
                Some(v) => v.clone(),
            };
            out.insert("text".into(), or_empty(&c.text));
            out.insert("partial".into(), or_empty(&c.partial));
        };
        if state.connecting || !state.service.connected() {
            let connecting = state.connecting;
            cached(stt, &mut out);
            out.insert("speaking".into(), Value::Bool(false));
            out.insert("loading".into(), Value::Bool(connecting));
            if !has_source {
                out.insert("_error".into(), Value::from("No audio input connected"));
            } else if connecting {
                out.insert("_error".into(), Value::from("Connecting to audio source..."));
            }
            return Ok(out);
        }

        let vad = state.service.vad_state();
        let speaking = vad.speaking;
        out.insert("speaking".into(), Value::Bool(speaking));
        let mut voice_audio = None;
        if is_mode(&mode, "voice") {
            let detector = if level { Detector::Level } else { Detector::Silero };
            let stale = stt.voices.get(&id).is_none_or(|v| v.chosen != detector || !strict_eq(&v.pause, &vad_silence));
            if stale {
                stt.drop_voice(&id, net);
                stt.voice_streams += 1;
                let key = format!("{id}#{}", stt.voice_streams);
                stt.voices.insert(id.clone(), VoiceState::new(key, detector, vad_silence.clone()));
            }
            let state = stt.states.get_mut(&id).expect("made above");
            state.service.start_tap();
            let samples = state.service.take_tap();
            let voice = stt.voices.get_mut(&id).expect("made above");
            let (start, barge, heard) = voice.step(net, &samples, talking);
            out.insert("speaking".into(), Value::Bool(heard));
            out.insert("speechStart".into(), Value::Bool(start));
            out.insert("bargeIn".into(), Value::Bool(barge));
            if !loaded {
                voice.utterances.clear();
            } else if !pending.contains(&id) {
                voice_audio = voice.utterances.pop_front();
            }
        } else {
            state.service.stop_tap();
            stt.drop_voice(&id, net);
            let start = speaking && !stt.was_speaking.get(&id).copied().unwrap_or(false);
            out.insert("speechStart".into(), Value::Bool(start));
            out.insert("bargeIn".into(), Value::Bool(start && talking));
        }
        stt.was_speaking.insert(id.clone(), speaking);
        let error = stt.cache(&id).error.clone().filter(|e| !e.is_empty());
        let voice_error = stt.voices.get(&id).map(|v| v.error.clone()).filter(|e| !e.is_empty());
        out.insert("error".into(), Value::Str(error.or(voice_error).unwrap_or_default()));

        if !loaded {
            cached(stt, &mut out);
            out.insert("loading".into(), Value::Bool(false));
            out.insert("_error".into(), Value::from("Model not loaded. Open AI Model Manager to load."));
            return Ok(out);
        }

        let state = stt.states.get_mut(&id).expect("made above");
        let mut audio_to_transcribe: Option<Vec<f32>> = None;
        if is_mode(&mode, "manual") {
            if stt.cache.get(&id).is_some_and(|c| c.trig_pending) {
                let buffer = state.service.get_buffer(net, to_number(&buffer_duration) * 1000.0);
                audio_to_transcribe = Some(buffer).filter(|b| !b.is_empty());
            }
        } else if is_mode(&mode, "continuous") {
            stt.cache(&id).trig_pending = false;
            let state = stt.states.get_mut(&id).expect("made above");
            if now - state.last_chunk_time >= to_number(&chunk_interval) {
                let buffer = state.service.get_buffer(net, to_number(&chunk_interval));
                if !buffer.is_empty() {
                    audio_to_transcribe = Some(buffer);
                    state.last_chunk_time = now;
                }
            }
        } else if is_mode(&mode, "vad") {
            // Transcribed as speech ends, or once an utterance has run for the whole buffer.
            let too_long =
                speaking && vad.speech_start.is_some_and(|t| now - t >= to_number(&buffer_duration) * 1000.0);
            if too_long {
                let buffer = state.service.get_full_buffer(net);
                if !buffer.is_empty() {
                    audio_to_transcribe = Some(buffer);
                    state.service.clear_buffer();
                    state.service.restart_utterance(clock.date_now());
                }
            } else if !speaking && state.vad_was_speaking {
                let buffer = state.service.get_full_buffer(net);
                if !buffer.is_empty() {
                    audio_to_transcribe = Some(buffer);
                    state.service.clear_buffer();
                }
            }
            let state = stt.states.get_mut(&id).expect("made above");
            state.vad_was_speaking = speaking;
        } else if is_mode(&mode, "voice") {
            stt.cache(&id).trig_pending = false;
            audio_to_transcribe = voice_audio;
        }

        let Some(audio) = audio_to_transcribe.filter(|a| !a.is_empty()) else {
            cached(stt, &mut out);
            let loading = stt.cache.get(&id).is_some_and(|c| c.loading);
            out.insert("loading".into(), Value::Bool(loading));
            return Ok(out);
        };
        if pending.contains(&id) {
            cached(stt, &mut out);
            out.insert("loading".into(), Value::Bool(true));
            return Ok(out);
        }
        let c = stt.cache(&id);
        c.trig_pending = false;
        c.loading = true;
        let ticket = net.ai_transcribe(&model, &audio);
        let state = stt.states.get(&id).expect("made above");
        stt.runs.push(Run {
            node: id.clone(),
            ticket,
            continuous: is_mode(&mode, "continuous"),
            made: state.made,
            full_text: state.full_text.clone(),
        });
        pending.insert(id.clone());
        cached(stt, &mut out);
        out.insert("loading".into(), Value::Bool(true));
        Ok(out)
    }
}
