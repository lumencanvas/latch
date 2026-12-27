//! Gaussian Splat (`splat-3d`, registry/3d/splat-3d/node.ts): a splat scan (PLY, SPZ, .splat,
//! .ksplat, SOG, RAD) from a URL or the library, its group in [`Three`]
//! ([`latch_core::three::splats`]).
//!
//! A page's own Spark reads the file (`SceneHost::load`) and draws it. Natively [`files`] reads it,
//! says nothing of its progress (the app's "Loading… 40%"), and keeps the splats on the splat object
//! (`buffers.splats`, not described) as Spark's packed encoding rounds them, for the GPU host's draw.

// (a page never needs it, and it is not small)
#[cfg(not(target_arch = "wasm32"))]
mod files;

use latch_core::host::{SceneFile, SceneLoad};
use latch_core::net::{Net, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::three::splats::SplatLook;
use latch_core::three::{Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::number_to_string;

/// Numbers per splat natively kept: centre 3, scales 3, quaternion 4, rgba 4.
pub const SPLAT_FLOATS: usize = 14;

/// `splat-3d`: its group and load in the flow's [`Three`] (`splatStates`), freed with the node.
#[derive(Default)]
pub struct Splat3d {
    /// The load the host's own reader does.
    hosted: Option<Ticket>,
}

impl Splat3d {
    /// The host's load, if it ended: shown, or why not.
    fn pump_hosted(&mut self, ctx: &mut Ctx<'_>) {
        let Some(ticket) = self.hosted else { return };
        let node = ctx.node_id.to_owned();
        let (three, net, _) = ctx.shared_net::<Three>();
        let Some(scene) = net.and_then(|n| n.scene_host()) else { return };
        let end = scene.loaded(ticket, three);
        let Some(mut st) = three.splats.remove(&node) else { return };
        match end {
            SceneLoad::Waiting(part) => st.progress = part,
            SceneLoad::Here { root: mesh, .. } => {
                st.loading = false;
                self.hosted = None;
                three.splat_show(&mut st, mesh);
            }
            SceneLoad::Failed(m) => {
                self.hosted = None;
                three.splat_failed(&mut st, &m);
            }
        }
        three.splats.insert(node, st);
    }

    /// What is loading now is another file, or none.
    fn drop_hosted(&mut self, net: &mut dyn Net) {
        if let Some(ticket) = self.hosted.take()
            && let Some(scene) = net.scene_host()
        {
            scene.unload(ticket);
        }
    }
}

/// The host's own reader, where it has one.
fn hosted_load(ctx: &mut Ctx<'_>, url: &str, file: &str, chosen: &str) -> Option<Ticket> {
    let scene = ctx.net()?.scene_host()?;
    Some(scene.load(&SceneFile { kind: "splat", url: &Value::Str(url.to_owned()), file, format: chosen }))
}

impl Node for Splat3d {
    fn dispose(&mut self, net: &mut dyn Net) {
        self.drop_hosted(net);
    }

    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        #[cfg(not(target_arch = "wasm32"))]
        files::pump(ctx);
        self.pump_hosted(ctx);
        let node = ctx.node_id.to_owned();
        // An empty wired URL (a cleared Textbox) leaves the typed one.
        let url = ctx.wired_or_typed("url", "");
        let file = match ctx.control("file") {
            Value::Str(f) if url.is_empty() => f.clone(),
            _ => String::new(),
        };
        let chosen = ctx.str("format", "auto");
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
            st.progress = 0.0;
            st.loading = !key.is_empty();
            if let Some(net) = ctx.net() {
                self.drop_hosted(net);
            }
            if key.is_empty() {
                ctx.shared::<Three>().splat_clear(&mut st);
            } else {
                self.hosted = hosted_load(ctx, &url, &file, &chosen);
            }
            #[cfg(not(target_arch = "wasm32"))]
            if self.hosted.is_none() {
                st.generation = files::start(ctx, &node, &url, &file, &chosen);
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
            (None, false, true) if st.progress > 0.0 => {
                format!("Loading… {}%", number_to_string(latch_value::number::js_round(st.progress * 100.0)))
            }
            (None, false, true) => "Loading…".to_owned(),
            (None, false, false) => format!("{} splats", grouped(count)),
        };
        let mut out = vec![("object", handle(st.group)), ("count", Value::Num(count)), ("status", Value::Str(status))];
        if let Some(e) = &st.error {
            out.insert(1, ("_error", Value::Str(e.clone())));
        }
        three.splats.insert(node, st);
        // A `data:` file is read before the next frame, as the browser's promises do.
        #[cfg(not(target_arch = "wasm32"))]
        files::pump(ctx);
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
    fn counts_group_by_threes() {
        assert_eq!(grouped(31060.0), "31,060");
        assert_eq!(grouped(5.0), "5");
        assert_eq!(grouped(1_234_567.0), "1,234,567");
    }
}
