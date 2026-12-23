//! A host's cameras (`camera`): what `navigator.mediaDevices.getUserMedia({ video })` gives a
//! Webcam node, natively. macOS only for now: AVFoundation, frames asked for as BGRA and kept as
//! RGBA (rows top first), the newest only.
//!
//! The first open asks for camera access (macOS shows its prompt, for the app the process runs
//! under). That doesn't block the flow: until access is given, an open fails as a pending prompt
//! does in the browser's eyes (refused), and the Webcam node asks again after its back-off.

use latch_core::net::{Camera, CameraAsk};
use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

/// The newest frame a camera gave: its number (counting from 1), size and pixels.
#[derive(Default)]
struct Latest {
    seq: u64,
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

type Shared = Arc<(Mutex<Latest>, Condvar)>;

/// A refusal as `getUserMedia` words it: `[name, message]`.
type Refusal = (String, String);

fn refusal(name: &str, message: &str) -> Refusal {
    (name.to_owned(), message.to_owned())
}

/// How long an open waits for the first frame (the browser's `play()`), before it's refused.
const FIRST_FRAME: Duration = Duration::from_secs(5);

/// One open camera: its frames, and the thread that keeps its capture session (dropping it stops
/// the session).
struct Open {
    latest: Shared,
    /// The newest frame handed to the renderer.
    handed: u64,
    _stop: std::sync::mpsc::Sender<()>,
}

/// The host's open cameras, by the number `Net::camera_open` gave each.
#[derive(Default)]
pub struct Cameras {
    open: HashMap<u32, Open>,
    made: u32,
}

impl Cameras {
    /// `getUserMedia({ video })`: a camera, at its first frame's size, or why not.
    pub fn open(&mut self, ask: &CameraAsk) -> Result<Camera, Refusal> {
        let latest: Shared = Arc::default();
        let (stop, stopped) = std::sync::mpsc::channel();
        let (started, start) = std::sync::mpsc::channel();
        // A device id is a DOMString: Chrome asks for `{ exact: 5 }` as "5", and refuses it.
        let device = match &ask.device {
            latch_value::Value::Null | latch_value::Value::Undefined => None,
            d => Some((latch_value::number::to_js_string(d), ask.exact)),
        };
        let size = (latch_value::number::to_number(&ask.width), latch_value::number::to_number(&ask.height));
        let frames = Arc::clone(&latest);
        std::thread::Builder::new()
            .name("latch-camera".into())
            .spawn(move || backend::run(device.as_ref().map(|(d, e)| (d.as_str(), *e)), size, frames, started, stopped))
            .map_err(|_| refusal("NotReadableError", "Could not start video source"))?;
        start.recv().unwrap_or_else(|_| Err(refusal("NotReadableError", "Could not start video source")))?;
        // `play()`: the first frame, which gives the video its size.
        let (lock, ready) = &*latest;
        let guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        let (guard, _) =
            ready.wait_timeout_while(guard, FIRST_FRAME, |l| l.seq == 0).unwrap_or_else(|e| e.into_inner());
        if guard.seq == 0 {
            return Err(refusal("NotReadableError", "Could not start video source"));
        }
        let (width, height) = (guard.width, guard.height);
        drop(guard);
        self.made += 1;
        let n = self.made;
        self.open.insert(n, Open { latest, handed: 0, _stop: stop });
        Ok(Camera { n, width, height })
    }

    /// The size of camera `n`'s newest frame (`videoWidth`, `videoHeight`), while it's open.
    pub fn size(&self, n: u32) -> Option<(u32, u32)> {
        let l = self.open.get(&n)?.latest.0.lock().unwrap_or_else(|e| e.into_inner());
        Some((l.width, l.height))
    }

    /// Camera `n`'s newest frame, for a service to look at.
    pub fn frame(&self, n: u32) -> Option<latch_core::host::Frame> {
        let l = self.open.get(&n)?.latest.0.lock().unwrap_or_else(|e| e.into_inner());
        latch_core::host::Frame::new(l.width, l.height, l.rgba.as_slice())
    }

