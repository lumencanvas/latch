//! A host's shared screens (`screen`): what `getDisplayMedia({ video })` gives a Screen Capture
//! node, natively. There's no picker: the screen is `latch run --screen <n>`'s (counting from 1,
//! in the system's order), else the main one. Frames are kept as RGBA, the newest only.
//!
//! - **macOS 13 and later, Windows, Linux**: xcap, which records through ScreenCaptureKit, Windows
//!   Graphics Capture (or DXGI), and PipeWire's ScreenCast portal (or X11).
//! - **macOS 12**: ScreenCaptureKit there starts but delivers no frames (measured on 12.7, from
//!   Swift too), so the screen comes through `CGDisplayStream`, which macOS 12 still supports.
//!
//! macOS asks for screen recording the first time (for the app the process runs under). Until it's
//! given, a share is refused (`NotAllowedError`), as a cancelled picker is.

use crate::live_frames::{Shared, Streams};
use latch_core::net::Camera;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::{Receiver, Sender};
use std::time::Duration;

/// A refusal as `getDisplayMedia` words it: `[name, message]`.
type Refusal = (String, String);

fn refusal(name: &str, message: &str) -> Refusal {
    (name.to_owned(), message.to_owned())
}

fn unreadable() -> Refusal {
    refusal("NotReadableError", "Could not start video source")
}

/// How long a share waits for its first frame before it's refused.
const FIRST_FRAME: Duration = Duration::from_secs(5);

/// The host's shared screens, by the number `Net::display_open` gave each.
#[derive(Default)]
pub struct Screens {
    /// `--screen`'s, counting from 1; None for the main screen.
    pub which: Option<usize>,
    streams: Streams,
}

/// What a capture thread is given: the screen, where its frames go, whether it ended, how it
/// says it started, and the channel whose closing stops it.
struct Run {
    which: Option<usize>,
    latest: Shared,
    ended: Arc<AtomicBool>,
    started: Sender<Result<(), Refusal>>,
    stopped: Receiver<()>,
}

impl Screens {
    /// `getDisplayMedia({ video })`: share `n` (numbered by the host with its other streams), at
    /// its first frame's size, or why not.
    pub fn open(&mut self, n: u32) -> Result<Camera, Refusal> {
        allowed()?;
        let latest: Shared = Arc::default();
        let ended: Arc<AtomicBool> = Arc::default();
        let (stop, stopped) = std::sync::mpsc::channel::<()>();
        let (started, start) = std::sync::mpsc::channel();
        let run = Run { which: self.which, latest: Arc::clone(&latest), ended: Arc::clone(&ended), started, stopped };
        std::thread::Builder::new()
            .name("latch-screen".into())
            .spawn(move || if legacy() { cg::run(run) } else { recorder::run(run) })
            .map_err(|_| unreadable())?;
        start.recv().unwrap_or_else(|_| Err(unreadable()))?;
        let Some((width, height)) = crate::live_frames::first(&latest, FIRST_FRAME) else {
            return Err(unreadable());
        };
        self.streams.insert(n, latest, ended, Box::new(stop));
        Ok(Camera { n, width, height })
    }

    pub fn size(&self, n: u32) -> Option<(u32, u32)> {
        self.streams.size(n)
    }

    pub fn time(&self, n: u32) -> Option<f64> {
        self.streams.time(n)
    }

    pub fn frame(&self, n: u32) -> Option<latch_core::host::Frame> {
        self.streams.frame(n)
    }

    /// Whether share `n` ended by itself (the screen went away), once.
    pub fn take_ended(&mut self, n: u32) -> bool {
        self.streams.take_ended(n)
    }

    pub fn close(&mut self, n: u32) {
        self.streams.close(n);
    }

    pub fn fresh(&mut self, hand: impl FnMut(u32, u32, u32, &[u8])) {
        self.streams.fresh(hand);
    }
}

/// Whether the screen may be recorded; on macOS, asking (its prompt, or its settings) when not.
fn allowed() -> Result<(), Refusal> {
    #[cfg(target_os = "macos")]
    if !objc2_core_graphics::CGPreflightScreenCaptureAccess() {
        objc2_core_graphics::CGRequestScreenCaptureAccess();
        return Err(refusal("NotAllowedError", "Permission denied by system"));
    }
    Ok(())
}

/// macOS before 13, where ScreenCaptureKit gives no frames.
fn legacy() -> bool {
    #[cfg(target_os = "macos")]
    {
        objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion().majorVersion < 13
    }
    #[cfg(not(target_os = "macos"))]
    false
}

mod recorder {
    //! xcap's recorder for the screen, its frames taken on this thread.

    use super::{Run, refusal, unreadable};
    use std::sync::atomic::Ordering;
    use std::sync::mpsc::{RecvTimeoutError, TryRecvError};
    use std::time::Duration;

