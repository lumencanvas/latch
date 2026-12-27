//! MediaPipe for a native host (docs/agents/plans/HOSTS_2026-12-23.md §3.2): the browser's
//! MediaPipe service (services/ai/MediaPipeService.ts) on the Tasks C API at the browser's
//! release, built by `.github/workflows/libmediapipe.yml` and fetched by
//! `native/fetch-runtime.sh`.
//!
//! Each task loads the first time it's asked, with the model file the browser loads (fetched
//! once and kept, `latch-cache`) and the browser's options, and looks in `VIDEO` mode at the
//! frame's time, kept rising as the service keeps it (`checkTimestampReset`). The libraries are
//! opened at run time: without them a task's load fails with how to get them, and nothing else
//! changes. The audio classifier runs on a thread of its own, its answers landing as a frame
//! starts, as the browser's resolve between frames.

mod ffi;

use ffi::*;
use latch_core::host::{Frame, MediaPipeHost};
use latch_core::net::{
    AudioCategory, FaceResult, GestureResult, HandResult, MpCategory, MpDetection, MpLandmark, MpTimestamps,
    PoseResult, Ticket,
};
use libloading::Library;
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char, c_void};
use std::sync::mpsc::{Receiver, Sender, channel};

const MODEL_BASE: &str = "https://storage.googleapis.com/mediapipe-models";

/// Each task's model, as the service loads it.
fn model_url(task: &str) -> &'static str {
    match task {
        "hand" => "hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task",
        "face" => "face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
        "pose" => "pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
        "object" => "object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite",
        "gesture" => "gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task",
        _ => "audio_classifier/yamnet/float32/latest/yamnet.tflite",
    }
}

fn fetch_model(task: &str) -> Result<CString, String> {
    let url = format!("{MODEL_BASE}/{}", model_url(task));
    let path = latch_cache::fetch(&url, &mut |_, _| {})?;
    CString::new(path.to_string_lossy().into_owned()).map_err(|e| e.to_string())
}

/// One of the two libraries, opened from the runtime folder.
fn open_library(name: &str) -> Result<Library, String> {
    let file = if cfg!(target_os = "macos") {
        format!("lib{name}.dylib")
    } else if cfg!(windows) {
        format!("{name}.dll")
    } else {
        format!("lib{name}.so")
    };
    let nested = format!("libmediapipe/{}/{file}", latch_cache::platform());
    let path = latch_cache::runtime_file(&[&nested, &file]).ok_or_else(|| {
        format!("MediaPipe isn't installed ({file} wasn't found): run native/fetch-runtime.sh, or set LATCH_RUNTIME")
    })?;
    // SAFETY: the library is MediaPipe's, at the release the bindings in `ffi` are written for;
    // loading it runs only its static initialisers.
    unsafe { Library::new(&path) }.map_err(|e| format!("MediaPipe couldn't be loaded from {}: {e}", path.display()))
}

/// A symbol of `lib`, as a function of type `F`.
fn symbol<F: Copy>(lib: &Library, name: &str) -> Result<F, String> {
    // SAFETY: `F` is the symbol's type as the C API's header declares it (`ffi`).
    unsafe { lib.get::<F>(name.as_bytes()) }.map(|s| *s).map_err(|e| format!("MediaPipe has no {name}: {e}"))
}

/// The message a call left in `err` (freed), or the status's number.
fn error(lib: &Library, status: MpStatus, err: *mut c_char) -> String {
    if err.is_null() {
        return format!("MediaPipe failed ({status})");
    }
    // SAFETY: the C API leaves a NUL-terminated message it allocated, for `MpErrorFree`.
    let text = unsafe { CStr::from_ptr(err) }.to_string_lossy().into_owned();
    if let Ok(free) = symbol::<ErrorFree>(lib, "MpErrorFree") {
        // SAFETY: as above.
        unsafe { free(err) };
    }
    text
}

fn text(p: *const c_char) -> String {
    if p.is_null() {
        return String::new();
    }
    // SAFETY: the C API's strings are NUL-terminated and live as long as their result.
    unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()
}

/// `p[0..n]`, or nothing for a null pointer.
fn items<'a, T>(p: *const T, n: u32) -> &'a [T] {
    if p.is_null() || n == 0 {
        return &[];
    }
    // SAFETY: the C API gives each list as a pointer and its length, valid until the result closes.
    unsafe { std::slice::from_raw_parts(p, n as usize) }
}

