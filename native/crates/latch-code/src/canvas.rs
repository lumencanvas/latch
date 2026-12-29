//! The code nodes' 2D canvas (`canvas.js`): `OffscreenCanvas`, its context and a texture made from
//! one, over the host's canvases ([`latch_core::gfx::Gfx`]'s `canvas_*`), as
//! tests/helpers/fakeCanvas.ts gives the browser's code one in the recorders.
//!
//! Each canvas is the host's, made for the owner `offscreen<k>` (k counting the run's canvases,
//! across nodes and Stops, as the recorder counts a case's), so its texture is
//! `texture#offscreen<k>/canvas1`. A call that is one of [`Op`]'s typed ones exactly is handed
//! over as that; anything else (a curve, a gradient, an argument that isn't a number) as it was
//! made ([`Op::Raw`]), for the raster to read as a browser does.
//!
//! A host without a 2D canvas still gives scripts their canvases: what's done to them goes
//! nowhere, and a texture of one stays a `Texture`.

use latch_core::Ctx;
use latch_core::canvas::{Canvas2d, Op};
use latch_core::net::Net;
use latch_core::shared::Shared;
use latch_value::Value;
use rquickjs::object::Property;
use rquickjs::{Array, Ctx as Js, Function, Object};

use crate::host;
use crate::js::{bridge, from_js};

const CANVAS: &str = include_str!("canvas.js");

/// Where a runtime keeps canvas.js's `flush` (every canvas's calls to the host). Read-only.
const FLUSH_GLOBAL: &str = "__latchCanvasFlush";

/// The run's script canvases, and how many canvases and gradients have been made: the numbers
/// count on across nodes and Stops, as the recorder's do across a case.
#[derive(Default)]
pub struct ScriptCanvases {
    made: u64,
    gradients: u64,
    canvases: Vec<ScriptCanvas>,
}

struct ScriptCanvas {
    k: u64,
    node: String,
    /// `None` on a host without a 2D canvas.
    canvas: Option<Canvas2d>,
}

impl ScriptCanvases {
    fn get(&mut self, k: u64) -> Option<&mut Canvas2d> {
        self.canvases.iter_mut().find(|c| c.k == k).and_then(|c| c.canvas.as_mut())
    }

    fn free(canvases: Vec<ScriptCanvas>, net: &mut dyn Net) {
        let Some(g) = net.gfx() else { return };
        for c in canvases.into_iter().filter_map(|c| c.canvas) {
            c.free(g);
        }
    }
}

impl Shared for ScriptCanvases {
    /// Stop: the scripts' state goes, and their canvases with it.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        Self::free(std::mem::take(&mut self.canvases), net);
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let (keep, gone) = std::mem::take(&mut self.canvases).into_iter().partition(|c| valid(&c.node));
        self.canvases = keep;
        Self::free(gone, net);
    }
}

/// A call as canvas.js logs it, as the host takes it: a typed [`Op`] where it is one exactly.
pub fn op_of(v: Value) -> Op {
    match Op::from_value(&v) {
        Some(op) if op.to_value() == v => op,
        _ => Op::Raw(v),
    }
}

