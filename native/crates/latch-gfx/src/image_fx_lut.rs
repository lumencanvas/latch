//! `image-fx-lut` (LUT FX): src/renderer/registry/visual/image-fx-lut/node.ts
//!
//! A colour grade through a 3D lookup table: a built-in look, or a `.cube` file from a URL or the
//! asset library. The table becomes a texture of pixels per node ([`Gfx::data_texture`]), freed on
//! Stop, delete or a new table, and the `lut` preset samples it.
//!
//! A file loads as the app's `loadCube` does: the library asked for its URL (answered after the
//! frame), then the URL fetched, then the text read. Each load is a promise chain that outlives the
//! node state that started it: after a Stop or a new file it still makes its calls (the fetch, once
//! the library answers), and only its result is dropped. So loads live in the shared [`Luts`],
//! moved on at the start of each LUT FX's frame and between frames, the steps the browser takes
//! before a frame.

use crate::fx::{UNSUPPORTED, VisualGc, fx_uniform_values, or_512};
use crate::lut::{Lut, builtin_lut, lut_pixels, parse_cube};
use crate::presets::{self, Preset};
use latch_core::gfx::{Gfx, Shader, Uniform, UniformValue};
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_trim, number_to_string};
use latch_value::{UNDEFINED, Value};
use std::sync::LazyLock;

pub const NODES: &[Ported] = &[Ported::new::<ImageFxLut>("image-fx-lut")];

static PRESET: LazyLock<&'static Preset> = LazyLock::new(|| presets::get("lut").expect("the lut preset"));

const NOT_IN_LIBRARY: &str = "the file isn't in this browser's library";
const CHOOSE: &str = "Choose a .cube file or give a URL";

/// `looksLikeUrl`: `/^(https?:|blob:|data:|\/)/`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

/// Where a load's chain stands.
enum Step {
    /// `await getAssetUrl(source)`.
    Asking(Ticket),
    /// `await fetch(url)`, then `res.text()`.
    Fetching(Ticket),
    /// Settled: the table, or why not.
    Done(Result<Lut, String>),
}

struct Load {
    id: u64,
    node: String,
    /// `gen === st.gen`: false once the node moved on (a new table, Stop, delete).
    alive: bool,
    step: Step,
}

/// `fetch(url)`, as the node calls it: no init.
fn request(url: String) -> Request {
    Request { url, method: Value::Undefined, headers: Value::Undefined, body: None, timeout: Value::Undefined }
}

/// The loads in flight, every LUT FX's, oldest first.
#[derive(Default)]
pub struct Luts {
    next: u64,
    loads: Vec<Load>,
}

impl Luts {
    /// `loadCube(st, source)` started: by URL, the fetch goes out at once; else the library is
    /// asked first.
    fn start(&mut self, net: &mut dyn Net, node: &str, source: &str) -> u64 {
        let step = if looks_like_url(source) {
            Step::Fetching(net.fetch(request(source.to_owned())))
        } else {
            Step::Asking(net.asset_ask(source))
        };
        self.next += 1;
        self.loads.push(Load { id: self.next, node: node.to_owned(), alive: true, step });
        self.next
    }

    /// Node `node`'s file changed (`st.gen++`): what it was loading is no longer wanted, and
    /// `source`, if there's one, starts loading: the new load's id.
    fn replace(&mut self, net: Option<&mut dyn Net>, node: &str, source: Option<&str>) -> Option<u64> {
        for l in &mut self.loads {
            if l.node == node {
                l.alive = false;
            }
        }
        Some(self.start(net?, node, source?))
    }

