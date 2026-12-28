//! 3D Model's files where the host has no page: glTF and GLB read here, the rest by three.js's
//! own loaders, which the host runs ([`Net::model_parse`]).
//!
//! The load runs as the browser's promises do, between frames: FileLoader's fetch (`loading`,
//! three's module-level table, shared by every load of a URL and kept across Stop), then
//! [`gltf::read`] and the buffers it names (fetched the same way, or a `data:` one decoded where
//! it is), then the meshes packed with Draco, then [`gltf::make`]. The reading, the unpacking and
//! the building are done beside the frame, as the host decodes the pictures. A load the node has moved on from
//! (a new URL, Stop, delete) still runs to its end and is let go of, as the TypeScript's superseded
//! token is. Requests go to the host's page (`Net::page_url`): a relative URL like
//! `/samples/clip-demo.gltf` is the site's.
//!
//! An OBJ, FBX or USD file is fetched the same way, read off the frame, and its pictures asked for
//! as its loader asks ([`Parsed`]).
//!
//! Avatar and Motion, which fetch their files themselves, have them read here too ([`Models::open`]).

use super::parsed::{Late, Parsed};
use super::{gltf, model_format_of};
use crate::aside::{Aside, Lost};
use crate::data_url::data_url;
use latch_core::Ctx;
use latch_core::model_file::ModelFormat;
use latch_core::net::{Fetched, Net, NoNet, Picture, Request, Ticket};
use latch_core::shared::Shared;
use latch_core::three::{Three, id_of};
use latch_value::number::{number_to_string, to_js_string};
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Weak};

/// What the library answers for a file it doesn't have (`resolveFile`).
const NOT_IN_LIBRARY: &str = "the file isn't in this browser's library";
/// What a fetch that couldn't be made fails with.
const FAILED_FETCH: &str = "Failed to fetch";

/// A file's Draco meshes, unpacked off the frame.
enum Unpacking {
    /// Waiting for the buffers they're in.
    Buffers,
    Going(Aside<gltf::Unpacked>),
    Done,
}

/// Where a load is.
enum Stage {
    /// Waiting for the library's URL for a file.
    Asset(Ticket),
    /// Waiting for the file at this URL (FileLoader's key, the URL as asked for).
    File(String),
    /// Here already (a `data:` URL): read at the next pump.
    Arrived(Vec<u8>),
    /// A glTF being read, beside the frame.
    Reading(Aside<Result<(gltf::Doc, gltf::Plan), String>>),
    /// Read; waiting for what it names.
    Gathering(Box<Gathering>),
    /// Everything here, being built beside the frame.
    Building(Aside<gltf::Made>),
    /// Being read by three.js's own loader.
    Parsing(Ticket),
    /// Read by it; waiting for its pictures, if its loader does.
    Parsed(Box<Parsed>),
    Failed(String),
}

/// A glTF that's read, and what it names so far.
struct Gathering {
    doc: gltf::Doc,
    have: gltf::Buffers,
    /// The buffers still to come: each one's number, URL and `uri`.
    waiting: Vec<(usize, String, Value)>,
    pictures: Vec<Pic>,
    packed: Unpacking,
}

/// A picture of the model's (`loadImageSource`): fetched (ImageBitmapLoader's `fetch`, not
/// FileLoader's), then decoded (`createImageBitmap` of the response's blob, whatever its status),
/// or decoded from a `data:` URL or a buffer view once its buffer is here.
struct Pic {
    ask: gltf::PictureAsk,
    state: PicState,
}

enum PicState {
    /// In a buffer view whose buffer isn't here yet.
    Buffer,
    Fetch(Ticket),
    Decode(Ticket),
    /// The bitmap, or none (the fetch or the decode failed: the texture is null).
    Done(Option<Picture>),
}

/// Whose load it is.
enum Whose {
    /// A 3D Model's: handed to the node as it ends, if it still wants this one.
    Model { node: String, token: u64 },
    /// One [`Models::open`] gave out: kept for its holder to take, for as long as there is one.
    Held(Weak<()>),
}

/// A load its holder takes itself ([`Models::take`]). Letting go of it lets go of the load.
pub(crate) struct Held(Arc<()>);

