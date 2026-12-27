//! `registry/characters/live2d`: a Live2D Cubism character (the 2D models VTubers use), drawn by
//! the host's renderer into the node's own canvas and handed on as a texture
//! ([`Net::live2d_view`]). The node's own work is here: finding the model's files (by URL, in a
//! zip, in the library), what Face Mesh, Pose, Params and the controls mean to it, its
//! expressions and motions by name, and the status. What Cubism does with a model (its motions,
//! physics and picture) is the renderer's.
//!
//! Cubism Core and the Framework load with the first Live2D node in the app (`runtime.ts`); a
//! native host has its renderer from the start, so the node never waits on it.

pub mod drive;
pub mod files;

use crate::avatar::face::ease;
use drive::Params;
use latch_core::canvas::{CanvasId, Op};
use latch_core::net::{Fetched, Live2DDrive, Live2DInfo, ModelFiles, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, number_to_string};
use std::collections::HashSet;

pub const NODES: &[Ported] = &[Ported::new::<Live2d>("live2d")
    .parity(Parity::Exact)
    .faked_tests("they mock the Live2D runtime, its files and the asset library")];

const NOT_IN_LIBRARY: &str = "the file isn't in this browser's library";
const NOT_A_ZIP: &str =
    "a model from the library has to be a .zip of its folder (its .model3.json names the other files)";

/// `looksLikeUrl(s)`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

/// `/\.zip(\?|#|$)/i`.
fn names_a_zip(s: &str) -> bool {
    let lower = latch_value::jsstr::to_lower(s);
    lower.match_indices(".zip").any(|(i, _)| matches!(lower[i + 4..].chars().next(), None | Some('?' | '#')))
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    js_min(hi, js_max(lo, v))
}

/// The view's model as the node sees it (`view.ready`, `view.info`).
struct Model {
    info: Live2DInfo,
    /// Its parameter ids (`parameterSet(info)`).
    has: HashSet<String>,
}

/// One view (`Live2DView`) and the node's canvas it draws into.
struct View {
    id: u32,
    canvas: Option<CanvasId>,
    width: u32,
    height: u32,
    model: Option<Model>,
}

/// A load on its way (`load(rig, view, source)`), at the step it waits on.
enum Stage {
    /// `assetStorageManager.getAssetUrl(source)`.
    Asset(Ticket),
    /// `filesFromUrl(url)`: its `.model3.json`.
    Settings(Ticket, String),
    /// A zip's bytes: by URL (`check`: an answer that isn't ok fails), or the library's (read
    /// whatever answers).
    Zip { ticket: Ticket, url: String, check: bool },
    /// `view.load(files)`, for the model of this name.
    Load(Ticket, String),
}

struct Job {
    load_no: u64,
    stage: Stage,
}

/// `Live2DRig`.
#[derive(Default)]
struct Rig {
    source: String,
    size: String,
    load_no: u64,
    loading: bool,
    error: String,
    name: String,
    view: Option<View>,
    texture: Option<Value>,
    expression: Option<String>,
    /// A tracked face's parameters, eased (a `Map`: in the order first set).
    face: Params,
    motion_note: String,
    view_failed: bool,
    job: Option<Job>,
}

/// The renderer's loads land as each frame starts (the browser's, after the frame they're asked
/// in): one per engine, whichever Live2D node runs first. It also keeps each node's library asks,
/// as Stop doesn't end them: a load the node has moved on from (another file, Stop) still fetches
/// the file once the library answers, and only then sees it's no longer wanted.
#[derive(Default)]
pub struct Live2DModule {
    asks: Vec<(String, Ticket)>,
}

impl Shared for Live2DModule {
    fn frame_start(&mut self, net: &mut dyn Net, _now_ms: f64) {
        net.live2d_frame_start();
    }
}

