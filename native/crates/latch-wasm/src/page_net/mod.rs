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

mod agents;
mod ai;
mod audio;
mod bluetooth;
mod capture;
mod chat;
mod codecs;
mod connections;
mod cv;
mod deck;
mod emulators;
mod fetch;
mod ffmpeg;
mod file_access;
mod files;
mod gfx;
mod held_ports;
mod input;
mod js;
mod live2d;
mod mediapipe;
mod memory;
mod midi;
mod outputs;
mod page;
mod pictures;
mod recorders;
mod screen;
mod scripts;
mod serial;
mod share;
mod sockets;
mod speech;
mod store;
mod three;
mod video;

use crate::bridge::{self, to_js};
use agents::AgentsHost;
use ai::AiHost;
use audio::{AudioHost, PageAudio};
use bluetooth::BluetoothHost;
use capture::CaptureHost;
use chat::ChatHost;
use codecs::CodecsHost;
use connections::{ConnectionsHost, PageConnections};
use cv::CvHost;
use deck::DeckHost;
use emulators::EmulatorsHost;
use fetch::FetchHost;
use ffmpeg::FfmpegHost;
use file_access::{FileAccessHost, PageFiles};
use files::FilesHost;
use gfx::{GfxHost, PageGfx};
use held_ports::HeldPorts;
use input::InputHost;
use latch_core::canvas::CanvasId;
use latch_core::canvas::ImageData;
use latch_core::gfx::Gfx;
use latch_core::host::{AgentHost, FileService, MemoryHost, SceneHost, ScriptHost};
use latch_core::input::{KeyEvent, PointerState};
use latch_core::net::{
    AiModel, AudioCategory, BleDevice, BleEvent, BleValue, BleWrite, Camera, CameraAsk, ChatStep, Cloning, CodecState,
    Coded, Connection, CvAnswer, CvStatus, DeckEvent, DeckInfo, DecodedAudio, DepthMap, DetectAsk, Display, DomError,
    Emulator, FaceResult, Fetched, FfmpegAnswer, Gamepad, GeoEvent, GestureResult, GpuLlm, HandResult, Lingering,
    Listener, Live2DDrive, Live2DInfo, Made, Media, Message, MidiEvent, MidiPort, ModelFiles, MotionEvent, MpDetection,
    Net, PickedFolder, Picture, PictureLoad, PoseResult, Reply, Request, SegmentAsk, SerialEvent, SerialIo, SerialList,
    SerialOpen, SerialPortInfo, Settled, SharedStore, SocketEvent, SpeechEvent, SpeechOptions, TakeFrame, TakeNow,
    Ticket, VideoFile, VideoProps, VoiceAsk, VoiceNow,
};
use latch_value::{Map, Value};
use live2d::Live2dHost;
use mediapipe::MediaPipeHost;
use memory::MemoryHost as PageMemories;
use midi::MidiHost;
use outputs::OutputsHost;
use page::PageItself;
use pictures::PicturesHost;
use recorders::RecordersHost;
use screen::ScreenHost;
use scripts::{PageScripts, ScriptsHost};
use serial::SerialHost;
use share::ShareHost;
use sockets::SocketsHost;
use speech::SpeechHost;
use store::{PageStore, StoreHost};
pub use three::PageThree;
use three::ThreeHost;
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
    fn three(this: &PageHost) -> ThreeHost;
    #[wasm_bindgen(method, getter)]
    fn chat(this: &PageHost) -> ChatHost;
    #[wasm_bindgen(method, getter)]
    fn connections(this: &PageHost) -> ConnectionsHost;
    #[wasm_bindgen(method, getter)]
    fn bluetooth(this: &PageHost) -> BluetoothHost;
    #[wasm_bindgen(method, getter)]
    fn codecs(this: &PageHost) -> CodecsHost;
    #[wasm_bindgen(method, getter)]
    fn deck(this: &PageHost) -> DeckHost;
    #[wasm_bindgen(method, getter, js_name = fileAccess)]
    fn file_access(this: &PageHost) -> FileAccessHost;
    #[wasm_bindgen(method, getter)]
    fn recorders(this: &PageHost) -> RecordersHost;
    #[wasm_bindgen(method, getter)]
    fn screen(this: &PageHost) -> ScreenHost;
    #[wasm_bindgen(method, getter)]
    fn share(this: &PageHost) -> ShareHost;
    #[wasm_bindgen(method, getter)]
    fn midi(this: &PageHost) -> MidiHost;
    #[wasm_bindgen(method, getter, js_name = heldPorts)]
    fn held_ports(this: &PageHost) -> HeldPorts;
    #[wasm_bindgen(method, getter)]
    fn serial(this: &PageHost) -> SerialHost;
    #[wasm_bindgen(method, getter)]
    fn sockets(this: &PageHost) -> SocketsHost;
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
    fn memory(this: &PageHost) -> PageMemories;
    #[wasm_bindgen(method, getter)]
    fn agents(this: &PageHost) -> AgentsHost;
    #[wasm_bindgen(method, getter)]
    fn ai(this: &PageHost) -> AiHost;
    #[wasm_bindgen(method, getter)]
    fn audio(this: &PageHost) -> AudioHost;
    #[wasm_bindgen(method, getter)]
    fn capture(this: &PageHost) -> CaptureHost;
    #[wasm_bindgen(method, getter)]
    fn speech(this: &PageHost) -> SpeechHost;
    #[wasm_bindgen(method, getter)]
    fn outputs(this: &PageHost) -> OutputsHost;
    #[wasm_bindgen(method, getter)]
    fn page(this: &PageHost) -> PageItself;
    #[wasm_bindgen(method, getter)]
    fn ffmpeg(this: &PageHost) -> FfmpegHost;
    #[wasm_bindgen(method, getter)]
    fn emulators(this: &PageHost) -> EmulatorsHost;
    #[wasm_bindgen(method, getter)]
    fn live2d(this: &PageHost) -> Live2dHost;
    #[wasm_bindgen(method, getter)]
    fn scripts(this: &PageHost) -> ScriptsHost;
    #[wasm_bindgen(method, getter, js_name = kindOf)]
    fn kind_of(this: &PageHost) -> js_sys::Function;
}