impl Whose {
    fn is(&self, held: &Held) -> bool {
        matches!(self, Whose::Held(w) if std::ptr::eq(w.as_ptr(), Arc::as_ptr(&held.0)))
    }

    /// Whether its holder has moved on.
    fn gone(&self) -> bool {
        matches!(self, Whose::Held(w) if w.strong_count() == 0)
    }
}

/// What reads a file.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Reader {
    /// GLTFLoader.
    Gltf,
    /// GLTFLoader with three-vrm's plugins.
    Vrm,
    /// One of three.js's others, run by the host.
    Three(ModelFormat),
}

struct Job {
    whose: Whose,
    reader: Reader,
    /// The path buffers resolve against (`extractUrlBase(url)`).
    base: String,
    stage: Stage,
}

/// A load that has ended, for its node to take if it still wants it.
struct Settled {
    node: String,
    token: u64,
    result: Result<Built, String>,
}

/// A model's parts, all here.
pub(crate) enum Built {
    Gltf(Box<gltf::Made>),
    Parsed(Box<Parsed>),
}

/// FileLoader's `loading` (each URL being fetched: as asked for, as requested, its ticket) and
/// the loads under way. Stop leaves both: three's table is module-level, and a superseded load
/// still finishes.
#[derive(Default)]
pub struct Models {
    files: Vec<(String, String, Ticket)>,
    jobs: Vec<Job>,
    /// Models in the store whose pictures are still loading.
    late: Vec<Late>,
}

impl Shared for Models {}

/// `new Request(url)` on the host's page: `url` resolved against it.
fn absolute(net: &mut dyn Net, url: &str) -> Result<String, String> {
    let page = net.page_url();
    url::Url::parse(&page)
        .and_then(|p| p.join(url))
        .map(|u| u.to_string())
        .map_err(|_| format!("Failed to parse URL from {url}"))
}

fn is_data(url: &str) -> bool {
    url.get(..5).is_some_and(|h| h.eq_ignore_ascii_case("data:"))
}

/// The pictures in a buffer view whose buffer is here, decoded (a blob of the picture's
/// `mimeType`); a view three can't slice leaves its texture null.
fn decode_views(doc: &gltf::Doc, have: &gltf::Buffers, pictures: &mut [Pic], net: &mut dyn Net) {
    for p in pictures.iter_mut().filter(|p| matches!(p.state, PicState::Buffer)) {
        let gltf::PictureFrom::View { view, buffer, mime } = &p.ask.from else { continue };
        if !(have.contains_key(buffer) || (*buffer == 0 && doc.has_body())) {
            continue;
        }
        p.state = match gltf::view_bytes(doc, have, *view) {
            Ok(bytes) => {
                let kind = if matches!(mime, Value::Undefined) { String::new() } else { to_js_string(mime) };
                PicState::Decode(net.bitmap_decode(&gltf::blob_type(&kind), &bytes))
            }
            Err(_) => PicState::Done(None),
        };
    }
}

/// A read load's packed meshes moved on: begun once every buffer is here, and handed to the file.
fn unpack(doc: &mut gltf::Doc, have: &gltf::Buffers, packed: &mut Unpacking, net: &mut dyn Net) {
    if matches!(packed, Unpacking::Buffers) {
        let meshes = doc.packed(have);
        *packed = if meshes.is_empty() {
            Unpacking::Done
        } else {
            Unpacking::Going(Aside::start(net, move || meshes.unpack()))
        };
    }
    if let Unpacking::Going(going) = packed {
        match going.answer() {
            None => return,
            Some(Ok(meshes)) => doc.unpacked(meshes),
            // The build does it, and says why it can't.
            Some(Err(Lost)) => {}
        }
        *packed = Unpacking::Done;
    }
}