fn landmarks(list: &MpLandmarks) -> Vec<MpLandmark> {
    items(list.landmarks, list.landmarks_count)
        .iter()
        .map(|l| MpLandmark {
            x: f64::from(l.x),
            y: f64::from(l.y),
            z: f64::from(l.z),
            visibility: if l.has_visibility { f64::from(l.visibility) } else { 0.0 },
            presence: l.has_presence.then(|| f64::from(l.presence)),
        })
        .collect()
}

fn all_landmarks(p: *const MpLandmarks, n: u32) -> Vec<Vec<MpLandmark>> {
    items(p, n).iter().map(landmarks).collect()
}

fn category(c: &MpCategory_) -> MpCategory {
    MpCategory {
        index: f64::from(c.index),
        score: f64::from(c.score),
        name: text(c.category_name),
        display_name: text(c.display_name),
    }
}

use ffi::MpCategory as MpCategory_;

fn categories(list: &MpCategories) -> Vec<MpCategory> {
    items(list.categories, list.categories_count).iter().map(category).collect()
}

/// A task made, closed when dropped.
struct Task {
    ptr: TaskPtr,
    close: Close,
}

impl Drop for Task {
    fn drop(&mut self) {
        // SAFETY: `ptr` came from the task's `Create` and is closed once, here.
        unsafe { (self.close)(self.ptr, std::ptr::null_mut()) };
    }
}

/// The vision library and the tasks made from it.
struct Vision {
    lib: Library,
    tasks: HashMap<&'static str, Task>,
    /// The pose landmarker's `numPoses`, as it was made.
    num_poses: u32,
}

// SAFETY: the tasks are only used through `&mut MediaPipe`, one call at a time.
unsafe impl Send for Vision {}

/// What the audio thread is asked.
struct Classify {
    ticket: Ticket,
    samples: Vec<f32>,
    rate: f64,
}

type AudioAnswer = Result<Option<Vec<AudioCategory>>, String>;

/// The audio thread: where it's asked, where it answers, and its end.
struct AudioThread {
    asks: Option<Sender<Classify>>,
    answers: Receiver<(Ticket, AudioAnswer)>,
    ended: Receiver<()>,
}

/// How long a stop waits for the classification under way. Longer than any takes; a thread still
/// fetching its model isn't in the library yet, and needn't be waited for.
const AUDIO_STOP: std::time::Duration = std::time::Duration::from_secs(2);

impl Drop for AudioThread {
    /// The thread let finish and close its classifier: one still in the library as the process
    /// ends aborts it (the library's statics are gone by then).
    fn drop(&mut self) {
        self.asks = None;
        let _ = self.ended.recv_timeout(AUDIO_STOP);
    }
}

/// The browser's MediaPipe service, natively.
pub struct MediaPipe {
    vision: Option<Result<Vision, String>>,
    timestamps: MpTimestamps,
    /// The audio thread, made on the first classification.
    audio: Option<AudioThread>,
    /// The classifier is loading (`isLoading('audio')`): from the first ask until the thread says.
    audio_loading: bool,
    audio_loaded: Receiver<()>,
    audio_loaded_tx: Sender<()>,
    tickets: Ticket,
    /// Answers landed, until asked for.
    answers: HashMap<Ticket, AudioAnswer>,
    /// Answers in from the thread since the last frame started.
    arriving: Vec<(Ticket, AudioAnswer)>,
}

impl Default for MediaPipe {
    fn default() -> Self {
        let (audio_loaded_tx, audio_loaded) = channel();
        MediaPipe {
            vision: None,
            timestamps: MpTimestamps::default(),
            audio: None,
            audio_loading: false,
            audio_loaded,
            audio_loaded_tx,
            tickets: 0,
            answers: HashMap::new(),
            arriving: Vec::new(),
        }
    }
}

impl MediaPipe {
    pub fn new() -> Self {
        Self::default()
    }

    fn vision(&mut self) -> Result<&mut Vision, String> {
        let v = self.vision.get_or_insert_with(|| {
            open_library("mediapipe_tasks_vision").map(|lib| Vision { lib, tasks: HashMap::new(), num_poses: 1 })
        });
        v.as_mut().map_err(|e| e.clone())
    }

