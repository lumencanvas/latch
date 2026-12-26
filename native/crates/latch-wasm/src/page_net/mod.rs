//! The page as the nodes' host: [`Net`] by calling the object the page gives
//! (`src/renderer/engine/hybrid/host/`), which calls the services the TypeScript nodes call. A
//! module here for each domain, with the TypeScript file of the same name on the other side; this
//! one hands each of `Net`'s calls to its domain. A call not here keeps `Net`'s default (a host
//! without that service), so a node leaves `nodes.rs`'s list of the page's own only with its calls
//! answered.
//!
//! A page object (a texture, a `<video>`, an audio node) is a handle to the nodes
//! ([`crate::bridge`]); a call that answers one in time gives its ticket, and the node asks for the
//! answer in the frames after.

mod ai;
mod audio;
mod capture;
mod cv;
mod fetch;
mod files;
mod gfx;
mod input;
mod js;
mod mediapipe;
mod outputs;
mod page;
mod pictures;
mod store;
mod video;

use crate::bridge::{self, to_js};
use ai::AiHost;
use audio::{AudioHost, PageAudio};
use capture::CaptureHost;
use cv::CvHost;
use fetch::FetchHost;
use files::FilesHost;
use gfx::{GfxHost, PageGfx};
use input::InputHost;
use latch_core::canvas::ImageData;
use latch_core::gfx::Gfx;
use latch_core::input::{KeyEvent, PointerState};
use latch_core::net::{
    AiModel, AudioCategory, Camera, CameraAsk, Connection, CvAnswer, CvStatus, DecodedAudio, DepthMap, DetectAsk,
    FaceResult, Fetched, Gamepad, GeoEvent, GestureResult, HandResult, Listener, Message, MotionEvent, MpDetection,
    Net, PickedFolder, PictureLoad, PoseResult, Request, SegmentAsk, Settled, SharedStore, SocketEvent, Ticket,
    VideoFile, VideoProps,
};
use latch_value::Value;
use mediapipe::MediaPipeHost;
use outputs::OutputsHost;
use page::PageItself;
use pictures::PicturesHost;
use store::{PageStore, StoreHost};
use video::VideoHost;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// `PageHost` (host/index.ts).
    pub type PageHost;

    #[wasm_bindgen(method, getter)]
    fn input(this: &PageHost) -> InputHost;
    #[wasm_bindgen(method, getter)]
    fn store(this: &PageHost) -> StoreHost;
    #[wasm_bindgen(method, getter)]
    fn gfx(this: &PageHost) -> GfxHost;
    #[wasm_bindgen(method, getter)]
    fn fetch(this: &PageHost) -> FetchHost;
    #[wasm_bindgen(method, getter)]
    fn files(this: &PageHost) -> FilesHost;
    #[wasm_bindgen(method, getter)]
    fn pictures(this: &PageHost) -> PicturesHost;
    #[wasm_bindgen(method, getter)]
    fn video(this: &PageHost) -> VideoHost;
    #[wasm_bindgen(method, getter)]
    fn cv(this: &PageHost) -> CvHost;
    #[wasm_bindgen(method, getter)]
    fn mediapipe(this: &PageHost) -> MediaPipeHost;
    #[wasm_bindgen(method, getter)]
    fn ai(this: &PageHost) -> AiHost;
    #[wasm_bindgen(method, getter)]
    fn audio(this: &PageHost) -> AudioHost;
    #[wasm_bindgen(method, getter)]
    fn capture(this: &PageHost) -> CaptureHost;
    #[wasm_bindgen(method, getter)]
    fn outputs(this: &PageHost) -> OutputsHost;
    #[wasm_bindgen(method, getter)]
    fn page(this: &PageHost) -> PageItself;
    #[wasm_bindgen(method, getter, js_name = kindOf)]
    fn kind_of(this: &PageHost) -> js_sys::Function;
}

/// The page, held as the engine's [`Net`].
pub struct PageNet {
    input: InputHost,
    store: PageStore,
    gfx: PageGfx,
    fetch: FetchHost,
    files: FilesHost,
    pictures: PicturesHost,
    video: VideoHost,
    cv: CvHost,
    mediapipe: MediaPipeHost,
    ai: AiHost,
    audio: PageAudio,
    capture: CaptureHost,
    outputs: OutputsHost,
    page: PageItself,
    /// A node asked the person for something this frame and has no answer yet ([`Net::waiting`]).
    waiting: bool,
}

