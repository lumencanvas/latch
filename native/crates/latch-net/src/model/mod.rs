//! 3D Model (`gltf-loader`, registry/3d/gltf-loader/node.ts): a glTF or GLB loaded in the
//! background, one load per URL (or library file) and format, its error latched until either
//! changes; the model's place and size follow its inputs every frame.
//!
//! The load runs as the browser's promises do, between frames: FileLoader's fetch (`loading`,
//! three's module-level table, shared by every load of a URL and kept across Stop), then
//! [`gltf::read`] and the buffers it names (fetched the same way, or a `data:` one decoded where
//! it is), then [`gltf::build`]. A load the node has moved on from (a new URL, Stop, delete) still
//! runs to its end and is let go of, as the TypeScript's superseded token is. Requests go to the
//! host's page (`Net::page_url`): a relative URL like `/samples/clip-demo.gltf` is the site's.
//!
//! A page reads every format with three.js' own loaders instead (`SceneHost::load`). Natively only
//! glTF: an OBJ, FBX or USD file is fetched as the app fetches it, then says it
//! isn't read natively yet. A library file's format is taken as glTF (the library's file name
//! isn't known here).

pub mod gltf;

use crate::data_url::data_url;
use latch_core::host::{SceneFile, SceneLoad};
use latch_core::net::{Fetched, Net, Picture, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::shared::Shared;
use latch_core::three::{Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{number_to_string, to_js_string};
use latch_value::{Map, Value};
use std::collections::HashMap;

/// What the library answers for a file it doesn't have (`resolveFile`).
const NOT_IN_LIBRARY: &str = "the file isn't in this browser's library";
/// What a fetch that couldn't be made fails with.
const FAILED_FETCH: &str = "Failed to fetch";

/// Where a load is.
enum Stage {
    /// Waiting for the library's URL for a file.
    Asset(Ticket),
    /// Waiting for the file at this URL (FileLoader's key, the URL as asked for).
    File(String),
    /// Here already (a `data:` URL): read at the next pump.
    Arrived(Vec<u8>),
    /// Read; waiting for the buffers it names (each one's number, URL and `uri`) and its
    /// pictures.
    Buffers {
        doc: gltf::Doc,
        have: HashMap<usize, Vec<u8>>,
        waiting: Vec<(usize, String, Value)>,
        pictures: Vec<Pic>,
    },
    /// Everything here, to be built: the buffers, and how each picture's decode ended.
    Ready {
        doc: gltf::Doc,
        have: HashMap<usize, Vec<u8>>,
        pictures: HashMap<usize, Option<Picture>>,
    },
    Failed(String),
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

struct Job {
    node: String,
    token: u64,
    /// The loader's format when it isn't glTF (`OBJ`, `FBX`, `USD`): its file fails once here.
    other: Option<&'static str>,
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

/// A model's parts: the file, its buffers, its pictures' bitmaps.
type Built = (gltf::Doc, HashMap<usize, Vec<u8>>, HashMap<usize, Option<Picture>>);

/// FileLoader's `loading` (each URL being fetched: as asked for, as requested, its ticket) and
/// the loads under way. Stop leaves both: three's table is module-level, and a superseded load
/// still finishes.
#[derive(Default)]
pub struct Models {
    files: Vec<(String, String, Ticket)>,
    jobs: Vec<Job>,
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
fn decode_views(doc: &gltf::Doc, have: &HashMap<usize, Vec<u8>>, pictures: &mut [Pic], net: &mut dyn Net) {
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

/// A read load with every buffer here and every picture's decode ended: ready to build.
fn ready(stage: &mut Stage) {
    let Stage::Buffers { waiting, pictures, .. } = stage else { return };
    if !waiting.is_empty() || pictures.iter().any(|p| !matches!(p.state, PicState::Done(_))) {
        return;
    }
    let Stage::Buffers { doc, have, pictures, .. } = std::mem::replace(stage, Stage::Failed(String::new())) else {
        unreachable!("matched above")
    };
    let pictures = pictures
        .into_iter()
        .map(|p| match p.state {
            PicState::Done(end) => (p.ask.source, end),
            _ => unreachable!("all done"),
        })
        .collect();
    *stage = Stage::Ready { doc, have, pictures };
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
    fn start_url(
        &mut self,
        net: Option<&mut dyn Net>,
        job: (&str, u64, Option<&'static str>),
        url: &str,
        base: String,
    ) {
        let (node, token, other) = job;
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
        self.jobs.push(Job { node: node.to_owned(), token, other, base, stage });
    }

    /// A load that fails before it fetches anything (GLTFLoader's `load` throwing).
    fn fail(&mut self, node: &str, token: u64, message: &str) {
        let stage = Stage::Failed(message.into());
        self.jobs.push(Job { node: node.to_owned(), token, other: None, base: String::new(), stage });
    }

    /// A load of a library file: its URL asked for first (`resolveFile`).
    fn start_file(&mut self, net: Option<&mut dyn Net>, job: (&str, u64, Option<&'static str>), file: &str) {
        let (node, token, other) = job;
        let stage = match net {
            Some(net) => Stage::Asset(net.asset_ask(file)),
            None => Stage::Failed(NOT_IN_LIBRARY.into()),
        };
        self.jobs.push(Job { node: node.to_owned(), token, other, base: String::new(), stage });
    }

    /// What arrived since the last pump, taken as the browser's callbacks take it: the bitmaps
    /// decoded since the last frame first (so one asked for now is told next frame, as Chrome
    /// decodes between frames).
    fn pump(&mut self, net: &mut dyn Net) {
        for job in &mut self.jobs {
            if let Stage::Buffers { pictures, .. } = &mut job.stage {
                for p in pictures.iter_mut() {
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
                    Stage::Buffers { waiting, .. } if waiting.iter().any(|w| w.1 == key) => {
                        self.buffer_arrived(i, &key, result.clone(), net);
                    }
                    _ => {}
                }
            }
        }
        // The pictures fetched: each response's blob decoded (an error page too: the decode
        // fails), a failed fetch's texture null.
        for job in &mut self.jobs {
            let Stage::Buffers { pictures, .. } = &mut job.stage else { continue };
            for p in pictures.iter_mut() {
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
            ready(&mut job.stage);
        }
    }

    /// The file arrived: read, and its buffers asked for.
    fn read(&mut self, i: usize, file: Result<Vec<u8>, String>, net: &mut dyn Net) {
        if let Some(name) = self.jobs[i].other {
            let m = file.map_or_else(|m| m, |_| format!("3D Model: {name} files aren't loaded natively yet"));
            self.jobs[i].stage = Stage::Failed(m);
            return;
        }
        let read = file.and_then(|bytes| {
            let doc = gltf::read(&bytes)?;
            let (buffers, pictures) = gltf::plan(&doc)?;
            Ok((doc, buffers, pictures))
        });
        let (doc, buffers, asks) = match read {
            Ok(r) => r,
            Err(m) => {
                self.jobs[i].stage = Stage::Failed(m);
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
                        have.insert(b, bytes);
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
        let mut stage = Stage::Buffers { doc, have, waiting, pictures };
        ready(&mut stage);
        self.jobs[i].stage = stage;
    }

    /// A buffer arrived (or didn't: the load fails with its `uri`).
    fn buffer_arrived(&mut self, i: usize, key: &str, file: Result<Vec<u8>, String>, net: &mut dyn Net) {
        let Stage::Buffers { doc, waiting, have, pictures } = &mut self.jobs[i].stage else { return };
        match file {
            Err(_) => {
                let uri = waiting.iter().find(|w| w.1 == key).map(|w| w.2.clone()).unwrap_or(Value::Undefined);
                self.jobs[i].stage = Stage::Failed(buffer_failed(&uri));
            }
            Ok(bytes) => {
                for w in waiting.iter().filter(|w| w.1 == key) {
                    have.insert(w.0, bytes.clone());
                }
                waiting.retain(|w| w.1 != key);
                decode_views(doc, have, pictures, net);
            }
        }
    }

    /// The loads that have ended, out of the table.
    fn take_settled(&mut self) -> Vec<Settled> {
        let mut out = Vec::new();
        let mut kept = Vec::new();
        for job in self.jobs.drain(..) {
            match job.stage {
                Stage::Ready { doc, have, pictures } => {
                    out.push(Settled { node: job.node, token: job.token, result: Ok((doc, have, pictures)) })
                }
                Stage::Failed(m) => out.push(Settled { node: job.node, token: job.token, result: Err(m) }),
                stage => kept.push(Job { stage, ..job }),
            }
        }
        self.jobs = kept;
        out
    }
}

/// The loads under way moved on, and those that ended handed to their nodes: built if the node
/// still wants that load (`gltfLoadState.get(nodeId) === token`), else let go of.
fn pump(ctx: &mut Ctx<'_>) {
    let settled = {
        let (models, net, _) = ctx.shared_net::<Models>();
        if let Some(net) = net {
            models.pump(net);
        }
        models.take_settled()
    };
    if settled.is_empty() {
        return;
    }
    let three = ctx.shared::<Three>();
    for s in settled {
        let Some(load) = three.model_loads.get(&s.node).filter(|l| l.token == s.token) else { continue };
        let key = load.key.clone();
        match s.result.and_then(|(doc, have, pictures)| gltf::build(three, &doc, &have, &pictures)) {
            Ok(root) => {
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
}

/// `modelFormatOf(name)`: the format its extension names (`/\.([a-z0-9]+)(?:[?#].*)?$/i`).
pub fn model_format_of(name: &str) -> Option<&'static str> {
    let line_break = |s: &str| s.contains(['\n', '\r', '\u{2028}', '\u{2029}']);
    let ext = name.match_indices('.').find_map(|(i, _)| {
        let rest = &name[i + 1..];
        let run = rest.bytes().take_while(u8::is_ascii_alphanumeric).count();
        let after = &rest[run..];
        (run > 0 && (after.is_empty() || (after.starts_with(['?', '#']) && !line_break(after))))
            .then(|| rest[..run].to_ascii_lowercase())
    });
    match ext?.as_str() {
        "gltf" | "glb" => Some("gltf"),
        "obj" => Some("obj"),
        "fbx" => Some("fbx"),
        "usd" | "usda" | "usdc" | "usdz" => Some("usd"),
        _ => None,
    }
}

/// `input ?? control ?? fallback`.
fn either(ctx: &Ctx<'_>, id: &str, fallback: f64) -> Value {
    [ctx.input(id), ctx.control(id)].into_iter().find(|v| !v.is_nullish()).cloned().unwrap_or(Value::Num(fallback))
}

#[derive(Default)]
pub struct Model3d {
    /// The load the host's own reader does (a page's three.js loaders): its number and ticket.
    hosted: Option<(u64, Ticket)>,
}

impl Model3d {
    /// The host's load, if it ended, taken as [`pump`] takes these.
    fn pump_hosted(&mut self, ctx: &mut Ctx<'_>) {
        let Some((token, ticket)) = self.hosted else { return };
        let node = ctx.node_id.to_owned();
        let (three, net, _) = ctx.shared_net::<Three>();
        let Some(scene) = net.and_then(|n| n.scene_host()) else { return };
        let end = scene.loaded(ticket, three);
        if matches!(end, SceneLoad::Waiting(_)) {
            return;
        }
        self.hosted = None;
        let Some(load) = three.model_loads.get_mut(&node).filter(|l| l.token == token) else { return };
        match end {
            SceneLoad::Here(root) => {
                let key = load.key.clone();
                three.models.insert(node.clone(), (root, key));
                three.node_objects.insert(node, root);
            }
            SceneLoad::Failed(m) => load.error = Some(m),
            SceneLoad::Waiting(_) => {}
        }
    }
}

impl Node for Model3d {
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some((_, ticket)) = self.hosted.take()
            && let Some(scene) = net.scene_host()
        {
            scene.unload(ticket);
        }
    }

    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        pump(ctx);
        self.pump_hosted(ctx);
        let node = ctx.node_id.to_owned();
        // `inputs.url || controls.url || ''`; a file only without one.
        let url = [ctx.input("url"), ctx.control("url")].into_iter().find(|v| v.truthy()).cloned();
        let file = match (&url, ctx.control("file")) {
            (None, Value::Str(f)) if !f.is_empty() => Some(f.clone()),
            _ => None,
        };
        let url_text = url.as_ref().map(to_js_string).unwrap_or_default();
        let chosen = ctx.str("format", "auto");
        let format =
            if chosen == "auto" { model_format_of(&url_text).unwrap_or("gltf").to_owned() } else { chosen.clone() };
        let key = match &file {
            Some(f) => format!("{chosen}|file:{f}"),
            None => format!("{format}|{url_text}"),
        };
        let none = |error: Value| {
            Ok(latch_core::outputs([
                ("clips", Value::array(Vec::new())),
                ("object", Value::Null),
                ("loading", Value::Bool(matches!(error, Value::Null))),
                ("error", error),
            ]))
        };
        if url.is_none() && file.is_none() {
            return Ok(latch_core::outputs([
                ("clips", Value::array(Vec::new())),
                ("object", Value::Null),
                ("loading", Value::Bool(false)),
                ("error", Value::Str("No URL or file".into())),
            ]));
        }
        let position = [either(ctx, "posX", 0.0), either(ctx, "posY", 0.0), either(ctx, "posZ", 0.0)];
        let scale = match ctx.control("scale") {
            v if v.is_nullish() => Value::Num(1.0),
            v => v.clone(),
        };

        let three = ctx.shared::<Three>();
        if let Some((root, k)) = three.models.get(&node).cloned()
            && k == key
        {
            // `applyTransform`: `position.set(x, y, z)`, `scale.setScalar(s)`.
            let names: Vec<Value> = match three.get(root).map(|r| r.get("animations").clone()) {
                Some(Value::Array(hs)) => {
                    hs.iter().filter_map(|h| three.clip(h)).map(|c| Value::Str(c.name.clone())).collect()
                }
                _ => Vec::new(),
            };
            if let Some(item) = three.get_mut(root) {
                item.set("position", Value::array(position.to_vec()));
                item.set("scale", Value::array(vec![scale.clone(), scale.clone(), scale]));
            }
            return Ok(latch_core::outputs([
                ("clips", Value::array(names)),
                ("object", handle(root)),
                ("loading", Value::Bool(false)),
                ("error", Value::Null),
            ]));
        }
        let start = match three.model_loads.get(&node) {
            Some(load) if load.key == key => None,
            _ => {
                // A new URL: the old model let go of first.
                if let Some((root, _)) = three.models.remove(&node) {
                    three.node_objects.remove(&node);
                    three.free_model(root);
                }
                Some(three.begin_load(&node, &key))
            }
        };
        if let Some(token) = start
            && let (_, Some(net), _) = ctx.shared_net::<Three>()
            && let Some(scene) = net.scene_host()
        {
            let (file, format) = file.as_deref().map_or(("", format.as_str()), |f| (f, chosen.as_str()));
            if let Some((_, old)) = self.hosted.take() {
                scene.unload(old);
            }
            let url = url.as_ref().unwrap_or(&Value::Undefined);
            self.hosted = Some((token, scene.load(&SceneFile { kind: "model", url, file, format })));
        } else if let Some(token) = start {
            // `loadModel(href, f)`: glTF, OBJ, FBX, and USD for anything else (a library file is
            // taken as glTF when the format is Auto).
            let loader = match &file {
                Some(_) if chosen == "auto" => "gltf",
                Some(_) => chosen.as_str(),
                None => format.as_str(),
            };
            let other = match loader {
                "gltf" => None,
                "obj" => Some("OBJ"),
                "fbx" => Some("FBX"),
                _ => Some("USD"),
            };
            let (models, net, _) = ctx.shared_net::<Models>();
            let job = (node.as_str(), token, other);
            match &file {
                Some(f) => models.start_file(net, job, f),
                // OBJLoader hands the URL to FileLoader, whose `path + url` makes a string of
                // anything. GLTFLoader, FBXLoader and USDLoader take `LoaderUtils.extractUrlBase(url)`
                // first, which only a string or an array has the `lastIndexOf` for (an array's
                // finds an element `'/'`).
                None => match &url {
                    Some(Value::Str(s)) => models.start_url(net, job, s, gltf::extract_url_base(s)),
                    Some(_) if other == Some("OBJ") => models.start_url(net, job, &url_text, String::new()),
                    Some(Value::Array(xs)) => {
                        let base = match xs.iter().rposition(|x| matches!(x, Value::Str(s) if s == "/")) {
                            None => "./".to_owned(),
                            Some(i) => to_js_string(&Value::array(xs[..=i].to_vec())),
                        };
                        models.start_url(net, job, &url_text, base);
                    }
                    _ => models.fail(&node, token, "url.lastIndexOf is not a function"),
                },
            }
        }
        let error = ctx.shared::<Three>().model_loads.get(&node).and_then(|l| l.error.clone());
        let out = none(error.map_or(Value::Null, Value::Str));
        // A `data:` file is here already: read before the next frame, as the browser's promises do.
        pump(ctx);
        out
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Model3d>("gltf-loader").parity(Parity::Exact)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_come_from_the_extension() {
        assert_eq!(model_format_of("/samples/robot.glb"), Some("gltf"));
        assert_eq!(model_format_of("a.b.GLTF"), Some("gltf"));
        assert_eq!(model_format_of("x.obj?v=1.2"), Some("obj"));
        assert_eq!(model_format_of("x.fbx#y"), Some("fbx"));
        assert_eq!(model_format_of("x.usdz"), Some("usd"));
        assert_eq!(model_format_of("x.png"), None);
        assert_eq!(model_format_of("x.glb?\nv"), None);
        assert_eq!(model_format_of("noext"), None);
        assert_eq!(model_format_of("x."), None);
    }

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