/// The page, held as the engine's [`Net`].
pub struct PageNet {
    scripts: PageScripts,
    live2d: Live2dHost,
    emulators: EmulatorsHost,
    ffmpeg: FfmpegHost,
    input: InputHost,
    store: PageStore,
    gfx: PageGfx,
    chat: ChatHost,
    connections: PageConnections,
    bluetooth: BluetoothHost,
    codecs: CodecsHost,
    deck: DeckHost,
    file_access: PageFiles,
    recorders: RecordersHost,
    screen: ScreenHost,
    share: ShareHost,
    midi: MidiHost,
    held_ports: HeldPorts,
    serial: SerialHost,
    sockets: SocketsHost,
    fetch: FetchHost,
    files: FilesHost,
    pictures: PicturesHost,
    video: VideoHost,
    cv: CvHost,
    mediapipe: MediaPipeHost,
    memory: PageMemories,
    agents: AgentsHost,
    ai: AiHost,
    audio: PageAudio,
    capture: CaptureHost,
    speech: SpeechHost,
    outputs: OutputsHost,
    page: PageItself,
    /// A node asked the person for something this frame and has no answer yet ([`Net::waiting`]).
    waiting: bool,
    /// What nodes since gone set going ([`Net::linger`]).
    lingering: Vec<Lingering>,
    /// What a call threw, where the call itself can't say so ([`Net::fault`]).
    fault: Option<String>,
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
            gfx: PageGfx::new(host.gfx(), host.three()),
            chat: host.chat(),
            connections: PageConnections::new(host.connections()),
            bluetooth: host.bluetooth(),
            codecs: host.codecs(),
            ffmpeg: host.ffmpeg(),
            emulators: host.emulators(),
            live2d: host.live2d(),
            scripts: PageScripts(host.scripts()),
            deck: host.deck(),
            file_access: PageFiles(host.file_access()),
            recorders: host.recorders(),
            screen: host.screen(),
            share: host.share(),
            midi: host.midi(),
            held_ports: host.held_ports(),
            serial: host.serial(),
            sockets: host.sockets(),
            fetch: host.fetch(),
            files: host.files(),
            pictures: host.pictures(),
            video: host.video(),
            cv: host.cv(),
            mediapipe: host.mediapipe(),
            memory: host.memory(),
            agents: host.agents(),
            ai: host.ai(),
            audio: PageAudio::new(host.audio()),
            capture: host.capture(),
            speech: host.speech(),
            outputs: host.outputs(),
            page: host.page(),
            waiting: false,
            lingering: Vec::new(),
            fault: None,
        }
    }

    /// The page's three.js objects.
    pub fn three(&mut self) -> &mut PageThree {
        &mut self.gfx.three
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
    ImageData { id: u64::from(bridge::number(js, "image-data")), width, height, rgba: rgba.into() }
}

