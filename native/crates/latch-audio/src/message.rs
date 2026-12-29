//! bellows' kernel messages (`bellows/src/kernel/messages.ts` in bellowsjs 1.0.0): everything the
//! main thread tells the kernel, read from the values the recorders log them as.

use latch_value::{Map, Value};
use std::sync::Arc;

/// An effect in a chain: its id and the params it is made with.
#[derive(Clone, Debug, PartialEq)]
pub struct FxSpec {
    pub effect_id: String,
    pub params: Option<Map>,
}

/// A timed kernel event (`KernelEvent`): `time` in engine seconds, `kind` an `EventKind` (0 note
/// on, 1 note off, 2 param, 3 param ramp, 4 all notes off), `target` a channel id.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Event {
    pub time: f64,
    pub kind: f64,
    pub target: f64,
    pub a: f64,
    pub b: f64,
    pub c: f64,
}

/// A sampler zone (`SamplerZoneData`); a field the record leaves out is `None`.
#[derive(Clone, Debug, PartialEq)]
pub struct Zone {
    pub data: Arc<Vec<f32>>,
    pub data_r: Option<Arc<Vec<f32>>>,
    pub sample_rate: f64,
    pub root_key: f64,
    pub fine_tune: Option<f64>,
    pub key_lo: f64,
    pub key_hi: f64,
    pub vel_lo: f64,
    pub vel_hi: f64,
    pub loop_start: Option<f64>,
    pub loop_end: Option<f64>,
    pub loop_mode: String,
    pub gain_db: Option<f64>,
    pub pan: Option<f64>,
    /// attack, hold, decay, sustain, release.
    pub env: Option<[f64; 5]>,
    pub round_robin_group: Option<f64>,
    pub seq_position: Option<f64>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Message {
    CreateChannel {
        id: f64,
        engine_id: String,
        params: Map,
        seed: Value,
        polyphony: Option<f64>,
    },
    RemoveChannel {
        id: f64,
    },
    ChannelFx {
        id: f64,
        chain: Vec<FxSpec>,
    },
    FxParam {
        channel_id: f64,
        fx_index: f64,
        name: String,
        value: Value,
    },
    ChannelParam {
        id: f64,
        name: String,
        value: f64,
    },
    ChannelGain {
        id: f64,
        gain: f64,
    },
    ChannelPan {
        id: f64,
        pan: f64,
    },
    ChannelOutput {
        id: f64,
        output: f64,
    },
    CreateInputChannel {
        id: f64,
        input: f64,
    },
    CreateBus {
        id: f64,
        chain: Vec<FxSpec>,
        return_level: f64,
    },
    BusFxParam {
        bus_id: f64,
        fx_index: f64,
        name: String,
        value: Value,
    },
    Send {
        channel_id: f64,
        bus_id: f64,
        level: f64,
    },
    MasterFx {
        chain: Vec<FxSpec>,
    },
    MasterFxParam {
        fx_index: f64,
        name: String,
        value: Value,
    },
    MasterGain {
        gain: f64,
    },
    Events(Vec<Event>),
    InternParam {
        name: String,
        index: f64,
    },
    RegisterBank {
        bank_id: String,
        zones: Vec<Zone>,
    },
    RegisterGrain {
        bank_id: String,
        data: Arc<Vec<f32>>,
        sample_rate: f64,
    },
    /// User DSP as JavaScript source (tier 3), which a native kernel can't play.
    DefOp {
        kind: String,
        code: String,
    },
    Panic,
}

fn field<'a>(m: &'a Map, key: &str) -> &'a Value {
    m.get(key).unwrap_or(&latch_value::UNDEFINED)
}

/// A number as the module's call receives it (`ToNumber` of what bellows posts, which is a number).
fn num(m: &Map, key: &str) -> f64 {
    field(m, key).as_num().unwrap_or(f64::NAN)
}

fn opt(m: &Map, key: &str) -> Option<f64> {
    match field(m, key) {
        Value::Num(x) => Some(*x),
        _ => None,
    }
}

fn string(m: &Map, key: &str) -> Result<String, String> {
    match field(m, key) {
        Value::Str(s) => Ok(s.clone()),
        v => Err(format!("{key}: not a string ({v:?})")),
    }
}

fn object(v: &Value) -> Option<&Map> {
    match v {
        Value::Object(m) => Some(m),
        _ => None,
    }
}

fn floats(v: &Value) -> Result<Arc<Vec<f32>>, String> {
    match v {
        Value::F32(f) => Ok(f.clone()),
        Value::Array(a) => Ok(Arc::new(a.iter().map(|x| x.as_num().unwrap_or(f64::NAN) as f32).collect())),
        v => Err(format!("audio data: not a Float32Array ({v:?})")),
    }
}

fn chain(v: &Value) -> Result<Vec<FxSpec>, String> {
    let Value::Array(items) = v else { return Err("chain: not an array".into()) };
    items
        .iter()
        .map(|s| {
            let m = object(s).ok_or("chain: an effect that isn't an object")?;
            Ok(FxSpec { effect_id: string(m, "effectId")?, params: object(field(m, "params")).cloned() })
        })
        .collect()
}

