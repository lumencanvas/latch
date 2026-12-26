//! Image Loader (`registry/visual/image-loader/node.ts`): a picture from a URL or the asset
//! library, as a texture with its size and whether it's loading.
//!
//! A URL loads as an `<img>` with the node's Cross Origin; a library asset is asked of the library
//! first (answered after the frame), then loaded with Cross Origin anonymous. A loaded picture
//! becomes a texture named for the node, and the one it replaces is freed. What the browser fires
//! between frames (the library's answers, then the pictures' `load` and `error`) is taken at the
//! start of the node's frame, each kind in the order its loads were started.
//!
//! Stop or a delete drops the state, and with it the loads in flight: what they end with makes
//! nothing (the app's `imageLoaderState.get(id) !== state`, without which a picture arriving after
//! Stop made a texture nothing freed).

use latch_core::gfx::Gfx;
use latch_core::net::{Net, Picture, PictureLoad, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_js_string;
use latch_value::{Value, strict_eq};

pub const NODES: &[Ported] = &[Ported::new::<ImageLoader>("image-loader")];

const NOT_FOUND: &str = "Asset not found";
const ASSET_FAILED: &str = "Failed to load asset image";
const URL_FAILED: &str = "Failed to load image";

/// Where a load stands.
enum Step {
    /// `await getAssetUrl(assetId)`.
    Asking(Ticket),
    /// `img.src = url`, waiting for `load` or `error`.
    Loading(Ticket),
}

struct Load {
    /// The asset's key (`asset:<id>`) for a library load (`pendingAssetLoads` holds it); `None`
    /// for a URL's.
    asset: Option<String>,
    step: Step,
}

/// `imageLoaderState`'s entry, and the loads it started.
struct State {
    image: Option<Picture>,
    texture: Option<Value>,
    loading: bool,
    loaded_url: Value,
    error: Option<String>,
    loads: Vec<Load>,
}

impl State {
    fn new() -> Self {
        Self { image: None, texture: None, loading: false, loaded_url: Value::Null, error: None, loads: Vec::new() }
    }

    /// The picture made the node's texture, the old one freed (`onload`).
    fn show(&mut self, g: Option<&mut dyn Gfx>, owner: &str, picture: Picture) {
        let mut g = g;
        if let Some(old) = self.texture.take()
            && let Some(g) = g.as_deref_mut()
        {
            g.image_texture_free(&old);
        }
        self.texture = g.and_then(|g| g.image_texture(owner, &picture));
        self.image = Some(picture);
        self.loading = false;
    }

    /// What arrived since the node's last frame: the library's answers first (each starts its
    /// picture), then the pictures' ends.
    fn pump(&mut self, net: &mut dyn Net, owner: &str) {
        let mut i = 0;
        while i < self.loads.len() {
            if let Step::Asking(t) = self.loads[i].step
                && let Some(answer) = net.asset_answer(t)
            {
                // `if (assetUrl)`.
                match answer.filter(|url| !url.is_empty()) {
                    Some(url) => self.loads[i].step = Step::Loading(net.image_load(&url, Some("anonymous"))),
                    None => {
                        let key = self.loads.remove(i).asset.unwrap_or_default();
                        self.error = Some(NOT_FOUND.into());
                        self.loading = false;
                        self.loaded_url = Value::from(key);
                        continue;
                    }
                }
            }
            i += 1;
        }
        let mut i = 0;
        while i < self.loads.len() {
            let ended = match self.loads[i].step {
                Step::Loading(t) => net.image_loaded(t),
                Step::Asking(_) => None,
            };
            let Some(end) = ended else {
                i += 1;
                continue;
            };
            let load = self.loads.remove(i);
            match (load.asset, end) {
                (None, PictureLoad::Loaded(p)) => self.show(net.gfx(), owner, p),
                (None, PictureLoad::Failed) => {
                    self.loading = false;
                    self.error = Some(URL_FAILED.into());
                    self.image = None;
                    if let Some(old) = self.texture.take()
                        && let Some(g) = net.gfx()
                    {
                        g.image_texture_free(&old);
                    }
                }
                (Some(key), PictureLoad::Loaded(p)) => {
                    self.show(net.gfx(), owner, p);
                    self.loaded_url = Value::from(key);
                }
                // The old texture stays.
                (Some(key), PictureLoad::Failed) => {
                    self.error = Some(ASSET_FAILED.into());
                    self.loading = false;
                    self.loaded_url = Value::from(key);
                }
            }
        }
    }

    fn outputs(&self, error: bool) -> Outputs {
        let size = |f: fn(&Picture) -> u32| Value::Num(self.image.as_ref().map_or(0.0, |p| f64::from(f(p))));
        let mut out = Outputs::new();
        out.insert("texture".into(), self.texture.clone().unwrap_or(Value::Null));
        out.insert("width".into(), size(|p| p.width));
        out.insert("height".into(), size(|p| p.height));
        out.insert("loading".into(), Value::Bool(self.loading));
        if error && let Some(e) = &self.error {
            out.insert("_error".into(), Value::from(e.as_str()));
        }
        out
    }
}

/// `img.crossOrigin = v`, read back: `use-credentials` in any case, anything else anonymous.
fn reflect_cross_origin(v: &Value) -> &'static str {
    if to_js_string(v).eq_ignore_ascii_case("use-credentials") { "use-credentials" } else { "anonymous" }
}