impl Net for PageNet {
    fn waiting(&mut self) -> bool {
        std::mem::take(&mut self.waiting)
    }
    fn can_hold_frame(&mut self) -> bool {
        self.waiting = true;
        false
    }
    fn linger(&mut self, work: Lingering) {
        self.lingering.push(work);
    }
    fn between_frames(&mut self, now_ms: f64) {
        let mut work = std::mem::take(&mut self.lingering);
        work.retain_mut(|w| w(self, now_ms));
        work.append(&mut self.lingering);
        self.lingering = work;
    }
    fn busy(&self) -> bool {
        !self.lingering.is_empty()
    }
    fn fault(&mut self) -> Option<String> {
        self.audio.faults.take().or_else(|| self.gfx.fault()).or_else(|| self.fault.take())
    }

    // Voices.
    fn speech_supported(&mut self) -> bool {
        self.speech.supported()
    }
    fn speech_speak(&mut self, text: &str, opts: &SpeechOptions) -> Option<u64> {
        self.speech.speak(text, opts).unwrap_or_else(|e| {
            self.fault = Some(e);
            None
        })
    }
    fn speech_cancel(&mut self) {
        self.speech.cancel();
    }
    fn speech_events(&mut self, id: u64) -> Vec<SpeechEvent> {
        self.speech.events(id)
    }
    fn kokoro_agreed(&mut self) -> bool {
        self.speech.kokoro_agreed()
    }
    fn voice(&mut self, node: &str, ask: &VoiceAsk<'_>) -> Option<VoiceNow> {
        self.speech.voice(node, ask).map_err(|e| self.fault = Some(e)).ok()
    }
    fn voice_drop(&mut self, node: &str) {
        self.speech.voice_drop(node);
    }
    fn voice_clone(&mut self, mono: &[f32]) -> Ticket {
        self.ai.clone_voice(mono)
    }
    fn voice_cloned(&mut self, ticket: Ticket) -> Cloning {
        let ended = self.ai.answer(ticket).map(|r| {
            r.and_then(|v| match v {
                Value::Array(numbers) => Ok(numbers.iter().map(latch_value::number::to_number).collect()),
                _ => Err("the voice can't be read".into()),
            })
        });
        Cloning { progress: self.ai.report(ticket), ended }
    }