    /// Each chain moved on as far as what has arrived lets it: an answer from the library makes
    /// its fetch; a response is read and parsed. A dead chain that has settled is gone.
    fn pump(&mut self, net: &mut dyn Net) {
        for l in &mut self.loads {
            if let Step::Asking(t) = l.step
                && let Some(answer) = net.asset_answer(t)
            {
                l.step = match answer {
                    Some(url) => Step::Fetching(net.fetch(request(url))),
                    None => Step::Done(Err(NOT_IN_LIBRARY.into())),
                };
            }
            if let Step::Fetching(t) = l.step
                && let Some(f) = net.fetched(t)
            {
                l.step = Step::Done(match f {
                    Fetched::Response { status, body, .. } if (200.0..=299.0).contains(&status) => {
                        parse_cube(&latch_core::net::body_text(&body))
                    }
                    Fetched::Response { status, .. } => {
                        Err(format!("the file didn't load ({})", number_to_string(status)))
                    }
                    Fetched::Failed(m) => Err(m),
                    // The node gives no timeout.
                    Fetched::TimedOut => Err("This operation was aborted".into()),
                });
            }
        }
        self.loads.retain(|l| l.alive || !matches!(l.step, Step::Done(_)));
    }

    /// Load `id`'s result, once it has settled and is still wanted.
    fn take(&mut self, id: u64) -> Option<Result<Lut, String>> {
        let i = self.loads.iter().position(|l| l.id == id && l.alive && matches!(l.step, Step::Done(_)))?;
        match self.loads.remove(i).step {
            Step::Done(r) => Some(r),
            _ => unreachable!(),
        }
    }
}

impl Shared for Luts {
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        for l in &mut self.loads {
            if !valid(&l.node) {
                l.alive = false;
            }
        }
    }

    fn dispose_all(&mut self, _net: &mut dyn Net) {
        for l in &mut self.loads {
            l.alive = false;
        }
    }

    fn between_frames(&mut self, net: &mut dyn Net, _now_ms: f64) {
        self.pump(net);
    }
}

/// `LutState`: what the node keeps between frames.
#[derive(Default)]
struct State {
    key: String,
    lut: Option<Lut>,
    texture: Option<Value>,
    error: String,
    /// The load it waits for.
    load: Option<u64>,
}

impl State {
    /// `freeTexture(st)`.
    fn free_texture(&mut self, g: Option<&mut dyn Gfx>) {
        if let (Some(t), Some(g)) = (self.texture.take(), g) {
            g.data_texture_free(&t);
        }
    }

    /// `useLut(st, lut, owner)`: the table's pixels uploaded as its texture.
    fn use_lut(&mut self, g: Option<&mut dyn Gfx>, lut: Lut, owner: &str) {
        let old = self.texture.take();
        let (w, h, px) = lut_pixels(&lut);
        self.texture = g.and_then(|g| {
            if let Some(t) = old {
                g.data_texture_free(&t);
            }
            g.data_texture(owner, w, h, &px)
        });
        self.lut = Some(lut);
    }
}

/// LUT FX: its state (made at its first frame with a source) and its compiled material.
#[derive(Default)]
pub struct ImageFxLut {
    st: Option<State>,
    compiled: Option<Shader>,
}

impl Node for ImageFxLut {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let node_id = ctx.node_id.to_owned();
        let total_time = ctx.total_time;
        let look = ctx.str("look", "teal-orange");
        let url = js_trim(&ctx.str("url", "")).to_owned();
        let asset = match ctx.controls.get("file") {
            Some(Value::Str(s)) => s.clone(),
            _ => String::new(),
        };
        let file = if url.is_empty() { asset } else { url };
        let inputs = ctx.inputs;
        let controls = ctx.controls;
        let input = inputs.get("source").unwrap_or(&UNDEFINED);

        let (luts, net, _) = ctx.shared_net::<Luts>();
        let mut net = net;
        // What arrived before the frame: the chains move on, and a result still wanted lands.
        if let Some(n) = net.as_deref_mut() {
            luts.pump(n);
        }
        if let Some(st) = self.st.as_mut()
            && let Some(id) = st.load
            && let Some(result) = luts.take(id)
        {
            st.load = None;
            match result {
                Ok(lut) => {
                    st.use_lut(net.as_deref_mut().and_then(|n| n.gfx()), lut, &node_id);
                    st.error.clear();
                }
                Err(e) => st.error = format!("Couldn't use the LUT: {e}"),
            }
        }

