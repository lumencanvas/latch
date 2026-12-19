//! Gaussian Splat (`splat-3d`, registry/3d/splat-3d/node.ts): a splat scan (PLY, SPZ, .splat,
//! .ksplat, SOG, RAD) from a URL or the library, read by Spark's own readers (`spark-lib`, the
//! Rust Spark's wasm is built from), its group in [`Three`] ([`latch_core::three::splats`]).
//!
//! A load runs as the app's does, between frames. A URL is fetched by one of Spark's four
//! workers (`SplatWorkerPool`): a fifth load waits for one to come free, and a load the node has
//! moved on from (a new source, Stop, delete) still holds its worker until its fetch ends. A
//! `data:` URL is read where it is, as the page answers its own data. A library file is looked
//! up (`getAssetUrl`) and fetched first, then read by a worker. Requests go to the host's page
//! (`Net::page_url`): a relative URL is the site's.
//!
//! Natively the load reports no progress (the app's "Loading… 40%"). The splats are kept on the
//! splat object (`buffers.splats`, not described) as Spark's packed encoding rounds them, for the
//! GPU host's draw.

use crate::data_url::data_url;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::shared::Shared;
use latch_core::three::splats::SplatLook;
use latch_core::three::{Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::number_to_string;
use latch_value::{Map, Value};
use spark_lib::decoder::{
    ChunkReceiver, MultiDecoder, SetSplatEncoding, SplatEncoding, SplatFileType, SplatInit, SplatProps, SplatReceiver,
};
use spark_lib::splat_encode::{
    decode_packed_splat_center, decode_packed_splat_quat, decode_packed_splat_rgba, decode_packed_splat_scale,
    encode_packed_splat,
};
use std::collections::VecDeque;

/// What the library answers for a file it doesn't have (`readFile`).
const NOT_IN_LIBRARY: &str = "the file isn't in this browser's library";
/// Spark's workers (`new SplatWorkerPool()`, four).
const WORKERS: usize = 4;
/// What Spark's decoder takes at a time (spark-rs `MAX_BUFFER_SIZE`).
const CHUNK: usize = 1 << 20;

/// The Format control's values Spark reads, by its names for them (`SplatFileType`).
fn spark_file_type(format: &str) -> Option<&'static str> {
    Some(match format {
        "ply" => "ply",
        "spz" => "spz",
        "splat" => "splat",
        "ksplat" => "ksplat",
        "sog" => "pcsogszip",
        _ => return None,
    })
}

/// `splatFormatOf(name)`: a format from a URL's extension, or `None` when it doesn't say.
fn splat_format_of(name: &str) -> Option<&'static str> {
    let path = name.split(['?', '#']).next().unwrap_or_default();
    let ext = path.rsplit('.').next().unwrap_or_default().to_lowercase();
    let known = ["ply", "spz", "splat", "ksplat", "sog"].into_iter().find(|f| *f == ext);
    known.filter(|_| path.contains('.'))
}

/// A read splat file: how many splats (`PackedSplatsData`'s `numSplats`, as the file says), its
/// spherical-harmonics degree, and each splat as [`SPLAT_FLOATS`] numbers (centre, scales,
/// quaternion x y z w, rgba) as Spark's packed encoding rounds them.
#[derive(Debug, Clone, PartialEq)]
pub struct Read {
    pub count: usize,
    pub sh_degree: usize,
    pub splats: Vec<f32>,
}

/// Numbers per kept splat: centre 3, scales 3, quaternion 4, rgba 4.
pub const SPLAT_FLOATS: usize = 14;

/// A decoder's receiver that keeps what `PackedSplats` would: the file's numbers and encoding.
#[derive(Default)]
struct Keep {
    count: usize,
    sh_degree: usize,
    encoding: SplatEncoding,
    center: Vec<f32>,
    opacity: Vec<f32>,
    rgb: Vec<f32>,
    scale: Vec<f32>,
    quat: Vec<f32>,
}

/// `to[base * n ..]` from `from`, as much as both hold.
fn put(to: &mut [f32], n: usize, base: usize, count: usize, from: &[f32]) {
    let start = (base * n).min(to.len());
    let end = ((base + count) * n).min(to.len()).min(start + from.len());
    to[start..end].copy_from_slice(&from[..end - start]);
}

