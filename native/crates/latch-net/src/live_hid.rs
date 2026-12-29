//! The live host's Stream Decks, over USB HID with `hidapi`: what [`crate::live::LiveNet`] answers
//! for the `deck_*` calls of [`latch_core::net::Net`], each deck driven by
//! [`crate::stream_deck`], the port of the library the browser uses.
//!
//! The browser asks the user to pick a deck. A native run is given one (`latch run --stream-deck
//! <serial|model|any>`): the chooser opens the first Elgato deck present with that serial number
//! or model name (`Stream Deck MK.2`), or any. A node without a deck asks at its first frame, and
//! again every few seconds while none matches ([`Net::deck_chosen_up_front`]), so a deck plugged
//! in later is found. Without `--stream-deck` the chooser is cancelled: nobody is there to pick.
//! The decks it would pick count as allowed before (`getStreamDecks`).
//!
//! Each open deck has a thread that makes its calls one at a time, in the order they were made
//! (as the wrapper's queue does), and reads its keys between them. How each call ended is filed
//! for the node's next frame, or for a frame held waiting on it ([`Net::deck_wait`]).
//!
//! Known differences from Chrome:
//! - Key images are JPEG made by `jpeg-encoder` at Chrome's quality (0.9), not by Chrome's canvas:
//!   other bytes, the same picture within what JPEG loses.
//! - A feature report is padded to the length the device describes with every byte kept: the
//!   webhid wrapper drops a key colour's blue (see [`crate::stream_deck`]).
//! - A write that fails gives hidapi's reason, not Chrome's `DOMException` message; a call on a
//!   closed deck fails with [`CLOSED`].
//! - The chooser needs no click (as `--ble`'s doesn't).
//!
//! jpeg-encoder's DCT is ported from libjpeg-turbo: a build with this feature that is handed out
//! must say in its notices that it "is based in part on the work of the Independent JPEG Group".

use std::collections::HashMap;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::Duration;

use hidapi::{HidApi, HidDevice};
use latch_core::net::{DeckEvent, DeckInfo, Ticket};

use crate::stream_deck::models::VENDOR_ID;
use crate::stream_deck::{Driver, Write, feature_lengths, pad_feature};

/// What a call on a closed deck fails with.
pub const CLOSED: &str = "the deck is closed";
/// How long a held frame waits for a call before giving up on it.
const WAIT: Duration = Duration::from_secs(10);
/// How long the deck's thread listens for keys before looking for a call again.
const LISTEN: i32 = 5;

enum Job {
    Key(u32, [f64; 3]),
    Panel(Vec<u8>),
    Clear,
    Close,
}

/// What the decks' threads file for the engine: each call's end, each deck's keys.
#[derive(Default)]
struct Filed {
    done: Mutex<HashMap<Ticket, Result<(), String>>>,
    ended: Condvar,
    heard: Mutex<HashMap<u64, Vec<DeckEvent>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Filed {
    fn file(&self, ticket: Ticket, result: Result<(), String>) {
        lock(&self.done).insert(ticket, result);
        self.ended.notify_all();
    }
}

struct Open {
    jobs: Sender<(Ticket, Job)>,
    thread: Option<JoinHandle<()>>,
}

#[derive(Default)]
pub struct LiveHid {
    want: Option<String>,
    api: Option<HidApi>,
    /// Handles and tickets, counting up from 1.
    next: u64,
    decks: HashMap<u64, Open>,
    listed: HashMap<Ticket, Vec<DeckInfo>>,
    filed: Arc<Filed>,
}

impl LiveHid {
    pub fn new(want: Option<String>) -> LiveHid {
        LiveHid { want, api: None, next: 0, decks: HashMap::new(), listed: HashMap::new(), filed: Arc::default() }
    }

    pub fn chosen_up_front(&self) -> bool {
        self.want.is_some()
    }

    fn number(&mut self) -> u64 {
        self.next += 1;
        self.next
    }

    /// The Elgato decks present that `--stream-deck` names: each one's path and product id.
    fn present(&mut self) -> Vec<(std::ffi::CString, u16)> {
        let Some(want) = self.want.clone() else { return Vec::new() };
        if self.api.is_none() {
            match HidApi::new() {
                Ok(api) => self.api = Some(api),
                Err(e) => {
                    eprintln!("latch: USB HID unavailable: {e}");
                    return Vec::new();
                }
            }
        }
        let api = self.api.as_mut().expect("made above");
        if api.reset_devices().and_then(|()| api.add_devices(VENDOR_ID, 0)).is_err() {
            return Vec::new();
        }
        let mut seen = Vec::new();
        let mut out = Vec::new();
        for d in api.device_list() {
            let Some(driver) = Driver::for_product(d.product_id()) else { continue };
            let serial = d.serial_number().unwrap_or("");
            // A deck is listed once per interface on some systems.
            if seen.contains(&(serial.to_owned(), d.product_id())) {
                continue;
            }
            seen.push((serial.to_owned(), d.product_id()));
            let name = driver.model.name;
            if want == "any" || want == serial || want.eq_ignore_ascii_case(name) {
                out.push((d.path().to_owned(), d.product_id()));
            }
        }
        out
    }