    /// The time to hand `task`, the task closed first if the time went back (playback restarted).
    fn time(&mut self, task: &'static str, timestamp_ms: f64) -> i64 {
        let (safe, reset) = self.timestamps.check(task, timestamp_ms);
        if reset && let Some(Ok(v)) = self.vision.as_mut() {
            v.tasks.remove(task);
        }
        safe as i64
    }

    /// `task` looked at `frame` at `ts`: its result read by `read`, then closed.
    fn look<R, T>(
        &mut self,
        task: &'static str,
        frame: &Frame,
        ts: i64,
        names: (&str, &str),
        read: impl FnOnce(&R) -> T,
    ) -> Result<T, String> {
        let v = self.vision()?;
        let lib = &v.lib;
        let ptr = v.tasks.get(task).map(|t| t.ptr).ok_or_else(|| format!("MediaPipe's {task} task isn't made"))?;
        let for_video: ForVideo<R> = symbol(lib, names.0)?;
        let close_result: CloseResult<R> = symbol(lib, names.1)?;
        let create_image: ImageCreate = symbol(lib, "MpImageCreateFromUint8Data")?;
        let free_image: ImageFree = symbol(lib, "MpImageFree")?;
        let mut image: MpImagePtr = std::ptr::null_mut();
        let mut err: *mut c_char = std::ptr::null_mut();
        // SAFETY: the pixels are `width × height` RGBA (`Frame::new` holds it); the image copies them.
        let status = unsafe {
            create_image(
                MP_IMAGE_SRGBA,
                frame.width as i32,
                frame.height as i32,
                frame.rgba.as_ptr(),
                frame.rgba.len() as i32,
                &mut image,
                &mut err,
            )
        };
        if status != MP_OK {
            return Err(error(lib, status, err));
        }
        let options = [0u8; 32];
        // SAFETY: an all-zero `MpResult` is the empty result the call fills; the options are the
        // C API's `MpImageProcessingOptions` with no region and no rotation (all zero).
        let mut result: R = unsafe { std::mem::zeroed() };
        let status = unsafe { for_video(ptr, image, options.as_ptr().cast::<c_void>(), ts, &mut result, &mut err) };
        // SAFETY: made above, freed once.
        unsafe { free_image(image) };
        if status != MP_OK {
            return Err(error(lib, status, err));
        }
        let read = read(&result);
        // SAFETY: the result the call filled, closed once.
        unsafe { close_result(&mut result) };
        Ok(read)
    }

    /// Task `task` made, if it isn't yet: `make` builds its options for the model's path.
    fn ensure<O>(
        &mut self,
        task: &'static str,
        prefix: &str,
        make: impl FnOnce(MpBaseOptions) -> O,
    ) -> Result<(), String> {
        if self.vision()?.tasks.contains_key(task) {
            return Ok(());
        }
        let model = fetch_model(task)?;
        let v = self.vision()?;
        let create: Create<O> = symbol(&v.lib, &format!("{prefix}Create"))?;
        let close: Close = symbol(&v.lib, &format!("{prefix}Close"))?;
        let mut options = make(MpBaseOptions::model(model.as_ptr()));
        let mut ptr: TaskPtr = std::ptr::null_mut();
        let mut err: *mut c_char = std::ptr::null_mut();
        // SAFETY: the options are the task's, as its header lays them out; the model path lives
        // until the call returns (the task reads the file while it's made).
        let status = unsafe { create(&mut options, &mut ptr, &mut err) };
        if status != MP_OK || ptr.is_null() {
            return Err(error(&v.lib, status, err));
        }
        v.tasks.insert(task, Task { ptr, close });
        Ok(())
    }
}