        let mut out = Outputs::new();
        // `resolveEffectSource`: a texture, at `image.width || 512` a side.
        let source = net
            .as_deref_mut()
            .and_then(|n| n.gfx())
            .and_then(|g| g.texture_size(input))
            .map(|(w, h)| (input.clone(), or_512(w), or_512(h)));
        let Some((source, sw, sh)) = source else {
            out.insert("texture".into(), Value::Null);
            out.insert("_error".into(), if input.truthy() { UNSUPPORTED.into() } else { Value::Null });
            return Ok(out);
        };

        let st = self.st.get_or_insert_with(State::default);
        let key = if look == "file" {
            if file.is_empty() { String::new() } else { format!("file:{file}") }
        } else {
            format!("look:{look}")
        };
        if key != st.key {
            st.key = key;
            st.error.clear();
            st.free_texture(net.as_deref_mut().and_then(|n| n.gfx()));
            st.lut = None;
            let source = (look == "file" && !file.is_empty()).then_some(file.as_str());
            // (A shorter borrow of the host than its own, as an `Option` can't coerce one.)
            st.load = luts.replace(net.as_deref_mut().map(|n| n as &mut dyn Net), &node_id, source);
            if look != "file" {
                let lut = builtin_lut(&look).map_err(NodeError::new)?;
                st.use_lut(net.as_deref_mut().and_then(|n| n.gfx()), lut, &node_id);
            }
        }

        // No table yet (loading, none chosen, or it failed): the picture passes through ungraded.
        let (Some(texture), Some(lut)) = (st.texture.clone(), st.lut.as_ref()) else {
            out.insert("texture".into(), source);
            let error = if !st.error.is_empty() {
                Value::from(st.error.clone())
            } else if look == "file" && file.is_empty() {
                CHOOSE.into()
            } else {
                Value::Null
            };
            out.insert("_error".into(), error);
            return Ok(out);
        };

        let Some(g) = net.and_then(|n| n.gfx()) else {
            out.insert("texture".into(), Value::Null);
            return Ok(out);
        };
        // `compileFxMaterial(ctx.nodeId, …)`, kept for the node.
        let shader = match self.compiled {
            Some(s) => s,
            None => match g.compile(&PRESET.stages[0].code, &PRESET.defs) {
                Ok(s) => *self.compiled.insert(s),
                Err(e) => {
                    out.insert("texture".into(), Value::Null);
                    out.insert("_error".into(), e.into());
                    return Ok(out);
                }
            },
        };
        g.set_time(total_time);
        let domain = |d: &[f64]| Value::array(d.iter().map(|v| Value::Num(*v)).collect());
        let mut uniforms: Vec<Uniform> = fx_uniform_values(&PRESET.uniforms, |name| match name {
            "u_size" => Value::Num(lut.size),
            "u_dmin" => domain(&lut.domain_min),
            "u_dmax" => domain(&lut.domain_max),
            // `ctx.inputs.get(name) ?? ctx.controls.get(name)`.
            _ => [inputs.get(name), controls.get(name)]
                .into_iter()
                .flatten()
                .find(|v| !v.is_nullish())
                .cloned()
                .unwrap_or(Value::Undefined),
        });
        uniforms.push(Uniform {
            name: "iChannel0".into(),
            ty: "sampler2D",
            value: UniformValue::Texture(Some(source)),
        });
        uniforms.push(Uniform {
            name: "iChannel1".into(),
            ty: "sampler2D",
            value: UniformValue::Texture(Some(texture)),
        });
        out.insert("texture".into(), g.render(shader, &uniforms, &node_id, Some(sw), Some(sh)).unwrap_or(Value::Null));
        out.insert("_error".into(), Value::Null);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        // Its table's texture freed (`gen++` is the shared loads': Stop and delete drop them there),
        // and its material.
        if let Some(mut st) = self.st.take() {
            st.free_texture(net.gfx());
        }
        if let (Some(s), Some(g)) = (self.compiled.take(), net.gfx()) {
            g.free(s);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::net::{Connection, Listener, Message, Settled, SocketEvent};

    /// A library and a web that answer when the test says.
    #[derive(Default)]
    struct Web {
        asks: Vec<Option<Option<String>>>,
        urls: Vec<String>,
        fetches: Vec<Option<Fetched>>,
    }

    impl Net for Web {
        fn connection(&mut self, _id: &str) -> Option<&mut dyn Connection> {
            None
        }
        fn listener_connection(&mut self, _listener: Listener) -> Option<&mut dyn Connection> {
            None
        }
        fn take(&mut self, _listener: Listener) -> Vec<Message> {
            Vec::new()
        }
        fn unlisten(&mut self, _listener: Listener) {}
        fn settled(&mut self, _ticket: Ticket) -> Option<Settled> {
            None
        }
        fn fetch(&mut self, request: Request) -> Ticket {
            self.urls.push(request.url);
            self.fetches.push(None);
            (self.fetches.len() - 1) as Ticket
        }
        fn fetched(&mut self, ticket: Ticket) -> Option<Fetched> {
            self.fetches[ticket as usize].take()
        }
        fn cancel(&mut self, _ticket: Ticket) {}
        fn answered(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
            None
        }
        fn socket_open(&mut self, _url: &str, _protocol: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _socket: Ticket) -> Vec<SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _socket: Ticket, _bytes: &[u8]) {}
        fn socket_close(&mut self, _socket: Ticket) {}
        fn asset_ask(&mut self, _id: &str) -> Ticket {
            self.asks.push(None);
            (self.asks.len() - 1) as Ticket
        }
        fn asset_answer(&mut self, ticket: Ticket) -> Option<Option<String>> {
            self.asks[ticket as usize].take()
        }
    }

