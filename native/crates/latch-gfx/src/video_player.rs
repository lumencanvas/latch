//! Video Player (`registry/visual/video-player/node.ts`): a video file played in a `<video>`
//! ([`Net::video_open`]), its frame uploaded into a texture every frame it has one, its sound
//! routed through a Gain to the master once there is an audio graph (so recordings include it and
//! the master volume applies). Play and Pause act on their rising edges; a seek is clamped to the
//! clip and applied once it knows its length, and a repeated one is ignored.
//!
//! Stop and deletion pause and close the video and let go of the sound's route.

use latch_core::net::{Camera, Net, VideoProps};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, to_js_string, to_number};
use latch_value::{Value, same_value, strict_eq};

pub const NODES: &[Ported] =
    &[Ported::new::<VideoPlayer>("video-player").faked_tests("they mock Tone, the audio manager and the renderer")];

/// The node's `<video>`: its number, and its properties as it holds them (written by the node
/// alone: the host answers how it plays, [`Net::video_state`]).
struct Element {
    n: u32,
    props: VideoProps,
}

/// The sound's route (`AudioRoute`): the element it's for, its `MediaElementSource`, the Gain
/// it feeds into the master, and what `setParam` last wrote to the Gain's level.
struct Route {
    video: u32,
    source: String,
    gain: String,
    written: Option<Value>,
}

/// `videoPlayerState` and `videoAudioState`, one node's.
pub struct VideoPlayer {
    video: Option<Element>,
    texture: Option<Value>,
    /// `loadedUrl` and `lastSeek`, compared strictly (both `null` to start).
    loaded_url: Value,
    last_seek: Value,
    route: Option<Route>,
}

impl Default for VideoPlayer {
    fn default() -> Self {
        VideoPlayer { video: None, texture: None, loaded_url: Value::Null, last_seek: Value::Null, route: None }
    }
}

impl VideoPlayer {
    /// The visual state's part of Stop and deletion: the texture freed, the video paused and
    /// emptied.
    fn drop_video(&mut self, net: &mut dyn Net) {
        if let (Some(t), Some(g)) = (self.texture.take(), net.gfx()) {
            g.video_texture_free(&t);
        }
        if let Some(v) = self.video.take() {
            net.video_pause(v.n);
            net.video_close(v.n);
        }
    }

    /// `videoAudioState`'s dispose: the source disconnected, the Gain disposed.
    fn drop_route(&mut self, net: &mut dyn Net) {
        if let Some(r) = self.route.take() {
            net.audio_disconnect(&r.source, None);
            net.audio_dispose(&r.gain);
        }
    }

    /// `routeAudio`: the route made for the element if there isn't one, or one for an element
    /// since replaced (let go of first); none without an audio graph: the element then plays by
    /// itself.
    fn route(&mut self, net: &mut dyn Net, n: u32, volume: &Value) -> bool {
        if self.route.as_ref().is_some_and(|r| r.video != n) {
            self.drop_route(net);
        }
        if self.route.is_none() {
            let source = net.audio_new("MediaElementSource", &Value::Str(format!("video#{n}")));
            if source.is_empty() {
                return false;
            }
            let gain = net.audio_new("Gain", volume);
            net.audio_connect(&source, &gain, 0, 0);
            net.audio_connect(&gain, "master", 0, 0);
            self.route = Some(Route { video: n, source, gain, written: None });
        }
        true
    }
}

