//! `metronome`: `metronomeExecutor` in packages/engine-ts/src/executors/timing.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, to_js_string};

/// What a plain object inherits: `SUBDIVISIONS[name]` finds a function (or the prototype) there,
/// and arithmetic on it is NaN.
const OBJECT_PROTOTYPE: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

struct State {
    running: bool,
    prev_running: bool,
    /// Position in ticks (sub-beats), accumulated per frame so tempo changes are smooth.
    pos: f64,
    last_time: f64,
    last_frame: f64,
    last_tick: f64,
    last_bar_num: f64,
    /// Beat/bar high last frame, and a tick that landed while it was (sent next frame).
    beat_high: bool,
    bar_high: bool,
    beat_pending: bool,
    bar_pending: bool,
}

impl State {
    fn fresh(&mut self, now: f64) {
        self.pos = 0.0;
        self.last_time = now;
        self.last_frame = -2.0;
        self.last_tick = -1.0;
        self.last_bar_num = -1.0;
        self.beat_high = false;
        self.bar_high = false;
        self.beat_pending = false;
        self.bar_pending = false;
    }
}

#[derive(Default)]
pub struct Metronome {
    state: Option<State>,
}

/// Fire now, or a frame late when the output is still high from the last pulse.
fn emit(fire: bool, high: bool, pending: bool) -> (bool, bool) {
    if !(fire || pending) {
        (false, false)
    } else if high {
        (false, true)
    } else {
        (true, false)
    }
}

impl Node for Metronome {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let bpm = js_max(1.0, js_min(999.0, ctx.num("bpm", 120.0)));
        let beats_per_bar = js_max(1.0, ctx.num("beatsPerBar", 4.0).floor());
        let subdivision = match to_js_string(&ctx.control_or("subdivision", Value::from("1"))).as_str() {
            "1" => 1.0,
            "1/2" => 2.0,
            "1/4" => 4.0,
            "1/8" => 8.0,
            "1/16" => 16.0,
            k if OBJECT_PROTOTYPE.contains(&k) => f64::NAN,
            _ => 1.0,
        };
        let swing = js_max(0.0, js_min(100.0, ctx.num("swing", 0.0)));
        let running_control = ctx.control_or("running", Value::Bool(true)).truthy();
        let now = ctx.total_time;

        let st = self.state.get_or_insert_with(|| {
            let mut s = State {
                running: running_control,
                prev_running: running_control,
                pos: 0.0,
                last_time: 0.0,
                last_frame: 0.0,
                last_tick: 0.0,
                last_bar_num: 0.0,
                beat_high: false,
                bar_high: false,
                beat_pending: false,
                bar_pending: false,
            };
            s.fresh(now);
            s
        });
        let has_start = ctx.trig("start");
        let has_stop = ctx.trig("stop");
        // The Running control: off → on starts from zero, on → off stops.
        if running_control && !st.prev_running {
            st.fresh(now);
            st.running = true;
        } else if !running_control && st.prev_running {
            st.running = false;
        }
        st.prev_running = running_control;
        if has_start && !st.running {
            st.fresh(now);
            st.running = true;
        }
        if has_stop && st.running {
            st.running = false;
        }
        if !st.running {
            return Ok(outputs([
                ("beat", Value::Num(0.0)),
                ("bar", Value::Num(0.0)),
                ("beatNum", Value::Num(0.0)),
                ("barNum", Value::Num(0.0)),
                ("phase", Value::Num(0.0)),
            ]));
        }

        // This frame's time at this frame's tempo.
        let dt = js_max(0.0, now - st.last_time);
        st.last_time = now;
        if st.last_tick >= 0.0 {
            st.pos += dt * (bpm / 60.0) * subdivision;
        }
        // Swing delays each pair's off-beat by up to half a tick.
        let s = (swing / 100.0) * 0.5;
        let pair = (st.pos / 2.0).floor();
        let in_pair = st.pos - pair * 2.0;
        let offbeat = if s > 0.0 { in_pair >= 1.0 + s } else { in_pair >= 1.0 };
        let tick = pair * 2.0 + if offbeat { 1.0 } else { 0.0 };
        let phase = if s > 0.0 {
            if offbeat { (in_pair - (1.0 + s)) / (1.0 - s) } else { in_pair / (1.0 + s) }
        } else {
            in_pair % 1.0
        };
        let beat_index = (tick / subdivision).floor();
        let beat_num = beat_index % beats_per_bar;
        let bar_num = (beat_index / beats_per_bar).floor();

        let new_tick = tick != st.last_tick;
        let new_bar = new_tick && tick % (subdivision * beats_per_bar) == 0.0 && bar_num != st.last_bar_num;
        st.last_tick = tick;
        if new_bar {
            st.last_bar_num = bar_num;
        }
        // "High last frame" counts only when this node ran on the frame before.
        let consecutive = ctx.frame_count == st.last_frame + 1.0;
        st.last_frame = ctx.frame_count;
        let (beat_out, beat_pend) = emit(new_tick, consecutive && st.beat_high, st.beat_pending);
        let (bar_out, bar_pend) = emit(new_bar, consecutive && st.bar_high, st.bar_pending);
        st.beat_high = beat_out;
        st.beat_pending = beat_pend;
        st.bar_high = bar_out;
        st.bar_pending = bar_pend;

        Ok(outputs([
            ("beat", Value::Num(if beat_out { 1.0 } else { 0.0 })),
            ("bar", Value::Num(if bar_out { 1.0 } else { 0.0 })),
            ("beatNum", Value::Num(beat_num + 1.0)),
            ("barNum", Value::Num(bar_num + 1.0)),
            ("phase", Value::Num(js_max(0.0, js_min(1.0, phase)))),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Metronome>("metronome")];