fn zone(v: &Value) -> Result<Zone, String> {
    let m = object(v).ok_or("zone: not an object")?;
    let env = object(field(m, "env")).map(|e| ["attack", "hold", "decay", "sustain", "release"].map(|k| num(e, k)));
    Ok(Zone {
        data: floats(field(m, "data"))?,
        data_r: match field(m, "dataR") {
            Value::Undefined => None,
            v => Some(floats(v)?),
        },
        sample_rate: num(m, "sampleRate"),
        root_key: num(m, "rootKey"),
        fine_tune: opt(m, "fineTune"),
        key_lo: num(m, "keyLo"),
        key_hi: num(m, "keyHi"),
        vel_lo: num(m, "velLo"),
        vel_hi: num(m, "velHi"),
        loop_start: opt(m, "loopStart"),
        loop_end: opt(m, "loopEnd"),
        loop_mode: string(m, "loopMode").unwrap_or_default(),
        gain_db: opt(m, "gainDb"),
        pan: opt(m, "pan"),
        env,
        round_robin_group: opt(m, "roundRobinGroup"),
        seq_position: opt(m, "seqPosition"),
    })
}

impl Message {
    /// A message as the recorders log it (the posted object).
    pub fn from_value(v: &Value) -> Result<Message, String> {
        let m = object(v).ok_or("a kernel message is an object")?;
        let ty = string(m, "type")?;
        Ok(match ty.as_str() {
            "createChannel" => Message::CreateChannel {
                id: num(m, "id"),
                engine_id: string(m, "engineId")?,
                params: object(field(m, "params")).cloned().unwrap_or_default(),
                seed: field(m, "seed").clone(),
                polyphony: match field(m, "polyphony") {
                    Value::Undefined | Value::Null => None,
                    v => Some(v.as_num().unwrap_or(f64::NAN)),
                },
            },
            "removeChannel" => Message::RemoveChannel { id: num(m, "id") },
            "channelFx" => Message::ChannelFx { id: num(m, "id"), chain: chain(field(m, "chain"))? },
            "fxParam" => Message::FxParam {
                channel_id: num(m, "channelId"),
                fx_index: num(m, "fxIndex"),
                name: string(m, "name")?,
                value: field(m, "value").clone(),
            },
            "channelParam" => {
                Message::ChannelParam { id: num(m, "id"), name: string(m, "name")?, value: num(m, "value") }
            }
            "channelGain" => Message::ChannelGain { id: num(m, "id"), gain: num(m, "gain") },
            "channelPan" => Message::ChannelPan { id: num(m, "id"), pan: num(m, "pan") },
            "channelOutput" => Message::ChannelOutput { id: num(m, "id"), output: num(m, "output") },
            "createInputChannel" => Message::CreateInputChannel { id: num(m, "id"), input: num(m, "input") },
            "createBus" => Message::CreateBus {
                id: num(m, "id"),
                chain: chain(field(m, "chain"))?,
                return_level: num(m, "returnLevel"),
            },
            "busFxParam" => Message::BusFxParam {
                bus_id: num(m, "busId"),
                fx_index: num(m, "fxIndex"),
                name: string(m, "name")?,
                value: field(m, "value").clone(),
            },
            "send" => {
                Message::Send { channel_id: num(m, "channelId"), bus_id: num(m, "busId"), level: num(m, "level") }
            }
            "masterFx" => Message::MasterFx { chain: chain(field(m, "chain"))? },
            "masterFxParam" => Message::MasterFxParam {
                fx_index: num(m, "fxIndex"),
                name: string(m, "name")?,
                value: field(m, "value").clone(),
            },
            "masterGain" => Message::MasterGain { gain: num(m, "gain") },
            "events" => {
                let Value::Array(events) = field(m, "events") else { return Err("events: not an array".into()) };
                Message::Events(
                    events
                        .iter()
                        .map(|e| {
                            let e = object(e).ok_or("an event that isn't an object")?;
                            Ok(Event {
                                time: num(e, "time"),
                                kind: num(e, "kind"),
                                target: num(e, "target"),
                                a: num(e, "a"),
                                b: num(e, "b"),
                                c: num(e, "c"),
                            })
                        })
                        .collect::<Result<_, String>>()?,
                )
            }
            "internParam" => Message::InternParam { name: string(m, "name")?, index: num(m, "index") },
            "registerBank" => {
                let Value::Array(zones) = field(m, "zones") else { return Err("zones: not an array".into()) };
                Message::RegisterBank {
                    bank_id: string(m, "bankId")?,
                    zones: zones.iter().map(zone).collect::<Result<_, _>>()?,
                }
            }
            "registerGrain" => Message::RegisterGrain {
                bank_id: string(m, "bankId")?,
                data: floats(field(m, "data"))?,
                sample_rate: num(m, "sampleRate"),
            },
            "defOp" => Message::DefOp { kind: string(m, "kind")?, code: string(m, "code")? },
            "panic" => Message::Panic,
            other => return Err(format!("unknown kernel message {other:?}")),
        })
    }
}