// `Net` is `Send` for hosts with threads. A page's wasm has one: this build is without shared
// memory, so a worker can't have this one's objects.
#[cfg(all(target_arch = "wasm32", not(target_feature = "atomics")))]
unsafe impl Send for PageNet {}
#[cfg(not(target_arch = "wasm32"))]
unsafe impl Send for PageNet {}

impl PageNet {
    pub fn new(host: &PageHost) -> PageNet {
        bridge::set_kinds(host.kind_of());
        PageNet {
            input: host.input(),
            store: PageStore::new(host.store()),
            gfx: PageGfx::new(host.gfx()),
            fetch: host.fetch(),
            files: host.files(),
            pictures: host.pictures(),
            video: host.video(),
            cv: host.cv(),
            mediapipe: host.mediapipe(),
            ai: host.ai(),
            audio: PageAudio::new(host.audio()),
            capture: host.capture(),
            outputs: host.outputs(),
            page: host.page(),
            waiting: false,
        }
    }

    fn awaited<T>(&mut self, answer: Option<T>) -> Option<T> {
        self.waiting |= answer.is_none();
        answer
    }
}

/// An `ImageData` as a node holds one: its number is its handle's (`image-data#<n>`).
fn image_data(js: &JsValue) -> ImageData {
    let rgba = js_sys::Uint8ClampedArray::from(js::get(js, "data")).to_vec();
    let (width, height) = (js::num(js, "width") as u32, js::num(js, "height") as u32);
    ImageData { id: u64::from(bridge::number(js, "image-data")), width, height, rgba }
}

impl Net for PageNet {
    fn waiting(&mut self) -> bool {
        std::mem::take(&mut self.waiting)
    }
    fn fault(&mut self) -> Option<String> {
        self.audio.fault()
    }

    // Sound.
    fn audio_module(&mut self, processor: &str) -> Result<bool, String> {
        self.audio.module(processor)
    }
    fn audio_new(&mut self, kind: &str, arg: &Value) -> String {
        self.audio.create(kind, arg)
    }
    fn audio_connect(&mut self, from: &str, to: &str, output: u32, input: u32) {
        self.audio.connect(from, to, output, input);
    }
    fn audio_disconnect(&mut self, from: &str, to: Option<&str>) {
        self.audio.disconnect(from, to);
    }
    fn audio_set(&mut self, node: &str, what: &str, value: &Value) {
        self.audio.set(node, what, value);
    }
    fn audio_call(&mut self, node: &str, method: &str) {
        self.audio.call(node, method, &[]);
    }
    fn audio_call_with(&mut self, node: &str, method: &str, args: &[Value]) {
        self.audio.call(node, method, args);
    }
    fn audio_dispose(&mut self, node: &str) {
        self.audio.dispose(node);
    }
    fn kernel_post(&mut self, msg: &Value) {
        self.audio.kernel_post(msg);
    }
    fn audio_decode(&mut self, bytes: &[u8], rate: f64) -> Ticket {
        self.audio.decode(bytes, rate)
    }
    fn audio_decoded(&mut self, ticket: Ticket) -> Option<Result<DecodedAudio, String>> {
        self.audio.decoded(ticket)
    }
    fn audio_time(&mut self) -> f64 {
        self.audio.time()
    }
    fn audio_heard_time(&mut self) -> f64 {
        self.audio.heard_time()
    }
    fn voice_mouth(&mut self, audio: &str, frame: &Value) {
        self.audio.voice_mouth(audio, frame);
    }
    fn workstation_plays(&mut self, node: &str, config: &Value) {
        self.audio.workstation_plays(node, config);
    }
    fn audio_sample_rate(&mut self) -> f64 {
        self.audio.sample_rate()
    }
    fn audio_read(&mut self, node: &str, n: usize) -> Vec<f64> {
        self.audio.read(node, n)
    }
    fn audio_read_bytes(&mut self, node: &str, n: usize) -> Vec<f64> {
        self.audio.read_bytes(node, n)
    }
    fn audio_blocks(&mut self, node: &str) -> Vec<(Vec<f32>, Vec<f32>)> {
        self.audio.blocks(node)
    }
    fn audio_post(&mut self, node: &str, msg: &Value) {
        self.audio.post(node, msg);
    }
    fn audio_received(&mut self, node: &str) -> Vec<Value> {
        self.audio.received(node)
    }
    fn mic_live(&mut self) -> bool {
        self.audio.mic_live()
    }
    fn mic_request(&mut self) -> Ticket {
        self.audio.mic_request()
    }
    fn mic_opened(&mut self, ticket: Ticket) -> Option<Result<(), String>> {
        let answer = self.audio.mic_opened(ticket);
        self.awaited(answer)
    }
    fn mic_source(&mut self) -> Option<String> {
        self.audio.mic_source()
    }
    fn capture_new(&mut self) -> Result<(Ticket, f64), String> {
        self.capture.create()
    }
    fn capture_source(&mut self, capture: Ticket, stream: &str) {
        self.capture.source(capture, stream);
    }
    fn capture_chunks(&mut self, capture: Ticket) -> Vec<Vec<f32>> {
        self.capture.blocks(capture)
    }
    fn capture_close(&mut self, capture: Ticket) {
        self.capture.close(capture);
    }
    fn audio_has_stream(&mut self, node: &str) -> bool {
        self.capture.has_stream(node)
    }