/// Call `f` on the frame's context, its time the host's (`limit`).
fn with<R>(f: impl FnOnce(&mut Ctx<'static>) -> R) -> Option<R> {
    crate::limit::hosts(|| host::with(f))
}

/// Give the runtime of `js` `OffscreenCanvas` (canvas.js) over the host's canvases. Its functions
/// read the context [`crate::host::scoped`] lends, so the runtime must only run inside it.
pub fn install(js: &Js<'_>) -> rquickjs::Result<()> {
    let host = Object::new(js.clone())?;
    host.set("canvasNew", Function::new(js.clone(), canvas_new)?)?;
    host.set("canvasDraw", Function::new(js.clone(), canvas_draw)?)?;
    host.set("canvasDrawn", Function::new(js.clone(), canvas_drawn)?)?;
    host.set("canvasPublish", Function::new(js.clone(), canvas_publish)?)?;
    host.set("canvasMeasure", Function::new(js.clone(), canvas_measure)?)?;
    host.set("gradientNew", Function::new(js.clone(), gradient_new)?)?;
    host.set("textureShown", Function::new(js.clone(), crate::three::texture_shown)?)?;
    let make: Function = js.eval(CANVAS)?;
    let made: Object = make.call((host, bridge(js)?))?;
    js.globals().set("OffscreenCanvas", made.get::<_, rquickjs::Value>("OffscreenCanvas")?)?;
    js.globals().prop(FLUSH_GLOBAL, Property::from(made.get::<_, Function>("flush")?))
}

/// The end of a run: every canvas's calls to the host.
pub fn flush(js: &Js<'_>) -> rquickjs::Result<()> {
    js.globals().get::<_, Function>(FLUSH_GLOBAL)?.call(())
}

/// `new OffscreenCanvas(w, h)`, its sizes taken: its number.
fn canvas_new(w: f64, h: f64) -> f64 {
    with(|c| {
        let node = c.node_id.to_owned();
        let (s, net, _) = c.shared_net::<ScriptCanvases>();
        s.made += 1;
        let k = s.made;
        let owner = format!("offscreen{k}");
        let canvas = net.and_then(|n| n.gfx()).and_then(|g| Canvas2d::sized(g, &owner, w, h));
        s.canvases.push(ScriptCanvas { k, node, canvas });
        k as f64
    })
    .unwrap_or(f64::NAN)
}

/// What was done to canvas `k` since it was last handed over, as canvas.js logged it.
fn canvas_draw<'js>(js: Js<'js>, k: f64, ops: Array<'js>) -> rquickjs::Result<()> {
    let bridge = bridge(&js)?;
    let mut list = Vec::with_capacity(ops.len());
    for op in ops.iter::<rquickjs::Value>() {
        list.push(op_of(from_js(&bridge, op?)?));
    }
    with(|c| {
        let (s, net, _) = c.shared_net::<ScriptCanvases>();
        let Some(canvas) = s.get(k as u64) else { return };
        for op in list {
            canvas.apply(op);
        }
        if let Some(g) = net.and_then(|n| n.gfx()) {
            canvas.flush(g);
        }
    });
    Ok(())
}

/// Canvas `k` drawn into another (handed over first).
fn canvas_drawn(k: f64) {
    with(|c| {
        let (s, net, _) = c.shared_net::<ScriptCanvases>();
        let (Some(canvas), Some(g)) = (s.get(k as u64), net.and_then(|n| n.gfx())) else { return };
        let handle = Value::Opaque(format!("handle:offscreen#{}", k as u64));
        canvas.drawn(g, &handle);
    });
}

/// Canvas `k` uploaded (handed over first): its texture's handle, as the runtime names objects
/// (`handle:texture#…`), or nothing from a host without a 2D canvas.
fn canvas_publish(k: f64) -> Option<String> {
    with(|c| {
        let (s, net, _) = c.shared_net::<ScriptCanvases>();
        let (canvas, g) = (s.get(k as u64)?, net.and_then(|n| n.gfx())?);
        match canvas.publish(g)? {
            Value::Opaque(name) => Some(name),
            _ => None,
        }
    })
    .flatten()
}

/// `measureText(text).width` on canvas `k` as it stands (handed over first).
fn canvas_measure(k: f64, text: String) -> f64 {
    with(|c| {
        let (s, net, _) = c.shared_net::<ScriptCanvases>();
        let (canvas, g) = (s.get(k as u64)?, net.and_then(|n| n.gfx())?);
        Some(canvas.measure(g, &text))
    })
    .flatten()
    .unwrap_or(0.0)
}

/// A gradient's number, counting the run's.
fn gradient_new() -> f64 {
    with(|c| {
        let s = c.shared::<ScriptCanvases>();
        s.gradients += 1;
        s.gradients as f64
    })
    .unwrap_or(f64::NAN)
}
