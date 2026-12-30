//! CLASP Video Send and Receive (`packages/engine-ts/src/executors/clasp/video.ts`).
//!
//! Receive: a peer's frames, chunked on a stream address (`services/clasp/videoChunker.ts`), put
//! back together and decoded by the host's H.264 decoder ([`Net::codec_new`]) onto a 2D canvas,
//! uploaded as the node's texture, and played as a `<video>` of that canvas once it has a picture.
//!
//! Send: a texture or a `<video>` drawn at the quality's size onto a canvas, encoded by the host's
//! encoder at the quality's frame rate (a key frame every three seconds, or when a receiver asks),
//! and streamed in chunks on its own client (a session of its own: the relay doesn't echo a
//! stream to the session that sent it), with its presence announced every five seconds.
//!
//! Their state lives in the pool ([`Pool`]), as `videoReceiveState` and `videoSendState` sit
//! beside the connections in TypeScript, so the callbacks a message runs (presence, chunks, a key
//! frame asked for) and what the codecs made (landing between frames, before the sockets'
//! messages, as the browser runs its tasks) find it in [`Pool::pump`].

use super::client::{Client, Handshake, Io, Reading, spread};
use super::{CONNECTION_TIMEOUT, Owner, Pool, Reached, Timer, control, either, outputs, s};
use latch_core::canvas::{CanvasId, Op};
use latch_core::net::{CodecState, Coded, Net};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Value, base64, object, same_value_zero, strict_eq};
use std::sync::Arc;

/// `ChunkAssembler`'s 30 frames under way.
const MAX_BUFFERED: usize = 30;
/// A frame under way that long (milliseconds) is let go of when room is made.
const MAX_AGE: f64 = 2000.0;
/// The decoder's codec: H.264 baseline. A decoder takes any level, whatever this says (each key frame
/// carries its own), so one string reads every quality a Send has.
const CODEC: &str = "avc1.42001e";

/// `decodeChunkFromTransport`'s chunk.
struct Chunk {
    seq: Value,
    chunk_index: Value,
    total_chunks: Value,
    frame_type: Value,
    timestamp: Value,
    data: Arc<Vec<u8>>,
    description: Option<Arc<Vec<u8>>>,
}

/// A frame put back together.
struct Assembled {
    frame_type: Value,
    timestamp: Value,
    data: Vec<u8>,
    description: Option<Arc<Vec<u8>>>,
}

/// `FrameBuffer`.
struct Buffer {
    /// By chunk index (a `Map`: any value, SameValueZero), in insertion order.
    chunks: Vec<(Value, Arc<Vec<u8>>)>,
    total_chunks: Value,
    frame_type: Value,
    timestamp: Value,
    received_at: f64,
    total_size: usize,
    description: Option<Arc<Vec<u8>>>,
}

/// What a chunk added came to: a frame, or `onError` (whose message is only logged).
enum Heard {
    Frame(Assembled),
    Error,
}

/// `ChunkAssembler`, its callbacks returned instead of called.
#[derive(Default)]
pub(super) struct Assembler {
    /// By sequence number (a number: SameValueZero), in insertion order.
    buffers: Vec<(f64, Buffer)>,
}

fn same_seq(a: f64, b: f64) -> bool {
    a == b || (a.is_nan() && b.is_nan())
}

impl Assembler {
    fn clear(&mut self) {
        self.buffers.clear();
    }

    /// `addChunk`; `now` reads `Date.now()`.
    fn add(&mut self, chunk: Chunk, now: &mut dyn FnMut() -> f64) -> Option<Heard> {
        let Value::Num(seq) = chunk.seq else {
            return Some(Heard::Error);
        };
        if !self.buffers.iter().any(|(k, _)| same_seq(*k, seq)) {
            if self.buffers.len() >= MAX_BUFFERED {
                self.prune(now);
            }
            let buffer = Buffer {
                chunks: Vec::new(),
                total_chunks: chunk.total_chunks,
                frame_type: chunk.frame_type,
                timestamp: chunk.timestamp,
                received_at: now(),
                total_size: 0,
                description: None,
            };
            self.buffers.push((seq, buffer));
        }
        let at = self.buffers.iter().position(|(k, _)| same_seq(*k, seq)).expect("made above");
        let b = &mut self.buffers[at].1;
        if b.chunks.iter().any(|(k, _)| same_value_zero(k, &chunk.chunk_index)) {
            return None;
        }
        b.total_size += chunk.data.len();
        let first = matches!(chunk.chunk_index, Value::Num(i) if i == 0.0);
        b.chunks.push((chunk.chunk_index, chunk.data));
        if let Some(d) = chunk.description.filter(|_| first) {
            b.description = Some(d);
        }
        if strict_eq(&Value::Num(b.chunks.len() as f64), &b.total_chunks) {
            return Some(self.emit(at));
        }
        None
    }

    /// `emitFrame`.
    fn emit(&mut self, at: usize) -> Heard {
        let (_, b) = self.buffers.remove(at);
        let mut data = Vec::with_capacity(b.total_size);
        let total = to_number(&b.total_chunks) as usize;
        for i in 0..total {
            let Some((_, c)) = b.chunks.iter().find(|(k, _)| same_value_zero(k, &Value::Num(i as f64))) else {
                return Heard::Error;
            };
            data.extend_from_slice(c);
        }
        Heard::Frame(Assembled { frame_type: b.frame_type, timestamp: b.timestamp, data, description: b.description })
    }

    /// `pruneOldBuffers`.
    fn prune(&mut self, now: &mut dyn FnMut() -> f64) {
        let now = now();
        self.buffers.retain(|(_, b)| now - b.received_at <= MAX_AGE);
        if self.buffers.len() >= MAX_BUFFERED {
            let mut seqs: Vec<f64> = self.buffers.iter().map(|(k, _)| *k).collect();
            // `(a, b) => a - b`, a NaN comparing equal (SortCompare's +0); the sort is stable.
            seqs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let drop = self.buffers.len() - MAX_BUFFERED + 1;
            for seq in seqs.into_iter().take(drop) {
                self.buffers.retain(|(k, _)| !same_seq(*k, seq));
            }
        }
    }
}