/// A read load with every buffer here, its meshes unpacked and every picture's decode ended: built.
fn ready(stage: &mut Stage, net: &mut dyn Net) {
    let Stage::Gathering(gathering) = stage else { return };
    let Gathering { doc, have, waiting, pictures, packed } = &mut **gathering;
    if !waiting.is_empty() {
        return;
    }
    unpack(doc, have, packed, net);
    if !matches!(packed, Unpacking::Done) || pictures.iter().any(|p| !matches!(p.state, PicState::Done(_))) {
        return;
    }
    let Stage::Gathering(gathering) = std::mem::replace(stage, Stage::Failed(String::new())) else {
        unreachable!("matched above")
    };
    let Gathering { doc, have, pictures, .. } = *gathering;
    let pictures: HashMap<_, _> = pictures
        .into_iter()
        .map(|p| match p.state {
            PicState::Done(end) => (p.ask.source, end),
            _ => unreachable!("all done"),
        })
        .collect();
    *stage = Stage::Building(Aside::start(net, move || gltf::make(doc, &have, &pictures)));
}

/// `GLTFLoader.parse`'s message for a buffer that didn't load.
fn buffer_failed(uri: &Value) -> String {
    format!("THREE.GLTFLoader: Failed to load buffer \"{}\".", to_js_string(uri))
}

impl Models {
    /// `FileLoader.load(key)`: joins a fetch of the same URL under way, else starts one.
    fn load_file(&mut self, net: &mut dyn Net, key: &str) -> Result<(), String> {
        if self.files.iter().any(|f| f.0 == key) {
            return Ok(());
        }
        let url = absolute(net, key)?;
        let ticket = net.fetch_file(Request {
            url: url.clone(),
            method: Value::Str("GET".into()),
            headers: Value::object(Map::new()),
            body: None,
            timeout: Value::Undefined,
        });
        self.files.push((key.to_owned(), url, ticket));
        Ok(())
    }

    /// A load of a URL: `loadGLTF(url)`.
    fn start_url(&mut self, net: Option<&mut dyn Net>, job: (Whose, Reader), url: &str, base: String) {
        let (whose, reader) = job;
        let stage = if is_data(url) {
            match data_url(url) {
                Some((_, bytes)) => Stage::Arrived(bytes),
                None => Stage::Failed(FAILED_FETCH.into()),
            }
        } else {
            match net {
                Some(net) => match self.load_file(net, url) {
                    Ok(()) => Stage::File(url.to_owned()),
                    Err(m) => Stage::Failed(m),
                },
                None => Stage::Failed(FAILED_FETCH.into()),
            }
        };
        self.jobs.push(Job { whose, reader, base, stage });
    }

    /// A load that fails before it fetches anything (GLTFLoader's `load` throwing).
    fn fail(&mut self, (whose, reader): (Whose, Reader), message: &str) {
        let stage = Stage::Failed(message.into());
        self.jobs.push(Job { whose, reader, base: String::new(), stage });
    }

    /// `loader.parse(bytes, base)`: a file its holder fetched, read like the others, the files beside
    /// it fetched from `base`.
    pub(crate) fn open(&mut self, reader: Reader, bytes: Vec<u8>, base: String) -> Held {
        let held = Arc::new(());
        let whose = Whose::Held(Arc::downgrade(&held));
        self.jobs.push(Job { whose, reader, base, stage: Stage::Arrived(bytes) });
        Held(held)
    }

    /// `held`'s load, if it has ended.
    pub(crate) fn take(&mut self, held: &Held, net: Option<&mut dyn Net>) -> Option<Result<Built, String>> {
        let i = self.jobs.iter().position(|j| j.whose.is(held))?;
        match ended(self.jobs.remove(i), net) {
            Ok((_, result)) => Some(result),
            Err(job) => {
                self.jobs.insert(i, *job);
                None
            }
        }
    }

    /// A model in the store whose pictures are still on their way: filled in as they come.
    pub(crate) fn fill_later(&mut self, late: Option<Late>) {
        self.late.extend(late);
    }

    /// A load of a library file: its URL asked for first (`resolveFile`).
    fn start_file(&mut self, net: Option<&mut dyn Net>, (whose, reader): (Whose, Reader), file: &str) {
        let stage = match net {
            Some(net) => Stage::Asset(net.asset_ask(file)),
            None => Stage::Failed(NOT_IN_LIBRARY.into()),
        };
        self.jobs.push(Job { whose, reader, base: String::new(), stage });
    }

