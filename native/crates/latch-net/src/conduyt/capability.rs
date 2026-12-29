//! The CONDUYT capability nodes (src/renderer/registry/conduyt/*/node.ts) and what they share
//! (`shared.ts`): the Board input, per-node state that follows the board it is wired to, module
//! claiming, and commands sent under channels named after the node.

use super::wire::cmd;
use super::*;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, js_trim, number_to_string, to_int32, to_number};

// ── Shared (shared.ts) ──────────────────────────────────────────────────────────────────────────

/// What a capability node reads from its context before reaching the shared state.
struct Seen {
    owner: String,
    /// The Board input, and whether there is one (`ctx.inputs.has('board')`).
    input: Value,
    wired: bool,
    now: f64,
    frame: (f64, f64),
}

impl Seen {
    fn of(ctx: &Ctx<'_>) -> Seen {
        Seen {
            owner: ctx.node_id.to_owned(),
            input: ctx.input("board").clone(),
            wired: ctx.inputs.contains_key("board"),
            now: ctx.total_time * 1000.0,
            frame: (ctx.frame_count, ctx.total_time),
        }
    }
}

/// Run a capability node's body: the frame's events played first, the node's state attached to
/// the board on its input, and what the body set going run after (the executor's microtasks).
/// The body gets the board (connected) and the clock, which only a runner has.
fn run_node(
    ctx: &mut Ctx<'_>,
    init: fn() -> Extra,
    body: impl FnOnce(&mut Conduyt, Option<(u64, &mut dyn latch_core::Clock)>, &Seen) -> Outputs,
) -> Result<Outputs, NodeError> {
    let seen = Seen::of(ctx);
    let (c, net, clock) = ctx.shared_net::<Conduyt>();
    let (Some(net), Some(clock)) = (net, clock) else {
        attach(c, &seen.owner, &Value::Null, init);
        return Ok(body(c, None, &seen));
    };
    c.pump(net, seen.now, seen.frame);
    let board = attach(c, &seen.owner, &seen.input, init);
    let out = body(c, board.map(|id| (id, clock)), &seen);
    c.settle(net, seen.now);
    Ok(out)
}

/// What a capability node sends when it lets go of a board that is still connected (the
/// `cleanup` given to `conduytNodeState`).
pub(super) fn cleanup(st: &NodeSt, b: &mut Board) {
    let steps: Vec<Step> = match st.extra {
        Extra::Servo(Some(id)) => vec![Step::cmd(cmd::MOD_CMD, vec![id, 0x04])],
        Extra::NeoPixel { strip: Some(id), .. } => {
            vec![Step::cmd(cmd::MOD_CMD, vec![id, 0x04, 0, 0, 0]), Step::cmd(cmd::MOD_CMD, vec![id, 0x05])]
        }
        Extra::Oled(Some(id)) => vec![Step::cmd(cmd::MOD_CMD, vec![id, 0x02]), Step::cmd(cmd::MOD_CMD, vec![id, 0x06])],
        Extra::Stepper { stepper: Some(id), moving: true, .. } => vec![Step::cmd(cmd::MOD_CMD, vec![id, 0x04])],
        _ => return,
    };
    // `void board.run(…).catch(() => {})`.
    b.run(Box::new(move |_, _| steps), Box::new(|_, _, _| {}));
}

/// `releaseFrom(board, owner)`.
pub(super) fn release_from(b: &mut Board, owner: &str) {
    b.unwatch(owner);
    b.release(owner);
    b.forget(&format!("{owner}:"));
}

/// `attach(ctx, store, init)`: the node's state, moved over (and reset) when its board changes;
/// the connected board on its input, if any. No node passes `attach` its cleanup, so a node moved
/// off a board only lets go of it; the cleanup runs when the node is deleted.
fn attach(c: &mut Conduyt, owner: &str, input: &Value, init: fn() -> Extra) -> Option<u64> {
    let board = c.board_of(input).filter(|id| c.board(*id).is_some_and(|b| b.status == Status::Connected));
    let cur = c
        .nodes
        .entry(owner.to_owned())
        .or_insert_with(|| NodeSt { owner: owner.to_owned(), extra: init(), ..NodeSt::default() })
        .board;
    if cur != board {
        if let Some(b) = cur.and_then(|old| c.board_mut(old)) {
            release_from(b, owner);
        }
        let st = c.nodes.get_mut(owner).unwrap();
        st.board = board;
        st.setup_key.clear();
        st.setting_up = false;
        st.error.clear();
        st.extra = init();
    }
    board
}

/// `ensureSetup(st, board, key, module, setup)`: true once set up on this board. A failed setup is
/// shown and not tried again until the key (or the board) changes.
fn ensure_setup(c: &mut Conduyt, id: u64, owner: &str, key: String, module: Option<&str>, setup: Build) -> bool {
    let (b, nodes) = c.board_and_nodes(id).unwrap();
    let st = nodes.get_mut(owner).unwrap();
    if st.setup_key == key {
        return !st.setting_up && !st.error.starts_with("setup:");
    }
    if let Some(m) = module
        && let Some(taken) = b.claim(m, owner)
    {
        st.error = taken;
        return false;
    }
    st.setup_key = key.clone();
    st.setting_up = true;
    st.error.clear();
    b.forget(&format!("{owner}:"));
    let o = owner.to_owned();
    b.run(
        setup,
        Box::new(move |_, nodes, r| {
            let Some(st) = nodes.get_mut(&o) else { return };
            if st.setup_key != key {
                return;
            }
            st.setting_up = false;
            if let Err(m) = r {
                st.error = format!("setup: {m}");
            }
        }),
    );
    false
}