    // Sound.
    fn audio_module(&mut self, processor: &str) -> Result<bool, String> {
        self.audio.module(processor)
    }
    fn pronunciations(&mut self) -> Option<bool> {
        self.audio.pronunciations()
    }
    fn audio_new(&mut self, kind: &str, arg: &Value) -> String {
        // A shared screen's sound comes by its `<video>`'s number.
        if let Value::Str(s) = arg
            && let Some(n) = s.strip_prefix("display#")
        {
            return self.audio.create(kind, &Value::Opaque(format!("handle:video#{n}")));
        }
        // A stream by its handle (an emulator's).
        if let Value::Str(s) = arg
            && s.starts_with("handle:")
        {
            return self.audio.create(kind, &Value::Opaque(s.clone()));
        }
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
    fn mic_open(&mut self, device: &str) -> Ticket {
        self.audio.mic_open(device)
    }
    fn mic_opened(&mut self, ticket: Ticket) -> Option<Result<String, String>> {
        let answer = self.audio.mic_opened(ticket);
        self.awaited(answer)
    }
    fn mic_close(&mut self, device: &str) {
        self.audio.mic_close(device);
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
    fn bitmap_decode(&mut self, kind: &str, bytes: &[u8]) -> Ticket {
        self.pictures.decode(kind, bytes)
    }
    fn bitmap_decoded(&mut self, ticket: Ticket) -> Option<Option<Picture>> {
        self.pictures.decoded(ticket)
    }
    fn xr_input(&mut self) -> Option<Map> {
        Some(self.gfx.three.xr_input())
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
    fn canvas_capture(&mut self, canvas: CanvasId, fps: f64, _width: f64, _height: f64) -> Option<u32> {
        self.video.canvas_played(&self.gfx.element(canvas), fps)
    }
    fn canvas_capture_stop(&mut self, video: u32) {
        self.video.close(video);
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
    fn mp_paces_itself(&mut self, task: &str) -> bool {
        self.mediapipe.paces_itself(task)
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
    fn share_picture(&mut self, node: &str, ask: Option<(&str, bool)>, texture: Option<&Value>) -> Result<(), String> {
        self.share.share(node, ask, texture)
    }
    fn shared_picture(&mut self, node: &str, ask: Option<(&str, bool)>) -> Result<Option<Camera>, String> {
        self.share.receive(node, ask)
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

    // Bluetooth.
    fn ble_supported(&self) -> bool {
        self.bluetooth.supported()
    }
    fn ble_request(&mut self, options: &Value) -> Reply<BleDevice> {
        Reply::Later(self.bluetooth.request(options))
    }
    fn ble_granted(&mut self, id: &str) -> Option<Reply<Vec<BleDevice>>> {
        Some(Reply::Later(self.bluetooth.granted(id)))
    }
    fn ble_get_devices(&mut self) -> Reply<Vec<BleDevice>> {
        Reply::Later(self.bluetooth.devices())
    }
    fn ble_device_name(&self, device: &str) -> Option<String> {
        self.bluetooth.name(device)
    }
    fn ble_connect(&mut self, device: &str) -> Reply<()> {
        Reply::Later(self.bluetooth.connect(device))
    }
    fn ble_disconnect(&mut self, device: &str) {
        self.bluetooth.disconnect(device);
    }
    fn ble_service(&mut self, device: &str, name: &Value) -> Reply<String> {
        Reply::Later(self.bluetooth.service(device, name))
    }
    fn ble_services(&mut self, device: &str) -> Reply<Vec<String>> {
        Reply::Later(self.bluetooth.services(device))
    }
    fn ble_characteristics(&mut self, device: &str, service: &str) -> Reply<Vec<(String, Vec<String>)>> {
        Reply::Later(self.bluetooth.characteristics(device, service))
    }
    fn ble_characteristic(&mut self, device: &str, service: &str, name: &Value) -> Reply<(String, Vec<String>)> {
        Reply::Later(self.bluetooth.characteristic(device, service, name))
    }
    fn ble_notify(&mut self, device: &str, service: &str, characteristic: &str, on: bool) -> Reply<()> {
        Reply::Later(self.bluetooth.notify(device, service, characteristic, on))
    }
    fn ble_write(
        &mut self,
        device: &str,
        service: &str,
        characteristic: &str,
        bytes: &[u8],
        kind: BleWrite,
    ) -> Reply<()> {
        Reply::Later(self.bluetooth.write(device, service, characteristic, bytes, kind))
    }
    fn ble_read(&mut self, device: &str, service: &str, characteristic: &str) -> Reply<Vec<u8>> {
        Reply::Later(self.bluetooth.read(device, service, characteristic))
    }
    fn ble_listen(&mut self, device: &str) -> Ticket {
        self.bluetooth.listen(device)
    }
    fn ble_heard(&mut self, listener: Ticket) -> Vec<BleEvent> {
        self.bluetooth.heard(listener)
    }
    fn ble_unlisten(&mut self, listener: Ticket) {
        self.bluetooth.unlisten(listener);
    }
    fn ble_answer(&mut self, ticket: Ticket) -> Option<Result<BleValue, DomError>> {
        self.bluetooth.answer(ticket)
    }
    fn ble_ignore(&mut self, ticket: Ticket) {
        self.bluetooth.ignore(ticket);
    }

    // MIDI.
    fn midi_supported(&self) -> bool {
        self.midi.supported()
    }
    fn midi_request(&mut self) {
        self.midi.request();
    }
    fn perf_between_frames(&mut self) -> Option<f64> {
        self.midi.refused_at()
    }
    fn midi_subscribe(&mut self, device: Option<&str>) -> (Ticket, Vec<MidiPort>) {
        self.midi.subscribe(device)
    }
    fn midi_events(&mut self, sub: Ticket) -> Vec<MidiEvent> {
        self.midi.events(sub)
    }
    fn midi_unsubscribe(&mut self, sub: Ticket) {
        self.midi.unsubscribe(sub);
    }
    fn midi_send(&mut self, id: &str, bytes: &[u8], at: Option<f64>) {
        self.midi.send(id, bytes, at);
    }
    fn midi_clear(&mut self, id: &str) -> bool {
        self.midi.clear(id)
    }

    // Serial ports.
    fn serial_supported(&self) -> bool {
        self.serial.supported()
    }
    fn serial_open(&mut self, baud: &Value) -> SerialOpen {
        SerialOpen::Pending(self.serial.open(latch_value::number::to_number(baud)))
    }
    fn has_choose_buttons(&self) -> bool {
        true
    }
    fn serial_chosen(&mut self, node: &str) -> Option<u64> {
        self.serial.chosen(node)
    }
    fn serial_open_port(&mut self, port: u64, baud: &Value) -> SerialOpen {
        SerialOpen::Pending(self.serial.open_chosen(port, latch_value::number::to_number(baud)))
    }
    fn serial_opened(&mut self, open: Ticket, awaited: bool) -> Option<Result<Ticket, String>> {
        let opened = self.serial.opened(open);
        if awaited { self.awaited(opened) } else { opened }
    }
    fn serial_open_drop(&mut self, open: Ticket) {
        self.serial.drop_open(open);
    }
    fn serial_read(&mut self, port: Ticket) -> Vec<SerialEvent> {
        self.serial.read(port)
    }
    fn serial_write(&mut self, port: Ticket, bytes: &[u8]) -> SerialIo {
        SerialIo::Pending(self.serial.write(port, bytes))
    }
    fn serial_written(&mut self, io: Ticket, awaited: bool) -> Option<Result<(), String>> {
        let written = self.serial.written(io);
        if awaited { self.awaited(written) } else { written }
    }
    fn serial_close(&mut self, port: Ticket) {
        self.serial.close(port);
    }

    // Serial ports held across Stop and Play.
    fn serial_ports(&mut self) -> SerialList {
        SerialList::Pending(self.held_ports.list())
    }
    fn serial_ports_listed(&mut self, list: Ticket) -> Option<Vec<SerialPortInfo>> {
        self.held_ports.listed(list)
    }
    fn serial_port_usb(&self, port: u64) -> Option<(u16, u16)> {
        self.held_ports.usb(port)
    }
    fn serial_port_open(&mut self, port: u64, options: &Value) -> SerialIo {
        self.held_ports.open(port, options)
    }
    fn serial_port_has_signals(&self, port: u64) -> bool {
        self.held_ports.has_signals(port)
    }
    fn serial_port_write_after_break(&mut self, port: u64, bytes: &[u8]) -> SerialIo {
        self.held_ports.write(port, bytes, true)
    }
    fn serial_port_write(&mut self, port: u64, bytes: &[u8]) -> SerialIo {
        self.held_ports.write(port, bytes, false)
    }
    fn serial_port_flush(&mut self, port: u64) -> SerialIo {
        self.held_ports.flush(port)
    }
    fn serial_port_abort(&mut self, port: u64) {
        self.held_ports.abort(port);
    }
    fn serial_port_settled(&mut self, io: Ticket) -> Option<Result<(), String>> {
        self.held_ports.ended(io)
    }
    fn serial_port_close(&mut self, port: u64) -> SerialIo {
        self.held_ports.close(port)
    }
    fn kiosk(&self) -> bool {
        self.held_ports.kiosk()
    }

    // Connections, replies from language models, and sockets.
    fn connection(&mut self, id: &str) -> Option<&mut dyn Connection> {
        self.connections.find(id)
    }
    fn listener_connection(&mut self, listener: Listener) -> Option<&mut dyn Connection> {
        self.connections.listener_on(listener)
    }
    fn take(&mut self, listener: Listener) -> Vec<Message> {
        self.connections.received(listener)
    }
    fn unlisten(&mut self, listener: Listener) {
        self.connections.unlisten(listener);
    }
    fn settled(&mut self, ticket: Ticket) -> Option<Settled> {
        self.connections.settled(ticket)
    }
    fn answered(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.connections.answered(ticket)
    }
    fn chat(&mut self, reply: Ticket) -> Vec<ChatStep> {
        self.chat.steps(reply)
    }
    fn chat_abort(&mut self, reply: Ticket) {
        self.chat.abort(reply);
    }
    fn has_built_in_model(&mut self) -> bool {
        self.chat.has_built_in()
    }
    fn built_in_stream(&mut self, messages: &Value, opts: &Value) -> Ticket {
        self.chat.built_in(messages, opts)
    }
    fn gpu_llm_start(&mut self, node: &str, request: &Value) -> bool {
        self.chat.gpu_start(node, request);
        true
    }
    fn gpu_llm(&mut self, node: &str) -> Option<GpuLlm> {
        Some(self.chat.gpu(node))
    }
    fn gpu_llm_interrupt(&mut self, node: &str) -> bool {
        self.chat.gpu_interrupt(node);
        true
    }
    fn gpu_llm_context(&mut self, model: &str) -> Option<f64> {
        Some(self.chat.gpu_context(model))
    }
    fn clock_between_frames(&mut self) -> Option<f64> {
        Some(js_sys::Date::now())
    }
    fn socket_open(&mut self, url: &str, protocol: Option<&str>) -> Ticket {
        self.sockets.open(url, protocol).unwrap_or_else(|e| {
            self.fault = Some(e);
            0
        })
    }
    fn socket_events(&mut self, socket: Ticket) -> Vec<SocketEvent> {
        self.sockets.events(socket)
    }
    fn socket_send(&mut self, socket: Ticket, bytes: &[u8]) {
        if let Err(e) = self.sockets.send(socket, bytes) {
            self.fault = Some(e);
        }
    }
    fn socket_close(&mut self, socket: Ticket) {
        self.sockets.close(socket);
    }

    // Stream Decks.
    fn hid_supported(&self) -> bool {
        self.deck.supported()
    }
    fn deck_held(&mut self, node: &str) -> Option<Option<DeckInfo>> {
        Some(self.deck.held(node))
    }
    fn deck_events(&mut self, deck: u64) -> Vec<DeckEvent> {
        self.deck.events(deck)
    }
    fn deck_fill_key(&mut self, deck: u64, key: u32, rgb: [f64; 3]) -> Ticket {
        self.deck.fill_key(deck, key, rgb)
    }
    fn deck_fill_panel(&mut self, deck: u64, rgba: &[u8]) -> Ticket {
        self.deck.fill_panel(deck, rgba)
    }
    fn deck_clear(&mut self, deck: u64) -> Ticket {
        self.deck.clear(deck)
    }
    fn deck_done(&mut self, ticket: Ticket) -> Option<Result<(), String>> {
        self.deck.done(ticket)
    }

    // FFmpeg.

    fn ffmpeg_load(&mut self) -> u32 {
        self.ffmpeg.load()
    }
    fn ffmpeg_downloaded(&mut self, ff: u32) -> f64 {
        self.ffmpeg.downloaded(ff)
    }
    fn ffmpeg_terminate(&mut self, ff: u32) {
        self.ffmpeg.terminate(ff);
    }
    fn ffmpeg_write(&mut self, ff: u32, name: &str, data: &Media) -> Result<(), String> {
        self.ffmpeg.write(ff, name, data);
        Ok(())
    }
    fn ffmpeg_exec(&mut self, ff: u32, args: &[String], made: &Made) -> Result<(), String> {
        self.ffmpeg.exec(ff, args, made);
        Ok(())
    }
    fn ffmpeg_list(&mut self, ff: u32, _path: &str) -> Result<Vec<(String, bool)>, String> {
        Ok(self.ffmpeg.list(ff))
    }
    fn ffmpeg_read(&mut self, ff: u32, name: &str, mime: &str) -> Result<Value, String> {
        self.ffmpeg.read(ff, name, mime)
    }
    fn ffmpeg_delete(&mut self, ff: u32, name: &str) -> Result<(), String> {
        self.ffmpeg.delete(ff, name);
        Ok(())
    }
    fn ffmpeg_zip(&mut self, files: &[(String, Value)]) -> Option<Value> {
        Some(self.ffmpeg.zip(files))
    }
    fn ffmpeg_answer(&mut self, ff: u32) -> Option<FfmpegAnswer> {
        self.ffmpeg.answer(ff)
    }
    fn ffmpeg_progress(&mut self) -> Vec<f64> {
        self.ffmpeg.progress()
    }
    fn media_open(&mut self, source: &Value, whole: bool) -> Option<Ticket> {
        Some(self.ffmpeg.open(source, whole))
    }
    fn media_opened(&mut self, ticket: Ticket) -> Option<Result<Media, String>> {
        self.ffmpeg.opened(ticket)
    }

    // Emulators. The app tears each down itself, on Stop and with its node (`emulator_teardown`).

    fn emulator(&mut self, node: &str) -> Option<Emulator> {
        self.emulators.surface(node)
    }
    fn emulator_call(&mut self, node: &str, what: &str) {
        self.emulators.call(node, what);
    }
    fn emulator_input(&mut self, node: &str, seat: u32, index: u32, value: f64) {
        self.emulators.input(node, seat, index, value);
    }
    fn emulator_canvas(&mut self, node: &str) -> Option<(Value, f64, f64)> {
        self.emulators.canvas(node)
    }
    fn emulator_audio(&mut self, node: &str) -> Option<String> {
        self.emulators.audio(node)
    }

    // Live2D.

    fn live2d_ready(&mut self) -> Result<bool, String> {
        self.live2d.ready()
    }
    fn live2d_view(&mut self, canvas: Option<CanvasId>, width: u32, height: u32) -> Result<u32, String> {
        let view = self.live2d.view(width, height)?;
        if let Some(c) = canvas {
            self.gfx.replace(c, &self.live2d.canvas(view));
        }
        Ok(view)
    }
    fn live2d_load(&mut self, view: u32, files: ModelFiles) -> Ticket {
        self.live2d.load(view, &files)
    }
    fn live2d_loaded(&mut self, ticket: Ticket) -> Option<Result<Live2DInfo, String>> {
        self.live2d.loaded(ticket)
    }
    fn live2d_forget(&mut self, ticket: Ticket) {
        self.live2d.forget(ticket);
    }
    /// The page's view has the model already: a load no longer wanted never sets one.
    fn live2d_use(&mut self, _view: u32, _ticket: Ticket) {}
    fn live2d_play(&mut self, view: u32, group: &str, index: Option<u32>) -> bool {
        self.live2d.play(view, group, index)
    }
    fn live2d_expression(&mut self, view: u32, name: Option<&str>) {
        self.live2d.expression(view, name);
    }
    fn live2d_frame(&mut self, view: u32, dt: f64, drive: &Live2DDrive<'_>) {
        if let Err(e) = self.live2d.frame(view, dt, drive) {
            self.fault = Some(e);
        }
    }
    fn live2d_unload(&mut self, view: u32) {
        self.live2d.unload(view);
    }
    fn live2d_dispose(&mut self, view: u32) {
        self.live2d.dispose(view);
    }

    // JavaScript of the page's own, and the page kept running.

    fn scene_host(&mut self) -> Option<&mut dyn SceneHost> {
        Some(self.three())
    }
    fn agent_host(&mut self) -> Option<&mut dyn AgentHost> {
        Some(&mut self.agents)
    }
    fn memory_host(&mut self) -> Option<&mut dyn MemoryHost> {
        Some(&mut self.memory)
    }
    fn script_host(&mut self) -> Option<&mut dyn ScriptHost> {
        Some(&mut self.scripts)
    }
    fn wake_for(&mut self, node: &str, at: Option<f64>, now: f64) {
        self.page.wake_for(node, at, now);
    }
    fn woke(&mut self, node: &str) {
        self.page.woke(node);
    }

    // Recording.

    fn holds_takes(&self) -> bool {
        true
    }
    fn take_frame(&mut self, node: &str, frame: &TakeFrame<'_>) -> Result<TakeNow, String> {
        let canvas = frame.video.as_ref().and_then(|v| v.canvas).map_or(JsValue::NULL, |c| self.gfx.element(c));
        self.recorders.frame(node, frame, &canvas)
    }

    // Files and a shared screen.
    fn file_service(&mut self) -> Option<&mut dyn FileService> {
        Some(&mut self.file_access)
    }
    fn display_held(&mut self, node: &str) -> Option<Option<Display>> {
        Some(self.screen.held(node))
    }

    // Video codecs.
    fn has_codecs(&mut self) -> bool {
        self.codecs.available()
    }
    fn codec_new(&mut self, encoder: bool) -> u32 {
        self.codecs.create(encoder)
    }
    fn codec_configure(&mut self, codec: u32, config: &Value) -> Result<(), String> {
        self.codecs.configure(codec, config)
    }
    fn codec_decode(&mut self, codec: u32, key: bool, timestamp: f64, data: &[u8]) -> Result<(), String> {
        self.codecs.decode(codec, key, timestamp, data)
    }
    fn codec_encode(&mut self, codec: u32, frame: u32, key_frame: bool) -> Result<(), String> {
        self.codecs.encode(codec, frame, key_frame)
    }
    fn codec_reset(&mut self, codec: u32) -> Result<(), String> {
        self.codecs.reset(codec)
    }
    fn codec_close(&mut self, codec: u32) -> Result<(), String> {
        self.codecs.close(codec)
    }
    fn codec_state(&mut self, codec: u32) -> CodecState {
        self.codecs.state(codec)
    }
    fn codec_take(&mut self, codec: u32) -> Vec<Coded> {
        self.codecs.take(codec)
    }
    fn encoder_supported(&mut self, config: &Value) -> Option<bool> {
        let said = self.codecs.encodes(config);
        self.awaited(said)
    }
    fn encode_queue(&mut self, codec: u32) -> f64 {
        self.codecs.queue(codec)
    }
    fn frame_new(&mut self, canvas: CanvasId, _width: f64, _height: f64, timestamp: f64) -> Option<u32> {
        self.codecs.frame(&self.gfx.element(canvas), timestamp)
    }
}
