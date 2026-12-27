//! 3D Model (`gltf-loader`, registry/3d/gltf-loader/node.ts): a glTF or GLB loaded in the
//! background, one load per URL (or library file) and format, its error latched until either
//! changes; the model's place and size follow its inputs every frame.
//!
//! A page reads every format with three.js' own loaders (`SceneHost::load`); [`files`] reads glTF
//! where there is no page.

// (a page never needs them, and they are not small)
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod files;
#[cfg(not(target_arch = "wasm32"))]
pub mod gltf;

use latch_core::host::{SceneFile, SceneLoad};
use latch_core::net::{Net, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::three::{Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::to_js_string;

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
    /// The host's load, if it ended, taken as `files::pump` takes its own.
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
            SceneLoad::Here { root, .. } => {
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
        #[cfg(not(target_arch = "wasm32"))]
        files::pump(ctx);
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
            // `loadModel(href, f)` (a library file is taken as glTF when the format is Auto).
            #[cfg(not(target_arch = "wasm32"))]
            files::start(
                ctx,
                token,
                url.as_ref(),
                file.as_deref(),
                if chosen == "auto" { "gltf" } else { &chosen },
                &format,
            );
            #[cfg(target_arch = "wasm32")]
            let _ = token;
        }
        let error = ctx.shared::<Three>().model_loads.get(&node).and_then(|l| l.error.clone());
        let out = none(error.map_or(Value::Null, Value::Str));
        // A `data:` file is here already: read before the next frame, as the browser's promises do.
        #[cfg(not(target_arch = "wasm32"))]
        files::pump(ctx);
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
}