/// The audio thread: the library and the classifier made on its first ask, then each ask
/// classified in turn.
fn audio_thread(asks: Receiver<Classify>, answers: Sender<(Ticket, AudioAnswer)>, loaded: Sender<()>) {
    let made = (|| -> Result<(Library, TaskPtr), String> {
        let lib = open_library("mediapipe_tasks_audio")?;
        let model = fetch_model("audio")?;
        let create: Create<MpAudioClassifierOptions> = symbol(&lib, "MpAudioClassifierCreate")?;
        // Every class's score (YAMNet has 521): each node keeps its own top few.
        let mut options = MpAudioClassifierOptions {
            base_options: MpBaseOptions::model(model.as_ptr()),
            classifier_options: MpClassifierOptions::new(-1, 0.0),
            running_mode: MP_AUDIO_CLIPS,
            result_callback: std::ptr::null(),
            result_callback_user_data: std::ptr::null_mut(),
        };
        let mut ptr: TaskPtr = std::ptr::null_mut();
        let mut err: *mut c_char = std::ptr::null_mut();
        // SAFETY: as `MediaPipe::ensure`.
        let status = unsafe { create(&mut options, &mut ptr, &mut err) };
        if status != MP_OK || ptr.is_null() {
            return Err(error(&lib, status, err));
        }
        Ok((lib, ptr))
    })();
    let _ = loaded.send(());
    for ask in asks {
        let answer = match &made {
            Err(e) => Err(e.clone()),
            Ok((lib, ptr)) => classify(lib, *ptr, ask.samples, ask.rate),
        };
        if answers.send((ask.ticket, answer)).is_err() {
            break;
        }
    }
    if let Ok((lib, ptr)) = made
        && let Ok(close) = symbol::<Close>(&lib, "MpAudioClassifierClose")
    {
        // SAFETY: made above, closed once.
        unsafe { close(ptr, std::ptr::null_mut()) };
    }
}

/// `classify(samples, rate)` and `pickAudioChunk`: the first chunk whose first head scored any class.
fn classify(lib: &Library, ptr: TaskPtr, mut samples: Vec<f32>, rate: f64) -> AudioAnswer {
    if samples.is_empty() {
        return Ok(None);
    }
    let run: Classify_ = symbol(lib, "MpAudioClassifierClassify")?;
    let close: CloseResult<MpAudioClassifierResult> = symbol(lib, "MpAudioClassifierCloseResult")?;
    let data = MpAudioData {
        num_channels: 1,
        sample_rate: rate,
        audio_data: samples.as_mut_ptr(),
        audio_data_size: samples.len(),
    };
    // SAFETY: an all-zero result is the empty one the call fills.
    let mut result: MpAudioClassifierResult = unsafe { std::mem::zeroed() };
    let mut err: *mut c_char = std::ptr::null_mut();
    // SAFETY: `data` points at `samples`, which outlive the call.
    let status = unsafe { run(ptr, &data, &mut result, &mut err) };
    if status != MP_OK {
        return Err(error(lib, status, err));
    }
    let picked = items(result.results, result.results_count.max(0) as u32).iter().find_map(|r| {
        let head = items(r.classifications, r.classifications_count).first()?;
        let cats = items(head.categories, head.categories_count);
        (!cats.is_empty()).then(|| {
            cats.iter().map(|c| AudioCategory { name: text(c.category_name), score: f64::from(c.score) }).collect()
        })
    });
    // SAFETY: the result the call filled, closed once.
    unsafe { close(&mut result) };
    Ok(picked)
}

use ffi::Classify as Classify_;

fn rect_box(r: &MpRect) -> [f64; 5] {
    let (l, t) = (f64::from(r.left), f64::from(r.top));
    [l, t, f64::from(r.right) - l, f64::from(r.bottom) - t, 0.0]
}

impl MediaPipeHost for MediaPipe {
    fn loading(&mut self, kind: &str) -> bool {
        kind == "audio" && self.audio_loading
    }

    fn classify_audio(&mut self, samples: &[f32], rate: f64) -> Ticket {
        if self.audio.is_none() {
            let (ask_tx, ask_rx) = channel();
            let (ans_tx, ans_rx) = channel();
            let (end_tx, ended) = channel();
            let loaded = self.audio_loaded_tx.clone();
            let run = move || {
                audio_thread(ask_rx, ans_tx, loaded);
                let _ = end_tx.send(());
            };
            if std::thread::Builder::new().name("latch-mediapipe-audio".into()).spawn(run).is_err() {
                return 0;
            }
            self.audio = Some(AudioThread { asks: Some(ask_tx), answers: ans_rx, ended });
            self.audio_loading = true;
        }
        self.tickets += 1;
        let ticket = self.tickets;
        if let Some(ask) = self.audio.as_ref().and_then(|a| a.asks.as_ref()) {
            let _ = ask.send(Classify { ticket, samples: samples.to_vec(), rate });
        }
        ticket
    }

    fn audio_answer(&mut self, ticket: Ticket) -> Option<AudioAnswer> {
        self.answers.remove(&ticket)
    }

    fn frame_start(&mut self) {
        if self.audio_loaded.try_recv().is_ok() {
            self.audio_loading = false;
        }
        if let Some(audio) = &self.audio {
            self.arriving.extend(audio.answers.try_iter());
        }
        self.answers.extend(self.arriving.drain(..));
    }

