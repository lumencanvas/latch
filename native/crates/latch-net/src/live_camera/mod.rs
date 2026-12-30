//! The cameras a live host's nodes open (`camera`): what `navigator.mediaDevices.getUserMedia({ video })`
//! gives a Webcam node, natively. What films is a [`CameraHost`]: AVFoundation on a Mac
//! ([`avfoundation`]), and FFmpeg elsewhere, which the program around this gives
//! ([`Cameras::film_with`]). Here is which camera an ask means, and the wait for it: a camera can
//! take seconds to answer, so each opens on a thread of its own while the flow goes on, as the page
//! goes on while `getUserMedia` is out.

#[cfg(target_os = "macos")]
mod avfoundation;

use crate::live_devices::Missing;
use crate::live_frames::{Shared, Streams};
use latch_core::host::{CameraDevice, CameraHost};
use latch_core::net::{Camera, CameraAsk, is_browser_device, pick_device};
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, TryRecvError, channel};
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::{Duration, Instant};

/// A refusal as `getUserMedia` words it: `(name, message)`.
type Refusal = (String, String);

fn refusal(name: &str, message: &str) -> Refusal {
    (name.to_owned(), message.to_owned())
}
fn not_found() -> Refusal {
    refusal("NotFoundError", "Requested device not found")
}
fn not_readable() -> Refusal {
    refusal("NotReadableError", "Could not start video source")
}

/// How long an open camera has for its first picture (the browser's `play()`), before it's refused.
const FIRST_PICTURE: Duration = Duration::from_secs(5);

/// A camera that films, until nothing shows it any more.
struct Filming {
    latest: Shared,
    _on: Mutex<Box<dyn Send>>,
}

/// The cameras that film now, by the system's id. Linux and Windows open one only once, so an ask
/// for one that's on (by its name, where another asked for the default) is given the same pictures,
/// at the size it was first asked for.
type On = Mutex<HashMap<String, Weak<Filming>>>;

/// A camera that's being opened.
struct Opening {
    answer: Receiver<Result<Arc<Filming>, Refusal>>,
    /// Open, and since when; its first picture hasn't come.
    open: Option<(Arc<Filming>, Instant)>,
}

/// The host's cameras, by the number `Net::camera_open` gave each.
pub struct Cameras {
    host: Option<Arc<dyn CameraHost>>,
    opening: HashMap<u32, Opening>,
    streams: Streams,
    on: Arc<On>,
    missing: Arc<Missing>,
}

impl Default for Cameras {
    fn default() -> Self {
        #[cfg(target_os = "macos")]
        let host: Option<Arc<dyn CameraHost>> = Some(Arc::new(avfoundation::AvFoundation));
        #[cfg(not(target_os = "macos"))]
        let host = None;
        Cameras {
            host,
            opening: HashMap::new(),
            streams: Streams::default(),
            on: Arc::default(),
            missing: Arc::default(),
        }
    }
}

impl Cameras {
    /// What films, in place of the system's own API (or where there's none).
    pub fn film_with(&mut self, host: Arc<dyn CameraHost>) {
        self.host = Some(host);
    }

    /// `getUserMedia({ video })`: camera `n` (numbered by the host with its other streams) starts
    /// opening. [`Cameras::opened`] says how it went.
    pub fn open(&mut self, ask: &CameraAsk, n: u32) {
        let (say, answer) = channel();
        if let Some(host) = self.host.clone() {
            let (ask, on, missing) = (ask.clone(), Arc::clone(&self.on), Arc::clone(&self.missing));
            // Its answer is let go of with the ask (`Cameras::close`), and a camera nobody waits
            // for closes then. A thread that can't start hangs up, which reads as no camera.
            let _ = std::thread::Builder::new()
                .name("latch-camera".into())
                .spawn(move || say.send(film(&*host, &ask, &on, &missing)).ok());
        } else {
            let _ = say.send(Err(not_found()));
        }
        self.opening.insert(n, Opening { answer, open: None });
    }

    /// Camera `n` at its first picture's size, or why not, once: None while it's opening.
    pub fn opened(&mut self, n: u32) -> Option<Result<Camera, Refusal>> {
        let o = self.opening.get_mut(&n)?;
        if o.open.is_none() {
            match o.answer.try_recv() {
                Ok(Ok(keep)) => o.open = Some((keep, Instant::now())),
                Err(TryRecvError::Empty) => return None,
                Ok(Err(e)) => {
                    self.opening.remove(&n);
                    return Some(Err(e));
                }
                Err(TryRecvError::Disconnected) => {
                    self.opening.remove(&n);
                    return Some(Err(not_readable()));
                }
            }
        }
        let (filming, since) = o.open.clone()?;
        match crate::live_frames::first(&filming.latest, Duration::ZERO) {
            Some((width, height)) => {
                self.opening.remove(&n);
                self.streams.insert(n, Arc::clone(&filming.latest), Arc::default(), Box::new(filming));
                Some(Ok(Camera { n, width, height }))
            }
            None if since.elapsed() < FIRST_PICTURE => None,
            None => {
                self.opening.remove(&n);
                Some(Err(not_readable()))
            }
        }
    }

