//! A Mac's cameras, by AVFoundation: a capture session on a thread of its own, its frames asked for
//! as BGRA and delivered on a serial dispatch queue to a delegate that hands them on.
//!
//! The first open asks for camera access (macOS shows its prompt, for the app the process runs
//! under). Until it's given an open fails, as one does in the browser when the prompt is dismissed,
//! and the Webcam node asks again after its back-off.

use super::{Refusal, not_found, not_readable, refusal};
use block2::RcBlock;
use dispatch2::DispatchQueue;
use latch_core::host::{CameraDevice, CameraHost, Filmed};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AllocAnyThread, DefinedClass, Message, define_class, msg_send};
use objc2_av_foundation::{
    AVAuthorizationStatus, AVCaptureConnection, AVCaptureDevice, AVCaptureDeviceInput, AVCaptureOutput,
    AVCaptureSession, AVCaptureSessionPreset640x480, AVCaptureSessionPreset1280x720, AVCaptureSessionPreset1920x1080,
    AVCaptureVideoDataOutput, AVCaptureVideoDataOutputSampleBufferDelegate, AVMediaTypeVideo, AVVideoScalingModeKey,
    AVVideoScalingModeResizeAspectFill,
};
use objc2_core_media::CMSampleBuffer;
use objc2_core_video::{
    CVPixelBufferGetBaseAddress, CVPixelBufferGetBytesPerRow, CVPixelBufferGetHeight, CVPixelBufferGetPixelFormatType,
    CVPixelBufferGetWidth, CVPixelBufferLockBaseAddress, CVPixelBufferLockFlags, CVPixelBufferUnlockBaseAddress,
    kCVPixelBufferHeightKey, kCVPixelBufferPixelFormatTypeKey, kCVPixelBufferWidthKey, kCVPixelFormatType_32BGRA,
};
use objc2_foundation::{NSDictionary, NSNumber, NSString};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Mutex, PoisonError};

struct Ivars {
    filmed: Mutex<Filmed>,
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
            keep(&self.ivars().filmed, buffer);
        }
    }
);

impl Frames {
    fn new(filmed: Filmed) -> Retained<Self> {
        let this = Self::alloc().set_ivars(Ivars { filmed: Mutex::new(filmed) });
        unsafe { msg_send![super(this), init] }
    }
}

/// A frame's pixels, BGRA rows with padding, kept as RGBA rows (opaque: a camera has no alpha).
fn keep(filmed: &Mutex<Filmed>, buffer: &CMSampleBuffer) {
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
        let (w, h, stride) = (CVPixelBufferGetWidth(pb), CVPixelBufferGetHeight(pb), CVPixelBufferGetBytesPerRow(pb));
        let base = CVPixelBufferGetBaseAddress(pb) as *const u8;
        if !base.is_null() && w > 0 && h > 0 && stride >= w * 4 {
            let bytes = std::slice::from_raw_parts(base, stride * h);
            let mut rgba = Vec::with_capacity(w * h * 4);
            for row in bytes.chunks_exact(stride).take(h) {
                for px in row[..w * 4].chunks_exact(4) {
                    rgba.extend_from_slice(&[px[2], px[1], px[0], 255]);
                }
            }
            (filmed.lock().unwrap_or_else(PoisonError::into_inner))(w as u32, h as u32, rgba);
        }
        CVPixelBufferUnlockBaseAddress(pb, CVPixelBufferLockFlags::ReadOnly);
    }
}

/// Whether this process may use the camera; asking (macOS's prompt) when nobody has said yet.
fn access() -> Result<(), Refusal> {
    // SAFETY: a framework constant, present on every macOS LATCH runs on.
    let Some(video) = (unsafe { AVMediaTypeVideo }) else {
        return Err(not_found());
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

/// Every camera, the default one first.
fn devices() -> Vec<Retained<AVCaptureDevice>> {
    // SAFETY: a framework constant and class methods with no preconditions.
    unsafe {
        let Some(video) = AVMediaTypeVideo else { return Vec::new() };
        let first = AVCaptureDevice::defaultDeviceWithMediaType(video);
        #[allow(deprecated)]
        let all = AVCaptureDevice::devicesWithMediaType(video);
        let rest = all.iter().filter(|d| first.as_ref().is_none_or(|f| f.uniqueID() != d.uniqueID()));
        first.iter().cloned().chain(rest).collect()
    }
}

pub(super) struct AvFoundation;

impl CameraHost for AvFoundation {
    fn cameras(&self) -> Vec<CameraDevice> {
        let told = |d: Retained<AVCaptureDevice>| {
            // SAFETY: both are a device's own, readable from any thread.
            let (id, name) = unsafe { (d.uniqueID(), d.localizedName()) };
            CameraDevice { id: id.to_string(), name: name.to_string() }
        };
        devices().into_iter().map(told).collect()
    }

    fn open(&self, camera: &CameraDevice, size: (u32, u32), filmed: Filmed) -> Result<Box<dyn Send>, Refusal> {
        let id = camera.id.clone();
        let (say, started) = channel();
        std::thread::Builder::new()
            .name("latch-camera-session".into())
            .spawn(move || run(&id, size, filmed, say))
            .map_err(|_| not_readable())?;
        let stop = started.recv().unwrap_or_else(|_| Err(not_readable()))?;
        Ok(Box::new(stop))
    }
}

/// A capture session, from its start until the sender it answers `started` with is let go of.
fn run(id: &str, size: (u32, u32), filmed: Filmed, started: Sender<Result<Sender<()>, Refusal>>) {
    let session = match start(id, size, filmed) {
        Ok(s) => s,
        Err(e) => {
            let _ = started.send(Err(e));
            return;
        }
    };
    let (stop, stopped): (Sender<()>, Receiver<()>) = channel();
    let _ = started.send(Ok(stop));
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

fn start(id: &str, (w, h): (u32, u32), filmed: Filmed) -> Result<Session, Refusal> {
    access()?;
    // SAFETY: a device's own id, readable from any thread.
    let device = devices().into_iter().find(|d| unsafe { d.uniqueID() }.to_string() == id).ok_or_else(not_found)?;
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
        let preset = match (w, h) {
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
        keys.push(cf_key(kCVPixelBufferWidthKey));
        values.push(NSNumber::new_u32(w).into());
        keys.push(cf_key(kCVPixelBufferHeightKey));
        values.push(NSNumber::new_u32(h).into());
        if let (Some(k), Some(fill)) = (AVVideoScalingModeKey, AVVideoScalingModeResizeAspectFill) {
            keys.push(k.retain());
            values.push(fill.retain().into());
        }
        let keys: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
        let values: Vec<&AnyObject> = values.iter().map(|v| &**v).collect();
        let settings = NSDictionary::<NSString, AnyObject>::from_slices(&keys, &values);
        output.setVideoSettings(Some(&settings));
        output.setAlwaysDiscardsLateVideoFrames(true);
        let frames = Frames::new(filmed);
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