    fn detect_pose(&mut self, frame: &Frame, timestamp_ms: f64, max_people: u32) -> Result<Option<PoseResult>, String> {
        let ts = self.time("pose", timestamp_ms);
        // `setOptions({ numPoses })` on a change: made again with the new count.
        if let Some(Ok(v)) = self.vision.as_mut()
            && v.num_poses != max_people
        {
            v.tasks.remove("pose");
        }
        self.vision()?.num_poses = max_people;
        self.ensure("pose", "MpPoseLandmarker", |base_options| MpPoseLandmarkerOptions {
            base_options,
            running_mode: MP_RUNNING_MODE_VIDEO,
            num_poses: max_people as i32,
            min_pose_detection_confidence: 0.5,
            min_pose_presence_confidence: 0.5,
            min_tracking_confidence: 0.5,
            output_segmentation_masks: false,
            result_callback: std::ptr::null(),
            result_callback_user_data: std::ptr::null_mut(),
        })?;
        self.look(
            "pose",
            frame,
            ts,
            ("MpPoseLandmarkerDetectForVideo", "MpPoseLandmarkerCloseResult"),
            |r: &MpPoseLandmarkerResult| PoseResult {
                landmarks: all_landmarks(r.pose_landmarks, r.pose_landmarks_count),
                world_landmarks: all_landmarks(r.pose_world_landmarks, r.pose_world_landmarks_count),
            },
        )
        .map(Some)
    }

    fn detect_face(&mut self, frame: &Frame, timestamp_ms: f64) -> Result<Option<FaceResult>, String> {
        let ts = self.time("face", timestamp_ms);
        self.ensure("face", "MpFaceLandmarker", |base_options| MpFaceLandmarkerOptions {
            base_options,
            running_mode: MP_RUNNING_MODE_VIDEO,
            num_faces: 1,
            min_face_detection_confidence: 0.5,
            min_face_presence_confidence: 0.5,
            min_tracking_confidence: 0.5,
            output_face_blendshapes: true,
            output_facial_transformation_matrixes: true,
            result_callback: std::ptr::null(),
            result_callback_user_data: std::ptr::null_mut(),
        })?;
        self.look(
            "face",
            frame,
            ts,
            ("MpFaceLandmarkerDetectForVideo", "MpFaceLandmarkerCloseResult"),
            |r: &MpFaceLandmarkerResult| FaceResult {
                landmarks: all_landmarks(r.face_landmarks, r.face_landmarks_count),
                blendshapes: items(r.face_blendshapes, r.face_blendshapes_count).iter().map(categories).collect(),
                matrices: items(r.facial_transformation_matrixes, r.facial_transformation_matrixes_count)
                    .iter()
                    .map(|m| items(m.data, m.rows * m.cols).iter().map(|&x| f64::from(x)).collect())
                    .collect(),
            },
        )
        .map(Some)
    }

    fn detect_hands(&mut self, frame: &Frame, timestamp_ms: f64) -> Result<Option<HandResult>, String> {
        let ts = self.time("hand", timestamp_ms);
        self.ensure("hand", "MpHandLandmarker", |base_options| MpHandLandmarkerOptions {
            base_options,
            running_mode: MP_RUNNING_MODE_VIDEO,
            num_hands: 2,
            min_hand_detection_confidence: 0.5,
            min_hand_presence_confidence: 0.5,
            min_tracking_confidence: 0.5,
            result_callback: std::ptr::null(),
            result_callback_user_data: std::ptr::null_mut(),
        })?;
        self.look(
            "hand",
            frame,
            ts,
            ("MpHandLandmarkerDetectForVideo", "MpHandLandmarkerCloseResult"),
            |r: &MpHandLandmarkerResult| HandResult {
                landmarks: all_landmarks(r.hand_landmarks, r.hand_landmarks_count),
                world_landmarks: all_landmarks(r.hand_world_landmarks, r.hand_world_landmarks_count),
                handedness: items(r.handedness, r.handedness_count).iter().flat_map(categories).collect(),
            },
        )
        .map(Some)
    }