impl Keep {
    /// Each splat packed (`encode_packed_splat`) and read back as the GPU reads it.
    fn into_read(self) -> Read {
        let mut splats = Vec::with_capacity(self.count * SPLAT_FLOATS);
        let mut p = [0u32; 4];
        for i in 0..self.count {
            let three = |v: &[f32]| [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]];
            let q = [self.quat[i * 4], self.quat[i * 4 + 1], self.quat[i * 4 + 2], self.quat[i * 4 + 3]];
            encode_packed_splat(
                &mut p,
                three(&self.center),
                self.opacity[i],
                three(&self.rgb),
                three(&self.scale),
                q,
                &self.encoding,
            );
            splats.extend_from_slice(&decode_packed_splat_center(&p));
            splats.extend_from_slice(&decode_packed_splat_scale(&p, &self.encoding));
            splats.extend_from_slice(&decode_packed_splat_quat(&p));
            splats.extend_from_slice(&decode_packed_splat_rgba(&p, &self.encoding));
        }
        Read { count: self.count, sh_degree: self.sh_degree, splats }
    }
}

impl SplatReceiver for Keep {
    fn init_splats(&mut self, init: &SplatInit) -> anyhow::Result<()> {
        let n = init.num_splats;
        self.count = n;
        self.sh_degree = init.max_sh_degree;
        self.center = vec![0.0; n * 3];
        self.opacity = vec![0.0; n];
        self.rgb = vec![0.0; n * 3];
        self.scale = vec![0.0; n * 3];
        self.quat = [0.0, 0.0, 0.0, 1.0].repeat(n);
        Ok(())
    }
    /// `PackedSplats.set_encoding`: what the file sets of the encoding.
    fn set_encoding(&mut self, e: &SetSplatEncoding) -> anyhow::Result<()> {
        let to = &mut self.encoding;
        for (v, slot) in [
            (e.rgb_min, &mut to.rgb_min),
            (e.rgb_max, &mut to.rgb_max),
            (e.ln_scale_min, &mut to.ln_scale_min),
            (e.ln_scale_max, &mut to.ln_scale_max),
            (e.sh1_max, &mut to.sh1_max),
            (e.sh2_max, &mut to.sh2_max),
            (e.sh3_max, &mut to.sh3_max),
        ] {
            if let Some(v) = v {
                *slot = v;
            }
        }
        if let Some(l) = e.lod_opacity {
            to.lod_opacity = l;
        }
        Ok(())
    }
    fn set_batch(&mut self, base: usize, count: usize, b: &SplatProps) {
        put(&mut self.center, 3, base, count, b.center);
        put(&mut self.opacity, 1, base, count, b.opacity);
        put(&mut self.rgb, 3, base, count, b.rgb);
        put(&mut self.scale, 3, base, count, b.scale);
        put(&mut self.quat, 4, base, count, b.quat);
    }
    fn set_center(&mut self, base: usize, count: usize, v: &[f32]) {
        put(&mut self.center, 3, base, count, v);
    }
    fn set_opacity(&mut self, base: usize, count: usize, v: &[f32]) {
        put(&mut self.opacity, 1, base, count, v);
    }
    fn set_rgb(&mut self, base: usize, count: usize, v: &[f32]) {
        put(&mut self.rgb, 3, base, count, v);
    }
    fn set_rgba(&mut self, base: usize, count: usize, v: &[f32]) {
        for (i, c) in v.chunks_exact(4).take(count).enumerate() {
            put(&mut self.rgb, 3, base + i, 1, &c[..3]);
            put(&mut self.opacity, 1, base + i, 1, &c[3..]);
        }
    }
    fn set_scale(&mut self, base: usize, count: usize, v: &[f32]) {
        put(&mut self.scale, 3, base, count, v);
    }
    fn set_quat(&mut self, base: usize, count: usize, v: &[f32]) {
        put(&mut self.quat, 4, base, count, v);
    }
}

/// `decode_to_packedsplats(fileType, pathName)` fed the file a chunk at a time, then finished:
/// the splats, or the reader's message. A reader that panics fails as the wasm traps.
fn decode(bytes: &[u8], path: Option<&str>, file_type: Option<&str>) -> Result<Read, String> {
    let run = || -> anyhow::Result<Read> {
        let file_type = file_type.map(SplatFileType::from_enum_str).transpose()?;
        let mut d = MultiDecoder::new(Keep::default(), file_type, path);
        for chunk in bytes.chunks(CHUNK) {
            d.push(chunk)?;
        }
        d.finish()?;
        Ok(d.into_splats().into_read())
    };
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)) {
        Ok(Ok(r)) => Ok(r),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("unreachable".into()),
    }
}

