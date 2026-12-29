//! Syphon, as Syphon.framework speaks it (its `SyphonServerBase`, `SyphonServerConnectionManager`,
//! `SyphonClientConnectionManager` and `SyphonServerDirectory`):
//!
//! - A server says it's there with a distributed notification, says so again whenever someone asks
//!   who is, and says when it goes.
//! - Its picture is an IOSurface any program can look up by number.
//! - It and each client have a message port named by their UUID. A client gives the server its own;
//!   the server then tells it the surface's number, each new frame, and that it's going.
//!
//! What's posted to everyone arrives on the main thread's run loop: see [`pump`].

use crate::{Picture, Source, swap_copy};
use dispatch2::{DispatchQueue, DispatchRetained};
use objc2::ClassType;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_core_foundation::{
    CFData, CFDictionary, CFMessagePort, CFMessagePortContext, CFNotificationCenter, CFNotificationName,
    CFNotificationSuspensionBehavior, CFRetained, CFRunLoop, CFString, kCFRunLoopDefaultMode,
};
use objc2_foundation::{
    NSArray, NSData, NSDictionary, NSKeyedArchiver, NSKeyedUnarchiver, NSNumber, NSObject, NSProcessInfo, NSString,
    NSUUID,
};
use objc2_io_surface::{
    IOSurfaceLockOptions, IOSurfaceRef, kIOSurfaceBytesPerElement, kIOSurfaceHeight, kIOSurfacePixelFormat,
    kIOSurfaceWidth,
};
use std::collections::BTreeMap;
use std::ffi::c_void;
use std::ptr::{NonNull, null, null_mut};
use std::sync::mpsc::{self, Sender as Queue};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

pub const NAME: &str = "Syphon";

const ASK: &str = "info.v002.Syphon.ServerAnnounceRequest";
const ANNOUNCE: &str = "info.v002.Syphon.ServerAnnounce";
const RETIRE: &str = "info.v002.Syphon.ServerRetire";
const UPDATE: &str = "info.v002.Syphon.ServerUpdate";

const KEY_VERSION: &str = "SyphonServerDescriptionDictionaryVersionKey";
const KEY_UUID: &str = "SyphonServerDescriptionUUIDKey";
const KEY_NAME: &str = "SyphonServerDescriptionNameKey";
const KEY_APP: &str = "SyphonServerDescriptionAppNameKey";
const KEY_SURFACES: &str = "SyphonServerDescriptionSurfacesKey";

// What a client tells a server…
const ADD_INFO: i32 = 0;
const ADD_FRAMES: i32 = 1;
const REMOVE_INFO: i32 = 2;
const REMOVE_FRAMES: i32 = 3;
// …and a server its clients.
const NEW_FRAME: i32 = 1;
const SURFACE: i32 = 2;
const RETIRED: i32 = 3;

/// `kCVPixelFormatType_32BGRA`.
const BGRA: i32 = i32::from_be_bytes(*b"BGRA");
/// How long a client may take to hear a message before it's passed over, in seconds.
const PATIENCE: f64 = 1.0;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn new_uuid() -> String {
    format!("info.v002.Syphon.{}", NSUUID::new().UUIDString())
}

// ---- Messages ----

enum Payload {
    None,
    Text(String),
    Number(u32),
}

fn archived(payload: &Payload) -> Option<Retained<NSData>> {
    let object: Retained<AnyObject> = match payload {
        Payload::None => return None,
        Payload::Text(t) => Retained::into_super(Retained::into_super(NSString::from_str(t))),
        Payload::Number(n) => Retained::into_super(Retained::into_super(Retained::into_super(NSNumber::new_u32(*n)))),
    };
    // SAFETY: a string or a number can be archived.
    unsafe { NSKeyedArchiver::archivedDataWithRootObject_requiringSecureCoding_error(&object, true) }.ok()
}