    /// The size of camera `n`'s newest picture (`videoWidth`, `videoHeight`), while it's open.
    pub fn size(&self, n: u32) -> Option<(u32, u32)> {
        self.streams.size(n)
    }

    /// When camera `n`'s newest picture came (`currentTime`), while it's open.
    pub fn time(&self, n: u32) -> Option<f64> {
        self.streams.time(n)
    }

    /// Camera `n`'s newest picture, for a service to look at.
    pub fn frame(&self, n: u32) -> Option<latch_core::host::Frame> {
        self.streams.frame(n)
    }

    /// The camera's track stopped, or the ask for it let go.
    pub fn close(&mut self, n: u32) {
        self.opening.remove(&n);
        self.streams.close(n);
    }

    /// Each open camera's newest picture not yet handed on: `(camera, width, height, rgba)`.
    pub fn fresh(&mut self, hand: impl FnMut(u32, u32, u32, &[u8])) {
        self.streams.fresh(hand);
    }
}

/// Opens the camera an ask means, or finds it on.
fn film(host: &dyn CameraHost, ask: &CameraAsk, on: &On, missing: &Missing) -> Result<Arc<Filming>, Refusal> {
    let mut why = not_found();
    for camera in meant(host.cameras(), ask, missing)? {
        // Held while it opens, for another ask to find it on.
        let mut on = on.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(filming) = on.get(&camera.id).and_then(Weak::upgrade) {
            return Ok(filming);
        }
        let latest = Shared::default();
        let films = Arc::clone(&latest);
        let filmed = Box::new(move |w, h, rgba| crate::live_frames::put(&films, w, h, rgba));
        match host.open(&camera, ask.size(), filmed) {
            Ok(it) => {
                let filming = Arc::new(Filming { latest, _on: Mutex::new(it) });
                on.insert(camera.id, Arc::downgrade(&filming));
                return Ok(filming);
            }
            // What a system lists may not be a camera after all (Linux names a graphics chip's
            // converters with them): the next is.
            Err(e) if e.0 == "NotFoundError" => why = e,
            Err(e) => return Err(e),
        }
    }
    Err(why)
}