/// What a worker reads: a URL it fetches (resolved against the page, and as given for the
/// reader's path), or a file's bytes and name.
enum Source {
    Url { url: String, given: String },
    Bytes { bytes: Vec<u8>, name: String },
}

enum Stage {
    /// A library file (its id): waiting for the library's URL.
    Asset(Ticket, String),
    /// A library file being fetched (`fetch(href)`), to be read under its name.
    File(Ticket, String),
    /// Waiting for a worker.
    Queued(Source),
    /// A worker fetching its URL (as asked for, and as given).
    Fetching(Ticket, String, String),
    Done(Result<Read, String>),
}

struct Job {
    node: String,
    token: u64,
    file_type: Option<&'static str>,
    stage: Stage,
    /// Whether it holds one of the workers.
    worker: bool,
}

/// The loads under way, Spark's workers and the loads waiting for one (in order). Stop leaves
/// them: the pool is the module's, and a superseded load still finishes.
#[derive(Default)]
pub struct Splats {
    jobs: Vec<Job>,
    waiting: VecDeque<u64>,
    busy: usize,
    next_token: u64,
}

impl Shared for Splats {}

/// The host again, for one more call.
fn again<'a>(net: &'a mut Option<&mut dyn Net>) -> Option<&'a mut dyn Net> {
    match net {
        Some(n) => Some(&mut **n),
        None => None,
    }
}

/// `new URL(url, location.href)`, as Spark resolves a URL before its worker fetches it.
fn absolute(net: &mut dyn Net, url: &str) -> Result<String, String> {
    let page = net.page_url();
    url::Url::parse(&page).and_then(|p| p.join(url)).map(|u| u.to_string()).map_err(|_| "Invalid URL".to_owned())
}

fn get(url: String, method: Value, headers: Value) -> Request {
    Request { url, method, headers, body: None, timeout: Value::Undefined }
}

impl Splats {
    fn token(&mut self) -> u64 {
        self.next_token += 1;
        self.next_token
    }

    /// A load of a URL (`loadSplat({ url, format })`): to a worker.
    fn start_url(&mut self, node: &str, token: u64, file_type: Option<&'static str>, url: &str) {
        let source = Source::Url { url: url.to_owned(), given: url.to_owned() };
        self.queue(Job { node: node.to_owned(), token, file_type, stage: Stage::Queued(source), worker: false });
    }

    /// A load of a library file (`readFile(id)`): its URL asked for first.
    fn start_file(
        &mut self,
        net: Option<&mut dyn Net>,
        node: &str,
        token: u64,
        file_type: Option<&'static str>,
        file: &str,
    ) {
        let stage = match net {
            Some(net) => Stage::Asset(net.asset_ask(file), file.to_owned()),
            None => Stage::Done(Err(NOT_IN_LIBRARY.into())),
        };
        self.jobs.push(Job { node: node.to_owned(), token, file_type, stage, worker: false });
    }

    fn queue(&mut self, job: Job) {
        self.waiting.push_back(job.token);
        self.jobs.push(job);
    }

    /// The loads moved on as far as they go now: answers taken, workers given out in order,
    /// files read. Loops until nothing moves (a worker freed starts the next load at once).
    fn pump(&mut self, mut net: Option<&mut dyn Net>) {
        loop {
            let mut moved = false;
            for i in 0..self.jobs.len() {
                moved |= self.step(i, again(&mut net));
            }
            while self.busy < WORKERS
                && let Some(token) = self.waiting.pop_front()
            {
                let Some(i) = self.jobs.iter().position(|j| j.token == token) else { continue };
                self.busy += 1;
                self.jobs[i].worker = true;
                self.work(i, again(&mut net));
                moved = true;
            }
            if !moved {
                return;
            }
        }
    }

    /// A job given its worker: its file read now, or its URL fetched.
    fn work(&mut self, i: usize, net: Option<&mut dyn Net>) {
        let Stage::Queued(source) = std::mem::replace(&mut self.jobs[i].stage, Stage::Done(Err(String::new()))) else {
            return;
        };
        let file_type = self.jobs[i].file_type;
        self.jobs[i].stage = match source {
            Source::Bytes { bytes, name } => {
                let path = (!name.is_empty()).then_some(name);
                Stage::Done(decode(&bytes, path.as_deref(), file_type))
            }
            Source::Url { url, given } if url.get(..5).is_some_and(|h| h.eq_ignore_ascii_case("data:")) => {
                match data_url(&url) {
                    Some((_, bytes)) => Stage::Done(decode(&bytes, Some(&given), file_type)),
                    None => Stage::Done(Err("Failed to fetch".into())),
                }
            }
            Source::Url { url, given } => match net {
                Some(net) => match absolute(net, &url) {
                    Ok(abs) => {
                        let headers = Value::object(Map::new());
                        Stage::Fetching(net.fetch_file(get(abs.clone(), Value::Str("GET".into()), headers)), abs, given)
                    }
                    Err(m) => Stage::Done(Err(m)),
                },
                None => Stage::Done(Err("Failed to fetch".into())),
            },
        };
        self.release_if_done(i);
    }