/// `sendFor(st, board, channel, fn)`: a command for this node's `channel` whose failure shows on
/// the node.
fn send_for(b: &mut Board, owner: &str, channel: &str, build: Build) {
    let (o, o2) = (owner.to_owned(), owner.to_owned());
    b.send(
        &format!("{owner}:{channel}"),
        Box::new(move |b, n| {
            let mut steps = build(b, n);
            // Working again.
            steps.push(Step::effect(move |_, n| {
                if let Some(st) = n.get_mut(&o)
                    && !st.error.starts_with("setup:")
                {
                    st.error.clear();
                }
            }));
            steps
        }),
        Some(Box::new(move |_, n, m| {
            if let Some(st) = n.get_mut(&o2) {
                st.error = m;
            }
        })),
    );
}

/// `changedFor(st, board, channel, value)`.
fn changed_for(b: &mut Board, owner: &str, channel: &str, value: &Value) -> bool {
    b.changed(&format!("{owner}:{channel}"), value)
}

/// `shownError(st, board, ctx)`: setup errors without their marker.
fn shown_error(c: &Conduyt, board: Option<u64>, seen: &Seen) -> String {
    if board.is_none() {
        return if seen.wired {
            "the board is not connected yet (Choose board… on the Board node, then Play)".into()
        } else {
            "wire a CONDUYT Board into Board".into()
        };
    }
    let e = c.nodes.get(&seen.owner).map(|st| st.error.as_str()).unwrap_or("");
    e.strip_prefix("setup: ").unwrap_or(e).to_owned()
}

/// The node's state.
fn st<'a>(c: &'a mut Conduyt, owner: &str) -> &'a mut NodeSt {
    c.nodes.get_mut(owner).unwrap()
}

/// `Number(v) || fallback`.
fn number_or(v: &Value, fallback: f64) -> f64 {
    let n = to_number(v);
    if n == 0.0 || n.is_nan() { fallback } else { n }
}

/// `x === true || (typeof x === 'number' && x > 0)`.
fn high(v: &Value) -> bool {
    matches!(v, Value::Bool(true)) || matches!(v, Value::Num(n) if *n > 0.0)
}

/// A module's command: `[id, code, …data]`.
fn module_cmd(id: u8, code: u8, data: &[u8]) -> Step {
    let mut p = vec![id, code];
    p.extend_from_slice(data);
    Step::cmd(cmd::MOD_CMD, p)
}

/// The module by name (`new ConduytX(d)` throws if the firmware has none).
fn module_steps(b: &Board, name: &str, steps: impl FnOnce(u8) -> Vec<Step>) -> Vec<Step> {
    match b.module(name) {
        Ok(id) => steps(id),
        Err(e) => vec![Step::Fail(e)],
    }
}

fn outputs(pairs: Vec<(&str, Value)>) -> Outputs {
    let mut out = Outputs::new();
    for (k, v) in pairs {
        out.insert(k.into(), v);
    }
    out
}

/// The error output: the node's, else the pin read's.
fn error_or_read(c: &Conduyt, board: Option<u64>, seen: &Seen) -> String {
    let e = shown_error(c, board, seen);
    if !e.is_empty() {
        return e;
    }
    board.and_then(|id| c.board(id)).map(|b| b.read_error(&seen.owner)).unwrap_or_default()
}

// ── Pins ────────────────────────────────────────────────────────────────────────────────────────

/// `conduyt-digital-out`.
#[derive(Default)]
pub struct DigitalOut;

impl Node for DigitalOut {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pin = js_max(0.0, js_round(ctx.num("pin", 13.0)));
        let v = if ctx.bool("value", false) != ctx.bool("invert", false) { 1.0 } else { 0.0 };
        run_node(
            ctx,
            || Extra::None,
            |c, board, seen| {
                let bid = board.as_ref().map(|b| b.0);
                if let Some((id, _)) = board {
                    let o = &seen.owner;
                    let setup: Build = Box::new(move |_, _| vec![Step::cmd(cmd::PIN_MODE, vec![u8_of(pin), 0x01])]);
                    if ensure_setup(c, id, o, format!("out:{}", number_to_string(pin)), None, setup) {
                        let b = c.board_mut(id).unwrap();
                        if changed_for(b, o, "v", &Value::array(vec![Value::Num(pin), Value::Num(v)])) {
                            send_for(
                                b,
                                o,
                                "v",
                                Box::new(move |_, _| vec![Step::cmd(cmd::PIN_WRITE, vec![u8_of(pin), v as u8])]),
                            );
                        }
                    }
                }
                outputs(vec![("error", Value::Str(shown_error(c, bid, seen)))])
            },
        )
    }
}

/// `conduyt-pwm-out`.
#[derive(Default)]
pub struct PwmOut;

