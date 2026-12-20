//! Lip Sync (`lip-sync`, registry/characters/lip-sync/node.ts): an avatar's mouth moves with a
//! sound, by its level and vowel colour through an analyser on the audio context, or by the words
//! of a voice it can't hear (Text, Spoken and Speaking).
//!
//! A bellows voice's own mouth (`voiceMouthOf`) is its articulator probe's last frame, and nothing
//! reads a probe's frames natively yet (see audio/singer.rs), as none reach the app's recorder: a
//! voice is followed by its level here, as it is there whenever its probe has posted nothing.

use super::lipsync::{Event, LipSync, Source, VOWELS, bands_from_spectrum, rms};
use latch_core::net::Net;
use latch_core::registry::{Parity, Ported};
use latch_core::three::vrm::Release;
use latch_core::three::{Three, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_nodes_pure::audio::audio_node;
use latch_value::Value;
use latch_value::number::{js_max, js_min};

/// `FFT`: the analyser's size; its waveform has as many samples, its spectrum half.
const FFT: usize = 1024;

/// Words mode: the text, where each word starts, the next one to say.
struct Words {
    text: String,
    starts: Vec<f64>,
    words: Vec<String>,
    next: usize,
    voiced: bool,
    spoken: f64,
}

/// `LipState`.
struct St {
    avatar: Option<u32>,
    lip: LipSync,
    t: f64,
    audio: Value,
    analyser: Option<String>,
    speaking: bool,
    words: Option<Words>,
}

#[derive(Default)]
pub struct Lip {
    st: Option<St>,
}

/// `closeMouth(avatar)`: the five vowels back to 0.
fn close_mouth(three: &mut Three, avatar: Option<u32>) {
    let Some(root) = avatar else { return };
    if let Some(m) = three.avatars.of(&handle(root)).and_then(|a| a.vrm.expressions.as_mut()) {
        for v in VOWELS {
            m.set_value(v, 0.0);
        }
    }
}

/// `unlisten(st)`: the audio let go of the analyser (in a try: what isn't connected is ignored).
fn unlisten(net: &mut dyn Net, st: &mut St) {
    if let (Some(a), Some(analyser)) = (audio_node(&st.audio), &st.analyser) {
        net.audio_disconnect(a, Some(analyser));
    }
    st.audio = Value::Null;
}

/// `listen(st, audio)`: an analyser on the context, connected once per source. `Err` where
/// `audio.connect` throws (a value that isn't audio).
fn listen(net: &mut dyn Net, st: &mut St, audio: &Value) -> Result<(), String> {
    if latch_value::strict_eq(&st.audio, audio) {
        return Ok(());
    }
    unlisten(net, st);
    if !audio.truthy() {
        return Ok(());
    }
    let analyser = st.analyser.get_or_insert_with(|| net.audio_new("analyser", &Value::Null)).clone();
    let Some(a) = audio_node(audio) else { return Err("audio.connect is not a function".into()) };
    net.audio_connect(a, &analyser, 0, 0);
    st.audio = audio.clone();
    Ok(())
}

/// `/\S+/g` over `text`: each word and where it starts, in UTF-16 units.
fn words_of(text: &str) -> (Vec<f64>, Vec<String>) {
    let (mut starts, mut words) = (Vec::new(), Vec::new());
    let mut cur: Option<(f64, String)> = None;
    let mut at = 0usize;
    for c in text.chars() {
        if latch_value::number::is_js_space(c) {
            if let Some((s, w)) = cur.take() {
                starts.push(s);
                words.push(w);
            }
        } else {
            cur.get_or_insert_with(|| (at as f64, String::new())).1.push(c);
        }
        at += c.len_utf16();
    }
    if let Some((s, w)) = cur {
        starts.push(s);
        words.push(w);
    }
    (starts, words)
}

/// `followWords(st, text, spoken, voiced)`: each word on the timeline as the voice reaches it.
fn follow_words(st: &mut St, text: &str, spoken: f64, voiced: bool) {
    let fresh = match &st.words {
        None => true,
        Some(w) => w.text != text && (!w.voiced || spoken < w.spoken),
    };
    if fresh {
        if st.words.as_ref().is_some_and(|w| w.voiced) {
            st.lip.stop();
        }
        let (starts, words) = words_of(text);
        st.words = Some(Words { text: text.to_owned(), starts, words, next: 0, voiced: false, spoken });
    }
    let t = st.t;
    let (w, lip) = (st.words.as_mut().expect("set above"), &mut st.lip);
    w.spoken = spoken;
    if voiced && !w.voiced {
        lip.stop();
        w.next = 0;
        while w.next + 1 < w.starts.len() && w.starts[w.next + 1] <= spoken {
            w.next += 1;
        }
        if w.next < w.words.len() {
            lip.push(Event::Word { time: t, text: &w.words[w.next] });
            w.next += 1;
        }
    } else if voiced {
        while w.next < w.starts.len() && w.starts[w.next] <= spoken {
            lip.push(Event::Word { time: t, text: &w.words[w.next] });
            w.next += 1;
        }
    } else if w.voiced {
        lip.push(Event::End { time: t });
    }
    w.voiced = voiced;
}

impl Node for Lip {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let node = ctx.node_id.to_owned();
        let obj = ctx.input("object").clone();
        let mut out: Outputs = latch_core::outputs([
            ("object", if obj.is_nullish() { Value::Null } else { obj.clone() }),
            ("open", Value::Num(0.0)),
            ("vowel", Value::Str(String::new())),
            ("source", Value::Str("silent".into())),
        ]);
        let three = ctx.shared::<Three>();
        let avatar = if obj.truthy() { id_of(&obj).filter(|&r| three.avatars.of(&handle(r)).is_some()) } else { None };
        if obj.truthy() && avatar.is_none() {
            out.insert(
                "_error".into(),
                Value::Str("Wire an Avatar into Avatar (a plain 3D model has no mouth shapes)".into()),
            );
        }
        let st = self.st.get_or_insert_with(|| St {
            avatar: None,
            lip: LipSync::default(),
            t: 0.0,
            audio: Value::Null,
            analyser: None,
            speaking: false,
            words: None,
        });
        if st.avatar != avatar {
            close_mouth(three, st.avatar);
            st.avatar = avatar;
        }

        let dt = js_min(0.1, js_max(0.0, ctx.delta_time));
        st.t += dt;
        let audio = match ctx.input("audio") {
            v if v.is_nullish() => Value::Null,
            v => v.clone(),
        };
        let sensitivity = js_max(0.1, ctx.num("sensitivity", 4.0));
        let words = (ctx.inputs.contains_key("spoken") && ctx.inputs.contains_key("speaking"))
            .then(|| (ctx.str("text", ""), js_max(0.0, ctx.num("spoken", 0.0)), ctx.level("speaking")));
        let strength = js_min(1.0, js_max(0.0, ctx.num("strength", 1.0)));
        let (_, net, _) = ctx.shared_net::<Three>();
        match net {
            Some(net) => {
                listen(net, st, &audio).map_err(NodeError::new)?;
                match (&st.analyser, st.audio.truthy()) {
                    (Some(analyser), true) => {
                        let wave: Vec<f32> = net.audio_read(analyser, FFT).into_iter().map(|v| v as f32).collect();
                        let spectrum: Vec<u8> =
                            net.audio_read_bytes(analyser, FFT / 2).into_iter().map(|v| v as u8).collect();
                        st.lip.gain = sensitivity;
                        let rate = net.audio_sample_rate();
                        st.lip.set_level(rms(&wave), Some(bands_from_spectrum(&spectrum, rate, FFT as f64)));
                    }
                    _ => st.lip.set_level(0.0, None),
                }
            }
            None => st.lip.set_level(0.0, None),
        }
        if let Some((text, spoken, voiced)) = words {
            follow_words(st, &text, spoken, voiced);
        }
        let t = st.t;
        let frame = st.lip.update(t, dt).clone();
        let source = match frame.source {
            Source::Silent => "silent",
            Source::Timeline => "words",
            Source::Energy => "level",
        };
        out.insert("source".into(), Value::Str(source.into()));

        let quiet = frame.source == Source::Silent && frame.vowels.iter().all(|&v| v < 1e-3);
        let three = ctx.shared::<Three>();
        if let Some(root) = avatar
            && !quiet
        {
            // `drive(sink, frame, 'vrm')`, each vowel through the avatar's `setValue` (clamped).
            if let Some(m) = three.avatars.of(&handle(root)).and_then(|a| a.vrm.expressions.as_mut()) {
                for (k, v) in VOWELS.iter().zip(frame.vowels) {
                    m.set_value(k, js_max(0.0, js_min(1.0, v * strength)));
                }
            }
        } else if st.speaking {
            close_mouth(three, avatar);
        }
        st.speaking = avatar.is_some() && !quiet;

        let mut top = "";
        let mut best = 0.05;
        for (k, &v) in VOWELS.iter().zip(&frame.vowels) {
            if v > best {
                best = v;
                top = k;
            }
        }
        out.insert("open".into(), Value::Num(js_min(1.0, js_max(0.0, frame.open))));
        out.insert("vowel".into(), Value::Str(top.into()));
        // What its dispose puts back: the mouth closed.
        match st.avatar {
            Some(root) => {
                let written = VOWELS.iter().map(|v| (*v).to_owned()).collect();
                three.avatars.releases.insert(node, Release { root, written, ..Release::default() });
            }
            None => {
                three.avatars.releases.remove(&node);
            }
        }
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        // `unlisten(st)`; the mouth closes with the node's release (`Three::dispose_node`).
        if let Some(mut st) = self.st.take() {
            unlisten(net, &mut st);
        }
    }
}

// `@hackbuild/lipsync` runs on V8's `Math.cos` and `**`, these on libm: a last bit can differ, and
// the mouth's followers keep it.
pub const NODES: &[Ported] = &[Ported::new::<Lip>("lip-sync").parity(Parity::Relative(1e-12)).changes_input("object")];