    /// What arrived since the last pump, taken as the browser's callbacks take it: the bitmaps
    /// decoded since the last frame first (so one asked for now is told next frame, as Chrome
    /// decodes between frames).
    pub(crate) fn pump(&mut self, net: &mut dyn Net) {
        self.jobs.retain_mut(|job| {
            let gone = job.whose.gone();
            if gone && let Stage::Parsed(parsed) = std::mem::replace(&mut job.stage, Stage::Failed(String::new())) {
                parsed.drop_pictures(net);
            }
            !gone
        });
        for job in &mut self.jobs {
            if let Stage::Gathering(gathering) = &mut job.stage {
                for p in &mut gathering.pictures {
                    if let PicState::Decode(t) = p.state
                        && let Some(end) = net.bitmap_decoded(t)
                    {
                        p.state = PicState::Done(end);
                    }
                }
            }
        }
        for i in 0..self.jobs.len() {
            if let Stage::Asset(t) = self.jobs[i].stage
                && let Some(answer) = net.asset_answer(t)
            {
                match answer {
                    Some(url) => {
                        self.jobs[i].base = gltf::extract_url_base(&url);
                        self.jobs[i].stage = if is_data(&url) {
                            data_url(&url).map_or(Stage::Failed(FAILED_FETCH.into()), |(_, b)| Stage::Arrived(b))
                        } else {
                            match self.load_file(net, &url) {
                                Ok(()) => Stage::File(url),
                                Err(m) => Stage::Failed(m),
                            }
                        };
                    }
                    None => self.jobs[i].stage = Stage::Failed(NOT_IN_LIBRARY.into()),
                }
            }
        }
        for i in 0..self.jobs.len() {
            if let Stage::Arrived(_) = self.jobs[i].stage {
                let Stage::Arrived(bytes) = std::mem::replace(&mut self.jobs[i].stage, Stage::Failed(String::new()))
                else {
                    unreachable!("matched above")
                };
                self.read(i, Ok(bytes), net);
            } else {
                self.planned(i, net);
            }
        }
        let mut arrived = Vec::new();
        self.files.retain(|(key, url, ticket)| match net.fetched(*ticket) {
            Some(f) => {
                arrived.push((key.clone(), url.clone(), f));
                false
            }
            None => true,
        });
        for (key, url, fetched) in arrived {
            // FileLoader: 200 or 0 is the file; anything else an `HttpError` (this host has no
            // status text to add).
            let result = match fetched {
                Fetched::Response { status, body, .. } if status == 200.0 || status == 0.0 => Ok(body),
                Fetched::Response { status, .. } => {
                    Err(format!("fetch for \"{url}\" responded with {}: ", number_to_string(status)))
                }
                Fetched::Failed(m) => Err(m),
                Fetched::TimedOut => Err("The operation was aborted.".into()),
            };
            for i in 0..self.jobs.len() {
                match &self.jobs[i].stage {
                    Stage::File(k) if *k == key => self.read(i, result.clone(), net),
                    Stage::Gathering(gathering) if gathering.waiting.iter().any(|w| w.1 == key) => {
                        self.buffer_arrived(i, &key, result.clone(), net);
                    }
                    _ => {}
                }
            }
        }
        // The pictures fetched: each response's blob decoded (an error page too: the decode
        // fails), a failed fetch's texture null.
        for job in &mut self.jobs {
            let Stage::Gathering(gathering) = &mut job.stage else { continue };
            for p in &mut gathering.pictures {
                if let PicState::Fetch(t) = p.state
                    && let Some(f) = net.fetched(t)
                {
                    p.state = match f {
                        Fetched::Response { content_type, body, .. } => {
                            PicState::Decode(net.bitmap_decode(&gltf::blob_type(&content_type), &body))
                        }
                        Fetched::Failed(_) | Fetched::TimedOut => PicState::Done(None),
                    };
                }
            }
        }
        for job in &mut self.jobs {
            if let Stage::Parsing(t) = job.stage
                && let Some(end) = net.model_parsed(t)
            {
                job.stage = end.map_or_else(Stage::Failed, |file| Stage::Parsed(Box::new(Parsed::ask(file, net))));
            }
            ready(&mut job.stage, net);
        }
    }