impl Node for PwmOut {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pin = js_max(0.0, js_round(ctx.num("pin", 9.0)));
        let raw = ctx.num("value", 0.0);
        let byte = ctx.str("range", "unit") == "byte";
        let v = js_round(js_max(0.0, js_min(255.0, if byte { raw } else { raw * 255.0 })));
        run_node(
            ctx,
            || Extra::None,
            |c, board, seen| {
                let bid = board.as_ref().map(|b| b.0);
                if let Some((id, _)) = board {
                    let o = &seen.owner;
                    let setup: Build = Box::new(move |_, _| vec![Step::cmd(cmd::PIN_MODE, vec![u8_of(pin), 0x02])]);
                    if ensure_setup(c, id, o, format!("pwm:{}", number_to_string(pin)), None, setup) {
                        let b = c.board_mut(id).unwrap();
                        if changed_for(b, o, "v", &Value::array(vec![Value::Num(pin), Value::Num(v)])) {
                            send_for(
                                b,
                                o,
                                "v",
                                Box::new(move |_, _| vec![Step::cmd(cmd::PIN_WRITE, vec![u8_of(pin), u8_of(v)])]),
                            );
                        }
                    }
                }
                outputs(vec![("error", Value::Str(shown_error(c, bid, seen)))])
            },
        )
    }
}

/// `conduyt-analog-in`.
#[derive(Default)]
pub struct AnalogIn;

impl Node for AnalogIn {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pin = ctx.str("pin", "A0");
        let pin = match js_trim(&pin) {
            "" => "A0".to_owned(),
            t => t.to_owned(),
        };
        let full = number_or(ctx.control("resolution"), 1023.0);
        let k = js_max(0.0, js_min(0.98, ctx.num("smoothing", 0.5)));
        run_node(
            ctx,
            || Extra::AnalogIn { smooth: None },
            |c, board, seen| {
                let bid = board.as_ref().map(|b| b.0);
                let o = &seen.owner;
                let mut raw = None;
                if let Some((id, _)) = board {
                    let b = c.board_mut(id).unwrap();
                    b.watch(o, &pin, ReadMode::Analog);
                    raw = b.value(o);
                }
                let Extra::AnalogIn { smooth } = &mut st(c, o).extra else { unreachable!() };
                let mut value = smooth.unwrap_or(0.0);
                if let Some(r) = raw {
                    let v = js_max(0.0, js_min(1.0, r / full));
                    value = match *smooth {
                        None => v,
                        Some(s) => s * k + v * (1.0 - k),
                    };
                    *smooth = Some(value);
                }
                let error = error_or_read(c, bid, seen);
                outputs(vec![
                    ("value", Value::Num(value)),
                    ("raw", Value::Num(raw.unwrap_or(0.0))),
                    ("error", Value::Str(error)),
                ])
            },
        )
    }
}

/// `conduyt-digital-in`.
#[derive(Default)]
pub struct DigitalIn;

impl Node for DigitalIn {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pin = ctx.str("pin", "2");
        let pin = match js_trim(&pin) {
            "" => "2".to_owned(),
            t => t.to_owned(),
        };
        let pullup = ctx.bool("pullup", true);
        let active_low = ctx.bool("activeLow", true);
        run_node(
            ctx,
            || Extra::DigitalIn { last: None },
            |c, board, seen| {
                let bid = board.as_ref().map(|b| b.0);
                let o = &seen.owner;
                let mut raw = None;
                if let Some((id, _)) = board {
                    let b = c.board_mut(id).unwrap();
                    b.watch(o, &pin, if pullup { ReadMode::Pullup } else { ReadMode::Digital });
                    raw = b.value(o);
                }
                let pressed = raw.is_some_and(|r| (r != 0.0) != active_low);
                let Extra::DigitalIn { last } = &mut st(c, o).extra else { unreachable!() };
                let was = *last;
                *last = raw.map(|_| pressed);
                let error = error_or_read(c, bid, seen);
                outputs(vec![
                    ("pressed", Value::Bool(pressed)),
                    ("down", Value::Num(if was == Some(false) && pressed { 1.0 } else { 0.0 })),
                    ("up", Value::Num(if was == Some(true) && !pressed { 1.0 } else { 0.0 })),
                    ("raw", Value::Num(raw.unwrap_or(0.0))),
                    ("error", Value::Str(error)),
                ])
            },
        )
    }
}

// ── Modules ─────────────────────────────────────────────────────────────────────────────────────

/// `conduyt-servo`.
#[derive(Default)]
pub struct Servo;

