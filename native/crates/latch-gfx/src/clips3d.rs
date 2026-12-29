//! Clip Player (`registry/3d/clip-player`): a model's animation clips played on three's
//! `AnimationMixer` ([`latch_core::three::animation`]), one mixer per node on the model it's given.

use latch_core::registry::{Parity, Ported};
use latch_core::three::animation::{Event, LOOP_ONCE, LOOP_REPEAT, Mixer, pick_clip};
use latch_core::three::{ClipRig, Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::js_max;

/// `clip-player`: what it plays lives in the flow's [`Three`] (`clipRigs`), released with the node.
#[derive(Default)]
pub struct ClipPlayer;

impl Node for ClipPlayer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let obj = ctx.input("object").clone();
        let mut out = latch_core::outputs([
            ("object", Value::Null),
            ("time", Value::Num(0.0)),
            ("done", Value::Num(0.0)),
            ("playing", Value::Bool(false)),
            ("clipName", Value::Str(String::new())),
            ("clips", Value::array(Vec::new())),
        ]);
        // An avatar (`avatarOf`) is never one natively: no native node makes one yet.
        let root = ctx.shared::<Three>().object(&obj);
        let Some(root) = root else {
            let three = ctx.shared::<Three>();
            if let Some(rig) = three.clip_rigs.remove(&id) {
                three.release_rig(rig);
            }
            return Ok(out);
        };
        let want = match ctx.input("clip") {
            v if !v.is_nullish() => v.clone(),
            _ => ctx.control("clip").clone(),
        };
        let loop_ = ctx.bool("loop", true);
        let fade = ctx.num("fade", 0.3);
        let auto_play = ctx.bool("autoPlay", true);
        let delta = ctx.delta_time;

        let three = ctx.shared::<Three>();
        let mut rig = match three.clip_rigs.remove(&id) {
            Some(rig) if rig.root == root => rig,
            old => {
                if let Some(old) = old {
                    three.release_rig(old);
                }
                ClipRig {
                    root,
                    mixer: Mixer::new(root),
                    action: None,
                    clip: None,
                    playing: false,
                    done: false,
                    started: false,
                }
            }
        };
        let clips = three.clips_of(root);
        let clip = pick_clip(three, &clips, &want);
        let result = (|| -> Result<(), String> {
            if let Some(c) = clip
                && Some(c) != rig.clip
            {
                let Some(next) = rig.mixer.clip_action(three, c)? else { return Ok(()) };
                rig.mixer.reset(next);
                match rig.action {
                    Some(prev) if rig.playing => {
                        rig.mixer.play(three, next)?;
                        rig.mixer.cross_fade_to(prev, next, js_max(0.0, fade));
                    }
                    Some(prev) => rig.mixer.stop(three, prev),
                    None => {}
                }
                rig.action = Some(next);
                rig.clip = Some(c);
            }
            Ok(())
        })();
        let action = rig.action;
        three.clip_rigs.insert(id.clone(), rig);
        result.map_err(NodeError::new)?;

        if let Some(action) = action {
            let play = ctx.trig("play");
            let stop = ctx.trig("stop");
            let speed = ctx.num("speed", 1.0);
            let three = ctx.shared::<Three>();
            let Some(mut rig) = three.clip_rigs.remove(&id) else { return Ok(out) };
            rig.mixer.set_loop(action, if loop_ { LOOP_REPEAT } else { LOOP_ONCE }, f64::INFINITY);
            rig.mixer.set_clamp_when_finished(action, !loop_);
            let start = play || (!rig.started && auto_play);
            rig.started = true;
            let mut result = Ok(());
            if start {
                // Play starts this clip alone: anything still held or fading out stops.
                for &c in &clips {
                    if Some(c) != rig.clip
                        && let Some(a) = rig.mixer.existing_action(c)
                    {
                        rig.mixer.stop(three, a);
                    }
                }
                rig.mixer.reset(action);
                result = rig.mixer.play(three, action);
                rig.playing = true;
            }
            if result.is_ok() {
                if stop && rig.playing {
                    rig.mixer.stop_all_action(three);
                    rig.playing = false;
                }
                rig.mixer.time_scale = speed;
                // The mixer's `finished` listener (a `loop` event has none).
                if rig.playing && rig.mixer.update(three, js_max(0.0, delta)).contains(&Event::Finished) {
                    rig.done = true;
                    rig.playing = false;
                }
            }
            three.clip_rigs.insert(id.clone(), rig);
            result.map_err(NodeError::new)?;
        }

        let three = ctx.shared::<Three>();
        let Some(rig) = three.clip_rigs.get_mut(&id) else { return Ok(out) };
        let names: Vec<Value> =
            clips.iter().map(|c| Value::Str(three.clips.get(c).map(|c| c.name.clone()).unwrap_or_default())).collect();
        out.insert("object".into(), handle(root));
        out.insert("time".into(), Value::Num(rig.action.map_or(0.0, |a| rig.mixer.action_time(a))));
        out.insert("done".into(), Value::Num(if rig.done { 1.0 } else { 0.0 }));
        rig.done = false;
        out.insert("playing".into(), Value::Bool(rig.playing));
        let name = clip.and_then(|c| three.clips.get(&c)).map(|c| c.name.clone()).unwrap_or_default();
        out.insert("clipName".into(), Value::Str(name));
        out.insert("clips".into(), Value::array(names));
        if clips.is_empty() {
            out.insert("_error".into(), Value::Str("This model has no animations".into()));
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ClipPlayer>("clip-player").parity(Parity::Exact)];
