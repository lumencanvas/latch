//! The services a host gives the nodes beyond its connections and devices: one trait per browser
//! service (docs/agents/plans/HOSTS_2026-12-23.md §2.1).
//!
//! The nodes keep calling [`Net`](crate::net::Net), whose methods mirror the browser services
//! they called, so the replay's fake and the vectors don't change. A host that has a service
//! hands it out through the `Net` accessor for it (`Net::mediapipe_host`), and `Net`'s own methods
//! for that service forward to it. Each service is written in a crate of its own
//! (`latch-host-*`), which depends on this crate and `latch-value` only: pictures reach it as
//! [`Frame`]s, never as the host's handles.

use crate::net::{
    AiModel, AudioCategory, DepthMap, Detector, FaceResult, GestureResult, HandResult, Live2DDrive, Live2DInfo,
    ModelFiles, MpDetection, PoseResult, SegmentAsk, Ticket,
};
use latch_value::Value;
use std::sync::Arc;

/// A picture handed to a service: RGBA, 8 bits a channel, rows top first, no padding.
#[derive(Clone, PartialEq)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub rgba: Arc<[u8]>,
}

impl std::fmt::Debug for Frame {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Frame({}×{})", self.width, self.height)
    }
}

impl Frame {
    /// A frame of `width × height` from its RGBA bytes, `None` if they aren't that many.
    pub fn new(width: u32, height: u32, rgba: impl Into<Arc<[u8]>>) -> Option<Frame> {
        let rgba = rgba.into();
        (rgba.len() == width as usize * height as usize * 4).then_some(Frame { width, height, rgba })
    }
}

/// What a host without MediaPipe answers.
pub const NO_MEDIAPIPE: &str = "MediaPipe isn't in this build";

/// The MediaPipe service (services/ai/MediaPipeService.ts) on a picture rather than a `<video>`:
/// each task loads on first use, once a session; times are the video's, in milliseconds, and the
/// service keeps them rising (`checkTimestampReset`). The defaults are a host without MediaPipe.
pub trait MediaPipeHost: Send {
    /// `isLoading(kind)`.
    fn loading(&mut self, _kind: &str) -> bool {
        false
    }
    /// `classifyAudio(samples, rate)`, answered through [`MediaPipeHost::audio_answer`].
    fn classify_audio(&mut self, _samples: &[f32], _rate: f64) -> Ticket {
        0
    }
    /// The answer to `ticket` once it has one, told once (as `Net::mp_audio_answer`).
    fn audio_answer(&mut self, _ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
        Some(Err(NO_MEDIAPIPE.into()))
    }
    /// A frame starts: loads and answers that finished since land now.
    fn frame_start(&mut self) {}
    /// `detectPose`: up to `max_people` bodies.
    fn detect_pose(
        &mut self,
        _frame: &Frame,
        _timestamp_ms: f64,
        _max_people: u32,
    ) -> Result<Option<PoseResult>, String> {
        Err(NO_MEDIAPIPE.into())
    }
    /// `detectFace`: one face, its blendshapes and its matrix.
    fn detect_face(&mut self, _frame: &Frame, _timestamp_ms: f64) -> Result<Option<FaceResult>, String> {
        Err(NO_MEDIAPIPE.into())
    }
    /// `detectHands`: two hands.
    fn detect_hands(&mut self, _frame: &Frame, _timestamp_ms: f64) -> Result<Option<HandResult>, String> {
        Err(NO_MEDIAPIPE.into())
    }
    /// `recognizeGestures`: two hands and their canned gestures.
    fn recognize_gestures(&mut self, _frame: &Frame, _timestamp_ms: f64) -> Result<Option<GestureResult>, String> {
        Err(NO_MEDIAPIPE.into())
    }
    /// `detectObjects`: at most 10, each at least 0.5 sure.
    fn detect_objects(&mut self, _frame: &Frame, _timestamp_ms: f64) -> Result<Option<Vec<MpDetection>>, String> {
        Err(NO_MEDIAPIPE.into())
    }
    /// `segmentImage`: the selfie segmenter's category mask, white where a person is.
    fn segment(&mut self, _frame: &Frame, _timestamp_ms: f64) -> Result<Option<Frame>, String> {
        Err(NO_MEDIAPIPE.into())
    }
}

/// What a host without the AI service answers.
pub const NO_AI: &str = "The AI service isn't in this build";