impl Node for Servo {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pin = js_max(0.0, js_round(ctx.num("pin", 9.0)));
        let min_us = js_round(ctx.num("minUs", 544.0));
        let max_us = js_round(ctx.num("maxUs", 2400.0));
        let a = js_round(js_max(0.0, js_min(180.0, ctx.num("angle", 90.0))));
        run_node(
            ctx,
            || Extra::Servo(None),
            |c, board, seen| {
                let bid = board.as_ref().map(|b| b.0);
                if let Some((id, _)) = board {
                    let o = seen.owner.clone();
                    let key = [pin, min_us, max_us].map(number_to_string).join(":");
                    let owner = o.clone();
                    let setup: Build = Box::new(move |b, n| {
                        let mut steps = Vec::new();
                        if let Some(Extra::Servo(Some(old))) = n.get(&owner).map(|s| &s.extra) {
                            steps.push(Step::Cmd {
                                ty: cmd::MOD_CMD,
                                payload: vec![*old, 0x04],
                                ignore: true,
                                after: None,
                            });
                        }
                        steps.extend(module_steps(b, "servo", |m| {
                            vec![Step::then(cmd::MOD_CMD, servo_attach(m, pin, min_us, max_us), move |_, n, _| {
                                if let Some(st) = n.get_mut(&owner) {
                                    st.extra = Extra::Servo(Some(m));
                                }
                            })]
                        }));
                        steps
                    });
                    let ready = ensure_setup(c, id, &o, key, Some("servo"), setup);
                    if let (true, Extra::Servo(Some(m))) = (ready, st(c, &o).extra.clone()) {
                        let b = c.board_mut(id).unwrap();
                        if changed_for(b, &o, "a", &Value::Num(a)) {
                            send_for(b, &o, "a", Box::new(move |_, _| vec![module_cmd(m, 0x02, &[low_byte(a)])]));
                        }
                    }
                }
                outputs(vec![("error", Value::Str(shown_error(c, bid, seen)))])
            },
        )
    }
}

/// `x & 0xFF`.
fn low_byte(x: f64) -> u8 {
    (to_int32(x) & 0xff) as u8
}

/// Polled 30 times a second (the library's tick events can't be unsubscribed).
const ENCODER_POLL_MS: f64 = 33.0;

/// `conduyt-encoder`.
#[derive(Default)]
pub struct Encoder;

fn encoder_init() -> Extra {
    Extra::Encoder { enc: None, count: None, last_poll: f64::NEG_INFINITY, prev: None, reset_high: false }
}

impl Node for Encoder {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = js_max(0.0, js_round(ctx.num("pinA", 2.0)));
        let pb = js_max(0.0, js_round(ctx.num("pinB", 3.0)));
        let reset = high(ctx.input("reset"));
        run_node(ctx, encoder_init, |c, board, seen| {
            let bid = board.as_ref().map(|b| b.0);
            let o = seen.owner.clone();
            if let Some((id, clock)) = board {
                let owner = o.clone();
                let setup: Build = Box::new(move |b, _| {
                    module_steps(b, "encoder", |m| {
                        vec![Step::then(cmd::MOD_CMD, vec![m, 0x01, u8_of(a), u8_of(pb)], move |_, n, _| {
                            if let Some(Extra::Encoder { enc, .. }) = n.get_mut(&owner).map(|s| &mut s.extra) {
                                *enc = Some(m);
                            }
                        })]
                    })
                });
                let key = format!("{}:{}", number_to_string(a), number_to_string(pb));
                let ready = ensure_setup(c, id, &o, key, Some("encoder"), setup);
                let enc = match st(c, &o).extra {
                    Extra::Encoder { enc, .. } => enc,
                    _ => None,
                };
                if let (true, Some(e)) = (ready, enc) {
                    let (b, nodes) = c.board_and_nodes(id).unwrap();
                    let Extra::Encoder { reset_high, last_poll, .. } = &mut nodes.get_mut(&o).unwrap().extra else {
                        unreachable!()
                    };
                    if reset && !*reset_high {
                        let owner = o.clone();
                        send_for(
                            b,
                            &o,
                            "reset",
                            Box::new(move |_, _| {
                                vec![Step::then(cmd::MOD_CMD, vec![e, 0x03], move |_, n, _| {
                                    if let Some(Extra::Encoder { count, prev, .. }) =
                                        n.get_mut(&owner).map(|s| &mut s.extra)
                                    {
                                        *count = Some(0.0);
                                        *prev = Some(0.0);
                                    }
                                })]
                            }),
                        );
                    }
                    *reset_high = reset;
                    let now = clock.performance_now();
                    if now - *last_poll >= ENCODER_POLL_MS {
                        *last_poll = now;
                        let owner = o.clone();
                        // Not e.read(): the SDK decodes the firmware's reply from the wrong byte.
                        send_for(
                            b,
                            &o,
                            "read",
                            Box::new(move |b, _| {
                                module_steps(b, "encoder", |m| {
                                    vec![Step::then(cmd::MOD_CMD, vec![m, 0x02], move |_, n, reply| {
                                        let v = module_reply_data(reply, 4)
                                            .map_or(0.0, |d| f64::from(i32::from_le_bytes([d[0], d[1], d[2], d[3]])));
                                        if let Some(Extra::Encoder { count, .. }) =
                                            n.get_mut(&owner).map(|s| &mut s.extra)
                                        {
                                            *count = Some(v);
                                        }
                                    })]
                                })
                            }),
                        );
                    }
                }
            }
            let error = shown_error(c, bid, seen);
            let Extra::Encoder { count, prev, .. } = &mut st(c, &o).extra else { unreachable!() };
            let delta = match (*count, *prev) {
                (Some(n), Some(p)) => n - p,
                _ => 0.0,
            };
            if count.is_some() {
                *prev = *count;
            }
            outputs(vec![
                ("count", Value::Num(count.unwrap_or(0.0))),
                ("delta", Value::Num(delta)),
                ("turned", Value::Num(if delta != 0.0 { 1.0 } else { 0.0 })),
                ("error", Value::Str(error)),
            ])
        })
    }
}