    /// A finished job's worker back to the pool.
    fn release_if_done(&mut self, i: usize) {
        if matches!(self.jobs[i].stage, Stage::Done(_)) && std::mem::take(&mut self.jobs[i].worker) {
            self.busy -= 1;
        }
    }

    /// One job moved on, if what it waits for is here.
    fn step(&mut self, i: usize, net: Option<&mut dyn Net>) -> bool {
        let Some(net) = net else { return false };
        let file_type = self.jobs[i].file_type;
        let next = match &self.jobs[i].stage {
            Stage::Asset(t, id) => match net.asset_answer(*t) {
                None => return false,
                Some(None) => Stage::Done(Err(NOT_IN_LIBRARY.into())),
                // A sample named by the app's list; a library file's name isn't known here.
                Some(Some(href)) => {
                    let name = latch_core::net::sample_file(id).unwrap_or_default().to_owned();
                    Stage::File(net.fetch_file(get(href, Value::Undefined, Value::Undefined)), name)
                }
            },
            Stage::File(t, name) => match net.fetched(*t) {
                None => return false,
                Some(Fetched::Response { status, body, .. }) if (200.0..=299.0).contains(&status) => {
                    Stage::Queued(Source::Bytes { bytes: body, name: name.clone() })
                }
                Some(Fetched::Response { status, .. }) => {
                    Stage::Done(Err(format!("the file didn't load ({})", number_to_string(status))))
                }
                Some(Fetched::Failed(m)) => Stage::Done(Err(m)),
                Some(Fetched::TimedOut) => Stage::Done(Err("The operation was aborted.".into())),
            },
            Stage::Fetching(t, url, given) => match net.fetched(*t) {
                None => return false,
                Some(Fetched::Response { status, body, .. }) if (200.0..=299.0).contains(&status) => {
                    Stage::Done(decode(&body, Some(given), file_type))
                }
                // `Failed to fetch "${url}": ${status} ${statusText}` (a host has no status text).
                Some(Fetched::Response { status, .. }) => {
                    Stage::Done(Err(format!("Failed to fetch \"{url}\": {} ", number_to_string(status))))
                }
                Some(Fetched::Failed(m)) => Stage::Done(Err(m)),
                Some(Fetched::TimedOut) => Stage::Done(Err("The operation was aborted.".into())),
            },
            Stage::Queued(_) | Stage::Done(_) => return false,
        };
        let queued = matches!(next, Stage::Queued(_));
        self.jobs[i].stage = next;
        if queued {
            self.waiting.push_back(self.jobs[i].token);
        }
        self.release_if_done(i);
        true
    }

    /// The loads that have ended, out of the table.
    fn take_done(&mut self) -> Vec<(String, u64, Result<Read, String>)> {
        let mut out = Vec::new();
        let mut kept = Vec::new();
        for job in self.jobs.drain(..) {
            match job.stage {
                Stage::Done(r) => out.push((job.node, job.token, r)),
                _ => kept.push(job),
            }
        }
        self.jobs = kept;
        out
    }
}

/// The loads moved on, and those that ended handed to their nodes: shown if the node still wants
/// that load (`gen === st.gen`), else let go of.
fn pump(ctx: &mut Ctx<'_>) {
    let done = {
        let (splats, net, _) = ctx.shared_net::<Splats>();
        splats.pump(net);
        splats.take_done()
    };
    if done.is_empty() {
        return;
    }
    let three = ctx.shared::<Three>();
    for (node, token, result) in done {
        let Some(mut st) = three.splats.remove(&node) else { continue };
        if st.generation == token {
            st.loading = false;
            match result {
                Ok(read) => {
                    let mesh = three.splat_mesh(read.count as f64);
                    if let Some(m) = three.get_mut(mesh) {
                        let mut kept = Map::new();
                        kept.insert("splats".into(), Value::f32s(read.splats));
                        kept.insert("shDegree".into(), Value::Num(read.sh_degree as f64));
                        m.set("buffers", Value::object(kept));
                    }
                    three.splat_show(&mut st, mesh);
                }
                // The old splats stay up while a new source loads; if it fails, what shows matches.
                Err(m) => {
                    three.splat_clear(&mut st);
                    st.error = Some(format!("Couldn't load the splat: {m}"));
                }
            }
        }
        three.splats.insert(node, st);
    }
}