    /// The camera's track stopped.
    pub fn close(&mut self, n: u32) {
        self.open.remove(&n);
    }

    /// Each open camera's newest frame not yet handed on: `(camera, width, height, rgba)`.
    pub fn fresh(&mut self, mut hand: impl FnMut(u32, u32, u32, &[u8])) {
        for (n, o) in &mut self.open {
            let l = o.latest.0.lock().unwrap_or_else(|e| e.into_inner());
            if l.seq != o.handed {
                o.handed = l.seq;
                hand(*n, l.width, l.height, &l.rgba);
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod backend {
    //! AVFoundation: a capture session on this thread, its frames delivered on a serial dispatch
    //! queue to a delegate that keeps the newest.

    use super::{Refusal, Shared, refusal};
    use block2::RcBlock;
    use dispatch2::DispatchQueue;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{AllocAnyThread, DefinedClass, Message, define_class, msg_send};
    use objc2_av_foundation::{
        AVAuthorizationStatus, AVCaptureConnection, AVCaptureDevice, AVCaptureDeviceInput, AVCaptureOutput,
        AVCaptureSession, AVCaptureSessionPreset640x480, AVCaptureSessionPreset1280x720,
        AVCaptureSessionPreset1920x1080, AVCaptureVideoDataOutput, AVCaptureVideoDataOutputSampleBufferDelegate,
        AVMediaTypeVideo, AVVideoScalingModeKey, AVVideoScalingModeResizeAspectFill,
    };
    use objc2_core_media::CMSampleBuffer;
    use objc2_core_video::{
        CVPixelBufferGetBaseAddress, CVPixelBufferGetBytesPerRow, CVPixelBufferGetHeight,
        CVPixelBufferGetPixelFormatType, CVPixelBufferGetWidth, CVPixelBufferLockBaseAddress, CVPixelBufferLockFlags,
        CVPixelBufferUnlockBaseAddress, kCVPixelBufferHeightKey, kCVPixelBufferPixelFormatTypeKey,
        kCVPixelBufferWidthKey, kCVPixelFormatType_32BGRA,
    };
    use objc2_foundation::{NSDictionary, NSNumber, NSString};
    use std::sync::mpsc::{Receiver, Sender};

    struct Ivars {
        latest: Shared,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "LatchCameraFrames"]
        #[ivars = Ivars]
        struct Frames;

        unsafe impl NSObjectProtocol for Frames {}

        unsafe impl AVCaptureVideoDataOutputSampleBufferDelegate for Frames {
            #[unsafe(method(captureOutput:didOutputSampleBuffer:fromConnection:))]
            fn frame(&self, _output: &AVCaptureOutput, buffer: &CMSampleBuffer, _connection: &AVCaptureConnection) {
                keep(&self.ivars().latest, buffer);
            }
        }
    );

    impl Frames {
        fn new(latest: Shared) -> Retained<Self> {
            let this = Self::alloc().set_ivars(Ivars { latest });
            unsafe { msg_send![super(this), init] }
        }
    }

    /// A frame's pixels, BGRA rows with padding, kept as RGBA rows (opaque: a camera has no alpha).
    fn keep(latest: &Shared, buffer: &CMSampleBuffer) {
        // SAFETY: the buffer is the one AVFoundation hands the delegate, valid for the call.
        let Some(image) = (unsafe { buffer.image_buffer() }) else { return };
        let pb = &*image;
        if CVPixelBufferGetPixelFormatType(pb) != kCVPixelFormatType_32BGRA {
            return;
        }
        // SAFETY: locked for reading while the rows are copied, unlocked after; the base address
        // and stride are the buffer's own.
        unsafe {
            if CVPixelBufferLockBaseAddress(pb, CVPixelBufferLockFlags::ReadOnly) != 0 {
                return;
            }
            let (w, h, stride) =
                (CVPixelBufferGetWidth(pb), CVPixelBufferGetHeight(pb), CVPixelBufferGetBytesPerRow(pb));
            let base = CVPixelBufferGetBaseAddress(pb) as *const u8;
            if !base.is_null() && w > 0 && h > 0 && stride >= w * 4 {
                let bytes = std::slice::from_raw_parts(base, stride * h);
                let mut rgba = Vec::with_capacity(w * h * 4);
                for row in bytes.chunks_exact(stride).take(h) {
                    for px in row[..w * 4].chunks_exact(4) {
                        rgba.extend_from_slice(&[px[2], px[1], px[0], 255]);
                    }
                }
                let (lock, ready) = &**latest;
                let mut l = lock.lock().unwrap_or_else(|e| e.into_inner());
                l.seq += 1;
                l.width = w as u32;
                l.height = h as u32;
                l.rgba = rgba;
                ready.notify_all();
            }
            CVPixelBufferUnlockBaseAddress(pb, CVPixelBufferLockFlags::ReadOnly);
        }
    }

    /// Whether this process may use the camera; asking (macOS's prompt) when nobody has said yet.
    fn access() -> Result<(), Refusal> {
        // SAFETY: a framework constant, present on every macOS LATCH runs on.
        let Some(video) = (unsafe { AVMediaTypeVideo }) else {
            return Err(refusal("NotFoundError", "Requested device not found"));
        };
        // SAFETY: AVMediaTypeVideo is a media type the call takes.
        match unsafe { AVCaptureDevice::authorizationStatusForMediaType(video) } {
            AVAuthorizationStatus::Authorized => Ok(()),
            AVAuthorizationStatus::NotDetermined => {
                let answered = RcBlock::new(|_granted: Bool| {});
                // SAFETY: as above; the block is copied by the callee.
                unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(video, &answered) };
                // The prompt is up: refused for now, as the browser's answer would be had the user
                // dismissed it. The node asks again after its back-off.
                Err(refusal("NotAllowedError", "Permission dismissed"))
            }
            _ => Err(refusal("NotAllowedError", "Permission denied")),
        }
    }

    /// The device asked for, by its unique id; else the default camera, unless it was asked for
    /// exactly (`{ exact }`), which Chrome refuses as overconstrained.
    fn device(id: Option<(&str, bool)>) -> Result<Retained<AVCaptureDevice>, Refusal> {
        let none = || refusal("NotFoundError", "Requested device not found");
        // SAFETY: framework constants and class methods with no preconditions.
        unsafe {
            let video = AVMediaTypeVideo.ok_or_else(none)?;
            if let Some((id, exact)) = id {
                #[allow(deprecated)]
                let all = AVCaptureDevice::devicesWithMediaType(video);
                if let Some(d) = all.iter().find(|d| d.uniqueID().to_string() == id) {
                    return Ok(d);
                }
                if exact {
                    return Err(refusal("OverconstrainedError", ""));
                }
            }
            AVCaptureDevice::defaultDeviceWithMediaType(video).ok_or_else(none)
        }
    }

    /// Run a capture session until `stopped` hangs up; `started` hears whether it started.
    pub(super) fn run(
        id: Option<(&str, bool)>,
        (w, h): (f64, f64),
        latest: Shared,
        started: Sender<Result<(), Refusal>>,
        stopped: Receiver<()>,
    ) {
        let session = match start(id, (w, h), latest) {
            Ok(s) => s,
            Err(e) => {
                let _ = started.send(Err(e));
                return;
            }
        };
        let _ = started.send(Ok(()));
        // Held until the camera is closed (its sender dropped).
        while stopped.recv().is_ok() {}
        // SAFETY: the session this thread made and started.
        unsafe { session.session.stopRunning() };
        // A frame already handed to the queue finishes before the delegate goes.
        session.queue.exec_sync(|| {});
    }

    /// What has to live as long as the session: the session, the queue its frames come on, and
    /// the delegate the output holds weakly.
    struct Session {
        session: Retained<AVCaptureSession>,
        queue: dispatch2::DispatchRetained<DispatchQueue>,
        _frames: Retained<Frames>,
    }

    fn start(id: Option<(&str, bool)>, (w, h): (f64, f64), latest: Shared) -> Result<Session, Refusal> {
        access()?;
        let not_readable = || refusal("NotReadableError", "Could not start video source");
        let device = device(id)?;
        // SAFETY: AVFoundation calls on objects this function made, in the documented order:
        // configure, add the input and output, start.
        unsafe {
            let session = AVCaptureSession::new();
            session.beginConfiguration();
            let input = AVCaptureDeviceInput::deviceInputWithDevice_error(&device).map_err(|_| not_readable())?;
            if !session.canAddInput(&input) {
                return Err(not_readable());
            }
            session.addInput(&input);
            // The size asked for (`{ ideal }`): the preset for it, if the camera has one (a preset
            // is checked against the session's inputs, so after adding the camera).
            let preset = match (w as u32, h as u32) {
                (1920, 1080) => AVCaptureSessionPreset1920x1080,
                (1280, 720) => AVCaptureSessionPreset1280x720,
                _ => AVCaptureSessionPreset640x480,
            };
            if session.canSetSessionPreset(preset) {
                session.setSessionPreset(preset);
            }

            let output = AVCaptureVideoDataOutput::new();
            // BGRA frames at the size asked for, cropped to its shape and scaled, as Chrome asks
            // for them (`resizeMode: 'crop-and-scale'`): a camera whose formats are all 16:9
            // still gives 640×480 for a 640×480 ask.
            let cf_key = |k: &objc2_core_foundation::CFString| -> Retained<NSString> {
                let k: *const objc2_core_foundation::CFString = k;
                Retained::retain(k as *mut NSString).expect("a framework constant")
            };
            let mut keys = vec![cf_key(kCVPixelBufferPixelFormatTypeKey)];
            let mut values: Vec<Retained<AnyObject>> = vec![NSNumber::new_u32(kCVPixelFormatType_32BGRA).into()];
            if w.is_finite() && h.is_finite() && w >= 1.0 && h >= 1.0 {
                keys.push(cf_key(kCVPixelBufferWidthKey));
                values.push(NSNumber::new_u32(w as u32).into());
                keys.push(cf_key(kCVPixelBufferHeightKey));
                values.push(NSNumber::new_u32(h as u32).into());
                if let (Some(k), Some(fill)) = (AVVideoScalingModeKey, AVVideoScalingModeResizeAspectFill) {
                    keys.push(k.retain());
                    values.push(fill.retain().into());
                }
            }
            let keys: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
            let values: Vec<&AnyObject> = values.iter().map(|v| &**v).collect();
            let settings = NSDictionary::<NSString, AnyObject>::from_slices(&keys, &values);
            output.setVideoSettings(Some(&settings));
            output.setAlwaysDiscardsLateVideoFrames(true);
            let frames = Frames::new(latest);
            let queue = DispatchQueue::new("design.latch.camera", None);
            output.setSampleBufferDelegate_queue(Some(ProtocolObject::from_ref(&*frames)), Some(&queue));
            if !session.canAddOutput(&output) {
                return Err(not_readable());
            }
            session.addOutput(&output);
            session.commitConfiguration();
            session.startRunning();
            if !session.isRunning() {
                return Err(not_readable());
            }
            Ok(Session { session, queue, _frames: frames })
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod backend {
    use super::{Refusal, Shared, refusal};
    use std::sync::mpsc::{Receiver, Sender};

    /// No camera backend on this OS yet: every open is refused, as with no camera.
    pub(super) fn run(
        _id: Option<(&str, bool)>,
        _size: (f64, f64),
        _latest: Shared,
        started: Sender<Result<(), Refusal>>,
        _stopped: Receiver<()>,
    ) {
        let _ = started.send(Err(refusal("NotFoundError", "Requested device not found")));
    }
}