/// DHT sensors give a new reading at most every 2 s (DHT11: 1 s).
const DHT_READ_EVERY_MS: f64 = 2000.0;

/// `conduyt-dht`.
#[derive(Default)]
pub struct Dht;

fn dht_init() -> Extra {
    Extra::Dht { dht: None, last_read: f64::NEG_INFINITY, temperature: None, humidity: None }
}

impl Node for Dht {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pin = js_max(0.0, js_round(ctx.num("pin", 2.0)));
        let ty = if to_number(ctx.control("type")) == 11.0 { 11.0 } else { 22.0 };
        run_node(ctx, dht_init, |c, board, seen| {
            let bid = board.as_ref().map(|b| b.0);
            let o = seen.owner.clone();
            if let Some((id, clock)) = board {
                let owner = o.clone();
                let setup: Build = Box::new(move |b, _| {
                    module_steps(b, "dht", |m| {
                        vec![Step::then(cmd::MOD_CMD, vec![m, 0x01, u8_of(pin), u8_of(ty)], move |_, n, _| {
                            if let Some(Extra::Dht { dht, .. }) = n.get_mut(&owner).map(|s| &mut s.extra) {
                                *dht = Some(m);
                            }
                        })]
                    })
                });
                let key = format!("{}:{}", number_to_string(pin), number_to_string(ty));
                let ready = ensure_setup(c, id, &o, key, Some("dht"), setup);
                let (b, nodes) = c.board_and_nodes(id).unwrap();
                let Extra::Dht { dht, last_read, .. } = &mut nodes.get_mut(&o).unwrap().extra else { unreachable!() };
                let now = clock.performance_now();
                if ready && dht.is_some() && now - *last_read >= DHT_READ_EVERY_MS {
                    *last_read = now;
                    let owner = o.clone();
                    // Not s.read(): the SDK decodes the firmware's reply from the wrong byte.
                    send_for(
                        b,
                        &o,
                        "read",
                        Box::new(move |b, _| {
                            module_steps(b, "dht", |m| {
                                vec![Step::then_try(cmd::MOD_CMD, vec![m, 0x02], move |_, n, reply| {
                                    let Some(d) = module_reply_data(reply, 8) else {
                                        return Err(JsErr::Plain("the board sent no reading".into()));
                                    };
                                    let f =
                                        |i: usize| f64::from(f32::from_le_bytes([d[i], d[i + 1], d[i + 2], d[i + 3]]));
                                    if let Some(Extra::Dht { temperature, humidity, .. }) =
                                        n.get_mut(&owner).map(|s| &mut s.extra)
                                    {
                                        *temperature = Some(f(0));
                                        *humidity = Some(f(4));
                                    }
                                    Ok(())
                                })]
                            })
                        }),
                    );
                }
            }
            let error = shown_error(c, bid, seen);
            let Extra::Dht { temperature, humidity, .. } = st(c, &o).extra else { unreachable!() };
            outputs(vec![
                ("temperature", Value::Num(temperature.unwrap_or(0.0))),
                ("fahrenheit", Value::Num(temperature.map_or(0.0, |t| t * 9.0 / 5.0 + 32.0))),
                ("humidity", Value::Num(humidity.unwrap_or(0.0))),
                ("ready", Value::Bool(temperature.is_some())),
                ("error", Value::Str(error)),
            ])
        })
    }
}

/// `stripColors(value, count)`: one colour per pixel; a single colour fills the strip, a short
/// list repeats its last colour.
pub fn strip_colors(value: &Value, count: f64) -> Vec<[f64; 3]> {
    let list = to_colors(value);
    let n = count as usize;
    if list.is_empty() {
        return vec![[0.0; 3]; n];
    }
    (0..n).map(|i| list[i.min(list.len() - 1)]).collect()
}

/// `conduyt-neopixel`.
#[derive(Default)]
pub struct NeoPixel;

