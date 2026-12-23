//! The services a host gives the nodes beyond its connections and devices: one trait per browser
//! service (docs/agents/plans/HOSTS_2026-12-23.md §2.1).
//!
//! The nodes keep calling [`Net`](crate::net::Net), whose methods mirror the browser services
//! they called, so the replay's fake and the vectors don't change. A host that has a service
//! hands it out through the `Net` accessor for it (`Net::mediapipe_host`), and `Net`'s own methods
//! for that service forward to it. Each service is written in a crate of its own
//! (`latch-host-*`), which depends on this crate and `latch-value` only: pictures reach it as
//! [`Frame`]s, never as the host's handles.

use crate::net::{AudioCategory, FaceResult, GestureResult, HandResult, MpDetection, PoseResult, Ticket};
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