    // Input.
    fn pointer(&mut self) -> PointerState {
        self.input.pointer(false)
    }
    fn page_pointer(&mut self) -> PointerState {
        self.input.pointer(true)
    }
    fn hold_page_pointer(&mut self, hold: bool) {
        self.input.hold_page_pointer(hold);
    }
    fn key_events(&mut self) -> Vec<KeyEvent> {
        self.input.key_events()
    }
    fn motion_events(&mut self) -> Vec<MotionEvent> {
        self.input.motion_events()
    }
    fn motion_permission(&mut self) -> String {
        self.input.motion_permission()
    }
    fn geo_watch(&mut self, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32> {
        self.input.geo_watch(precise, maximum_age, timeout)
    }
    fn geo_clear(&mut self, watch: u32) {
        self.input.geo_clear(watch);
    }
    fn geo_events(&mut self, watch: u32) -> Vec<GeoEvent> {
        self.input.geo_events(watch)
    }
    fn gamepads(&mut self) -> Vec<Option<Gamepad>> {
        self.input.gamepads()
    }

    // Store.
    fn store_shared(&mut self) -> Option<&mut dyn SharedStore> {
        Some(&mut self.store)
    }

    // Graphics.
    fn gfx(&mut self) -> Option<&mut dyn Gfx> {
        Some(&mut self.gfx)
    }

    // Fetches.
    fn fetch(&mut self, request: Request) -> Ticket {
        self.fetch.fetch(&request)
    }
    fn folder_picked(&mut self, node: &str) -> Option<PickedFolder> {
        self.files.folder_picked(node)
    }
    fn folder_file(&mut self, source: &str, path: &str) -> Option<Ticket> {
        self.fetch.folder_file(source, path)
    }
    fn fetched(&mut self, ticket: Ticket) -> Option<Fetched> {
        self.fetch.fetched(ticket)
    }
    fn cancel(&mut self, ticket: Ticket) {
        self.fetch.cancel(ticket);
    }

    // Files.
    fn asset_ask(&mut self, id: &str) -> Ticket {
        self.files.asset_ask(id)
    }
    fn asset_answer(&mut self, ticket: Ticket) -> Option<Option<String>> {
        self.files.asset_answer(ticket)
    }
    fn asset_add(&mut self, name: &str, mime: &str, bytes: &[u8]) -> Ticket {
        self.files.asset_add(name, mime, bytes)
    }
    fn asset_added(&mut self, ticket: Ticket) -> Option<Result<String, String>> {
        let answer = self.files.asset_added(ticket);
        self.awaited(answer)
    }
    fn save_file(&mut self, name: &str, bytes: &[u8]) {
        self.files.save(name, bytes);
    }
    fn object_url(&mut self, blob: &Value) -> String {
        self.files.object_url(&to_js(blob))
    }
    fn object_url_revoke(&mut self, url: &str) {
        self.files.object_url_revoke(url);
    }

    // Pictures.
    fn image_load(&mut self, url: &str, cross_origin: Option<&str>) -> Ticket {
        self.pictures.load(url, cross_origin)
    }
    fn image_loaded(&mut self, ticket: Ticket) -> Option<PictureLoad> {
        self.pictures.loaded(ticket)
    }
    fn image_cancel(&mut self, ticket: Ticket) {
        self.pictures.cancel(ticket);
    }

    // Cameras and video files.
    fn camera_open(&mut self, ask: &CameraAsk) -> Ticket {
        self.video.camera_open(ask)
    }
    fn camera_opened(&mut self, ticket: Ticket) -> Option<Result<Camera, (String, String)>> {
        let answer = self.video.camera_opened(ticket);
        self.awaited(answer)
    }
    fn camera_forget(&mut self, ticket: Ticket) {
        self.video.camera_forget(ticket);
    }
    fn camera_close(&mut self, camera: u32) {
        self.video.close(camera);
    }
    fn video_open(&mut self, url: &str, props: &VideoProps) -> Option<u32> {
        Some(self.video.file_open(url, props))
    }
    fn video_close(&mut self, video: u32) {
        self.video.file_close(video);
    }
    fn video_state(&mut self, video: u32) -> VideoFile {
        self.video.file_state(video)
    }
    fn video_play(&mut self, video: u32) {
        self.video.file_play(video);
    }
    fn video_pause(&mut self, video: u32) {
        self.video.file_pause(video);
    }
    fn video_set(&mut self, video: u32, what: &str, value: &Value) {
        self.video.file_set(video, what, value);
    }
    fn video_time(&mut self, video: &Value) -> Option<f64> {
        video::time(video)
    }
    fn video_size(&mut self, video: &Value) -> Option<(f64, f64)> {
        video::size(video)
    }

    // OpenCV. An answer is there as soon as the page has it: nothing to land at a frame's start.
    fn cv_status(&mut self) -> CvStatus {
        self.cv.status()
    }
    fn cv_load(&mut self) {
        self.cv.load();
    }
    fn cv_process(&mut self, node: &str, op: &str, params: &Value, source: &Value, _w: u32, _h: u32) -> Ticket {
        self.cv.process(node, op, params, source)
    }
    fn cv_answer(&mut self, ticket: Ticket) -> Option<Result<CvAnswer, String>> {
        self.cv.answer(ticket)
    }
    fn cv_dispose(&mut self, node: &str) {
        self.cv.dispose(node);
    }
    fn cv_dispose_all(&mut self) {
        self.cv.dispose_all();
    }

    // MediaPipe.
    fn mp_loading(&mut self, task: &str) -> bool {
        self.mediapipe.loading(task)
    }
    fn mp_ready(&mut self, task: &str, at_ms: f64, people: u32) -> Result<bool, String> {
        let ready = self.mediapipe.ready(task, at_ms, people);
        self.waiting |= ready == Ok(false);
        ready
    }
    fn mp_detect_pose(&mut self, video: &Value, at_ms: f64, people: u32) -> Result<Option<PoseResult>, String> {
        Ok(self.mediapipe.pose(video, at_ms, people))
    }
    fn mp_detect_face(&mut self, video: &Value, at_ms: f64) -> Result<Option<FaceResult>, String> {
        Ok(self.mediapipe.face(video, at_ms))
    }
    fn mp_detect_hands(&mut self, video: &Value, at_ms: f64) -> Result<Option<HandResult>, String> {
        Ok(self.mediapipe.hands(video, at_ms))
    }
    fn mp_recognize_gestures(&mut self, video: &Value, at_ms: f64) -> Result<Option<GestureResult>, String> {
        Ok(self.mediapipe.gestures(video, at_ms))
    }
    fn mp_detect_objects(&mut self, video: &Value, at_ms: f64) -> Result<Option<Vec<MpDetection>>, String> {
        Ok(self.mediapipe.objects(video, at_ms))
    }
    fn mp_segment(&mut self, video: &Value, at_ms: f64) -> Result<Option<Value>, String> {
        Ok(self.mediapipe.segments(video, at_ms))
    }
    fn mp_classify_audio(&mut self, samples: &[f32], rate: f64) -> Ticket {
        self.mediapipe.classify(samples, rate)
    }
    fn mp_audio_answer(&mut self, ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
        self.mediapipe.classified(ticket)
    }

    // The AI service.
    fn ai_model(&mut self, task: &str, model: &str) -> AiModel {
        self.ai.model(task, model)
    }
    fn ai_model_need(&mut self, node: &str, need: Option<(&str, &str)>) {
        self.ai.model_need(node, need);
    }
    fn ai_model_progress(&mut self, task: &str, model: &str) -> f64 {
        self.ai.model_progress(task, model)
    }
    fn ai_estimate_depth(&mut self, image: &Value, _w: u32, _h: u32, model: &str) -> Ticket {
        self.ai.depth(image, model)
    }
    fn ai_depth_answer(&mut self, ticket: Ticket) -> Option<Result<DepthMap, String>> {
        self.ai.depth_answer(ticket)
    }
    fn ai_detect(&mut self, ask: &DetectAsk<'_>) -> Ticket {
        self.ai.detect(ask)
    }
    fn ai_detect_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.ai.answer(ticket)
    }
    fn ai_detect_progress(&mut self) -> Vec<(Ticket, f64)> {
        self.ai.detecting()
    }
    fn ai_infer(&mut self, _task: &str, model: &str, method: &str, args: &[Value]) -> Ticket {
        self.ai.infer(method, args, model)
    }
    fn ai_segment(&mut self, ask: &SegmentAsk<'_>) -> Ticket {
        self.ai.segment(ask)
    }
    fn ai_transcribe(&mut self, model: &str, audio: &[f32]) -> Ticket {
        self.ai.transcribe(model, audio)
    }
    fn ai_audio_to_midi(&mut self, mono: &[f32], options: &Value) -> Ticket {
        self.ai.audio_to_midi(mono, options)
    }
    fn ai_separate_stems(&mut self, left: &[f32], right: &[f32], quality: &str) -> Ticket {
        self.ai.separate_stems(left, right, quality)
    }
    fn ai_infer_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.ai.answer(ticket)
    }
    fn ai_perf_between_frames(&mut self) -> Option<f64> {
        self.ai.taken_landed()
    }
    fn ai_infer_progress(&mut self, ticket: Ticket) -> Option<f64> {
        self.ai.report(ticket)
    }
    fn ai_infer_cancel(&mut self, ticket: Ticket) {
        self.ai.cancel(ticket);
    }
    fn ai_vad_probs(&mut self, key: &str, frames: &[f32]) -> Ticket {
        self.ai.vad(key, frames)
    }
    fn ai_vad_release(&mut self, key: &str) {
        self.ai.vad_release(key);
    }

    // Outputs.
    fn output_surface(&mut self, id: &str, texture: Option<&Value>) {
        self.outputs.show(id, &texture.map_or(JsValue::NULL, to_js));
    }
    fn free_output_surface(&mut self, id: &str) {
        self.outputs.free(id);
    }
    fn output_window_open(&mut self, id: &str) -> bool {
        self.outputs.window_open(id)
    }
    fn screen_awake(&mut self, hold: bool) {
        self.outputs.screen_awake(hold);
    }

    // The page itself.
    fn page_url(&mut self) -> String {
        self.page.url()
    }
    fn local_get(&self, key: &str) -> Option<String> {
        self.page.local_get(key)
    }
    fn local_set(&mut self, key: &str, value: &str) {
        self.page.local_set(key, value);
    }
    fn console_log(&mut self, line: &str, value: &Value) {
        self.page.print(line, &to_js(value));
    }

    // The clock between frames, as the page's own code reads it there (the defaults are the
    // system's, which wasm has none of).
    fn ffmpeg_date_between_frames(&mut self) -> f64 {
        js_sys::Date::now()
    }
    fn record_date_between_frames(&mut self) -> f64 {
        js_sys::Date::now()
    }
    fn ai_date_between_frames(&mut self) -> f64 {
        self.ai.taken_on().unwrap_or_else(js_sys::Date::now)
    }

    // Connections and sockets: no node of the browser's asks for one yet.
    fn connection(&mut self, _id: &str) -> Option<&mut dyn Connection> {
        None
    }
    fn listener_connection(&mut self, _listener: Listener) -> Option<&mut dyn Connection> {
        None
    }
    fn take(&mut self, _listener: Listener) -> Vec<Message> {
        Vec::new()
    }
    fn unlisten(&mut self, _listener: Listener) {}
    fn settled(&mut self, _ticket: Ticket) -> Option<Settled> {
        None
    }
    fn answered(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        None
    }
    fn socket_open(&mut self, _url: &str, _protocol: Option<&str>) -> Ticket {
        0
    }
    fn socket_events(&mut self, _socket: Ticket) -> Vec<SocketEvent> {
        Vec::new()
    }
    fn socket_send(&mut self, _socket: Ticket, _bytes: &[u8]) {}
    fn socket_close(&mut self, _socket: Ticket) {}
}