    /// The file arrived: read beside the frame.
    fn read(&mut self, i: usize, file: Result<Vec<u8>, String>, net: &mut dyn Net) {
        let reader = self.jobs[i].reader;
        if let Reader::Three(format) = reader {
            let parse = |bytes| Stage::Parsing(net.model_parse(format, bytes, &self.jobs[i].base));
            self.jobs[i].stage = file.map_or_else(Stage::Failed, parse);
            return;
        }
        self.jobs[i].stage = match file {
            Err(m) => Stage::Failed(m),
            Ok(bytes) => Stage::Reading(Aside::start(net, move || {
                let doc = gltf::read(&bytes)?;
                let doc = if reader == Reader::Vrm { doc.with_vrm_plugins() } else { doc };
                let plan = gltf::plan(&doc)?;
                Ok((doc, plan))
            })),
        };
        self.planned(i, net);
    }

    /// A glTF that's been read: its buffers and its pictures asked for.
    fn planned(&mut self, i: usize, net: &mut dyn Net) {
        let Stage::Reading(reading) = &self.jobs[i].stage else { return };
        let (doc, (buffers, asks)) = match reading.answer() {
            None => return,
            Some(Ok(Ok(read))) => read,
            Some(Ok(Err(m))) => {
                self.jobs[i].stage = Stage::Failed(m);
                return;
            }
            Some(Err(Lost)) => {
                self.jobs[i].stage = Stage::Failed("the file couldn't be read".into());
                return;
            }
        };
        let base = self.jobs[i].base.clone();
        let (mut have, mut waiting, mut failed) = (HashMap::new(), Vec::new(), None);
        for (b, uri) in buffers {
            let key = gltf::resolve_url(&uri, &base);
            if is_data(&key) {
                match data_url(&key) {
                    Some((_, bytes)) => {
                        have.insert(b, Arc::new(bytes));
                    }
                    None => failed = failed.or(Some(buffer_failed(&uri))),
                }
            } else {
                match self.load_file(net, &key) {
                    Ok(()) => waiting.push((b, key, uri)),
                    Err(m) => failed = failed.or(Some(m)),
                }
            }
        }
        if let Some(m) = failed {
            self.jobs[i].stage = Stage::Failed(m);
            return;
        }
        // The pictures: those beside the file fetched (a step after the buffers), then those
        // written into it decoded, then those in a buffer here already.
        let mut pictures: Vec<Pic> = asks.into_iter().map(|ask| Pic { ask, state: PicState::Buffer }).collect();
        for p in &mut pictures {
            if let gltf::PictureFrom::Uri(uri) = &p.ask.from {
                let key = gltf::resolve_url(uri, &base);
                p.state = if is_data(&key) {
                    match data_url(&key) {
                        Some((mime, bytes)) => PicState::Decode(net.bitmap_decode(&gltf::blob_type(&mime), &bytes)),
                        None => PicState::Done(None),
                    }
                } else {
                    PicState::Fetch(net.fetch_file(Request {
                        url: key,
                        method: Value::Undefined,
                        headers: Value::object(Map::new()),
                        body: None,
                        timeout: Value::Undefined,
                    }))
                };
            }
        }
        // (Fetches are logged in the order made, so the `data:` decodes, unlogged, can follow.)
        decode_views(&doc, &have, &mut pictures, net);
        let packed = Unpacking::Buffers;
        let mut stage = Stage::Gathering(Box::new(Gathering { doc, have, waiting, pictures, packed }));
        ready(&mut stage, net);
        self.jobs[i].stage = stage;
    }

    /// A buffer arrived (or didn't: the load fails with its `uri`).
    fn buffer_arrived(&mut self, i: usize, key: &str, file: Result<Vec<u8>, String>, net: &mut dyn Net) {
        let Stage::Gathering(gathering) = &mut self.jobs[i].stage else { return };
        let Gathering { doc, waiting, have, pictures, .. } = &mut **gathering;
        match file {
            Err(_) => {
                let uri = waiting.iter().find(|w| w.1 == key).map(|w| w.2.clone()).unwrap_or(Value::Undefined);
                self.jobs[i].stage = Stage::Failed(buffer_failed(&uri));
            }
            Ok(bytes) => {
                let bytes = Arc::new(bytes);
                for w in waiting.iter().filter(|w| w.1 == key) {
                    have.insert(w.0, bytes.clone());
                }
                waiting.retain(|w| w.1 != key);
                decode_views(doc, have, pictures, net);
            }
        }
    }