    fn recognize_gestures(&mut self, frame: &Frame, timestamp_ms: f64) -> Result<Option<GestureResult>, String> {
        let ts = self.time("gesture", timestamp_ms);
        self.ensure("gesture", "MpGestureRecognizer", |base_options| MpGestureRecognizerOptions {
            base_options,
            running_mode: MP_RUNNING_MODE_VIDEO,
            num_hands: 2,
            min_hand_detection_confidence: 0.5,
            min_hand_presence_confidence: 0.5,
            min_tracking_confidence: 0.5,
            canned_gestures_classifier_options: MpClassifierOptions::new(-1, 0.0),
            custom_gestures_classifier_options: MpClassifierOptions::new(-1, 0.0),
            result_callback: std::ptr::null(),
            result_callback_user_data: std::ptr::null_mut(),
        })?;
        self.look(
            "gesture",
            frame,
            ts,
            ("MpGestureRecognizerRecognizeForVideo", "MpGestureRecognizerCloseResult"),
            |r: &MpGestureRecognizerResult| GestureResult {
                gestures: items(r.gestures, r.gestures_count)
                    .iter()
                    .map(|g| categories(g).into_iter().map(|c| (c.name, c.score)).collect())
                    .collect(),
                handedness: items(r.handedness, r.handedness_count).iter().flat_map(categories).collect(),
                landmarks: all_landmarks(r.hand_landmarks, r.hand_landmarks_count),
                world_landmarks: all_landmarks(r.hand_world_landmarks, r.hand_world_landmarks_count),
            },
        )
        .map(Some)
    }

    fn detect_objects(&mut self, frame: &Frame, timestamp_ms: f64) -> Result<Option<Vec<MpDetection>>, String> {
        let ts = self.time("object", timestamp_ms);
        self.ensure("object", "MpObjectDetector", |base_options| MpObjectDetectorOptions {
            base_options,
            running_mode: MP_RUNNING_MODE_VIDEO,
            display_names_locale: std::ptr::null(),
            max_results: 10,
            score_threshold: 0.5,
            category_allowlist: std::ptr::null(),
            category_allowlist_count: 0,
            category_denylist: std::ptr::null(),
            category_denylist_count: 0,
            result_callback: std::ptr::null(),
            result_callback_user_data: std::ptr::null_mut(),
        })?;
        self.look(
            "object",
            frame,
            ts,
            ("MpObjectDetectorDetectForVideo", "MpObjectDetectorCloseResult"),
            |r: &MpDetectionResult| {
                items(r.detections, r.detections_count)
                    .iter()
                    .map(|d| MpDetection {
                        bounding_box: rect_box(&d.bounding_box),
                        categories: items(d.categories, d.categories_count).iter().map(category).collect(),
                    })
                    .collect()
            },
        )
        .map(Some)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_options_are_laid_out_as_the_header_declares_them() {
        // Sizes on a 64-bit target, as clang lays out mediapipe/tasks/c (v1.3.0) on macOS arm64.
        use std::mem::size_of;
        let sizes = [
            size_of::<MpBaseOptions>(),
            size_of::<MpClassifierOptions>(),
            size_of::<ffi::MpLandmark>(),
            size_of::<MpAudioData>(),
            size_of::<MpFaceLandmarkerOptions>(),
            size_of::<MpPoseLandmarkerOptions>(),
            size_of::<MpHandLandmarkerOptions>(),
            size_of::<MpGestureRecognizerOptions>(),
            size_of::<MpObjectDetectorOptions>(),
            size_of::<MpAudioClassifierOptions>(),
            size_of::<MpFaceLandmarkerResult>(),
            size_of::<MpPoseLandmarkerResult>(),
            size_of::<MpHandLandmarkerResult>(),
            size_of::<MpGestureRecognizerResult>(),
            size_of::<ffi::MpDetection>(),
            size_of::<MpDetectionResult>(),
            size_of::<MpClassificationResult>(),
            size_of::<MpAudioClassifierResult>(),
        ];
        let want = [144, 48, 40, 32, 184, 184, 184, 280, 216, 216, 48, 48, 48, 64, 48, 16, 32, 16];
        let wrong: Vec<_> = sizes.iter().zip(want).enumerate().filter(|(_, (a, b))| **a != *b).collect();
        assert!(wrong.is_empty(), "(index, (rust, clang)): {wrong:?}");
    }

    #[test]
    fn a_box_is_its_corner_and_its_size() {
        assert_eq!(rect_box(&MpRect { left: 10, top: 20, bottom: 70, right: 40 }), [10.0, 20.0, 30.0, 50.0, 0.0]);
    }
}