    fn cube() -> Fetched {
        let text = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";
        Fetched::Response { status: 200.0, content_type: String::new(), body: text.as_bytes().to_vec() }
    }

    /// A load the node moved on from still makes its calls (the library answers, so it fetches),
    /// then goes once it settles; the one the node waits for stays until taken. Moving on to a
    /// look (no file) lets go of the file too.
    #[test]
    fn a_load_nobody_waits_for_still_fetches_then_goes() {
        let (mut net, mut luts) = (Web::default(), Luts::default());
        let a = luts.replace(Some(&mut net), "n1", Some("asset_1")).unwrap();
        let b = luts.replace(Some(&mut net), "n1", Some("https://x/b.cube")).unwrap();
        luts.start(&mut net, "n2", "https://x/other.cube");
        net.asks[0] = Some(Some("https://x/a.cube".into()));
        luts.between_frames(&mut net, 0.0);
        let urls = ["https://x/b.cube", "https://x/other.cube", "https://x/a.cube"];
        assert_eq!(net.urls, urls, "the dropped load fetches, between frames");
        for f in &mut net.fetches {
            *f = Some(cube());
        }
        luts.between_frames(&mut net, 0.0);
        assert_eq!(luts.loads.len(), 2, "the dropped load settled and went");
        assert!(luts.take(a).is_none());
        assert!(luts.take(b).is_some_and(|r| r.is_ok()));
        // n1 moves on to a look while n2's load waits: only n1's are let go of.
        let c = luts.replace(Some(&mut net), "n1", Some("https://x/c.cube")).unwrap();
        assert_eq!(luts.replace(Some(&mut net), "n1", None), None);
        net.fetches[3] = Some(cube());
        luts.between_frames(&mut net, 0.0);
        assert!(luts.take(c).is_none());
        assert_eq!(luts.loads.iter().map(|l| l.node.as_str()).collect::<Vec<_>>(), ["n2"]);
    }

    /// Delete lets go of the deleted node's loads, Stop of every one: each goes once it settles.
    #[test]
    fn delete_and_stop_let_go_of_loads() {
        let (mut net, mut luts) = (Web::default(), Luts::default());
        luts.start(&mut net, "gone", "https://x/1.cube");
        luts.start(&mut net, "kept", "https://x/2.cube");
        luts.gc(&|id| id == "kept", &mut net);
        net.fetches[0] = Some(cube());
        net.fetches[1] = Some(cube());
        luts.between_frames(&mut net, 0.0);
        assert_eq!(luts.loads.iter().map(|l| l.node.as_str()).collect::<Vec<_>>(), ["kept"]);
        luts.dispose_all(&mut net);
        luts.between_frames(&mut net, 0.0);
        assert!(luts.loads.is_empty());
    }
}