    pub(super) fn run(run: Run) {
        let Run { which, latest, ended, started, stopped } = run;
        let monitors = xcap::Monitor::all().unwrap_or_default();
        let monitor = match which {
            Some(i) => monitors.into_iter().nth(i.saturating_sub(1)),
            None => {
                let main = monitors.iter().position(|m| m.is_primary().unwrap_or(false)).unwrap_or(0);
                monitors.into_iter().nth(main)
            }
        };
        let Some(monitor) = monitor else {
            let _ = started.send(Err(refusal("NotFoundError", "Requested device not found")));
            return;
        };
        let Ok((recorder, frames)) = monitor.video_recorder() else {
            let _ = started.send(Err(unreadable()));
            return;
        };
        if recorder.start().is_err() {
            let _ = started.send(Err(unreadable()));
            return;
        }
        let _ = started.send(Ok(()));
        loop {
            if let Err(TryRecvError::Disconnected) = stopped.try_recv() {
                break;
            }
            match frames.recv_timeout(Duration::from_millis(100)) {
                Ok(f) if !f.raw.is_empty() => crate::live_frames::put(&latest, f.width, f.height, f.raw),
                Ok(_) | Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => {
                    ended.store(true, Ordering::Release);
                    break;
                }
            }
        }
        let _ = recorder.stop();
    }
}

#[cfg(target_os = "macos")]
// The API macOS 12 has; ScreenCaptureKit (deprecating it) gives no frames there.
#[allow(deprecated)]
mod cg {
    //! `CGDisplayStream`: the display's frames as BGRA IOSurfaces on a serial dispatch queue.

    use super::{Run, refusal, unreadable};
    use block2::RcBlock;
    use dispatch2::DispatchQueue;
    use objc2_core_graphics::{
        CGDirectDisplayID, CGDisplayCopyDisplayMode, CGDisplayMode, CGDisplayStream, CGDisplayStreamFrameStatus,
        CGDisplayStreamUpdate, CGError, CGGetActiveDisplayList, CGMainDisplayID,
    };
    use objc2_io_surface::{IOSurfaceLockOptions, IOSurfaceRef};
    use std::sync::atomic::Ordering;

    /// `'BGRA'`, as a pixel format's four characters.
    const BGRA: i32 = i32::from_be_bytes(*b"BGRA");

    fn display(which: Option<usize>) -> Option<CGDirectDisplayID> {
        let Some(i) = which else { return Some(CGMainDisplayID()) };
        let mut ids = [0 as CGDirectDisplayID; 16];
        let mut count = 0u32;
        // SAFETY: the list holds 16, as its length says; the count is written.
        let err = unsafe { CGGetActiveDisplayList(ids.len() as u32, ids.as_mut_ptr(), &mut count) };
        if err != CGError::Success {
            return None;
        }
        ids[..count as usize].get(i.checked_sub(1)?).copied()
    }

    /// A frame's pixels, BGRA rows with padding, kept as RGBA rows (opaque).
    fn keep(latest: &crate::live_frames::Shared, surface: &IOSurfaceRef) {
        // SAFETY: locked for reading while the rows are copied, unlocked after; the base address
        // and stride are the surface's own.
        unsafe {
            if surface.lock(IOSurfaceLockOptions::ReadOnly, std::ptr::null_mut()) != 0 {
                return;
            }
            let (w, h, stride) = (surface.width(), surface.height(), surface.bytes_per_row());
            let base = surface.base_address().as_ptr() as *const u8;
            if w > 0 && h > 0 && stride >= w * 4 {
                let bytes = std::slice::from_raw_parts(base, stride * h);
                let mut rgba = Vec::with_capacity(w * h * 4);
                for row in bytes.chunks_exact(stride).take(h) {
                    for px in row[..w * 4].chunks_exact(4) {
                        rgba.extend_from_slice(&[px[2], px[1], px[0], 255]);
                    }
                }
                crate::live_frames::put(latest, w as u32, h as u32, rgba);
            }
            surface.unlock(IOSurfaceLockOptions::ReadOnly, std::ptr::null_mut());
        }
    }

    pub(super) fn run(run: Run) {
        let Run { which, latest, ended, started, stopped } = run;
        let Some(id) = display(which) else {
            let _ = started.send(Err(refusal("NotFoundError", "Requested device not found")));
            return;
        };
        let mode = CGDisplayCopyDisplayMode(id);
        let (w, h) = (CGDisplayMode::pixel_width(mode.as_deref()), CGDisplayMode::pixel_height(mode.as_deref()));
        if w == 0 || h == 0 {
            let _ = started.send(Err(unreadable()));
            return;
        }
        let queue = DispatchQueue::new("latch-screen", None);
        let handler = RcBlock::new(
            move |status: CGDisplayStreamFrameStatus,
                  _time: u64,
                  surface: *mut IOSurfaceRef,
                  _update: *const CGDisplayStreamUpdate| {
                if status == CGDisplayStreamFrameStatus::FrameComplete {
                    // SAFETY: the surface CoreGraphics hands the handler, valid for the call.
                    if let Some(surface) = unsafe { surface.as_ref() } {
                        keep(&latest, surface);
                    }
                } else if status == CGDisplayStreamFrameStatus::Stopped {
                    ended.store(true, Ordering::Release);
                }
            },
        );
        // SAFETY: the handler and queue outlive the stream, which is stopped before they drop.
        let stream =
            unsafe { CGDisplayStream::with_dispatch_queue(id, w, h, BGRA, None, &queue, RcBlock::as_ptr(&handler)) };
        let Some(stream) = stream else {
            let _ = started.send(Err(unreadable()));
            return;
        };
        if CGDisplayStream::start(Some(&stream)) != CGError::Success {
            let _ = started.send(Err(unreadable()));
            return;
        }
        let _ = started.send(Ok(()));
        // Until the share closes (its sender dropped).
        let _ = stopped.recv();
        CGDisplayStream::stop(Some(&stream));
    }
}

#[cfg(not(target_os = "macos"))]
mod cg {
    pub(super) fn run(run: super::Run) {
        super::recorder::run(run);
    }
}