/// `normalizeToUint8Array`: bytes, base64 text (`atob`, which throws on anything else), or none.
fn normalize(v: &Value) -> Result<Option<Arc<Vec<u8>>>, String> {
    match v {
        Value::Bytes(b) => Ok(Some(b.clone())),
        Value::Str(t) => base64::decode(t).map(|b| Some(Arc::new(b))).ok_or_else(|| {
            "Failed to execute 'atob' on 'Window': The string to be decoded is not correctly encoded.".into()
        }),
        _ => Ok(None),
    }
}

/// `decodeChunkFromTransport`, of an object with a truthy `data`.
fn decode_chunk(c: &Value) -> Result<Chunk, String> {
    let get = |k: &str| object::get(c, k).into_owned();
    let Some(data) = normalize(&get("data"))? else {
        return Err("chunk.data must be Uint8Array, ArrayBuffer, or base64 string.".into());
    };
    Ok(Chunk {
        seq: get("seq"),
        chunk_index: get("chunkIndex"),
        total_chunks: get("totalChunks"),
        frame_type: get("frameType"),
        timestamp: get("timestamp"),
        data,
        description: normalize(&get("description"))?,
    })
}

/// `new EncodedVideoChunk({ type, timestamp })`'s conversions: whether it's a key frame, and the
/// timestamp as a whole number of microseconds (`[EnforceRange] long long`); `Err` where the
/// constructor throws its `TypeError`.
pub(super) fn chunk_init(kind: &Value, timestamp: &Value) -> Result<(bool, f64), String> {
    if matches!(timestamp, Value::Undefined) {
        return Err("Failed to construct 'EncodedVideoChunk': Required member is undefined.".into());
    }
    let t = to_number(timestamp).trunc();
    if !t.is_finite() || t.abs() > 9_007_199_254_740_991.0 {
        return Err("Failed to construct 'EncodedVideoChunk': Value is outside the 'long long' value range.".into());
    }
    match to_js_string(kind).as_str() {
        "key" => Ok((true, t + 0.0)),
        "delta" => Ok((false, t + 0.0)),
        other => Err(format!(
            "Failed to construct 'EncodedVideoChunk': The provided value '{other}' is not a valid enum value of type EncodedVideoChunkType."
        )),
    }
}

/// `VideoReceiveNodeState`.
pub(super) struct Receive {
    canvas: Option<CanvasId>,
    texture: Value,
    width: f64,
    height: f64,
    /// What was drawn on the canvas since it was last uploaded.
    ops: Vec<Op>,
    /// The `<video>` playing the canvas: its stream's number.
    video: Option<u32>,
    decoder: Option<u32>,
    configured: bool,
    waiting_for_key: bool,
    description: Option<Arc<Vec<u8>>>,
    assembler: Assembler,
    presence_unsub: Option<(u64, u32)>,
    stream_unsub: Option<(u64, u32)>,
    /// Peers by id, in a `Map`'s order.
    peers: Vec<(String, Value)>,
    /// The broadcaster last heard from while no picture was coming: that one is there, others may only
    /// be listed.
    announced: String,
    room: Value,
    peer: Value,
    connection_id: Value,
    client: Option<u64>,
    mode: Value,
    address: Value,
    frames: f64,
    last_reset: f64,
    fps: f64,
    receiving: bool,
    dirty: bool,
}

fn idle() -> Outputs {
    outputs(vec![
        ("texture", Value::Null),
        ("width", Value::Num(0.0)),
        ("height", Value::Num(0.0)),
        ("fps", Value::Num(0.0)),
        ("receiving", Value::Bool(false)),
        ("peers", Value::array(Vec::new())),
    ])
}

fn object_like(v: &Value) -> bool {
    matches!(v, Value::Object(_) | Value::Array(_) | Value::Bytes(_) | Value::Opaque(_))
}

fn is_broadcaster(presence: &Value) -> bool {
    object_like(presence) && object::get(presence, "isBroadcaster").truthy()
}

/// `broadcasterOf`: who to watch when no peer is chosen.
fn broadcaster_of(r: &Receive) -> Option<&str> {
    let mut broadcasters = r.peers.iter().filter(|(_, d)| is_broadcaster(d)).map(|(p, _)| p.as_str());
    broadcasters.clone().find(|p| *p == r.announced).or_else(|| broadcasters.next())
}

impl Pool {
    fn receive(&mut self, node: &str) -> Option<&mut Receive> {
        self.receives.iter_mut().find(|(n, _)| n == node).map(|(_, r)| r)
    }

    /// A key frame asked of `peer` in `room` on connection `id`'s client, when it has one and the
    /// room and (with `need_peer`) the peer are given.
    fn request_key(&mut self, id: &Value, room: &Value, peer: &Value, need_peer: bool, io: &mut Io) {
        let Some(i) = self.get_connection(id, io.net) else { return };
        if !room.truthy() || (need_peer && !peer.truthy()) {
            return;
        }
        let address = format!("/video/relay/{}/request-keyframe/{}", to_js_string(room), to_js_string(peer));
        if let Some(c) = self.conns[i].1.client.as_mut() {
            let _ = c.emit(io, Value::Str(address), Value::Undefined);
        }
    }

    /// The decoder's `error` callback (it closed itself).
    fn decoder_failed(&mut self, node: &str, io: &mut Io) {
        let Some(r) = self.receive(node) else { return };
        let Some(n) = r.decoder else { return };
        r.configured = false;
        r.waiting_for_key = true;
        let _ = io.net.codec_reset(n);
        let (id, room, peer) = (r.connection_id.clone(), r.room.clone(), r.peer.clone());
        self.request_key(&id, &room, &peer, false, io);
    }