    /// 3D Model's loads that have ended, out of the table.
    fn take_settled(&mut self, mut net: Option<&mut dyn Net>) -> Vec<Settled> {
        let mut out = Vec::new();
        let mut kept = Vec::new();
        for job in self.jobs.drain(..) {
            if matches!(job.whose, Whose::Held(_)) {
                kept.push(job);
                continue;
            }
            match ended(job, net.as_deref_mut()) {
                Ok((Whose::Model { node, token }, result)) => out.push(Settled { node, token, result }),
                Ok((Whose::Held(_), _)) => unreachable!("kept above"),
                Err(job) => kept.push(*job),
            }
        }
        self.jobs = kept;
        out
    }
}

/// How a load ended, or the load back while it hasn't.
fn ended<'n>(mut job: Job, net: Option<&mut (dyn Net + 'n)>) -> Result<(Whose, Result<Built, String>), Box<Job>> {
    let here = match (&mut job.stage, net) {
        (Stage::Parsed(parsed), Some(net)) => parsed.ready(net),
        _ => true,
    };
    let result = match job.stage {
        Stage::Building(ref building) => match building.answer() {
            None => return Err(Box::new(job)),
            Some(Ok(made)) => Ok(Built::Gltf(Box::new(made))),
            Some(Err(Lost)) => Err("the model couldn't be built".into()),
        },
        Stage::Parsed(parsed) if here => Ok(Built::Parsed(parsed)),
        Stage::Failed(m) => Err(m),
        stage => return Err(Box::new(Job { stage, ..job })),
    };
    Ok((job.whose, result))
}

/// `withShadows` (services/visual/ThreeRenderer.ts): every mesh casts and takes shadows, like the primitives.
fn with_shadows(three: &mut Three, root: u32) {
    let mut stack = vec![root];
    while let Some(o) = stack.pop() {
        let Some(item) = three.get_mut(o) else { continue };
        stack.extend(item.children.iter().copied());
        if matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
            item.set("castShadow", Value::Bool(true));
            item.set("receiveShadow", Value::Bool(true));
        }
    }
}

/// `withWeights` (services/visual/ThreeRenderer.ts): copies of a mesh with morph targets get weights, all 0.
fn with_weights(three: &mut Three, root: u32) {
    let mut stack = vec![root];
    while let Some(o) = stack.pop() {
        let Some(item) = three.get(o) else { continue };
        stack.extend(item.children.iter().copied());
        if item.kind != "InstancedMesh" {
            continue;
        }
        let morphs = id_of(item.get("geometry")).and_then(|g| three.get(g)).map(|g| g.get("morphAttributes"));
        let targets = match morphs {
            Some(Value::Object(kinds)) => {
                kinds.values().next().map(|t| if let Value::Array(t) = t { t.len() } else { 0 })
            }
            _ => None,
        };
        let (Some(n), Some(item)) = (targets, three.get_mut(o)) else { continue };
        item.set("morphTargetInfluences", Value::array(vec![Value::Num(0.0); n]));
        let names = (0..n).map(|i| (i.to_string(), Value::Num(i as f64))).collect();
        item.set("morphTargetDictionary", Value::object(names));
    }
}