impl Node for NeoPixel {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pin = js_max(0.0, js_round(ctx.num("pin", 6.0)));
        let count = js_max(1.0, js_min(512.0, js_round(ctx.num("count", 8.0))));
        let level = js_round(js_max(0.0, js_min(1.0, ctx.num("brightness", 0.3))) * 255.0);
        let colors = match ctx.input("colors") {
            v if !v.is_nullish() => v.clone(),
            _ => ctx.control("colors").clone(),
        };
        run_node(
            ctx,
            || Extra::NeoPixel { strip: None, level: -1.0 },
            |c, board, seen| {
                let bid = board.as_ref().map(|b| b.0);
                if let Some((id, _)) = board {
                    let o = seen.owner.clone();
                    let owner = o.clone();
                    let setup: Build = Box::new(move |b, _| {
                        module_steps(b, "neopixel", |m| {
                            vec![Step::then(cmd::MOD_CMD, neopixel_begin(m, pin, count), move |_, n, _| {
                                if let Some(Extra::NeoPixel { strip, level }) = n.get_mut(&owner).map(|s| &mut s.extra)
                                {
                                    *strip = Some(m);
                                    *level = -1.0; // a new strip: send its brightness again
                                }
                            })]
                        })
                    });
                    let key = format!("{}:{}", number_to_string(pin), number_to_string(count));
                    let ready = ensure_setup(c, id, &o, key, Some("neopixel"), setup);
                    if let (true, Extra::NeoPixel { strip: Some(m), .. }) = (ready, st(c, &o).extra.clone()) {
                        let colors = strip_colors(&colors, count);
                        let b = c.board_mut(id).unwrap();
                        // One command for both: the firmware's setBrightness rescales the stored pixels
                        // (from 0 they stay black), so the colours always follow it.
                        if changed_for(b, &o, "px", &Value::array(vec![Value::Num(level), colors_value(&colors)])) {
                            let owner = o.clone();
                            send_for(
                                b,
                                &o,
                                "px",
                                Box::new(move |_, n| {
                                    let mut steps = Vec::new();
                                    let current = match n.get(&owner).map(|s| &s.extra) {
                                        Some(Extra::NeoPixel { level, .. }) => *level,
                                        _ => -1.0,
                                    };
                                    if current != level {
                                        let owner = owner.clone();
                                        steps.push(Step::then(
                                            cmd::MOD_CMD,
                                            vec![m, 0x06, low_byte(level)],
                                            move |_, n, _| {
                                                if let Some(Extra::NeoPixel { level: l, .. }) =
                                                    n.get_mut(&owner).map(|s| &mut s.extra)
                                                {
                                                    *l = level;
                                                }
                                            },
                                        ));
                                    }
                                    let first = colors[0];
                                    if colors.iter().all(|c| *c == first) {
                                        steps.push(module_cmd(m, 0x04, &first.map(u8_of)));
                                    } else {
                                        for (i, c) in colors.iter().enumerate() {
                                            steps.push(Step::cmd(cmd::MOD_CMD, neopixel_set(m, i as f64, *c)));
                                        }
                                    }
                                    steps.push(module_cmd(m, 0x05, &[]));
                                    steps
                                }),
                            );
                        }
                    }
                }
                outputs(vec![("error", Value::Str(shown_error(c, bid, seen)))])
            },
        )
    }
}

/// `fitLines(text, width, height, size)`: the lines that fit, 6×8 px characters at `size`, cut
/// to the screen (in UTF-16 units, as `slice` cuts).
pub fn fit_lines(text: &str, width: f64, height: f64, size: f64) -> Vec<String> {
    let cols = js_max(1.0, (width / (6.0 * size)).floor()) as usize;
    let rows = js_max(1.0, (height / (8.0 * size)).floor()) as usize;
    text.replace('\r', "")
        .split('\n')
        .take(rows)
        .map(|l| {
            let units: Vec<u16> = l.encode_utf16().collect();
            String::from_utf16_lossy(&units[..units.len().min(cols)])
        })
        .collect()
}

/// `conduyt-oled`.
#[derive(Default)]
pub struct Oled;

impl Node for Oled {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let w = js_round(ctx.num("width", 128.0));
        let h = number_or(ctx.control("height"), 64.0);
        let addr = number_or(ctx.control("address"), 60.0);
        let size = js_max(1.0, js_min(4.0, js_round(number_or(ctx.control("size"), 1.0))));
        let text = ctx.str("text", "");
        run_node(
            ctx,
            || Extra::Oled(None),
            |c, board, seen| {
                let bid = board.as_ref().map(|b| b.0);
                if let Some((id, _)) = board {
                    let o = seen.owner.clone();
                    let owner = o.clone();
                    let setup: Build = Box::new(move |b, _| {
                        module_steps(b, "oled1306", |m| {
                            vec![Step::then(
                                cmd::MOD_CMD,
                                vec![m, 0x01, u8_of(w), u8_of(h), u8_of(addr)],
                                move |_, n, _| {
                                    if let Some(st) = n.get_mut(&owner) {
                                        st.extra = Extra::Oled(Some(m));
                                    }
                                },
                            )]
                        })
                    });
                    let key = [w, h, addr].map(number_to_string).join(":");
                    let ready = ensure_setup(c, id, &o, key, Some("oled"), setup);
                    if let (true, Extra::Oled(Some(m))) = (ready, st(c, &o).extra.clone()) {
                        let lines = fit_lines(&text, w, h, size);
                        let key = Value::array(vec![
                            Value::Num(size),
                            Value::array(lines.iter().map(|l| Value::Str(l.clone())).collect()),
                        ]);
                        let b = c.board_mut(id).unwrap();
                        if changed_for(b, &o, "text", &key) {
                            send_for(
                                b,
                                &o,
                                "text",
                                Box::new(move |_, _| {
                                    let mut steps = vec![module_cmd(m, 0x02, &[])];
                                    for (i, l) in lines.iter().enumerate() {
                                        if !l.is_empty() {
                                            let mut data = vec![0, u8_of(i as f64 * 8.0 * size), u8_of(size)];
                                            data.extend_from_slice(l.as_bytes());
                                            steps.push(module_cmd(m, 0x03, &data));
                                        }
                                    }
                                    steps.push(module_cmd(m, 0x06, &[]));
                                    steps
                                }),
                            );
                        }
                    }
                }
                outputs(vec![("error", Value::Str(shown_error(c, bid, seen)))])
            },
        )
    }
}