    /// What each receive's decoder made since the last frame: frames drawn, errors handled.
    pub(super) fn land_decoded(&mut self, io: &mut Io) {
        let nodes: Vec<String> = self.receives.iter().map(|(n, _)| n.clone()).collect();
        for node in nodes {
            let Some(n) = self.receive(&node).and_then(|r| r.decoder) else { continue };
            let made = io.net.codec_take(n);
            // A node switched off still receives, but doesn't run to draw: what it was left is drawn
            // now, or its frames pile up.
            if let Some(r) = self.receive(&node).filter(|r| r.dirty && !made.is_empty())
                && let (Some(c), Some(g)) = (r.canvas, io.net.gfx())
            {
                g.canvas_draw(c, &std::mem::take(&mut r.ops));
            }
            for coded in made {
                match coded {
                    Coded::Frame { frame, width, height } => {
                        let Some(r) = self.receive(&node) else { break };
                        let (w, h) = (f64::from(width), f64::from(height));
                        if r.width != w || r.height != h {
                            r.width = w;
                            r.height = h;
                            r.ops.push(Op::Width(w));
                            r.ops.push(Op::Height(h));
                        }
                        r.ops.push(Op::DrawImageAt(Value::Opaque(format!("handle:frame#{frame}")), 0.0, 0.0));
                        r.frames += 1.0;
                        r.receiving = true;
                        r.dirty = true;
                    }
                    Coded::Error => self.decoder_failed(&node, io),
                    Coded::Chunk { .. } => {}
                }
            }
        }
    }

    /// The presence subscription's callback.
    pub(super) fn presence_heard(&mut self, node: &str, address: &str, value: Value, io: &mut Io) {
        let peer = address.rsplit('/').next().unwrap_or("").to_owned();
        let Some(r) = self.receive(node) else { return };
        if !matches!(value, Value::Null) {
            if !r.receiving && is_broadcaster(&value) {
                r.announced.clone_from(&peer);
            }
            match r.peers.iter_mut().find(|(p, _)| *p == peer) {
                Some(slot) => slot.1 = value,
                None => r.peers.push((peer, value)),
            }
            return;
        }
        r.peers.retain(|(p, _)| *p != peer);
        if !strict_eq(&Value::Str(peer), &r.peer) {
            return;
        }
        let stream = r.stream_unsub.take();
        if let Some((client, sub)) = stream {
            self.unsubscribe(io.net, client, sub);
        }
        let r = self.receive(node).expect("found above");
        if let Some(n) = r.decoder.take()
            && io.net.codec_state(n) != CodecState::Closed
        {
            let _ = io.net.codec_close(n);
        }
        r.configured = false;
        r.waiting_for_key = false;
        r.description = None;
        r.assembler.clear();
        r.peer = s("");
        r.address = s("");
        r.receiving = false;
    }

    /// The stream subscription's callback: a chunk added, and what it came to.
    pub(super) fn stream_heard(&mut self, node: &str, data: Value, io: &mut Io) {
        if !object_like(&data) || !object::get(&data, "data").truthy() {
            return;
        }
        // A chunk that won't decode is logged and dropped.
        let Ok(chunk) = decode_chunk(&data) else { return };
        let Some(r) = self.receive(node) else { return };
        let mut now = || io.date_now();
        let heard = r.assembler.add(chunk, &mut now);
        match heard {
            Some(Heard::Frame(frame)) => self.frame_assembled(node, frame, io),
            Some(Heard::Error) => {
                let Some(r) = self.receive(node) else { return };
                let (id, room, peer) = (r.connection_id.clone(), r.room.clone(), r.peer.clone());
                self.request_key(&id, &room, &peer, true, io);
            }
            None => {}
        }
    }

    /// The assembler's `onFrame`: configured on the first key frame, decoded once configured.
    fn frame_assembled(&mut self, node: &str, frame: Assembled, io: &mut Io) {
        let Some(r) = self.receive(node) else { return };
        let Some(n) = r.decoder else { return };
        let tried = (|| -> Result<(), String> {
            if let Some(d) = frame.description {
                r.description = Some(d);
            }
            let key = matches!(&frame.frame_type, Value::Str(t) if t == "key");
            if !r.configured && key {
                let mut config = latch_value::Map::new();
                object::set(&mut config, "codec".into(), s(CODEC));
                object::set(&mut config, "optimizeForLatency".into(), Value::Bool(true));
                object::set(&mut config, "hardwareAcceleration".into(), s("prefer-software"));
                if let Some(d) = &r.description {
                    object::set(&mut config, "description".into(), Value::Bytes(d.clone()));
                }
                io.net.codec_configure(n, &Value::Object(Arc::new(config)))?;
                r.configured = true;
                r.waiting_for_key = false;
            }
            if r.waiting_for_key && !key {
                return Ok(());
            }
            if r.configured {
                let (key, timestamp) = chunk_init(&frame.frame_type, &frame.timestamp)?;
                io.net.codec_decode(n, key, timestamp, &frame.data)?;
            }
            Ok(())
        })();
        if tried.is_err() {
            r.configured = false;
            r.waiting_for_key = true;
            let _ = io.net.codec_reset(n);
            let (id, room, peer) = (r.connection_id.clone(), r.room.clone(), r.peer.clone());
            self.request_key(&id, &room, &peer, false, io);
        }
    }

    /// `setupStreamSubscription(address)` on usable connection `i`.
    fn setup_stream(&mut self, node: &str, i: usize, address: Value, io: &mut Io) -> Result<(), NodeError> {
        let stream = self.receive(node).and_then(|r| r.stream_unsub.take());
        if let Some((client, sub)) = stream {
            self.unsubscribe(io.net, client, sub);
        }
        let r = self.receive(node).expect("made before");
        if let Some(n) = r.decoder.take()
            && io.net.codec_state(n) != CodecState::Closed
        {
            let _ = io.net.codec_close(n);
        }
        r.configured = false;
        r.waiting_for_key = true;
        r.description = None;
        r.assembler.clear();
        r.decoder = Some(io.net.codec_new(false));
        let c = self.conns[i].1.client.as_mut().expect("usable");
        let client_id = c.id;
        let (sub, sent) = c.subscribe(io, address.clone());
        self.callbacks.push(((client_id, sub), Owner::Stream(node.to_owned())));
        sent.map_err(NodeError::new)?;
        let r = self.receive(node).expect("made before");
        r.stream_unsub = Some((client_id, sub));
        r.address = address.clone();
        let (mut room, mut peer) = (r.room.clone(), r.peer.clone());
        if !peer.truthy() && address.truthy() {
            let Value::Str(a) = &address else {
                return Err(NodeError::new("streamAddress.split is not a function"));
            };
            let parts: Vec<&str> = a.split('/').collect();
            if let Some(at) = parts.iter().position(|p| *p == "stream")
                && at > 1
                && at + 1 < parts.len()
            {
                room = s(parts[at - 1]);
                peer = s(parts[at + 1]);
            }
        }
        if peer.truthy() && room.truthy() {
            let address = format!("/video/relay/{}/request-keyframe/{}", to_js_string(&room), to_js_string(&peer));
            let c = self.conns[i].1.client.as_mut().expect("usable");
            let _ = c.emit(io, Value::Str(address), Value::Undefined);
        }
        Ok(())
    }