/// The loads under way moved on, and those that ended handed to their nodes: built if the node
/// still wants that load (`gltfLoadState.get(nodeId) === token`), else let go of.
pub(crate) fn pump(ctx: &mut Ctx<'_>) {
    let (mut settled, mut late) = {
        let (models, mut net, _) = ctx.shared_net::<Models>();
        if let Some(net) = net.as_deref_mut() {
            models.pump(net);
        }
        (models.take_settled(net), std::mem::take(&mut models.late))
    };
    if settled.is_empty() && late.is_empty() {
        return;
    }
    let (three, net, _) = ctx.shared_net::<Three>();
    let mut no_net = NoNet;
    let net = net.unwrap_or(&mut no_net);
    late.retain_mut(|l| l.pump(three, net));
    for s in settled.drain(..) {
        let Some(load) = three.model_loads.get(&s.node).filter(|l| l.token == s.token) else {
            if let Ok(Built::Parsed(parsed)) = s.result {
                parsed.drop_pictures(net);
            }
            continue;
        };
        let key = load.key.clone();
        let built = s.result.and_then(|built| match built {
            Built::Gltf(made) => {
                let root = made.model?.place(three).scene;
                with_weights(three, root);
                Ok(root)
            }
            Built::Parsed(parsed) => {
                let (root, more) = parsed.build(three, net)?;
                late.extend(more);
                Ok(root)
            }
        });
        match built {
            Ok(root) => {
                with_shadows(three, root);
                three.models.insert(s.node.clone(), (root, key));
                three.node_objects.insert(s.node, root);
            }
            Err(m) => {
                if let Some(load) = three.model_loads.get_mut(&s.node) {
                    load.error = Some(m);
                }
            }
        }
    }
    ctx.shared::<Models>().late = late;
}

/// `loadModel(href, f)` of a URL, or else of a library file: glTF, OBJ, FBX, and USD for anything
/// else. `chosen` is the Format control's value, `of_url` the format a URL is taken as.
pub(super) fn start(
    ctx: &mut Ctx<'_>,
    token: u64,
    url: Option<&Value>,
    file: Option<&str>,
    chosen: &str,
    of_url: &str,
) {
    let node = ctx.node_id.to_owned();
    let url_text = url.map(to_js_string).unwrap_or_default();
    let (models, mut net, _) = ctx.shared_net::<Models>();
    // A library file's format, chosen or by its name (`modelFormatOf(name) || 'gltf'`).
    let named = match (file, net.as_deref_mut()) {
        (Some(f), Some(net)) if chosen == "auto" => {
            net.asset_name(f).and_then(|name| model_format_of(&name)).unwrap_or("gltf")
        }
        (Some(_), _) => chosen,
        (None, _) => of_url,
    };
    let reader = match named {
        "gltf" => Reader::Gltf,
        "obj" => Reader::Three(ModelFormat::Obj),
        "fbx" => Reader::Three(ModelFormat::Fbx),
        _ => Reader::Three(ModelFormat::Usd),
    };
    let job = (Whose::Model { node, token }, reader);
    match file {
        Some(f) => models.start_file(net, job, f),
        // OBJLoader hands the URL to FileLoader, whose `path + url` makes a string of anything.
        // GLTFLoader, FBXLoader and USDLoader take `LoaderUtils.extractUrlBase(url)` first, which
        // only a string or an array has the `lastIndexOf` for (an array's finds an element `'/'`).
        None => match url {
            Some(Value::Str(s)) => models.start_url(net, job, s, gltf::extract_url_base(s)),
            Some(_) if reader == Reader::Three(ModelFormat::Obj) => {
                models.start_url(net, job, &url_text, String::new())
            }
            Some(Value::Array(xs)) => {
                let base = match xs.iter().rposition(|x| matches!(x, Value::Str(s) if s == "/")) {
                    None => "./".to_owned(),
                    Some(i) => to_js_string(&Value::array(xs[..=i].to_vec())),
                };
                models.start_url(net, job, &url_text, base);
            }
            _ => models.fail(job, "url.lastIndexOf is not a function"),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_resolve_as_loader_utils_does() {
        let s = |u: &str| Value::Str(u.into());
        assert_eq!(gltf::resolve_url(&s("extra.bin"), "https://a.test/dir/"), "https://a.test/dir/extra.bin");
        assert_eq!(gltf::resolve_url(&s("/x.bin"), "https://a.test/dir/"), "https://a.test/x.bin");
        assert_eq!(gltf::resolve_url(&s("data:,hi"), "/samples/"), "data:,hi");
        assert_eq!(gltf::resolve_url(&s("//cdn.test/x"), "/samples/"), "//cdn.test/x");
        assert_eq!(gltf::resolve_url(&Value::Undefined, "/samples/"), "");
        assert_eq!(gltf::extract_url_base("/samples/clip-demo.gltf"), "/samples/");
        assert_eq!(gltf::extract_url_base("model.glb"), "./");
    }
}