fn unarchived(data: &[u8]) -> Payload {
    if data.is_empty() {
        return Payload::None;
    }
    let data = NSData::with_bytes(data);
    // Any program can send to a port: strings and numbers are all that's taken from one.
    // SAFETY: the classes are the ones asked for.
    if let Ok(o) = unsafe { NSKeyedUnarchiver::unarchivedObjectOfClass_fromData_error(NSString::class(), &data) }
        && let Ok(s) = o.downcast::<NSString>()
    {
        return Payload::Text(s.to_string());
    }
    // SAFETY: as above.
    if let Ok(o) = unsafe { NSKeyedUnarchiver::unarchivedObjectOfClass_fromData_error(NSNumber::class(), &data) }
        && let Ok(n) = o.downcast::<NSNumber>()
    {
        return Payload::Number(n.as_u32());
    }
    Payload::None
}

/// A port by its owner's UUID. Messages to it go in turn from a thread of its own, since one that
/// isn't listening holds its sender up.
struct Remote {
    queue: Queue<(i32, Payload)>,
    gone: Arc<Mutex<bool>>,
}

impl Remote {
    fn to(uuid: &str) -> Remote {
        let (queue, messages) = mpsc::channel::<(i32, Payload)>();
        let gone = Arc::new(Mutex::new(false));
        let (name, over) = (uuid.to_owned(), gone.clone());
        std::thread::spawn(move || {
            if let Some(port) = CFMessagePort::new_remote(None, Some(&CFString::from_str(&name))) {
                let mut next = None;
                while let Some((kind, payload)) = next.take().or_else(|| messages.recv().ok()) {
                    // Frames that piled up meanwhile are one: the surface holds the newest.
                    while kind == NEW_FRAME && matches!(payload, Payload::None) {
                        match messages.try_recv() {
                            Ok((NEW_FRAME, Payload::None)) => {}
                            other => {
                                next = other.ok();
                                break;
                            }
                        }
                    }
                    let data = archived(&payload);
                    let data = data.as_deref().map(|d| CFData::from_bytes(&d.to_vec()));
                    // SAFETY: no reply is asked for, so none is written.
                    unsafe { port.send_request(kind, data.as_deref(), PATIENCE, 0.0, None, null_mut()) };
                    if !port.is_valid() {
                        break;
                    }
                }
            }
            *lock(&over) = true;
        });
        Remote { queue, gone }
    }
    fn send(&self, kind: i32, payload: Payload) {
        let _ = self.queue.send((kind, payload));
    }
    fn gone(&self) -> bool {
        *lock(&self.gone)
    }
}

type Heard = Box<dyn Fn(i32, Payload) + Send + Sync>;

/// This side's port: what's sent to it is heard on a queue of its own.
struct Local {
    port: CFRetained<CFMessagePort>,
    queue: DispatchRetained<DispatchQueue>,
    /// The port's `info`. Freed once the port hears no more.
    heard: *mut Heard,
}

// SAFETY: a CFMessagePort may be used from any thread, and `heard` is Send + Sync.
unsafe impl Send for Local {}
// SAFETY: as above.
unsafe impl Sync for Local {}

unsafe extern "C-unwind" fn received(
    _port: *mut CFMessagePort,
    kind: i32,
    data: *const CFData,
    info: *mut c_void,
) -> *const CFData {
    // SAFETY: `info` is the port's `Heard`, which outlives it, and `data` is this call's.
    let (heard, data) = unsafe { (&*info.cast::<Heard>(), data.as_ref()) };
    heard(kind, data.map_or(Payload::None, |d| unarchived(&d.to_vec())));
    null()
}