    /// `disposeClaspVideoReceiveNode`.
    pub(super) fn dispose_receive(&mut self, node: &str, net: &mut dyn Net) {
        let Some(at) = self.receives.iter().position(|(n, _)| n == node) else { return };
        let (_, mut r) = self.receives.remove(at);
        for (client, sub) in [r.presence_unsub.take(), r.stream_unsub.take()].into_iter().flatten() {
            self.unsubscribe(net, client, sub);
        }
        if let Some(n) = r.decoder
            && net.codec_state(n) != CodecState::Closed
        {
            let _ = net.codec_close(n);
        }
        if let Some(v) = r.video {
            net.canvas_capture_stop(v);
        }
        if let (Some(c), Some(g)) = (r.canvas, net.gfx()) {
            g.canvas_free(c);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn video_receive(
        &mut self,
        node: &str,
        connection_id: &Value,
        room: Value,
        peer_input: Value,
        mode: Value,
        direct: Value,
        io: &mut Io,
        now: f64,
    ) -> Result<Outputs, NodeError> {
        let Reached::Ready(i) = self.reach(connection_id, node, io, now) else { return Ok(idle()) };
        let client_id = self.conns[i].1.client.as_ref().expect("usable").id;
        if self.receive(node).is_none() {
            let canvas = io.net.gfx().and_then(|g| g.canvas_new(""));
            let mut texture = Value::Null;
            if let (Some(c), Some(g)) = (canvas, io.net.gfx()) {
                g.canvas_draw(c, &[Op::Width(2.0), Op::Height(2.0)]);
                texture = g.canvas_publish(c, 2, 2).unwrap_or(Value::Null);
            }
            let last_reset = io.date_now();
            self.receives.push((
                node.to_owned(),
                Receive {
                    canvas,
                    texture,
                    width: 2.0,
                    height: 2.0,
                    ops: Vec::new(),
                    video: None,
                    decoder: None,
                    configured: false,
                    waiting_for_key: false,
                    description: None,
                    assembler: Assembler::default(),
                    presence_unsub: None,
                    stream_unsub: None,
                    peers: Vec::new(),
                    announced: String::new(),
                    room: s(""),
                    peer: s(""),
                    connection_id: s(""),
                    client: None,
                    mode: s(""),
                    address: s(""),
                    frames: 0.0,
                    last_reset,
                    fps: 0.0,
                    receiving: false,
                    dirty: false,
                },
            ));
        }
        let direct_mode = matches!(&mode, Value::Str(m) if m == "direct");
        let r = self.receive(node).expect("made above");
        let resubscribe = !strict_eq(&r.room, &room)
            || !strict_eq(&r.connection_id, connection_id)
            || r.client != Some(client_id)
            || !strict_eq(&r.mode, &mode)
            || (direct_mode && !strict_eq(&r.address, &direct));
        if resubscribe {
            let old = [r.presence_unsub.take(), r.stream_unsub.take()];
            for (client, sub) in old.into_iter().flatten() {
                self.unsubscribe(io.net, client, sub);
            }
            let r = self.receive(node).expect("made above");
            if let Some(n) = r.decoder.take()
                && io.net.codec_state(n) != CodecState::Closed
            {
                let _ = io.net.codec_close(n);
            }
            r.configured = false;
            r.waiting_for_key = false;
            r.description = None;
            r.assembler.clear();
            r.peers.clear();
            r.announced.clear();
            r.receiving = false;
            r.room = room.clone();
            r.connection_id = connection_id.clone();
            r.client = Some(client_id);
            r.peer = s("");
            r.mode = mode.clone();
            r.address = s("");
            if matches!(&mode, Value::Str(m) if m == "room") {
                let pattern = s(&format!("/video/relay/{}/presence/*", to_js_string(&room)));
                let (sub, sent) = self.conns[i].1.client.as_mut().expect("usable").subscribe(io, pattern);
                self.callbacks.push(((client_id, sub), Owner::Presence(node.to_owned())));
                sent.map_err(NodeError::new)?;
                self.receive(node).expect("made above").presence_unsub = Some((client_id, sub));
            }
        }
        if direct_mode {
            let current = self.receive(node).expect("made above").address.clone();
            if direct.truthy() && !strict_eq(&current, &direct) {
                self.setup_stream(node, i, direct, io)?;
            }
        } else {
            let r = self.receive(node).expect("made above");
            let mut target = peer_input;
            if !target.truthy()
                && let Some(p) = broadcaster_of(r)
            {
                target = s(p);
            }
            if target.truthy() && !strict_eq(&target, &r.peer) {
                let address = format!("/video/relay/{}/stream/{}", to_js_string(&room), to_js_string(&target));
                r.peer = target;
                self.setup_stream(node, i, s(&address), io)?;
            }
        }
        let date = io.date_now();
        let net = &mut *io.net;
        let r = self.receive(node).expect("made above");
        if date - r.last_reset >= 1000.0 {
            r.fps = r.frames;
            r.frames = 0.0;
            r.last_reset = date;
            if r.fps == 0.0 {
                r.receiving = false;
            }
        }
        if r.dirty {
            if let (Some(c), Some(g)) = (r.canvas, net.gfx()) {
                g.canvas_draw(c, &std::mem::take(&mut r.ops));
                if let Some(t) = g.canvas_publish(c, r.width as u32, r.height as u32) {
                    r.texture = t;
                }
            }
            r.dirty = false;
        }
        if r.video.is_none()
            && r.width > 2.0
            && let Some(c) = r.canvas
        {
            r.video = net.canvas_capture(c, 30.0, r.width, r.height);
        }
        let peers = r
            .peers
            .iter()
            .map(|(id, data)| {
                let mut m = latch_value::Map::new();
                object::set(&mut m, "id".into(), s(id));
                for (k, v) in spread(data) {
                    object::set(&mut m, k, v);
                }
                Value::Object(Arc::new(m))
            })
            .collect();
        let video = r.video.map_or(Value::Null, |n| Value::Opaque(format!("handle:video#{n}")));
        Ok(outputs(vec![
            ("texture", r.texture.clone()),
            ("video", video),
            ("_display", r.texture.clone()),
            ("width", Value::Num(r.width)),
            ("height", Value::Num(r.height)),
            ("fps", Value::Num(r.fps)),
            ("receiving", Value::Bool(r.receiving)),
            ("peers", Value::array(peers)),
        ]))
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<ClaspVideoReceiveNode>("clasp-video-receive"),
    Ported::new::<ClaspVideoSendNode>("clasp-video-send"),
];

#[derive(Default)]
pub struct ClaspVideoReceiveNode;

impl Node for ClaspVideoReceiveNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let room = either(ctx, "room", s("default"));
        let peer_input = either(ctx, "peerId", s(""));
        let mode = control(ctx, "videoMode", s("room"));
        let direct = either(ctx, "address", s(""));
        let enabled = control(ctx, "enabled", Value::Bool(true));
        let node = ctx.node_id.to_owned();
        super::with_pool(ctx, |pool, io, now| {
            if !connection_id.truthy() || !enabled.truthy() {
                return Ok(idle());
            }
            if !io.net.has_codecs() {
                let mut out = idle();
                out.insert("_error".into(), s("WebCodecs (VideoDecoder) not available in this browser"));
                return Ok(out);
            }
            pool.video_receive(&node, &connection_id, room, peer_input, mode, direct, io, now)
        })
    }
}

// ── Send ──────────────────────────────────────────────────────────────────────────────────────

/// `QUALITY_PRESETS`: width, height, bit rate, frame rate, and H.264 at the level the size needs.
fn preset(quality: &Value) -> (f64, f64, f64, f64, &'static str) {
    match to_js_string(quality).as_str() {
        "low" => (640.0, 480.0, 400_000.0, 24.0, "avc1.42001e"),
        "high" => (1920.0, 1080.0, 3_000_000.0, 30.0, "avc1.420028"),
        _ => (1280.0, 720.0, 1_200_000.0, 30.0, "avc1.42001f"),
    }
}

/// After the encoder fails, Auto Start waits this long (milliseconds).
const RETRY_AFTER: f64 = 5000.0;
const ENCODER_FAILED: &str = "This browser couldn't encode the video. Try a lower Quality.";

/// A frame's chunks are at most this long (`chunkFrame`'s `maxChunkSize`). (No chunk carries a
/// `description`: an Annex B encoder gives none, its parameter sets travel in the stream.)
const MAX_CHUNK: usize = 16000;
/// Presence is announced again this often (milliseconds).
pub(super) const PRESENCE_EVERY: f64 = 5000.0;

/// `VideoSendNodeState`.
pub(super) struct Send {
    encoder: Option<u32>,
    configured: bool,
    /// `seqGenerator`: the next sequence number, while it has one.
    seq: Option<f64>,
    /// The canvas frames are drawn on, and its size.
    canvas: Option<(CanvasId, f64, f64)>,
    broadcasting: bool,
    address: Value,
    /// The client it sends on, its own session.
    client: Option<Client>,
    /// The encoder's config, while the host has yet to say whether it can encode so.
    offered: Option<latch_value::Map>,
    /// The room it's in, and the name it goes by there.
    goes_by: (String, String),
    /// One still dialling, that a frame which couldn't be held awaits, and when it gives up.
    dialling: Option<(Client, f64)>,
    /// The presence interval's timer.
    presence: Option<u64>,
    /// Where its presence was announced, taken back when it stops.
    presence_address: Option<Value>,
    last_key: f64,
    last_encode: f64,
    /// When the encoder failed, until it makes something again.
    failed_at: Option<f64>,
    frames_sent: f64,
    bytes_sent: f64,
    last_stat_reset: f64,
    fps: f64,
    bitrate: f64,
}

fn send_failed(error: String) -> Outputs {
    outputs(vec![
        ("broadcasting", Value::Bool(false)),
        ("fps", Value::Num(0.0)),
        ("bitrate", Value::Num(0.0)),
        ("error", Value::Str(error)),
    ])
}

/// What a send gives while what it awaits is on its way.
fn not_sending() -> Outputs {
    outputs(vec![
        ("broadcasting", Value::Bool(false)),
        ("fps", Value::Num(0.0)),
        ("bitrate", Value::Num(0.0)),
        ("error", Value::Null),
    ])
}

/// `ROOM_STREAM`: a room's stream address, as its room and who sends it.
fn room_stream(address: &Value) -> Option<(&str, &str)> {
    let Value::Str(a) = address else { return None };
    let (room, peer) = a.strip_prefix("/video/relay/")?.split_once("/stream/")?;
    (![room, peer].iter().any(|p| p.is_empty() || p.contains('/'))).then_some((room, peer))
}

/// `SESSION_ID`.
fn session_id(peer: &str) -> bool {
    let groups: Vec<&str> = peer.split('-').collect();
    groups.iter().map(|g| g.len()).eq([8, 4, 4, 4, 12])
        && groups.iter().all(|g| g.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// `sendingTo`: where a sender streams, and the name it goes by in which room.
fn sending_to(room: String, session: String, typed: &Value) -> (Value, (String, String)) {
    match room_stream(typed) {
        Some((r, p)) if r == room || !session_id(p) => (typed.clone(), (r.to_owned(), p.to_owned())),
        None if typed.truthy() => (typed.clone(), (room, session)),
        _ => (s(&format!("/video/relay/{room}/stream/{session}")), (room, session)),
    }
}

/// Whether a `<video>` input has a frame to draw: `readyState >= 2 && videoWidth > 0`.
fn video_ready(net: &mut dyn Net, video: &Value) -> bool {
    let Some(n) = latch_core::net::video_number(video) else { return false };
    // A file's state is its own; a stream plays as soon as it's made (`readyState` 4).
    let file = net.video_state(n);
    if file.width > 0 {
        return file.ready >= 2;
    }
    net.video_size(video).is_some_and(|(w, _)| w > 0.0)
}

/// What a Send reads of its inputs and controls.
struct SendInputs {
    start: Value,
    stop: Value,
    auto_start: Value,
    /// The `streamAddress` control.
    address: Value,
    texture: Value,
    video: Value,
}

impl Pool {
    fn send(&mut self, node: &str) -> Option<&mut Send> {
        self.sends.iter_mut().find(|(n, _)| n == node).map(|(_, s)| s)
    }

    /// `await builder.connect()`: a client of its own, the frame held for it (its own ten seconds).
    /// Where the frame can't be held, the client still dialling.
    fn dial(&mut self, url: &Value, name: Value, token: Value, io: &mut Io) -> Result<Client, String> {
        self.next_client += 1;
        let mut client = Client::open(self.next_client, io.net, url, name, token)?;
        if !io.net.can_hold_frame() {
            return Ok(client);
        }
        let began = std::time::Instant::now();
        loop {
            match &client.handshake {
                Handshake::Welcomed => return Ok(client),
                Handshake::Failed(e) => return Err(e.clone()),
                Handshake::Waiting => {}
            }
            let left = CONNECTION_TIMEOUT - began.elapsed().as_secs_f64() * 1000.0;
            let events = if left > 0.0 { io.net.socket_wait(client.socket, left) } else { Vec::new() };
            if events.is_empty() {
                if CONNECTION_TIMEOUT - began.elapsed().as_secs_f64() * 1000.0 > 0.0 {
                    continue;
                }
                client.close(io.net);
                client.handshake = Handshake::Failed(format!("Connection timeout after {CONNECTION_TIMEOUT}ms"));
                continue;
            }
            // No subscriptions yet: nothing it hears matters but the handshake.
            let _ = client.feed(io, events);
        }
    }

    /// `stopVideoSend`.
    fn stop_send(&mut self, node: &str, net: &mut dyn Net) {
        let Some(st) = self.send(node) else { return };
        st.broadcasting = false;
        if let Some(n) = st.encoder.take()
            && net.codec_state(n) != CodecState::Closed
        {
            let _ = net.codec_close(n);
        }
        st.configured = false;
        st.offered = None;
        let timer = st.presence.take();
        if let Some((mut c, _)) = st.dialling.take() {
            c.close(net);
        }
        let client = st.client.take();
        let presence = st.presence_address.take();
        st.seq = None;
        let canvas = st.canvas.take();
        if let Some(t) = timer {
            self.clear_timer(t);
        }
        if let Some(mut c) = client {
            // Its presence taken back first: the relay keeps it, and a receiver would go on trying a
            // sender that's gone.
            if let Some(address) = presence.filter(|_| c.connected) {
                let mut no_clock = |_: &mut dyn Net, _: Reading| 0.0;
                let _ = c.set(&mut Io { net, now: &mut no_clock }, address, Value::Null);
            }
            c.close(net);
            self.callbacks.retain(|((id, _), _)| *id != c.id);
        }
        if let (Some((c, _, _)), Some(g)) = (canvas, net.gfx()) {
            g.canvas_free(c);
        }
    }

    /// `disposeClaspVideoSendNode`.
    pub(super) fn dispose_send(&mut self, node: &str, net: &mut dyn Net) {
        self.stop_send(node, net);
        self.sends.retain(|(n, _)| n != node);
    }

    /// The presence interval: announced while the client is connected.
    pub(super) fn presence_due(&mut self, node: &str, address: &Value, value: &Value, io: &mut Io) {
        if let Some(c) = self.send(node).and_then(|st| st.client.as_mut()).filter(|c| c.connected) {
            let _ = c.set(io, address.clone(), value.clone());
        }
    }

    /// The key-frame request's callback.
    pub(super) fn key_asked(&mut self, node: &str) {
        if let Some(st) = self.send(node) {
            st.last_key = 0.0;
        }
    }

    /// What each send's encoder made since the last frame: chunked and streamed.
    pub(super) fn land_encoded(&mut self, io: &mut Io) {
        let nodes: Vec<String> = self.sends.iter().map(|(n, _)| n.clone()).collect();
        for node in nodes {
            let Some(n) = self.send(&node).and_then(|st| st.encoder) else { continue };
            for coded in io.net.codec_take(n) {
                match coded {
                    Coded::Chunk { key, timestamp, data } => {
                        let Some(st) = self.send(&node) else { break };
                        if !st.broadcasting || !st.client.as_ref().is_some_and(|c| c.connected) {
                            continue;
                        }
                        st.failed_at = None;
                        st.bytes_sent += data.len() as f64;
                        st.frames_sent += 1.0;
                        let seq = st.seq.unwrap_or(0.0);
                        st.seq = Some(seq + 1.0);
                        let total = data.len().div_ceil(MAX_CHUNK);
                        let address = st.address.clone();
                        let client = st.client.as_mut().expect("connected");
                        for (i, part) in data.chunks(MAX_CHUNK).enumerate() {
                            let mut m = latch_value::Map::new();
                            object::set(&mut m, "seq".into(), Value::Num(seq));
                            object::set(&mut m, "chunkIndex".into(), Value::Num(i as f64));
                            object::set(&mut m, "totalChunks".into(), Value::Num(total as f64));
                            object::set(&mut m, "frameType".into(), s(if key { "key" } else { "delta" }));
                            object::set(&mut m, "timestamp".into(), Value::Num(timestamp));
                            object::set(&mut m, "data".into(), Value::bytes(part.to_vec()));
                            let _ = client.stream(io, address.clone(), Value::Object(Arc::new(m)));
                        }
                    }
                    // The encoder's `error`: everything stopped.
                    Coded::Error => {
                        self.stop_send(&node, io.net);
                        let at = io.date_now();
                        if let Some(st) = self.send(&node) {
                            st.failed_at = Some(at);
                        }
                    }
                    Coded::Frame { .. } => {}
                }
            }
        }
    }

    /// What arrived on each send's own client.
    pub(super) fn pump_sends(&mut self, io: &mut Io, now: f64) {
        for i in 0..self.sends.len() {
            let Some(c) = self.sends[i].1.client.as_mut() else { continue };
            let events = io.net.socket_events(c.socket);
            if events.is_empty() {
                continue;
            }
            let notes = c.feed(io, events);
            let id = c.id;
            self.run_notes(id, notes, io, now);
        }
    }

    fn video_send(
        &mut self,
        node: &str,
        connection_id: &Value,
        (room, quality): (Value, Value),
        inputs: SendInputs,
        io: &mut Io,
        now: f64,
    ) -> Result<Outputs, NodeError> {
        let i = match self.reach(connection_id, node, io, now) {
            Reached::Ready(i) => i,
            Reached::Not => return Ok(send_failed("Not connected".into())),
            Reached::NotYet => return Ok(not_sending()),
        };
        if self.send(node).is_none() {
            let last_stat_reset = io.date_now();
            self.sends.push((
                node.to_owned(),
                Send {
                    encoder: None,
                    configured: false,
                    seq: None,
                    canvas: None,
                    broadcasting: false,
                    address: s(""),
                    client: None,
                    offered: None,
                    goes_by: Default::default(),
                    dialling: None,
                    presence: None,
                    presence_address: None,
                    last_key: 0.0,
                    last_encode: 0.0,
                    failed_at: None,
                    frames_sent: 0.0,
                    bytes_sent: 0.0,
                    last_stat_reset,
                    fps: 0.0,
                    bitrate: 0.0,
                },
            ));
        }
        let (width, height, bitrate, framerate, codec) = preset(&quality);
        if inputs.stop.truthy() && self.send(node).expect("made above").broadcasting {
            self.stop_send(node, io.net);
        }
        let st = self.send(node).expect("made above");
        if st.broadcasting && st.client.as_ref().is_some_and(|c| !c.connected) {
            self.stop_send(node, io.net);
            self.send(node).expect("made above").address = s("");
        }
        let st = self.send(node).expect("made above");
        let waiting = match st.failed_at {
            Some(at) => io.date_now() - at < RETRY_AFTER,
            None => false,
        };
        let should_start = st.dialling.is_some()
            || (inputs.start.truthy() || (inputs.auto_start.truthy() && !st.broadcasting && !waiting))
                && (inputs.texture.truthy() || inputs.video.truthy());
        if should_start && !st.broadcasting && st.encoder.is_none() {
            if let Some((mut client, until)) = st.dialling.take() {
                let events = io.net.socket_events(client.socket);
                let _ = client.feed(io, events);
                if client.handshake == Handshake::Waiting && now < until && !io.net.can_hold_frame() {
                    self.send(node).expect("made above").dialling = Some((client, until));
                    return Ok(not_sending());
                }
                let failed = match &client.handshake {
                    Handshake::Welcomed => None,
                    Handshake::Failed(e) => Some(e.clone()),
                    Handshake::Waiting => {
                        client.close(io.net);
                        Some(format!("Connection timeout after {CONNECTION_TIMEOUT}ms"))
                    }
                };
                if let Some(e) = failed {
                    return Ok(send_failed(format!("Send client connection failed: {e}")));
                }
                self.send(node).expect("made above").client = Some(client);
            } else if !st.client.as_ref().is_some_and(|c| c.connected) {
                let config = self.conns[i].1.config.clone();
                let base = if config.name.truthy() { to_js_string(&config.name) } else { "latch".into() };
                let token = if config.token.truthy() { config.token.clone() } else { Value::Undefined };
                match self.dial(&config.url, s(&format!("{base}-send")), token, io) {
                    Ok(client) if client.handshake == Handshake::Waiting => {
                        self.send(node).expect("made above").dialling = Some((client, now + CONNECTION_TIMEOUT));
                        return Ok(not_sending());
                    }
                    Ok(client) => self.send(node).expect("made above").client = Some(client),
                    Err(e) => return Ok(send_failed(format!("Send client connection failed: {e}"))),
                }
            }
            let st = self.send(node).expect("made above");
            let session = st.client.as_ref().expect("dialled").session.clone();
            let session = if session.is_nullish() { s(node) } else { session };
            (st.address, st.goes_by) = sending_to(to_js_string(&room), to_js_string(&session), &inputs.address);
            st.seq = Some(0.0);
            let encoder = io.net.codec_new(true);
            st.encoder = Some(encoder);
            let mut config = latch_value::Map::new();
            object::set(&mut config, "codec".into(), s(codec));
            object::set(&mut config, "width".into(), Value::Num(width));
            object::set(&mut config, "height".into(), Value::Num(height));
            object::set(&mut config, "bitrate".into(), Value::Num(bitrate));
            object::set(&mut config, "framerate".into(), Value::Num(framerate));
            object::set(&mut config, "latencyMode".into(), s("realtime"));
            object::set(&mut config, "hardwareAcceleration".into(), s("prefer-hardware"));
            let mut avc = latch_value::Map::new();
            object::set(&mut avc, "format".into(), s("annexb"));
            object::set(&mut config, "avc".into(), Value::Object(Arc::new(avc)));
            st.offered = Some(config);
        }
        let st = self.send(node).expect("made above");
        if let Some(encoder) = st.encoder
            && let Some(mut config) = st.offered.take()
        {
            let Some(supported) = io.net.encoder_supported(&Value::Object(Arc::new(config.clone()))) else {
                st.offered = Some(config);
                return Ok(not_sending());
            };
            if !supported {
                object::set(&mut config, "hardwareAcceleration".into(), s("prefer-software"));
            }
            if let Err(e) = io.net.codec_configure(encoder, &Value::Object(Arc::new(config))) {
                if io.net.codec_state(encoder) != CodecState::Closed {
                    let _ = io.net.codec_close(encoder);
                }
                st.encoder = None;
                let message = e.split_once(": ").map_or(e.as_str(), |(_, m)| m).to_owned();
                return Ok(send_failed(format!("Encoder config failed: {message}")));
            }
            st.configured = true;
            st.broadcasting = true;
            st.last_key = 0.0;
            let mut value = latch_value::Map::new();
            object::set(&mut value, "isBroadcaster".into(), Value::Bool(true));
            object::set(&mut value, "quality".into(), quality.clone());
            let (room, peer) = st.goes_by.clone();
            let presence = s(&format!("/video/relay/{room}/presence/{peer}"));
            let value = Value::Object(Arc::new(value));
            st.presence_address = Some(presence.clone());
            self.presence_due(node, &presence, &value, io);
            let timer =
                self.timer(now + PRESENCE_EVERY, Timer::Presence { node: node.to_owned(), address: presence, value });
            let st = self.send(node).expect("made above");
            st.presence = Some(timer);
            let pattern = s(&format!("/video/relay/{room}/request-keyframe/{peer}"));
            let c = st.client.as_mut().expect("dialled");
            let client_id = c.id;
            let (sub, sent) = c.subscribe(io, pattern);
            self.callbacks.push(((client_id, sub), Owner::Keyframe(node.to_owned())));
            sent.map_err(NodeError::new)?;
        }
        let st = self.send(node).expect("made above");
        if st.broadcasting
            && st.configured
            && let Some(encoder) = st.encoder
            && io.net.codec_state(encoder) != CodecState::Closed
        {
            let date = io.date_now();
            if date - st.last_encode >= 1000.0 / framerate && io.net.encode_queue(encoder) < 5.0 {
                self.encode(node, encoder, date, (width, height), &inputs, io);
            }
        }
        let date = io.date_now();
        let st = self.send(node).expect("made above");
        if date - st.last_stat_reset >= 1000.0 {
            st.fps = st.frames_sent;
            st.bitrate = st.bytes_sent * 8.0;
            st.frames_sent = 0.0;
            st.bytes_sent = 0.0;
            st.last_stat_reset = date;
        }
        let address = if st.address.truthy() { st.address.clone() } else { s("") };
        Ok(outputs(vec![
            ("broadcasting", Value::Bool(st.broadcasting)),
            ("fps", Value::Num(st.fps)),
            ("bitrate", Value::Num(st.bitrate)),
            ("address", address),
            ("error", if st.failed_at.is_some() { s(ENCODER_FAILED) } else { Value::Null }),
        ]))
    }

    /// One frame drawn and encoded (a key frame if the last was three seconds ago): the try block,
    /// whose failures are only logged.
    fn encode(&mut self, node: &str, encoder: u32, date: f64, (w, h): (f64, f64), inputs: &SendInputs, io: &mut Io) {
        let st = self.send(node).expect("made above");
        let force = date - st.last_key > 3000.0;
        if force {
            st.last_key = date;
        }
        let net = &mut *io.net;
        let Some(g) = net.gfx() else { return };
        let mut ops = Vec::new();
        if st.canvas.is_none() {
            let Some(c) = g.canvas_new(node) else { return };
            st.canvas = Some((c, w, h));
            ops.push(Op::Width(w));
            ops.push(Op::Height(h));
        }
        let (canvas, cw, ch) = st.canvas.as_mut().expect("made above");
        let canvas = *canvas;
        if *cw != w {
            *cw = w;
            ops.push(Op::Width(w));
        }
        if *ch != h {
            *ch = h;
            ops.push(Op::Height(h));
        }
        g.canvas_draw(canvas, &ops);
        let source = if video_ready(net, &inputs.video) {
            Some(inputs.video.clone())
        } else if inputs.texture.truthy() {
            // `drawableOf`: a texture's own picture, or a render target's read back.
            net.gfx().and_then(|g| latch_core::gfx::drawable(g, &inputs.texture)).map(|(t, _, _)| t)
        } else {
            None
        };
        let Some(source) = source else { return };
        let g = net.gfx().expect("had one above");
        g.canvas_draw(canvas, &[Op::DrawImage(source, 0.0, 0.0, w, h)]);
        let timestamp = io.performance_now() * 1000.0;
        let Some(frame) = io.net.frame_new(canvas, w, h, timestamp) else { return };
        if io.net.codec_encode(encoder, frame, force).is_ok()
            && let Some(st) = self.send(node)
        {
            st.last_encode = date;
        }
    }
}

#[derive(Default)]
pub struct ClaspVideoSendNode;

impl Node for ClaspVideoSendNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let room = either(ctx, "room", s("default"));
        let quality = control(ctx, "quality", s("medium"));
        let enabled = control(ctx, "enabled", Value::Bool(true));
        let inputs = SendInputs {
            auto_start: control(ctx, "autoStart", Value::Bool(false)),
            address: control(ctx, "streamAddress", s("")),
            start: ctx.input("start").clone(),
            stop: ctx.input("stop").clone(),
            texture: ctx.input("texture").clone(),
            video: ctx.input("video").clone(),
        };
        let node = ctx.node_id.to_owned();
        super::with_pool(ctx, |pool, io, now| {
            if !connection_id.truthy() || !enabled.truthy() {
                let error = if connection_id.truthy() { Value::Null } else { s("No connection selected") };
                return Ok(outputs(vec![
                    ("broadcasting", Value::Bool(false)),
                    ("fps", Value::Num(0.0)),
                    ("bitrate", Value::Num(0.0)),
                    ("error", error),
                ]));
            }
            if !io.net.has_codecs() {
                return Ok(send_failed("WebCodecs (VideoEncoder) not available in this browser".into()));
            }
            pool.video_send(&node, &connection_id, (room, quality), inputs, io, now)
        })
    }
}