impl Live2DModule {
    /// The node's asks other than the one its load waits on: fetched once answered.
    fn moved_on(&mut self, net: &mut dyn Net, node: &str, wanted: Option<Ticket>) {
        self.asks.retain(|(n, t)| {
            if n != node || Some(*t) == wanted {
                return true;
            }
            match net.asset_answer(*t) {
                None => true,
                Some(Some(url)) if !url.is_empty() => {
                    fetch(net, &url);
                    false
                }
                Some(_) => false,
            }
        });
    }
}

#[derive(Default)]
pub struct Live2d {
    rig: Option<Rig>,
}

fn fetch(net: &mut dyn Net, url: &str) -> Ticket {
    net.fetch(Request {
        url: url.to_owned(),
        method: Value::Undefined,
        headers: Value::Undefined,
        body: None,
        timeout: Value::Undefined,
    })
}

/// `res.ok`.
fn ok(status: f64) -> bool {
    (200.0..300.0).contains(&status)
}

impl Rig {
    /// `releaseView(rig)`.
    fn release_view(&mut self, net: &mut dyn Net) {
        self.load_no += 1;
        self.loading = false;
        if let Some(v) = self.view.take() {
            net.live2d_dispose(v.id);
            if let (Some(c), Some(g)) = (v.canvas, net.gfx()) {
                g.canvas_free(c);
            }
        }
        self.texture = None;
        self.expression = None;
    }

    /// `load(rig, view, source)` up to what it waits on.
    fn load(&mut self, net: &mut dyn Net, source: &str, asks: &mut Vec<Ticket>) {
        self.load_no += 1;
        self.loading = true;
        self.error.clear();
        if let Some(Job { stage: Stage::Load(t, _), .. }) = self.job.take() {
            net.live2d_forget(t);
        }
        let stage = if looks_like_url(source) && !source.starts_with("blob:") {
            if names_a_zip(source) {
                Stage::Zip { ticket: fetch(net, source), url: source.to_owned(), check: true }
            } else {
                Stage::Settings(fetch(net, source), source.to_owned())
            }
        } else if looks_like_url(source) {
            Stage::Zip { ticket: fetch(net, source), url: source.to_owned(), check: false }
        } else {
            let t = net.asset_ask(source);
            asks.push(t);
            Stage::Asset(t)
        };
        self.job = Some(Job { load_no: self.load_no, stage });
    }

    /// The load failed (`catch`): said, and the model let go of.
    fn failed(&mut self, net: &mut dyn Net, message: String) {
        self.error = message;
        if let Some(v) = &mut self.view {
            net.live2d_unload(v.id);
            v.model = None;
        }
        self.expression = None;
        self.loading = false;
    }