impl Local {
    fn named(uuid: &str, heard: Heard) -> Result<Local, String> {
        let heard = Box::into_raw(Box::new(heard));
        let mut context =
            CFMessagePortContext { version: 0, info: heard.cast(), retain: None, release: None, copyDescription: None };
        // SAFETY: the context is copied, and `heard` outlives the port (see `drop`).
        let port = unsafe {
            CFMessagePort::new_local(None, Some(&CFString::from_str(uuid)), Some(received), &mut context, null_mut())
        };
        let Some(port) = port else {
            // SAFETY: nothing else has it.
            drop(unsafe { Box::from_raw(heard) });
            return Err("Syphon: the system gave no message port".into());
        };
        let queue = DispatchQueue::new("design.latch.syphon", None);
        // SAFETY: the port has no run loop source.
        unsafe { port.set_dispatch_queue(Some(&queue)) };
        Ok(Local { port, queue, heard })
    }
}

impl Drop for Local {
    fn drop(&mut self) {
        self.port.invalidate();
        // A message being heard ends first. (Nothing drops a port from its own queue.)
        self.queue.exec_sync(|| {});
        // SAFETY: the port is invalid and its queue empty, so nothing hears with it any more.
        drop(unsafe { Box::from_raw(self.heard) });
    }
}

// ---- Who's there ----

#[derive(Default)]
struct Directory {
    /// The servers heard of, by UUID.
    found: BTreeMap<String, Source>,
    /// This program's own, by UUID, with their names: said again when someone asks.
    ours: BTreeMap<String, String>,
}

static DIRECTORY: OnceLock<Mutex<Directory>> = OnceLock::new();

fn directory() -> &'static Mutex<Directory> {
    DIRECTORY.get_or_init(|| {
        if let Some(center) = CFNotificationCenter::distributed_center() {
            for name in [ASK, ANNOUNCE, UPDATE, RETIRE] {
                // SAFETY: `told` needs no observer, and stays.
                unsafe {
                    center.add_observer(
                        null(),
                        Some(told),
                        Some(&CFString::from_str(name)),
                        null(),
                        CFNotificationSuspensionBehavior::DeliverImmediately,
                    );
                }
            }
        }
        post(ASK, None, None);
        Mutex::default()
    })
}

fn post(name: &str, uuid: Option<&str>, info: Option<&NSDictionary<NSString, AnyObject>>) {
    let Some(center) = CFNotificationCenter::distributed_center() else { return };
    let object = uuid.map(CFString::from_str);
    let object = object.as_ref().map_or(null(), |o| CFRetained::as_ptr(o).as_ptr().cast_const().cast());
    // SAFETY: an NSDictionary is a CFDictionary, and both live through the call.
    unsafe {
        let info = info.map(|i| &*std::ptr::from_ref(i).cast::<CFDictionary>());
        center.post_notification(Some(&CFString::from_str(name)), object, info, true);
    }
}

fn app_name() -> String {
    NSProcessInfo::processInfo().processName().to_string()
}

fn description(uuid: &str, name: &str) -> Retained<NSDictionary<NSString, AnyObject>> {
    let s = |t: &str| -> Retained<AnyObject> { Retained::into_super(Retained::into_super(NSString::from_str(t))) };
    let surface = NSDictionary::<NSString, AnyObject>::from_retained_objects(
        &[&*NSString::from_str("SyphonSurfaceType")],
        &[s("SyphonSurfaceTypeIOSurface")],
    );
    let surfaces: Retained<AnyObject> =
        Retained::into_super(Retained::into_super(NSArray::from_retained_slice(&[surface])));
    let version: Retained<AnyObject> =
        Retained::into_super(Retained::into_super(Retained::into_super(NSNumber::new_u32(0))));
    let keys = [KEY_VERSION, KEY_NAME, KEY_UUID, KEY_APP, KEY_SURFACES].map(NSString::from_str);
    let keys: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
    NSDictionary::from_retained_objects(&keys, &[version, s(name), s(uuid), s(&app_name()), surfaces])
}