#[derive(Default)]
pub struct ImageLoader {
    state: Option<State>,
}

impl Node for ImageLoader {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let url_input = ctx.inputs.get("url").cloned().unwrap_or(Value::Undefined);
        let url_control = ctx.control("url").clone();
        let asset_id = ctx.control("assetId").clone();
        let trigger = ctx.inputs.get("trigger").cloned().unwrap_or(Value::Undefined);
        let cross_origin = match ctx.control("crossOrigin") {
            Value::Undefined | Value::Null => Value::from("anonymous"),
            v => v.clone(),
        };
        let owner = ctx.node_id.to_owned();

        let state = self.state.get_or_insert_with(State::new);
        if let Some(net) = ctx.net() {
            state.pump(net, &owner);
        }
        let has_trigger = ctx.rising_edge("trigger", &trigger);

        if asset_id.truthy() {
            let key = format!("asset:{}", to_js_string(&asset_id));
            let same = strict_eq(&state.loaded_url, &Value::from(key.as_str()));
            if same && state.texture.is_some() && !has_trigger {
                return Ok(state.outputs(false));
            }
            let pending = state.loads.iter().any(|l| l.asset.is_some());
            if !pending && (!same || has_trigger) {
                state.loading = true;
                state.error = None;
                if let Some(net) = ctx.net() {
                    let ask = net.asset_ask(&to_js_string(&asset_id));
                    state.loads.push(Load { asset: Some(key), step: Step::Asking(ask) });
                }
            }
            return Ok(state.outputs(true));
        }

        // `urlInput ?? urlControl ?? ''`.
        let url = match (url_input, url_control) {
            (Value::Undefined | Value::Null, Value::Undefined | Value::Null) => Value::from(""),
            (Value::Undefined | Value::Null, c) => c,
            (i, _) => i,
        };
        if !url.truthy() {
            let mut out = Outputs::new();
            out.insert("texture".into(), Value::Null);
            out.insert("width".into(), Value::Num(0.0));
            out.insert("height".into(), Value::Num(0.0));
            out.insert("loading".into(), Value::Bool(false));
            return Ok(out);
        }
        let changed = !strict_eq(&url, &state.loaded_url);
        if (changed || has_trigger) && !state.loading {
            state.loading = true;
            state.loaded_url = url.clone();
            state.error = None;
            let cross_origin =
                (!strict_eq(&cross_origin, &Value::from("none"))).then(|| reflect_cross_origin(&cross_origin));
            if let Some(net) = ctx.net() {
                let load = net.image_load(&to_js_string(&url), cross_origin);
                state.loads.push(Load { asset: None, step: Step::Loading(load) });
            }
        }
        Ok(state.outputs(true))
    }

    /// Stop or a delete: the texture freed, and the loads in flight dropped.
    fn dispose(&mut self, net: &mut dyn Net) {
        let Some(state) = self.state.take() else { return };
        if let Some(texture) = state.texture
            && let Some(g) = net.gfx()
        {
            g.image_texture_free(&texture);
        }
        for load in state.loads {
            if let Step::Loading(t) = load.step {
                net.image_cancel(t);
            }
        }
    }
}