    /// What arrived for the load since the last frame, taken as the browser's callbacks take it.
    fn pump(&mut self, net: &mut dyn Net, locale: &str) {
        let Some(job) = self.job.take() else { return };
        if job.load_no != self.load_no {
            return;
        }
        let files = match job.stage {
            Stage::Asset(t) => match net.asset_answer(t) {
                None => return self.job = Some(Job { load_no: job.load_no, stage: Stage::Asset(t) }),
                Some(Some(url)) if !url.is_empty() => {
                    let stage = Stage::Zip { ticket: fetch(net, &url), url, check: false };
                    // Its answer may be here already: a library's file read in the same frame.
                    self.job = Some(Job { load_no: job.load_no, stage });
                    return self.pump(net, locale);
                }
                Some(_) => Err(NOT_IN_LIBRARY.to_owned()),
            },
            Stage::Settings(t, url) => match net.fetched(t) {
                None => return self.job = Some(Job { load_no: job.load_no, stage: Stage::Settings(t, url) }),
                Some(Fetched::Response { status, body, .. }) if ok(status) => files::from_url(&url, body),
                Some(Fetched::Response { status, .. }) => Err(format!("{url} answered {}", number_to_string(status))),
                Some(Fetched::Failed(m)) => Err(m),
                Some(Fetched::TimedOut) => Err("The operation was aborted.".into()),
            },
            Stage::Zip { ticket, url, check } => match net.fetched(ticket) {
                None => return self.job = Some(Job { load_no: job.load_no, stage: Stage::Zip { ticket, url, check } }),
                Some(Fetched::Response { status, .. }) if check && !ok(status) => {
                    Err(format!("{url} answered {}", number_to_string(status)))
                }
                Some(Fetched::Response { body, .. }) if check || files::is_zip(&body) => {
                    files::from_zip(&body, net, locale)
                }
                Some(Fetched::Response { .. }) => Err(NOT_A_ZIP.to_owned()),
                Some(Fetched::Failed(m)) => Err(m),
                Some(Fetched::TimedOut) => Err("The operation was aborted.".into()),
            },
            Stage::Load(t, name) => {
                match net.live2d_loaded(t) {
                    None => self.job = Some(Job { load_no: job.load_no, stage: Stage::Load(t, name) }),
                    Some(Ok(info)) => {
                        if let Some(v) = &mut self.view {
                            net.live2d_use(v.id, t);
                            let has = info.parameters.iter().cloned().collect();
                            v.model = Some(Model { info, has });
                        }
                        self.name = name;
                        self.expression = None;
                        self.motion_note.clear();
                        self.loading = false;
                    }
                    Some(Err(m)) => self.failed(net, m),
                }
                return;
            }
        };
        match files {
            Ok(files) => self.set_up(net, files),
            Err(m) => self.failed(net, m),
        }
    }

    /// The files found: the view asked to set the model up (`view.load(files, isCurrent)`).
    fn set_up(&mut self, net: &mut dyn Net, files: ModelFiles) {
        let Some(v) = &self.view else { return };
        let name = files.name.clone();
        let t = net.live2d_load(v.id, files);
        self.job = Some(Job { load_no: self.load_no, stage: Stage::Load(t, name) });
    }

    /// `new Live2DView(width, height)` with the node's canvas, or why it couldn't be.
    fn make_view(&mut self, net: &mut dyn Net, width: u32, height: u32) {
        let canvas = net.gfx().and_then(|g| g.canvas_new(""));
        if let (Some(c), Some(g)) = (canvas, net.gfx()) {
            g.canvas_draw(c, &[Op::Width(f64::from(width)), Op::Height(f64::from(height))]);
        }
        match net.live2d_view(canvas, width, height) {
            Ok(id) => self.view = Some(View { id, canvas, width, height, model: None }),
            Err(m) => {
                if let (Some(c), Some(g)) = (canvas, net.gfx()) {
                    g.canvas_free(c);
                }
                self.view_failed = true;
                self.error = m;
            }
        }
    }
}

fn strings(xs: &[String]) -> Value {
    Value::array(xs.iter().map(|x| Value::Str(x.clone())).collect())
}