unsafe extern "C-unwind" fn told(
    _center: *mut CFNotificationCenter,
    _observer: *mut c_void,
    name: *const CFNotificationName,
    _object: *const c_void,
    info: *const CFDictionary,
) {
    // SAFETY: both are this call's.
    let (Some(name), info) =
        (unsafe { name.as_ref() }, unsafe { info.cast::<NSDictionary<NSObject, NSObject>>().as_ref() })
    else {
        return;
    };
    let name = name.to_string();
    if name == ASK {
        let ours = lock(directory()).ours.clone();
        for (uuid, name) in ours {
            post(ANNOUNCE, Some(&uuid), Some(&description(&uuid, &name)));
        }
        return;
    }
    let text = |key: &str| -> Option<String> {
        let value = info?.objectForKey(&NSString::from_str(key))?;
        value.downcast_ref::<NSString>().map(NSString::to_string)
    };
    let Some(id) = text(KEY_UUID) else { return };
    let mut directory = lock(directory());
    if name == RETIRE {
        directory.found.remove(&id);
    } else {
        let source =
            Source { id: id.clone(), name: text(KEY_NAME).unwrap_or_default(), app: text(KEY_APP).unwrap_or_default() };
        directory.found.insert(id, source);
    }
}

/// The servers there are, as far as this program has heard. The first call asks who's there, and
/// they answer within a moment. One whose program crashed never says it went: its port is looked for.
pub fn sources() -> Vec<Source> {
    let mut directory = lock(directory());
    directory.found.retain(|id, _| CFMessagePort::new_remote(None, Some(&CFString::from_str(id))).is_some());
    directory.found.values().cloned().collect()
}

/// Hears what other programs announced since the last call, for a program whose main thread runs no
/// event loop (one with a window does). Call it there.
pub fn pump() {
    // SAFETY: the mode is a constant.
    let mode = unsafe { kCFRunLoopDefaultMode };
    CFRunLoop::run_in_mode(mode, 0.0, false);
}

// ---- Sending ----

#[derive(Default)]
struct Clients {
    info: BTreeMap<String, Arc<Remote>>,
    frames: BTreeMap<String, Arc<Remote>>,
    /// The surface's number, once there is one.
    surface: Option<u32>,
}

impl Clients {
    fn hear(&mut self, kind: i32, payload: Payload) {
        let Payload::Text(uuid) = payload else { return };
        match kind {
            ADD_INFO => {
                let client = Arc::new(Remote::to(&uuid));
                if let Some(n) = self.surface {
                    client.send(SURFACE, Payload::Number(n));
                }
                self.info.insert(uuid, client);
            }
            ADD_FRAMES => {
                let client = self.info.get(&uuid).cloned().unwrap_or_else(|| Arc::new(Remote::to(&uuid)));
                if self.surface.is_some() {
                    client.send(NEW_FRAME, Payload::None);
                }
                self.frames.insert(uuid, client);
            }
            REMOVE_INFO => {
                self.info.remove(&uuid);
            }
            REMOVE_FRAMES => {
                self.frames.remove(&uuid);
            }
            _ => {}
        }
    }
}

/// A picture this program shares, there for others until it's dropped.
pub struct Sender {
    uuid: String,
    clients: Arc<Mutex<Clients>>,
    surface: Option<CFRetained<IOSurfaceRef>>,
    /// The picture as the surface has it, made here first: others read the surface as it's written, so
    /// that's one quick copy.
    ready: Vec<u8>,
    _port: Local,
}

// SAFETY: an IOSurface may be used from any thread.
unsafe impl Send for Sender {}

impl Sender {
    pub fn new(name: &str) -> Result<Sender, String> {
        let uuid = new_uuid();
        let clients = Arc::new(Mutex::new(Clients::default()));
        let theirs = clients.clone();
        let port = Local::named(&uuid, Box::new(move |kind, payload| lock(&theirs).hear(kind, payload)))?;
        lock(directory()).ours.insert(uuid.clone(), name.to_owned());
        post(ANNOUNCE, Some(&uuid), Some(&description(&uuid, name)));
        Ok(Sender { uuid, clients, surface: None, ready: Vec::new(), _port: port })
    }