/// The cameras an ask means, the first that opens taken: the one it names, or all where it names
/// none. One that isn't here is a refusal if it was asked for exactly, as in Chrome.
fn meant(mut all: Vec<CameraDevice>, ask: &CameraAsk, missing: &Missing) -> Result<Vec<CameraDevice>, Refusal> {
    let Some(asked) = ask.device() else { return Ok(all) };
    if let Some(at) = pick_device(&asked, all.iter().map(|c| (c.id.as_str(), c.name.as_str()))) {
        return Ok(vec![all.swap_remove(at)]);
    }
    // A browser's id is no camera's name anywhere else, so it can't be held to it.
    let refused = ask.exact && !is_browser_device(&asked);
    if let Some(first) = all.first() {
        let here: Vec<&str> = all.iter().map(|c| c.name.as_str()).collect();
        missing.say("camera", &asked, &here, (!refused).then_some(&format!("'{}'", first.name)));
    }
    if refused { Err(refusal("OverconstrainedError", "")) } else { Ok(all) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::host::Filmed;
    use latch_value::Value;

    /// Cameras named in order, each doing what its name says.
    struct Fake(&'static [&'static str]);

    impl CameraHost for Fake {
        fn cameras(&self) -> Vec<CameraDevice> {
            self.0.iter().map(|n| CameraDevice { id: format!("id-{n}"), name: (*n).into() }).collect()
        }
        fn open(
            &self,
            camera: &CameraDevice,
            (w, h): (u32, u32),
            mut filmed: Filmed,
        ) -> Result<Box<dyn Send>, Refusal> {
            match camera.name.as_str() {
                "converter" => return Err(not_found()),
                "busy" => return Err(not_readable()),
                // Pictures as wide as the camera's name is long.
                name => filmed(name.len() as u32, w.min(h), vec![0; name.len() * w.min(h) as usize * 4]),
            }
            Ok(Box::new(()))
        }
    }

    fn ask(device: &str, exact: bool) -> CameraAsk {
        let device = if device.is_empty() { Value::Null } else { Value::from(device) };
        CameraAsk { width: Value::Num(8.0), height: Value::Num(4.0), device, exact }
    }

    /// The width of the camera an ask opens, or the refusal's name.
    fn opens(there: &'static [&'static str], ask: &CameraAsk) -> Result<u32, String> {
        let mut cameras = Cameras::default();
        cameras.film_with(Arc::new(Fake(there)));
        cameras.open(ask, 7);
        let answer = loop {
            match cameras.opened(7) {
                Some(answer) => break answer,
                None => std::thread::sleep(Duration::from_millis(1)),
            }
        };
        assert_eq!(cameras.opened(7), None, "answered once");
        answer
            .map(|c| {
                assert_eq!(cameras.size(7), Some((c.width, 4)));
                cameras.close(7);
                assert_eq!(cameras.size(7), None);
                c.width
            })
            .map_err(|e| e.0)
    }

    #[test]
    fn an_ask_opens_the_camera_it_means() {
        const TWO: &[&str] = &["Desk", "StreamCam"];
        assert_eq!(opens(TWO, &ask("", false)), Ok(4));
        assert_eq!(opens(TWO, &ask("id-StreamCam", true)), Ok(9));
        assert_eq!(opens(TWO, &ask("StreamCam", true)), Ok(9));
        assert_eq!(opens(TWO, &ask("StreamCam (046d:0893)", true)), Ok(9), "as Chrome names it");
        // One that isn't here: the first, unless it was asked for exactly.
        assert_eq!(opens(TWO, &ask("Attic", false)), Ok(4));
        assert_eq!(opens(TWO, &ask("Attic", true)), Err("OverconstrainedError".into()));
        // A browser's id can't be told from any other.
        assert_eq!(opens(TWO, &ask(&"0a".repeat(32), true)), Ok(4));
    }

    #[test]
    fn what_isnt_a_camera_is_passed_over_and_one_in_use_isnt() {
        assert_eq!(opens(&["converter", "Desk"], &ask("", false)), Ok(4));
        assert_eq!(opens(&["converter"], &ask("", false)), Err("NotFoundError".into()));
        assert_eq!(opens(&["busy", "Desk"], &ask("", false)), Err("NotReadableError".into()));
        assert_eq!(opens(&[], &ask("Desk", false)), Err("NotFoundError".into()));
    }

    /// A camera that opens only while it isn't open, as Linux's and Windows' do.
    #[derive(Default)]
    struct Single(Arc<()>);

    impl CameraHost for Single {
        fn cameras(&self) -> Vec<CameraDevice> {
            vec![CameraDevice { id: "video0".into(), name: "Desk".into() }]
        }
        fn open(&self, _: &CameraDevice, (w, h): (u32, u32), mut filmed: Filmed) -> Result<Box<dyn Send>, Refusal> {
            if Arc::strong_count(&self.0) > 1 {
                return Err(not_readable());
            }
            filmed(w, h, vec![0; (w * h * 4) as usize]);
            Ok(Box::new(Arc::clone(&self.0)))
        }
    }

    #[test]
    fn a_camera_asked_for_twice_is_opened_once_and_stays_on_for_the_other() {
        let mut cameras = Cameras::default();
        cameras.film_with(Arc::new(Single::default()));
        let open = |cameras: &mut Cameras, n: u32, device: &str| {
            cameras.open(&ask(device, false), n);
            loop {
                match cameras.opened(n) {
                    Some(answer) => break answer.map(|c| (c.n, c.width)).map_err(|e| e.0),
                    None => std::thread::sleep(Duration::from_millis(1)),
                }
            }
        };
        assert_eq!(open(&mut cameras, 1, ""), Ok((1, 8)));
        assert_eq!(open(&mut cameras, 2, "Desk"), Ok((2, 8)));
        cameras.close(1);
        assert_eq!((cameras.size(1), cameras.size(2)), (None, Some((8, 4))));
        cameras.close(2);
        assert_eq!(open(&mut cameras, 3, "Desk"), Ok((3, 8)), "off once nothing showed it");
    }

    /// A camera that films when it's told to, by the `Filmed` it was given.
    #[derive(Default)]
    struct Told(Arc<Mutex<Option<Filmed>>>);

    impl CameraHost for Told {
        fn cameras(&self) -> Vec<CameraDevice> {
            vec![CameraDevice { id: "0".into(), name: "Desk".into() }]
        }
        fn open(&self, _: &CameraDevice, _: (u32, u32), mut filmed: Filmed) -> Result<Box<dyn Send>, Refusal> {
            filmed(2, 2, vec![0; 16]);
            *self.0.lock().unwrap() = Some(filmed);
            Ok(Box::new(()))
        }
    }

    /// Pose, looking for several people, waits for the video's clock to move before it looks again.
    #[test]
    fn a_cameras_clock_moves_with_each_picture_and_only_then() {
        use latch_core::net::Net;
        let camera = Arc::new(Told::default());
        let mut net = crate::live::LiveNet::new(Vec::new()).with_cameras(camera.clone());
        let ticket = net.camera_open(&ask("", false));
        let video = loop {
            match net.camera_opened(ticket) {
                Some(opened) => break opened.expect("a camera").video(),
                None => std::thread::sleep(Duration::from_millis(1)),
            }
        };
        let first = net.video_time(&video).expect("a camera has a clock");
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(net.video_time(&video), Some(first), "no new picture");
        (camera.0.lock().unwrap().as_mut().unwrap())(2, 2, vec![9; 16]);
        assert!(net.video_time(&video).expect("a clock") > first, "a new picture");
    }
}