    /// The deck opened, with a thread of its own, as a handle shows it.
    fn open(&mut self, path: &std::ffi::CStr, product_id: u16) -> Option<DeckInfo> {
        let driver = Driver::for_product(product_id)?;
        let device = match self.api.as_ref()?.open_path(path) {
            Ok(d) => d,
            Err(e) => {
                eprintln!("latch: couldn't open the {}: {e}", driver.model.name);
                return None;
            }
        };
        let mut descriptor = vec![0u8; 4096];
        let lengths = device
            .get_report_descriptor(&mut descriptor)
            .map_or_else(|_| HashMap::new(), |n| feature_lengths(&descriptor[..n]));
        let handle = self.number();
        let info =
            DeckInfo { handle, model: driver.model.name.to_owned(), buttons: driver.buttons(), panel: driver.panel() };
        let (jobs, rx) = mpsc::channel();
        let filed = self.filed.clone();
        let thread = std::thread::Builder::new()
            .name(format!("latch stream deck {handle}"))
            .spawn(move || run(&device, driver, &lengths, &rx, &filed, handle))
            .ok()?;
        self.decks.insert(handle, Open { jobs, thread: Some(thread) });
        Some(info)
    }

    pub fn request(&mut self) -> Option<DeckInfo> {
        let (path, product_id) = self.present().into_iter().next()?;
        self.open(&path, product_id)
    }

    pub fn list(&mut self) -> Ticket {
        let found: Vec<DeckInfo> =
            self.present().into_iter().filter_map(|(path, product_id)| self.open(&path, product_id)).collect();
        let ticket = self.number();
        self.listed.insert(ticket, found);
        ticket
    }

    pub fn listed(&mut self, ticket: Ticket) -> Option<Vec<DeckInfo>> {
        self.listed.remove(&ticket)
    }

    pub fn events(&mut self, deck: u64) -> Vec<DeckEvent> {
        lock(&self.filed.heard).get_mut(&deck).map(std::mem::take).unwrap_or_default()
    }

    /// A call to the deck's thread, or [`CLOSED`] at once if it has none.
    fn call(&mut self, deck: u64, job: Job) -> Ticket {
        let ticket = self.number();
        let close = matches!(job, Job::Close);
        let sent = self.decks.get(&deck).is_some_and(|d| d.jobs.send((ticket, job)).is_ok());
        if !sent {
            // Closing a closed device is no error in the browser.
            self.filed.file(ticket, if close { Ok(()) } else { Err(CLOSED.into()) });
        }
        if close {
            // The handle hears nothing more; its thread ends once the calls before it have.
            self.decks.remove(&deck);
            lock(&self.filed.heard).remove(&deck);
        }
        ticket
    }

    pub fn fill_key(&mut self, deck: u64, key: u32, rgb: [f64; 3]) -> Ticket {
        self.call(deck, Job::Key(key, rgb))
    }

    pub fn fill_panel(&mut self, deck: u64, rgba: &[u8]) -> Ticket {
        self.call(deck, Job::Panel(rgba.to_vec()))
    }

    pub fn clear(&mut self, deck: u64) -> Ticket {
        self.call(deck, Job::Clear)
    }

    pub fn close(&mut self, deck: u64) -> Ticket {
        self.call(deck, Job::Close)
    }

    pub fn done(&mut self, ticket: Ticket) -> Option<Result<(), String>> {
        lock(&self.filed.done).remove(&ticket)
    }

