//! Gaussian Splat's files where the host has no reader of its own: read by Spark's own readers
//! (`spark-lib`, the Rust Spark's wasm is built from).
//!
//! A load runs as the app's does, between frames. A URL is fetched by one of Spark's four
//! workers (`SplatWorkerPool`): a fifth load waits for one to come free, and a load the node has
//! moved on from (a new source, Stop, delete) still holds its worker until its fetch ends. A
//! `data:` URL is read where it is, as the page answers its own data. A library file is looked
//! up (`getAssetUrl`) and fetched first, then read by a worker. Requests go to the host's page
//! (`Net::page_url`): a relative URL is the site's.

use super::SPLAT_FLOATS;
use crate::data_url::data_url;
use latch_core::Ctx;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::shared::Shared;
use latch_core::three::Three;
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

/// A read splat file: how many splats (`PackedSplatsData`'s `numSplats`, as the file says), and each
/// as [`SPLAT_FLOATS`] numbers (centre, scales, quaternion x y z w, rgba) as Spark's packed encoding
/// rounds them.
#[derive(Debug, Clone, PartialEq)]
pub struct Read {
    pub count: usize,
    pub splats: Vec<f32>,
    /// How each splat's colour changes with where it is seen from: a [`BANDS`] entry for each degree
    /// of spherical harmonics the file has (0 to 3), its numbers as signed bytes.
    pub sh: Vec<Vec<u8>>,
    /// What each band's largest packed integer stands for (`sh1Max` to `sh3Max`).
    pub sh_max: [f32; 3],
}

/// Spark's bands of spherical harmonics (`sh1` to `sh3`): a splat's numbers in each (its terms by red,
/// green and blue), and the largest integer Spark packs one as (7, 8 and 6 bits).
const BANDS: [(usize, f32); 3] = [(9, 63.0), (15, 127.0), (21, 31.0)];

/// A decoder's receiver that keeps what `PackedSplats` would: the file's numbers and encoding.
#[derive(Default)]
struct Keep {
    count: usize,
    /// The bands the file has, and the ones its splats pick from by number (a RAD file's `Sh1Code`…).
    sh: Vec<Vec<u8>>,
    codes: [Vec<u8>; 3],
    encoding: SplatEncoding,
    center: Vec<f32>,
    opacity: Vec<f32>,
    rgb: Vec<f32>,
    scale: Vec<f32>,
    quat: Vec<f32>,
}

/// `to[base * n ..]` from `from`, as much as both hold.
fn put<T: Copy>(to: &mut [T], n: usize, base: usize, count: usize, from: &[T]) {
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
        let e = &self.encoding;
        Read { count: self.count, splats, sh: self.sh, sh_max: [e.sh1_max, e.sh2_max, e.sh3_max] }
    }

    /// A band's numbers as the integers Spark packs them into (`encode_sh1` to `encode_sh3`), a byte each.
    fn packed(&self, band: usize, from: &[f32]) -> Vec<u8> {
        let e = &self.encoding;
        let (max, (_, most)) = ([e.sh1_max, e.sh2_max, e.sh3_max][band], BANDS[band]);
        let scale = most / max;
        from.iter().map(|v| (v * scale).clamp(-most, most).round() as i8 as u8).collect()
    }

    fn set_band(&mut self, band: usize, base: usize, count: usize, from: &[f32]) {
        if band < self.sh.len() {
            let packed = self.packed(band, from);
            put(&mut self.sh[band], BANDS[band].0, base, count, &packed);
        }
    }

    fn set_codes(&mut self, band: usize, base: usize, count: usize, from: &[f32]) {
        let packed = self.packed(band, from);
        let (n, to) = (BANDS[band].0, &mut self.codes[band]);
        to.resize(to.len().max((base + count) * n), 0);
        put(to, n, base, count, &packed);
    }
}

