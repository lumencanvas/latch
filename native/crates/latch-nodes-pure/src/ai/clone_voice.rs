//! registry/ai/clone-voice (Clone Voice): a recording's voice, as the numbers Text to Speech's Zonos3
//! mini speaks with. Clone reads the file as Audio to MIDI does ([`Job`]), at 44.1 kHz, and hands
//! its first minute to the host ([`Net::voice_clone`]). The voice is kept among the flow's stored
//! values ([`StoreValues`]), under its recording, so it outlives the run and never goes in the
//! flow's file.
//!
//! Stop and deletion let the node's state go: a load under way still finishes its fetch and decode
//! (the app checks only after them) and goes no further, and an answer still coming is dropped.

use super::voices::{cloned_voice, cloned_voice_of};
use crate::audio::worker_job::{Ended, Job, mono};
use crate::data::store_values::StoreValues;
use latch_core::net::{DecodedAudio, Net, NoNet, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use std::collections::HashMap;

pub const NODES: &[Ported] =
    &[Ported::new::<CloneVoice>("clone-voice").faked_tests("they mock the AI service and the library")];

const RATE: f64 = 44100.0;
/// The model listens to a minute at most: the first.
const MOST: usize = 60 * 44100;
const LEAST: usize = 44100;
/// A recording that never gets louder than this has nothing to hear.
const SILENT: f64 = 0.003;

/// A recording's way to a voice.
enum Work {
    Reading { source: String, job: Job },
    Listening { source: String, ticket: Ticket },
}

/// `CloneState`.
#[derive(Default)]
struct State {
    work: Option<Work>,
    source: String,
    progress: f64,
    error: String,
    made: Option<(String, Value)>,
}

/// `keyOf(source)`: where a recording's voice is kept.
fn key_of(source: &str) -> String {
    format!("Clone Voice: {source}")
}

/// What the app checks between decoding and asking.
fn heard(audio: &DecodedAudio) -> Result<Vec<f32>, &'static str> {
    let mut mono = mono(audio);
    mono.truncate(MOST);
    if mono.len() < LEAST {
        return Err("it needs a few seconds of someone speaking");
    }
    if mono.iter().all(|&v| f64::from(v.abs()) < SILENT) {
        return Err("the recording is silent");
    }
    Ok(mono)
}

impl State {
    /// The work as far as its answers go; the voice only at the run.
    fn pump(&mut self, net: &mut dyn Net, at_run: bool) {
        let Some(work) = self.work.take() else { return };
        let ended = match work {
            Work::Reading { source, mut job } => match job.pump(net, at_run) {
                Some(Ended::Decoded(audio)) => match heard(&audio) {
                    Ok(mono) => {
                        self.work = Some(Work::Listening { source, ticket: net.voice_clone(&mono) });
                        return;
                    }
                    Err(m) => Err(m.to_owned()),
                },
                Some(Ended::Failed(m)) => Err(m),
                Some(Ended::Answered(_)) | None => {
                    self.work = Some(Work::Reading { source, job });
                    return;
                }
            },
            Work::Listening { source, ticket } => {
                let now = if at_run { net.voice_cloned(ticket) } else { Default::default() };
                if let Some(p) = now.progress {
                    self.progress = p / 100.0;
                }
                match now.ended {
                    Some(r) => r.map(|embedding| (source, cloned_voice_of(&embedding))),
                    None => {
                        self.work = Some(Work::Listening { source, ticket });
                        return;
                    }
                }
            }
        };
        match ended {
            Ok(made) => {
                self.made = Some(made);
                self.progress = 1.0;
            }
            Err(m) => self.error = format!("Couldn't clone it: {m}"),
        }
    }
}

/// `cloneVoiceStates`, by node; and the work their node let go of, which goes on to nothing.
#[derive(Default)]
pub struct Clones {
    states: HashMap<String, State>,
    orphans: Vec<Work>,
}

impl Clones {
    fn pump_orphans(&mut self, net: &mut dyn Net) {
        self.orphans.retain_mut(|w| match w {
            Work::Reading { job, .. } => job.pump(net, true).is_none(),
            Work::Listening { ticket, .. } => net.voice_cloned(*ticket).ended.is_none(),
        });
    }
}

impl Shared for Clones {
    /// Files decoded once the frame is over: each node's heard.
    fn after_frame(&mut self, net: &mut dyn Net) {
        self.pump_orphans(net);
        for st in self.states.values_mut() {
            st.pump(net, false);
        }
    }

    fn dispose_all(&mut self, _net: &mut dyn Net) {
        self.orphans.extend(std::mem::take(&mut self.states).into_values().filter_map(|st| st.work));
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        let gone = self.states.extract_if(|id, _| !valid(id));
        self.orphans.extend(gone.filter_map(|(_, st)| st.work));
    }
}

#[derive(Default)]
pub struct CloneVoice;

impl Node for CloneVoice {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let source = match ctx.wired_or_typed("url", "") {
            s if !s.is_empty() => s,
            _ => match ctx.control("file") {
                Value::Str(s) => s.clone(),
                _ => String::new(),
            },
        };
        let clone = ctx.trig("clone");
        let forget = ctx.trig("forget");
        let permission = ctx.bool("permission", false);
        let flow = ctx.flow_of_node().map(str::to_owned);
        let timer_now = ctx.total_time * 1000.0;

        let (clones, net, _) = ctx.shared_net::<Clones>();
        let Some(net) = net else { return Err(NodeError::new("clone-voice runs with a host")) };
        clones.pump_orphans(net);
        let st = clones.states.entry(id).or_default();
        st.pump(net, true);
        if source != st.source {
            st.source.clone_from(&source);
            st.error.clear();
        }
        let made = st.made.take();
        if clone && st.work.is_none() {
            if source.is_empty() {
                st.error = "Choose a recording or give a URL".into();
            } else if !permission {
                st.error = "Turn on “They agreed to this” once the person speaking has said yes".into();
            } else {
                st.error.clear();
                st.progress = 0.0;
                st.work = Some(Work::Reading { source: source.clone(), job: Job::start(net, &source, RATE) });
            }
        }
        let (error, progress) = (st.error.clone(), st.progress);
        let busy = st.work.as_ref().map(|w| match w {
            Work::Reading { .. } => "Reading the recording",
            Work::Listening { .. } => "Listening to the voice",
        });

        let (values, net, _) = ctx.shared_net::<StoreValues>();
        let mut none = NoNet;
        let net = net.unwrap_or(&mut none);
        values.pump(net, timer_now);
        let done = made.is_some();
        let mut kept = None;
        if let Some(flow) = &flow {
            if let Some((source, voice)) = &made {
                values.write(net, flow, &key_of(source), voice, timer_now);
            }
            if !source.is_empty() {
                let key = key_of(&source);
                if forget {
                    values.clear(net, flow, &key, timer_now);
                }
                kept = Some(values.read(net, flow, &key).1.value).filter(|v| cloned_voice(v).is_some());
            }
        }

        let idle = match &kept {
            _ if source.is_empty() => "Choose a recording",
            Some(_) => "The voice is ready",
            None => "Press Clone",
        };
        let status = if error.is_empty() { busy.unwrap_or(idle) } else { &error };
        Ok(outputs([
            ("voice", kept.unwrap_or(Value::Null)),
            ("progress", Value::Num(progress)),
            ("done", Value::Bool(done)),
            ("status", Value::from(status)),
            ("_error", if error.is_empty() { Value::Null } else { Value::from(error.as_str()) }),
        ]))
    }
}