    /// Someone is looking: there's no need to make pictures otherwise.
    pub fn watched(&self) -> bool {
        let mut clients = lock(&self.clients);
        clients.info.retain(|_, c| !c.gone());
        clients.frames.retain(|_, c| !c.gone());
        !clients.info.is_empty()
    }

    /// Shares a picture. Syphon's have their bottom row first, as OpenGL's do; `flip` is for a
    /// program that shows them upside down.
    pub fn send(&mut self, width: u32, height: u32, rgba: &[u8], flip: bool) -> Result<(), String> {
        let (w, h) = (width as usize, height as usize);
        if w == 0 || h == 0 || rgba.len() < w * h * 4 {
            return Err("Syphon: a picture without its pixels".into());
        }
        let fits = self.surface.as_ref().is_some_and(|s| s.width() == w && s.height() == h);
        if !fits {
            self.surface = Some(new_surface(width, height)?);
        }
        let surface = self.surface.as_ref().expect("made above");
        let row = surface.bytes_per_row();
        self.ready.resize(row * h, 0);
        swap_copy(rgba, w * 4, &mut self.ready, row, w, h, !flip);
        // SAFETY: locked for writing, and unlocked below.
        if unsafe { surface.lock(IOSurfaceLockOptions::empty(), null_mut()) } != 0 {
            return Err("Syphon: the picture's memory couldn't be locked".into());
        }
        // SAFETY: a locked surface has `row` bytes for each of its `h` rows, and `ready` as many.
        unsafe { self.ready.as_ptr().copy_to_nonoverlapping(surface.base_address().as_ptr().cast::<u8>(), row * h) };
        // SAFETY: locked above.
        unsafe { surface.unlock(IOSurfaceLockOptions::empty(), null_mut()) };

        let mut clients = lock(&self.clients);
        if !fits {
            let id = surface.id();
            clients.surface = Some(id);
            for c in clients.info.values() {
                c.send(SURFACE, Payload::Number(id));
            }
        }
        for c in clients.frames.values() {
            c.send(NEW_FRAME, Payload::None);
        }
        Ok(())
    }
}

fn new_surface(width: u32, height: u32) -> Result<CFRetained<IOSurfaceRef>, String> {
    let n = |v: i32| NSNumber::new_i32(v);
    // Deprecated for privacy, since any program can look a global surface up: which is what's wanted.
    #[allow(deprecated)]
    // SAFETY: a constant.
    let global = unsafe { objc2_io_surface::kIOSurfaceIsGlobal };
    // SAFETY: the keys are constants, and a CFString is an NSString.
    let keys = unsafe {
        [global, kIOSurfaceWidth, kIOSurfaceHeight, kIOSurfacePixelFormat, kIOSurfaceBytesPerElement]
            .map(|k| &*std::ptr::from_ref::<CFString>(k).cast::<NSString>())
    };
    let size = |v: u32| i32::try_from(v).map_err(|_| "Syphon: a picture too big to share".to_owned());
    // (global takes a boolean: a number leaves the surface this program's own)
    let properties = NSDictionary::from_retained_objects(
        &keys,
        &[NSNumber::new_bool(true), n(size(width)?), n(size(height)?), n(BGRA), n(4)],
    );
    // SAFETY: an NSDictionary is a CFDictionary, and holds what IOSurfaceCreate takes.
    unsafe { IOSurfaceRef::new(&*Retained::as_ptr(&properties).cast::<CFDictionary>()) }
        .ok_or_else(|| "Syphon: the system gave no memory for the picture".into())
}

impl Drop for Sender {
    fn drop(&mut self) {
        let name = lock(directory()).ours.remove(&self.uuid).unwrap_or_default();
        for c in lock(&self.clients).info.values() {
            c.send(RETIRED, Payload::None);
        }
        post(RETIRE, Some(&self.uuid), Some(&description(&self.uuid, &name)));
    }
}