impl Node for VideoPlayer {
    fn run(&mut self, ctx: &mut Ctx) -> Result<Outputs, NodeError> {
        // `urlInput ?? urlControl ?? ''`: a wired empty URL hides the typed one.
        let url = match ctx.input("url") {
            v if !v.is_nullish() => v.clone(),
            _ => ctx.control_or("url", Value::Str(String::new())),
        };
        let autoplay = ctx.control_or("autoplay", Value::Bool(false)).truthy();
        let looping = ctx.control_or("loop", Value::Bool(true));
        let rate = ctx.control_or("playbackRate", Value::Num(1.0));
        let volume = ctx.control_or("volume", Value::Num(0.5));
        let seek = ctx.input("seek").clone();

        if !url.truthy() {
            let mut out = Outputs::new();
            out.insert("texture".into(), Value::Null);
            out.insert("video".into(), Value::Null);
            out.insert("playing".into(), Value::Bool(false));
            out.insert("time".into(), Value::Num(0.0));
            out.insert("duration".into(), Value::Num(0.0));
            out.insert("progress".into(), Value::Num(0.0));
            return Ok(out);
        }

        let (play, pause) = (ctx.input("play"), ctx.input("pause"));
        let play = ctx.rising_edge("play", play);
        let pause = ctx.rising_edge("pause", pause);
        let Some(net) = ctx.net() else { return Ok(Outputs::new()) };

        if !strict_eq(&url, &self.loaded_url) || self.video.is_none() {
            if let Some(old) = self.video.take() {
                net.video_pause(old.n);
                net.video_close(old.n);
            }
            let props = VideoProps {
                looping: looping.truthy(),
                rate: to_number(&rate),
                volume: to_number(&volume),
                muted: strict_eq(&volume, &Value::Num(0.0)),
            };
            // A host that can't play files: nothing to show, asked again next frame.
            let Some(n) = net.video_open(&to_js_string(&url), &props) else {
                return Ok(Outputs::new());
            };
            if autoplay {
                net.video_play(n);
            }
            self.video = Some(Element { n, props });
            self.loaded_url = url;
            if let (Some(t), Some(g)) = (self.texture.take(), net.gfx()) {
                g.video_texture_free(&t);
            }
        }
        let n = self.video.as_ref().expect("made above").n;

        let el = &mut self.video.as_mut().expect("made above").props;
        if !strict_eq(&Value::Bool(el.looping), &looping) {
            el.looping = looping.truthy();
            net.video_set(n, "loop", &Value::Bool(el.looping));
        }
        if (el.rate - to_number(&rate)).abs() > 0.01 {
            el.rate = to_number(&rate);
            net.video_set(n, "playbackRate", &Value::Num(el.rate));
        }
        if self.route(net, n, &volume) {
            let el = &mut self.video.as_mut().expect("made above").props;
            if el.volume != 1.0 {
                el.volume = 1.0;
                net.video_set(n, "volume", &Value::Num(1.0));
            }
            el.muted = false;
            net.video_set(n, "muted", &Value::Bool(false));
            let r = self.route.as_mut().expect("routed");
            if !r.written.as_ref().is_some_and(|w| same_value(w, &volume)) {
                net.audio_set(&r.gain, "gain", &volume);
                r.written = Some(volume.clone());
            }
        } else {
            let el = &mut self.video.as_mut().expect("made above").props;
            if (el.volume - to_number(&volume)).abs() > 0.01 {
                el.volume = to_number(&volume);
                net.video_set(n, "volume", &Value::Num(el.volume));
            }
            el.muted = strict_eq(&volume, &Value::Num(0.0));
            net.video_set(n, "muted", &Value::Bool(el.muted));
        }

        if play && net.video_state(n).paused {
            net.video_play(n);
        }
        if pause && !net.video_state(n).paused {
            net.video_pause(n);
        }

        if !matches!(seek, Value::Undefined) && !strict_eq(&seek, &self.last_seek) {
            let state = net.video_state(n);
            // Latched once applied: a seek sent before the clip's length is known waits for it.
            if state.ready >= 1 {
                let length = if state.duration.is_nan() { 0.0 } else { state.duration };
                let to = js_max(0.0, js_min(to_number(&seek), length));
                net.video_set(n, "currentTime", &Value::Num(to));
                self.last_seek = seek;
            }
        }

        let state = net.video_state(n);
        if state.ready >= 2 && state.width > 0 {
            let camera = Camera { n, width: state.width, height: state.height };
            if let Some(g) = net.gfx()
                && let Some(t) = g.video_texture("", self.texture.as_ref(), &camera)
            {
                self.texture = Some(t);
            }
        }

        let state = net.video_state(n);
        let or_zero = |x: f64| if x.is_nan() { 0.0 } else { x };
        let duration = state.duration;
        let progress = if duration.is_nan() || duration == 0.0 { 0.0 } else { state.time / duration };
        let mut out = Outputs::new();
        out.insert("texture".into(), self.texture.clone().unwrap_or(Value::Null));
        out.insert("video".into(), Camera { n, width: 0, height: 0 }.video());
        out.insert("playing".into(), Value::Bool(!state.paused));
        out.insert("time".into(), Value::Num(or_zero(state.time)));
        out.insert("duration".into(), Value::Num(or_zero(duration)));
        out.insert("progress".into(), Value::Num(progress));
        out.insert(
            "audio".into(),
            self.route.as_ref().map_or(Value::Null, |r| Value::Opaque(format!("handle:audio#{}", r.gain))),
        );
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.drop_video(net);
        self.drop_route(net);
    }
}