impl Node for Live2d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let locale = ctx.locale().to_owned();
        let asset = ctx.control("file").clone();
        let url = latch_value::number::js_trim(&ctx.str("url", "")).to_owned();
        let source = if !url.is_empty() {
            url
        } else if let Value::Str(a) = &asset {
            a.clone()
        } else {
            String::new()
        };
        let mut out = latch_core::outputs([
            ("texture", Value::Null),
            ("ready", Value::Bool(false)),
            ("status", Value::Str(String::new())),
            ("expressions", Value::array(Vec::new())),
            ("motions", Value::array(Vec::new())),
            ("parameters", Value::array(Vec::new())),
        ]);
        match ctx.net().map_or(Ok(true), |net| net.live2d_ready()) {
            Ok(true) => {}
            Ok(false) => {
                let status = if source.is_empty() { "" } else { "Loading Live2D\u{2026}" };
                out.insert("status".into(), status.into());
                return Ok(out);
            }
            Err(why) => {
                out.insert("status".into(), Value::Str(why.clone()));
                out.insert("_error".into(), Value::Str(why));
                return Ok(out);
            }
        }
        let rig = self.rig.get_or_insert_with(Rig::default);
        let node = ctx.node_id.to_owned();
        let wanted = match &rig.job {
            Some(Job { stage: Stage::Asset(t), load_no }) if *load_no == rig.load_no => Some(*t),
            _ => None,
        };
        if let (module, Some(net), _) = ctx.shared_net::<Live2DModule>() {
            module.moved_on(net, &node, wanted);
            rig.pump(net, &locale);
        }

        let width = js_round(clamp(or(ctx.num("width", 1280.0), 1280.0), 128.0, 4096.0));
        let height = js_round(clamp(or(ctx.num("height", 720.0), 720.0), 128.0, 4096.0));
        let size = format!("{}x{}", number_to_string(width), number_to_string(height));
        let mut asks = Vec::new();
        if let Some(net) = ctx.net() {
            if size != rig.size || (rig.view.is_none() && !source.is_empty() && !rig.view_failed) {
                rig.release_view(net);
                rig.size = size;
                rig.source.clear();
                rig.view_failed = false;
                rig.make_view(net, width as u32, height as u32);
            }
            if rig.view.is_some() && source != rig.source {
                rig.source.clone_from(&source);
                rig.name.clear();
                rig.error.clear();
                if source.is_empty() {
                    rig.release_view(net);
                } else {
                    rig.load(net, &source, &mut asks);
                }
            }
        }
        if !asks.is_empty() {
            ctx.shared::<Live2DModule>().asks.extend(asks.into_iter().map(|t| (node.clone(), t)));
        }

        let mut expression_note = String::new();
        if rig.view.as_ref().is_some_and(|v| v.model.is_some()) {
            // A tracked face, eased; let go of at once when it's lost.
            let shapes_in = ctx.input("blendshapes");
            let shape_entries = drive::entries(shapes_in);
            let shapes = (drive::is_object(shapes_in) && !shape_entries.is_empty()).then_some(&shape_entries[..]);
            let shapes_array = matches!(shapes_in, Value::Array(_) | Value::Bytes(_) | Value::F32(_));
            let rot_in = ctx.input("headRotation");
            let rot = drive::is_object(rot_in).then_some(rot_in);
            let mirror = ctx.bool("mirror", true);
            let (has, info_expressions, info_motions) = {
                let m = rig.view.as_ref().and_then(|v| v.model.as_ref()).expect("checked above");
                (m.has.clone(), m.info.expressions.clone(), m.info.motions.clone())
            };
            let mut goal = drive::face_params(shapes, rot, mirror);
            for (id, v) in drive::arm_params(ctx.input("pose"), mirror, &has, &rig.face) {
                match goal.iter_mut().find(|(k, _)| *k == id) {
                    Some(e) => e.1 = v,
                    None => goal.push((id, v)),
                }
            }
            let dt = js_min(0.1, js_max(0.0, ctx.delta_time));
            let smoothing = ctx.num("smoothing", 0.5);
            rig.face.retain(|(id, _)| goal.iter().any(|(k, _)| k == id));
            let mut values: Vec<(String, f64)> = Vec::with_capacity(goal.len());
            for (id, v) in goal {
                let next = match rig.face.iter_mut().find(|(k, _)| *k == id) {
                    Some(e) => {
                        let next = if drive::is_arm_part(&id) { v } else { ease(e.1, v, smoothing, dt) };
                        e.1 = next;
                        next
                    }
                    None => {
                        rig.face.push((id.clone(), v));
                        v
                    }
                };
                values.push((id, next));
            }
            values.extend(drive::param_values(ctx.input("params")));

            let want = latch_value::number::js_trim(&ctx.str("expression", "")).to_owned();
            let wanted =
                !want.is_empty() && ctx.num("amount", 1.0) >= 0.1 && latch_value::jsstr::to_lower(&want) != "neutral";
            let expression = if wanted { drive::match_name(&info_expressions, &want).map(str::to_owned) } else { None };
            let view = rig.view.as_ref().map(|v| v.id).expect("checked above");
            if expression != rig.expression {
                if let Some(net) = ctx.net() {
                    net.live2d_expression(view, expression.as_deref());
                }
                rig.expression.clone_from(&expression);
            }
            if wanted && expression.is_none() {
                expression_note = format!("no expression called \"{want}\"");
            }

            if ctx.trig("play") {
                let motion = latch_value::number::js_trim(&ctx.str("motion", "")).to_owned();
                let found = drive::find_motion(&info_motions, &motion);
                let played = match (&found, ctx.net()) {
                    (Some((group, index)), Some(net)) => net.live2d_play(view, group, *index),
                    _ => false,
                };
                rig.motion_note = if found.is_some() && played {
                    String::new()
                } else if found.is_some() {
                    format!("couldn't play \"{motion}\" (its file didn't load)")
                } else if !motion.is_empty() {
                    format!("no motion called \"{motion}\"")
                } else {
                    String::new()
                };
            }

            let blink = ctx.bool("blink", true) && !drive::eyes_tracked(shapes, shapes_array);
            let drive = Live2DDrive {
                values: &values,
                mouth: clamp(ctx.num("mouth", 0.0), 0.0, 1.0),
                look: [clamp(ctx.num("lookX", 0.0), -1.0, 1.0), clamp(ctx.num("lookY", 0.0), -1.0, 1.0)],
                blink,
                breath: ctx.bool("breath", true),
                idle: ctx.bool("idle", true),
                zoom: clamp(ctx.num("zoom", 1.0), 0.05, 20.0),
                x: clamp(ctx.num("x", 0.0), -4.0, 4.0),
                y: clamp(ctx.num("y", 0.0), -4.0, 4.0),
            };
            if let Some(net) = ctx.net() {
                net.live2d_frame(view, dt, &drive);
                let v = rig.view.as_ref().expect("checked above");
                if let (Some(c), Some(g)) = (v.canvas, net.gfx())
                    && let Some(t) = g.canvas_publish(c, v.width, v.height)
                {
                    rig.texture = Some(t);
                }
            }
            let m = rig.view.as_ref().and_then(|v| v.model.as_ref()).expect("checked above");
            out.insert("texture".into(), rig.texture.clone().unwrap_or(Value::Null));
            out.insert("ready".into(), Value::Bool(true));
            out.insert("expressions".into(), strings(&m.info.expressions));
            out.insert("motions".into(), strings(&drive::motion_names(&m.info.motions)));
            out.insert("parameters".into(), strings(&m.info.parameters));
        }

        let info = rig.view.as_ref().and_then(|v| v.model.as_ref()).map(|m| &m.info);
        let status = if !rig.error.is_empty() {
            format!("Couldn't load it: {}", rig.error)
        } else if rig.loading {
            "Loading\u{2026}".to_owned()
        } else if let Some(info) = info {
            let count: f64 = info.motions.iter().map(|(_, n)| f64::from(*n)).sum();
            let parts = [
                format!("{}: {} motions, {} expressions", rig.name, number_to_string(count), info.expressions.len()),
                match info.warnings.first() {
                    Some(w) => format!("{} files missing ({w})", info.warnings.len()),
                    None => String::new(),
                },
                expression_note,
                rig.motion_note.clone(),
            ];
            parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("; ")
        } else {
            String::new()
        };
        out.insert("status".into(), Value::Str(status.clone()));
        if !rig.error.is_empty() {
            out.insert("_error".into(), Value::Str(status));
        }
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        // `releaseView(rig)`, the rig gone with it (a load it set going looks at its number, now
        // past, and stops; one waiting on the library still fetches once it's told: the module's).
        if let Some(mut rig) = self.rig.take() {
            rig.release_view(net);
        }
    }
}

/// `x || fallback`: NaN and zero give the fallback.
fn or(x: f64, fallback: f64) -> f64 {
    if x == 0.0 || x.is_nan() { fallback } else { x }
}