    pub fn wait(&mut self, ticket: Ticket) -> Result<(), String> {
        let done = lock(&self.filed.done);
        let (mut done, _) = self
            .filed
            .ended
            .wait_timeout_while(done, WAIT, |d| !d.contains_key(&ticket))
            .unwrap_or_else(PoisonError::into_inner);
        done.remove(&ticket).unwrap_or_else(|| Err("the deck didn't answer".into()))
    }
}

impl Drop for LiveHid {
    fn drop(&mut self) {
        for (_, mut open) in self.decks.drain() {
            let _ = open.jobs.send((0, Job::Close));
            if let Some(t) = open.thread.take() {
                let _ = t.join();
            }
        }
    }
}

/// `encodeJPEG`: the browser's canvas at quality 0.9.
fn jpeg(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let mut out = Vec::new();
    let encoded = jpeg_encoder::Encoder::new(&mut out, 90).encode(
        rgba,
        width as u16,
        height as u16,
        jpeg_encoder::ColorType::Rgba,
    );
    if encoded.is_err() {
        out.clear();
    }
    out
}

/// What a deck's thread needs of its device (a test gives it a fake).
trait Port {
    fn write(&self, report: &[u8]) -> Result<(), String>;
    fn feature(&self, report: &[u8]) -> Result<(), String>;
    /// An input report, its id first, if one comes within `ms`.
    fn read(&self, into: &mut [u8], ms: i32) -> Result<usize, String>;
}

impl Port for HidDevice {
    fn write(&self, report: &[u8]) -> Result<(), String> {
        HidDevice::write(self, report).map(|_| ()).map_err(|e| e.to_string())
    }
    fn feature(&self, report: &[u8]) -> Result<(), String> {
        self.send_feature_report(report).map_err(|e| e.to_string())
    }
    fn read(&self, into: &mut [u8], ms: i32) -> Result<usize, String> {
        self.read_timeout(into, ms).map_err(|e| e.to_string())
    }
}

/// A call's reports, sent in order (a feature report padded, then a millisecond's rest, as the
/// wrapper does for decks that balk at them back to back).
fn act(device: &impl Port, driver: &Driver, lengths: &HashMap<u8, usize>, job: Job) -> Result<(), String> {
    let mut encode = jpeg;
    let writes = match job {
        Job::Key(key, rgb) => driver.fill_key_color(key, rgb, &mut encode)?,
        Job::Panel(rgba) => driver.fill_panel(&rgba, &mut encode)?,
        Job::Clear => driver.clear_panel(&mut encode),
        Job::Close => return Ok(()),
    };
    for w in writes {
        match w {
            Write::Feature(bytes) => {
                device.feature(&pad_feature(bytes, lengths))?;
                std::thread::sleep(Duration::from_millis(1));
            }
            Write::Report(bytes) => {
                device.write(&bytes)?;
            }
        }
    }
    Ok(())
}

/// A deck's thread: its calls in order, its keys between them, until it's closed. A deck that
/// can't be read (unplugged) is heard no more; its calls fail as they're made.
fn run(
    device: &impl Port,
    mut driver: Driver,
    lengths: &HashMap<u8, usize>,
    jobs: &Receiver<(Ticket, Job)>,
    filed: &Filed,
    handle: u64,
) {
    let mut reading = true;
    let mut report = [0u8; 1024];
    loop {
        let next = if reading {
            jobs.try_recv().map_err(|e| match e {
                TryRecvError::Empty => RecvTimeoutError::Timeout,
                TryRecvError::Disconnected => RecvTimeoutError::Disconnected,
            })
        } else {
            jobs.recv_timeout(WAIT)
        };
        match next {
            Ok((ticket, job)) => {
                let close = matches!(job, Job::Close);
                let result = act(device, &driver, lengths, job);
                if ticket != 0 {
                    filed.file(ticket, result);
                }
                if close {
                    lock(&filed.heard).remove(&handle);
                    return;
                }
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {}
        }
        if !reading {
            continue;
        }
        match device.read(&mut report, LISTEN) {
            Ok(0) => {}
            Ok(n) => {
                let keys = driver.input(report[0], &report[1..n]);
                if !keys.is_empty() {
                    let mut heard = lock(&filed.heard);
                    let heard = heard.entry(handle).or_default();
                    heard.extend(
                        keys.into_iter().map(|(k, down)| if down { DeckEvent::Down(k) } else { DeckEvent::Up(k) }),
                    );
                }
            }
            Err(_) => reading = false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    #[test]
    fn without_a_deck_named_the_chooser_is_cancelled_and_calls_fail() {
        let mut hid = LiveHid::new(None);
        assert!(!hid.chosen_up_front());
        assert_eq!(hid.request(), None);
        let t = hid.list();
        assert_eq!(hid.listed(t), Some(Vec::new()));
        let t = hid.fill_key(7, 0, [1.0, 2.0, 3.0]);
        assert_eq!(hid.wait(t), Err(CLOSED.into()));
        let t = hid.close(7);
        assert_eq!(hid.done(t), Some(Ok(())));
        assert!(hid.events(7).is_empty());
    }

    #[test]
    fn key_images_are_baseline_jpeg_at_their_size() {
        let rgba = [200u8, 10, 10, 255].repeat(72 * 72);
        let bytes = jpeg(&rgba, 72, 72);
        assert_eq!(&bytes[..2], &[0xff, 0xd8]);
        // SOF0 (baseline): length, precision, height, width.
        let at = bytes.windows(2).position(|w| w == [0xff, 0xc0]).expect("a baseline frame");
        assert_eq!(&bytes[at + 5..at + 9], &[0, 72, 0, 72]);
    }

    /// A deck that keeps what it's sent, hands out the reports queued for it, and can be
    /// unplugged.
    #[derive(Default)]
    struct Fake {
        sent: Mutex<Vec<(bool, Vec<u8>)>>,
        reports: Mutex<VecDeque<Vec<u8>>>,
        gone: std::sync::atomic::AtomicBool,
    }

    impl Port for Arc<Fake> {
        fn write(&self, report: &[u8]) -> Result<(), String> {
            if self.gone.load(std::sync::atomic::Ordering::SeqCst) {
                return Err("device unplugged".into());
            }
            lock(&self.sent).push((false, report.to_vec()));
            Ok(())
        }
        fn feature(&self, report: &[u8]) -> Result<(), String> {
            lock(&self.sent).push((true, report.to_vec()));
            Ok(())
        }
        fn read(&self, into: &mut [u8], _ms: i32) -> Result<usize, String> {
            if self.gone.load(std::sync::atomic::Ordering::SeqCst) {
                return Err("device unplugged".into());
            }
            std::thread::sleep(Duration::from_millis(1));
            Ok(lock(&self.reports).pop_front().map_or(0, |r| {
                into[..r.len()].copy_from_slice(&r);
                r.len()
            }))
        }
    }

    fn wait_for(filed: &Filed, ticket: Ticket) -> Result<(), String> {
        let done = lock(&filed.done);
        let (mut done, _) = filed.ended.wait_timeout_while(done, WAIT, |d| !d.contains_key(&ticket)).unwrap();
        done.remove(&ticket).expect("filed")
    }

    #[test]
    fn a_decks_thread_makes_its_calls_in_order_and_hears_its_keys() {
        let fake = Arc::new(Fake::default());
        let filed = Arc::new(Filed::default());
        let (jobs, rx) = mpsc::channel();
        let thread = {
            let (fake, filed) = (fake.clone(), filed.clone());
            let lengths = HashMap::from([(3u8, 31usize)]);
            std::thread::spawn(move || run(&fake, Driver::for_product(0x0080).unwrap(), &lengths, &rx, &filed, 9))
        };
        jobs.send((1, Job::Key(2, [10.0, 20.0, 30.0]))).unwrap();
        jobs.send((2, Job::Key(40, [0.0, 0.0, 0.0]))).unwrap();
        jobs.send((3, Job::Clear)).unwrap();
        assert_eq!(wait_for(&filed, 1), Ok(()));
        assert_eq!(wait_for(&filed, 2), Err("Expected a valid keyIndex".into()));
        assert_eq!(wait_for(&filed, 3), Ok(()));
        {
            let sent = lock(&fake.sent);
            // Padded to the length the device describes, with the blue kept.
            let mut colour = vec![3, 6, 2, 10, 20, 30];
            colour.resize(32, 0);
            let mut clear = vec![3, 5, 0, 0, 0, 0];
            clear.resize(32, 0);
            assert_eq!(*sent, vec![(true, colour), (true, clear)]);
        }
        // Key 1 down (report 1, keys from the fourth byte), then up.
        let mut down = vec![1, 0, 0, 0, 0, 1];
        down.resize(512, 0);
        let mut up = down.clone();
        up[5] = 0;
        lock(&fake.reports).extend([down, up]);
        let heard = || lock(&filed.heard).get(&9).cloned().unwrap_or_default();
        let start = std::time::Instant::now();
        while heard().len() < 2 && start.elapsed() < WAIT {
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(heard(), vec![DeckEvent::Down(1), DeckEvent::Up(1)]);
        // Unplugged: heard no more, its calls fail, Close still ends it.
        fake.gone.store(true, std::sync::atomic::Ordering::SeqCst);
        jobs.send((4, Job::Panel(vec![0; 360 * 216 * 4]))).unwrap();
        assert_eq!(wait_for(&filed, 4), Err("device unplugged".into()));
        jobs.send((5, Job::Close)).unwrap();
        assert_eq!(wait_for(&filed, 5), Ok(()));
        thread.join().unwrap();
        assert!(!lock(&filed.heard).contains_key(&9));
    }
}