/// `conduyt-stepper`.
#[derive(Default)]
pub struct Stepper;

fn stepper_init() -> Extra {
    Extra::Stepper { stepper: None, target: None, position: 0.0, moving: false, seen: -1.0, stop_high: false }
}

impl Node for Stepper {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let step = js_round(ctx.num("stepPin", 2.0));
        let dir = js_round(ctx.num("dirPin", 5.0));
        let en = js_round(ctx.num("enablePin", 8.0));
        let per_rev = js_max(1.0, js_round(ctx.num("stepsPerRev", 200.0)));
        let stop = high(ctx.input("stop"));
        let raw = ctx.num("position", 0.0);
        let turns = ctx.str("units", "steps") == "turns";
        let target = js_round(if turns { raw * per_rev } else { raw });
        let speed = js_max(1.0, ctx.num("speed", 400.0));
        run_node(ctx, stepper_init, |c, board, seen| {
            let bid = board.as_ref().map(|b| b.0);
            let o = seen.owner.clone();
            let mut done = false;
            if let Some((id, _)) = board {
                let owner = o.clone();
                let setup: Build = Box::new(move |b, _| {
                    module_steps(b, "stepper", |m| {
                        let r = to_int32(per_rev);
                        let data = [u8_of(step), u8_of(dir), u8_of(en), (r & 0xff) as u8, ((r >> 8) & 0xff) as u8];
                        let mut p = vec![m, 0x01];
                        p.extend_from_slice(&data);
                        vec![Step::then(cmd::MOD_CMD, p, move |_, n, _| {
                            if let Some(Extra::Stepper { stepper, .. }) = n.get_mut(&owner).map(|s| &mut s.extra) {
                                *stepper = Some(m);
                            }
                        })]
                    })
                });
                let key = [step, dir, en, per_rev].map(number_to_string).join(":");
                let ready = ensure_setup(c, id, &o, key, Some("stepper"), setup);
                let (b, nodes) = c.board_and_nodes(id).unwrap();
                let Extra::Stepper { stepper, target: t, moving, stop_high, seen: seen_n, position } =
                    &mut nodes.get_mut(&o).unwrap().extra
                else {
                    unreachable!()
                };
                if let (true, Some(m)) = (ready, *stepper) {
                    if stop && !*stop_high {
                        b.forget(&format!("{o}:target"));
                        let owner = o.clone();
                        send_for(
                            b,
                            &o,
                            "target",
                            Box::new(move |_, _| {
                                vec![Step::then(cmd::MOD_CMD, vec![m, 0x04], move |_, n, _| {
                                    if let Some(Extra::Stepper { moving, .. }) = n.get_mut(&owner).map(|s| &mut s.extra)
                                    {
                                        *moving = false;
                                    }
                                })]
                            }),
                        );
                    }
                    *stop_high = stop;
                    if !stop && changed_for(b, &o, "target", &Value::array(vec![Value::Num(target), Value::Num(speed)]))
                    {
                        *t = Some(target);
                        *moving = true;
                        let (p, s) = (to_int32(target).to_le_bytes(), (to_int32(speed) as u16).to_le_bytes());
                        let data = [p[0], p[1], p[2], p[3], s[0], s[1]];
                        send_for(b, &o, "target", Box::new(move |_, _| vec![module_cmd(m, 0x03, &data)]));
                    }
                }
                // Arrivals are counted by the board (not the SDK's onDone, which misses firmware
                // 1.0's events).
                let (count, at) = b.stepper_done;
                let count = count as f64;
                if *seen_n < 0.0 {
                    *seen_n = count;
                } else if count != *seen_n {
                    *seen_n = count;
                    *position = f64::from(at);
                    *moving = false;
                    done = true;
                }
            }
            let error = shown_error(c, bid, seen);
            let Extra::Stepper { position, moving, .. } = st(c, &o).extra else { unreachable!() };
            outputs(vec![
                ("position", Value::Num(position)),
                ("moving", Value::Bool(moving)),
                ("done", Value::Num(if done { 1.0 } else { 0.0 })),
                ("error", Value::Str(error)),
            ])
        })
    }
}

/// Polled 10 times a second (the library's subscriptions never let go of their listener).
const DATASTREAM_POLL_MS: f64 = 100.0;

/// `conduyt-datastream`.
#[derive(Default)]
pub struct DatastreamNode;

fn datastream_init() -> Extra {
    Extra::Datastream { value: Value::Null, last_poll: f64::NEG_INFINITY, seq: 0, no_reads: false }
}

/// `_encodeDsValue(index, value)`, or the error it throws.
fn encode_ds_value(index: usize, v: &Value) -> Result<Vec<u8>, JsErr> {
    let i = index as u8;
    Ok(match v {
        Value::Bool(b) => vec![i, u8::from(*b)],
        Value::Num(n) => {
            let mut p = vec![i];
            p.extend_from_slice(&(*n as f32).to_le_bytes());
            p
        }
        Value::Str(s) => {
            let b = s.as_bytes();
            let mut p = vec![i, (b.len() & 0xff) as u8, ((b.len() >> 8) & 0xff) as u8];
            p.extend_from_slice(b);
            p
        }
        Value::Bytes(b) => {
            let mut p = vec![i];
            p.extend_from_slice(b);
            p
        }
        _ => return Err(JsErr::Plain("Unsupported datastream value type".into())),
    })
}