/// The AI service (services/ai/AIInference.ts and its worker): models load once a session, runs
/// happen off the frame and land when a frame starts ([`AiHost::frame_start`]), each told once.
/// `model` '' is the task's default. Pictures arrive read ([`Frame`]); `None` where the node's
/// picture couldn't be read. The defaults are a host without the service, answering as `Net`'s
/// own defaults do.
pub trait AiHost: Send {
    /// Where `task`'s `model` stands.
    fn model(&mut self, _task: &str, _model: &str) -> AiModel {
        AiModel::Absent
    }
    /// What `node` needs loaded (`Some((task, model))`), or that it needs nothing now.
    fn model_need(&mut self, _node: &str, _need: Option<(&str, &str)>) {}
    /// How far `model`'s download is, in percent.
    fn model_progress(&mut self, _task: &str, _model: &str) -> f64 {
        0.0
    }
    /// A frame starts: loads and runs that finished since land now.
    fn frame_start(&mut self) {}
    /// `estimateDepth(image, model)`.
    fn estimate_depth(&mut self, _image: Option<&Frame>, _model: &str) -> Ticket {
        0
    }
    fn depth_answer(&mut self, _ticket: Ticket) -> Option<Result<DepthMap, String>> {
        Some(Err(NO_AI.into()))
    }
    /// `detectYolo` or `detectObjects` on `image` (`model`, `threshold`, `iou` as the node gave them).
    fn detect(
        &mut self,
        _detector: Detector,
        _image: Option<&Frame>,
        _model: &Value,
        _threshold: &Value,
        _iou: &Value,
    ) -> Ticket {
        0
    }
    fn detect_answer(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        Some(Err(NO_AI.into()))
    }
    /// What the YOLO downloads reported since last asked, each with its detection.
    fn detect_progress(&mut self) -> Vec<(Ticket, f64)> {
        Vec::new()
    }
    /// A loaded model's worker `method` on `args`; `image` the picture an `{ image, width, height }`
    /// argument names, read.
    fn infer(&mut self, _task: &str, _model: &str, _method: &str, _args: &[Value], _image: Option<&Frame>) -> Ticket {
        0
    }
    /// The answer to an `infer`, `segment`, `transcribe`, `vad_probs`, `audio_to_midi` or
    /// `separate_stems` ticket.
    fn infer_answer(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        Some(Err(NO_AI.into()))
    }
    fn infer_progress(&mut self, _ticket: Ticket) -> Option<f64> {
        None
    }
    fn infer_cancel(&mut self, _ticket: Ticket) {}
    fn segment(&mut self, _ask: &SegmentAsk<'_>) -> Ticket {
        0
    }
    fn transcribe(&mut self, _model: &str, _audio: &[f32]) -> Ticket {
        0
    }
    fn audio_to_midi(&mut self, _mono: &[f32], _opts: &Value) -> Ticket {
        0
    }
    fn separate_stems(&mut self, _left: &[f32], _right: &[f32], _quality: &str) -> Ticket {
        0
    }
    fn vad_probs(&mut self, _key: &str, _frames: &[f32]) -> Ticket {
        0
    }
    fn vad_release(&mut self, _key: &str) {}
}

/// What a host without Live2D answers.
pub const NO_LIVE2D: &str = crate::net::NO_LIVE2D;

/// The Live2D node's renderer (registry/characters/live2d/runtime.ts): views, each a model drawn
/// at its size. A load answers after the frame it's asked in at the soonest, and becomes the
/// view's model only when the node still wants it ([`Live2dHost::use_load`]). A frame is the
/// view's picture, transparent where nothing is drawn, which `Net` puts into the node's canvas
/// (the host only hands the canvas back).
pub trait Live2dHost: Send {
    /// `new Live2DView(width, height)` drawing into `canvas`: the view, or the message it threw.
    fn view(&mut self, canvas: Option<crate::canvas::CanvasId>, width: u32, height: u32) -> Result<u32, String>;
    /// `view.load(files)`.
    fn load(&mut self, view: u32, files: ModelFiles) -> Ticket;
    /// The answer to load `ticket` once it has landed: what the model has, or why it failed.
    fn loaded(&mut self, ticket: Ticket) -> Option<Result<Live2DInfo, String>>;
    /// The model load `ticket` set up becomes the view's (the one before let go of).
    fn use_load(&mut self, view: u32, ticket: Ticket);
    /// `view.play(group, index)`.
    fn play(&mut self, view: u32, group: &str, index: Option<u32>) -> bool;
    /// `view.setExpression(name)`.
    fn expression(&mut self, view: u32, name: Option<&str>);
    /// `view.frame(dt, drive, place)`: the model moved on by `dt` seconds and drawn, rows top
    /// first, with the canvas it's for; `None` for a view that doesn't exist or has no canvas.
    fn frame(&mut self, view: u32, dt: f64, drive: &Live2DDrive<'_>) -> Option<(crate::canvas::CanvasId, Frame)>;
    /// `view.unload()`.
    fn unload(&mut self, view: u32);
    /// `view.dispose()`.
    fn dispose(&mut self, view: u32);
    /// A frame starts: the loads finished since the last land now.
    fn frame_start(&mut self);
}