// ---- Receiving ----

#[derive(Default)]
struct Incoming {
    surface: Option<u32>,
    /// A picture was finished since the last was taken.
    fresh: bool,
    retired: bool,
}

/// Another program's picture, being watched.
pub struct Receiver {
    uuid: String,
    server: Remote,
    incoming: Arc<Mutex<Incoming>>,
    /// The surface it's in, by number.
    surface: Option<(u32, CFRetained<IOSurfaceRef>)>,
    /// The surface's bytes, copied out in one go before they're read.
    raw: Vec<u8>,
    _port: Local,
}

// SAFETY: an IOSurface may be used from any thread.
unsafe impl Send for Receiver {}

impl Receiver {
    pub fn open(source: &Source) -> Result<Receiver, String> {
        let uuid = new_uuid();
        let incoming = Arc::new(Mutex::new(Incoming::default()));
        let into = incoming.clone();
        let port = Local::named(
            &uuid,
            Box::new(move |kind, payload| {
                let mut into = lock(&into);
                match (kind, payload) {
                    (SURFACE, Payload::Number(n)) => into.surface = Some(n),
                    (RETIRED, _) => into.retired = true,
                    (NEW_FRAME, _) => into.fresh = true,
                    _ => {}
                }
            }),
        )?;
        let server = Remote::to(&source.id);
        server.send(ADD_INFO, Payload::Text(uuid.clone()));
        server.send(ADD_FRAMES, Payload::Text(uuid.clone()));
        Ok(Receiver { uuid, server, incoming, surface: None, raw: Vec::new(), _port: port })
    }

    /// Its program still shares it.
    pub fn alive(&self) -> bool {
        !lock(&self.incoming).retired && !self.server.gone()
    }

    /// The newest picture, unless it's the one taken last. (Nothing in Syphon keeps a program from
    /// writing one while it's read: a copy that was written over is left for the next call.)
    pub fn take(&mut self, flip: bool) -> Option<Picture> {
        let number = {
            let mut incoming = lock(&self.incoming);
            if !std::mem::take(&mut incoming.fresh) {
                return None;
            }
            incoming.surface?
        };
        if self.surface.as_ref().is_none_or(|(n, _)| *n != number) {
            self.surface = Some((number, IOSurfaceRef::lookup(number)?));
        }
        let surface = &self.surface.as_ref()?.1;
        // (it changes as a write starts)
        let seed = surface.seed();
        if surface.pixel_format() != BGRA as u32 {
            return None;
        }
        // SAFETY: locked for reading, which leaves its seed, and unlocked below.
        if unsafe { surface.lock(IOSurfaceLockOptions::ReadOnly, null_mut()) } != 0 {
            return None;
        }
        let (w, h, row) = (surface.width(), surface.height(), surface.bytes_per_row());
        let base: NonNull<c_void> = surface.base_address();
        self.raw.resize(row * h, 0);
        // SAFETY: a locked surface has `row` bytes for each of its `h` rows, and `raw` as many.
        unsafe { base.as_ptr().cast_const().cast::<u8>().copy_to_nonoverlapping(self.raw.as_mut_ptr(), row * h) };
        // SAFETY: locked above.
        unsafe { surface.unlock(IOSurfaceLockOptions::ReadOnly, null_mut()) };
        if surface.seed() != seed {
            // Its own message comes when it's finished.
            return None;
        }
        let mut rgba = vec![0; w * h * 4];
        swap_copy(&self.raw, row, &mut rgba, w * 4, w, h, !flip);
        Some(Picture { width: u32::try_from(w).ok()?, height: u32::try_from(h).ok()?, rgba })
    }
}

impl Drop for Receiver {
    fn drop(&mut self) {
        self.server.send(REMOVE_FRAMES, Payload::Text(self.uuid.clone()));
        self.server.send(REMOVE_INFO, Payload::Text(self.uuid.clone()));
    }
}