impl SplatReceiver for Keep {
    fn init_splats(&mut self, init: &SplatInit) -> anyhow::Result<()> {
        let n = init.num_splats;
        self.count = n;
        self.sh = BANDS.iter().take(init.max_sh_degree).map(|(each, _)| vec![0; n * each]).collect();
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
        self.set_sh(base, count, b.sh1, b.sh2, b.sh3);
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
    fn set_sh(&mut self, base: usize, count: usize, sh1: &[f32], sh2: &[f32], sh3: &[f32]) {
        for (band, from) in [sh1, sh2, sh3].into_iter().enumerate() {
            self.set_band(band, base, count, from);
        }
    }
    fn set_sh1(&mut self, base: usize, count: usize, v: &[f32]) {
        self.set_band(0, base, count, v);
    }
    fn set_sh2(&mut self, base: usize, count: usize, v: &[f32]) {
        self.set_band(1, base, count, v);
    }
    fn set_sh3(&mut self, base: usize, count: usize, v: &[f32]) {
        self.set_band(2, base, count, v);
    }
    fn set_sh1_codes(&mut self, base: usize, count: usize, v: &[f32]) {
        self.set_codes(0, base, count, v);
    }
    fn set_sh2_codes(&mut self, base: usize, count: usize, v: &[f32]) {
        self.set_codes(1, base, count, v);
    }
    fn set_sh3_codes(&mut self, base: usize, count: usize, v: &[f32]) {
        self.set_codes(2, base, count, v);
    }
    fn set_sh_labels(&mut self, base: usize, count: usize, labels: &[u32]) {
        for ((to, codes), (n, _)) in self.sh.iter_mut().zip(&self.codes).zip(BANDS) {
            for (i, label) in labels.iter().take(count).enumerate() {
                let label = *label as usize;
                put(to, n, base + i, 1, &codes[label * n..(label + 1) * n]);
            }
        }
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
pub(super) fn pump(ctx: &mut Ctx<'_>) {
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
            match result {
                Ok(read) => {
                    st.loading = false;
                    let mesh = three.splat_mesh(read.count as f64);
                    if let Some(m) = three.get_mut(mesh) {
                        let mut kept = Map::new();
                        kept.insert("splats".into(), Value::f32s(read.splats));
                        if !read.sh.is_empty() {
                            let max = read.sh_max.map(|v| Value::Num(f64::from(v)));
                            kept.insert("sh".into(), Value::array(read.sh.into_iter().map(Value::bytes).collect()));
                            kept.insert("shMax".into(), Value::array(max.to_vec()));
                        }
                        m.set("buffers", Value::object(kept));
                    }
                    three.splat_show(&mut st, mesh);
                }
                Err(m) => three.splat_failed(&mut st, &m),
            }
        }
        three.splats.insert(node, st);
    }
}

/// A new load of `url`, or else of a library `file`, read as `chosen` (the Format control) says: its
/// number.
pub(super) fn start(ctx: &mut Ctx<'_>, node: &str, url: &str, file: &str, chosen: &str) -> u64 {
    let format = spark_file_type(chosen);
    let (splats, net, _) = ctx.shared_net::<Splats>();
    let token = splats.token();
    if !url.is_empty() {
        let file_type = format.or_else(|| splat_format_of(url).and_then(spark_file_type));
        splats.start_url(node, token, file_type, url);
    } else if !file.is_empty() {
        splats.start_file(net, node, token, format, file);
    }
    token
}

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

    /// A training run's PLY of two splats with every degree: the numbers Spark's packing keeps.
    #[test]
    fn a_file_s_view_dependent_colours_are_kept_as_spark_packs_them() {
        use spark_lib::splat_encode::{
            decode_sh1_internal_words, decode_sh2_internal_words, decode_sh3_internal_words, encode_sh1, encode_sh2,
            encode_sh3, get_decode_sh1_scale, get_decode_sh2_scale, get_decode_sh3_scale,
        };
        let rest: Vec<String> = (0..45).map(|i| format!("f_rest_{i}")).collect();
        let names = ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2"].into_iter().chain(rest.iter().map(String::as_str));
        let names = names.chain(["opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]);
        let mut file = String::from("ply\nformat binary_little_endian 1.0\nelement vertex 2\n");
        for name in names {
            file += &format!("property float {name}\n");
        }
        let mut file = (file + "end_header\n").into_bytes();
        // A term's red, green and blue are fifteen apart in the file, and together here.
        let term = |splat: usize, i: usize| ((splat * 45 + i) as f32 * 0.7).sin() * 1.2;
        for splat in 0..2 {
            let own = (0..45).map(|i| term(splat, i));
            let head = [splat as f32, 0.0, 0.0, 0.1, 0.2, 0.3];
            for v in head.into_iter().chain(own).chain([2.0, -3.0, -3.0, -3.0, 1.0, 0.0, 0.0, 0.0]) {
                file.extend_from_slice(&v.to_le_bytes());
            }
        }
        let read = decode(&file, Some("scan.ply"), None).expect("a PLY");
        assert_eq!((read.count, read.sh.len(), read.sh_max), (2, 3, [1.0; 3]));
        let whole = |band: usize, splat: usize| -> Vec<f32> {
            let (n, most) = BANDS[band];
            read.sh[band][splat * n..(splat + 1) * n].iter().map(|b| f32::from(*b as i8) / most).collect()
        };
        for splat in 0..2 {
            let given: Vec<f32> = (0..45).map(|i| term(splat, i % 3 * 15 + i / 3)).collect();
            let sh1 = decode_sh1_internal_words(encode_sh1(&given[..9], 1.0), get_decode_sh1_scale(1.0));
            let sh2 = decode_sh2_internal_words(encode_sh2(&given[9..24], 1.0), get_decode_sh2_scale(1.0));
            let sh3 = decode_sh3_internal_words(encode_sh3(&given[24..], 1.0), get_decode_sh3_scale(1.0));
            assert_eq!(whole(0, splat), sh1);
            assert_eq!(whole(1, splat), sh2);
            assert_eq!(whole(2, splat), sh3);
        }
    }

    /// A RAD file's splats pick their harmonics from a table by number.
    #[test]
    fn harmonics_are_picked_from_a_file_s_table() {
        let mut keep = Keep { sh: vec![vec![0; 18]], ..Keep::default() };
        let table: Vec<f32> = (0..27).map(|i| i as f32 / 27.0).collect();
        keep.set_sh1_codes(0, 3, &table);
        keep.set_sh_labels(0, 2, &[2, 0]);
        let packed = keep.packed(0, &table);
        assert_eq!(keep.sh[0], [&packed[18..27], &packed[0..9]].concat());
    }

    #[test]
    fn junk_is_no_splat_file() {
        assert_eq!(decode(b"not a splat file at all", None, None), Err("Unknown file type".into()));
        assert_eq!(decode(&[], None, None), Err("Unknown file type".into()));
    }
}