/// `splat-3d`: its group and load in the flow's [`Three`] (`splatStates`), freed with the node.
#[derive(Default)]
pub struct Splat3d;

impl Node for Splat3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        pump(ctx);
        let node = ctx.node_id.to_owned();
        // An empty wired URL (a cleared Textbox) leaves the typed one.
        let url = ctx.wired_or_typed("url", "");
        let file = match ctx.control("file") {
            Value::Str(f) if url.is_empty() => f.clone(),
            _ => String::new(),
        };
        let chosen = ctx.str("format", "auto");
        let format = spark_file_type(&chosen);
        let key = if !url.is_empty() {
            format!("url:{url}|{chosen}")
        } else if !file.is_empty() {
            format!("file:{file}|{chosen}")
        } else {
            String::new()
        };
        let look = (ctx.bool("flip", true), ctx.num("scale", 1.0), ctx.num("opacity", 1.0), ctx.str("tint", "#ffffff"));

        let mut st = {
            let three = ctx.shared::<Three>();
            match three.splats.remove(&node) {
                Some(st) => st,
                None => three.splat_node(),
            }
        };
        if key != st.key {
            st.key.clone_from(&key);
            st.error = None;
            st.loading = !key.is_empty();
            let (splats, net, _) = ctx.shared_net::<Splats>();
            st.generation = splats.token();
            if !url.is_empty() {
                let file_type = format.or_else(|| splat_format_of(&url).and_then(spark_file_type));
                splats.start_url(&node, st.generation, file_type, &url);
            } else if !file.is_empty() {
                splats.start_file(net, &node, st.generation, format, &file);
            }
            if key.is_empty() {
                ctx.shared::<Three>().splat_clear(&mut st);
            }
        }
        let three = ctx.shared::<Three>();
        if let Some(mesh) = st.mesh {
            three.splat_look(mesh, SplatLook { flip: look.0, scale: look.1, opacity: look.2, tint: &look.3 });
        }
        let count = three.splat_count(&st);
        let status = match (&st.error, key.is_empty(), st.loading) {
            (Some(e), _, _) => e.clone(),
            (None, true, _) => "Paste a URL or pick a file (try the Galaxy sample)".to_owned(),
            (None, false, true) => "Loading…".to_owned(),
            (None, false, false) => format!("{} splats", grouped(count)),
        };
        let mut out = vec![("object", handle(st.group)), ("count", Value::Num(count)), ("status", Value::Str(status))];
        if let Some(e) = &st.error {
            out.insert(1, ("_error", Value::Str(e.clone())));
        }
        three.splats.insert(node, st);
        // A `data:` file is read before the next frame, as the browser's promises do.
        pump(ctx);
        Ok(out.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
    }
}

/// `count.toLocaleString()` in en-US: digits grouped by threes with commas.
fn grouped(n: f64) -> String {
    let digits = number_to_string(n);
    let (int, frac) = digits.split_once('.').map_or((digits.as_str(), None), |(i, f)| (i, Some(f)));
    let mut out = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    if let Some(f) = frac {
        out.push('.');
        out.push_str(f);
    }
    out
}

/// Its group is turned by the nodes after it (Transform 3D, through `Math.sin`, which V8 takes
/// from the platform), and the replay describes it as they leave it: a few ulps, as the 3D nodes.
pub const NODES: &[Ported] = &[Ported::new::<Splat3d>("splat-3d").parity(Parity::Ulps(4))];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_come_from_the_extension() {
        assert_eq!(splat_format_of("scan.SPZ?x=1"), Some("spz"));
        assert_eq!(splat_format_of("a/b.sog#frag"), Some("sog"));
        assert_eq!(splat_format_of("noext"), None);
        assert_eq!(splat_format_of("x.png"), None);
    }

    #[test]
    fn counts_group_by_threes() {
        assert_eq!(grouped(31060.0), "31,060");
        assert_eq!(grouped(5.0), "5");
        assert_eq!(grouped(1_234_567.0), "1,234,567");
    }

    #[test]
    fn junk_is_no_splat_file() {
        assert_eq!(decode(b"not a splat file at all", None, None), Err("Unknown file type".into()));
        assert_eq!(decode(&[], None, None), Err("Unknown file type".into()));
    }
}