impl Node for DatastreamNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let name = js_trim(&ctx.str("name", "")).to_owned();
        let w = ctx.input("value").clone();
        let read = ctx.bool("read", true);
        run_node(ctx, datastream_init, |c, board, seen| {
            let bid = board.as_ref().map(|b| b.0);
            let o = seen.owner.clone();
            let b = bid.and_then(|id| c.board(id));
            let ds = b.and_then(|b| b.datastreams.iter().find(|d| d.name == name)).cloned();
            let missing = match b {
                Some(b) if !name.is_empty() && ds.is_none() => {
                    let names: Vec<&str> = b.datastreams.iter().map(|d| d.name.as_str()).collect();
                    let has = if names.is_empty() { String::new() } else { format!(" (it has: {})", names.join(", ")) };
                    Some(format!("the firmware has no datastream \"{name}\"{has}"))
                }
                _ => None,
            };
            let state = st(c, &o);
            match missing {
                Some(m) => state.error = m,
                None if state.error.starts_with("the firmware has no datastream") => state.error.clear(),
                None => {}
            }
            if let (Some((id, clock)), Some(ds)) = (board, ds.as_ref()) {
                let (b, nodes) = c.board_and_nodes(id).unwrap();
                if !w.is_nullish() && ds.writable && changed_for(b, &o, "write", &w) {
                    let v = match &w {
                        Value::Bool(_) | Value::Num(_) | Value::Str(_) | Value::Bytes(_) => Ok(w.clone()),
                        other => latch_value::json::stringify(other).map(Value::Str).ok_or(()),
                    };
                    let index = ds.index;
                    send_for(
                        b,
                        &o,
                        "write",
                        Box::new(move |_, _| {
                            match v
                                .map_err(|_| JsErr::Plain("Unsupported datastream value type".into()))
                                .and_then(|v| encode_ds_value(index, &v))
                            {
                                Ok(p) => vec![Step::cmd(cmd::DS_WRITE, p)],
                                Err(e) => vec![Step::Fail(e)],
                            }
                        }),
                    );
                }
                let pushed = b.datastream_value(&ds.name).cloned();
                let Extra::Datastream { value, last_poll, seq, no_reads } = &mut nodes.get_mut(&o).unwrap().extra
                else {
                    unreachable!()
                };
                if let Some((v, s)) = pushed
                    && s != *seq
                {
                    *seq = s;
                    *value = v;
                }
                let now = clock.performance_now();
                if read && !*no_reads && now - *last_poll >= DATASTREAM_POLL_MS {
                    *last_poll = now;
                    let (o1, o2) = (o.clone(), o.clone());
                    let (ty, index) = (ds.ty, ds.index);
                    b.send(
                        &format!("{o}:read"),
                        Box::new(move |_, _| {
                            vec![Step::then(cmd::DS_READ, vec![index as u8], move |_, n, reply| {
                                if let Some(st) = n.get_mut(&o1) {
                                    if let Extra::Datastream { value, .. } = &mut st.extra {
                                        *value = decode_datastream(ty, index, reply);
                                    }
                                    if !st.error.starts_with("setup:") {
                                        st.error.clear();
                                    }
                                }
                            })]
                        }),
                        Some(Box::new(move |_, n, m| {
                            let Some(st) = n.get_mut(&o2) else { return };
                            // The stream exists (HELLO listed it), so this is firmware that
                            // doesn't answer reads: live on the values it pushes instead.
                            if m == NO_DATASTREAM_MESSAGE {
                                if let Extra::Datastream { no_reads, .. } = &mut st.extra {
                                    *no_reads = true;
                                }
                            } else {
                                st.error = m;
                            }
                        })),
                    );
                }
            }
            let error = if bid.is_some() && name.is_empty() {
                "type the datastream name".to_owned()
            } else {
                shown_error(c, bid, seen)
            };
            let Extra::Datastream { value, .. } = &st(c, &o).extra else { unreachable!() };
            outputs(vec![
                ("value", value.clone()),
                ("unit", Value::Str(ds.as_ref().map(|d| d.unit.clone()).unwrap_or_default())),
                ("writable", Value::Bool(ds.as_ref().is_some_and(|d| d.writable))),
                ("error", Value::Str(error)),
            ])
        })
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<AnalogIn>("conduyt-analog-in"),
    Ported::new::<DatastreamNode>("conduyt-datastream"),
    Ported::new::<Dht>("conduyt-dht"),
    Ported::new::<DigitalIn>("conduyt-digital-in"),
    Ported::new::<DigitalOut>("conduyt-digital-out"),
    Ported::new::<Encoder>("conduyt-encoder"),
    Ported::new::<NeoPixel>("conduyt-neopixel"),
    Ported::new::<Oled>("conduyt-oled"),
    Ported::new::<PwmOut>("conduyt-pwm-out"),
    Ported::new::<Servo>("conduyt-servo"),
    Ported::new::<Stepper>("conduyt-stepper"),
];
