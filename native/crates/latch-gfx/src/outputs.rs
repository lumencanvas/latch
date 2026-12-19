//! Main Output (`registry/outputs/main-output`): the end of a visual flow. Its texture goes to
//! the host's output surface and on to `_input_texture` (what the editor's preview reads), and
//! Keep Screen Awake holds the display awake while it's on.
//!
//! Output Window (`registry/outputs/output-window`): its texture goes to its own surface, which
//! its window shows. Opening and closing the window are its buttons (actions), which a native
//! host doesn't run yet; each frame it says whether the window is open.
//!
//! A canvas input (the browser turns one into a texture) can't reach a native node: no native
//! node makes canvases yet, so anything but a texture is the unknown-type path.

use latch_core::gfx::texture_name;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

/// `defineLifecycle({ gc: gcOutputSurfaces })`: a deleted output's surface goes. Surfaces keep
/// their last frame through Stop.
#[derive(Default)]
struct SurfaceGc {
    shown: Vec<String>,
}

impl Shared for SurfaceGc {
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        self.shown.retain(|id| {
            let keep = valid(id);
            if !keep {
                net.free_output_surface(id);
            }
            keep
        });
    }
}

#[derive(Default)]
pub struct MainOutput {
    /// `keepAwakeState`: whether this node holds the display awake.
    awake: bool,
}

impl Node for MainOutput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let gc = ctx.shared::<SurfaceGc>();
        if !gc.shown.contains(&id) {
            gc.shown.push(id.clone());
        }
        let keep = ctx.bool("keepAwake", false);
        let input = ctx.input("texture").clone();
        let net = ctx.net();
        if keep != self.awake {
            if let Some(n) = net {
                n.screen_awake(keep);
            }
            self.awake = keep;
        }

        // `instanceof THREE.Texture`; a falsy value and any other type both clear the surface.
        let texture = texture_name(&input).is_some().then_some(input);
        if let Some(n) = ctx.net() {
            n.output_surface(&id, texture.as_ref());
        }
        let mut out = Outputs::new();
        out.insert("_input_texture".into(), texture.unwrap_or(Value::Null));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if self.awake {
            net.screen_awake(false);
            self.awake = false;
        }
    }
}

/// Output Window.
#[derive(Default)]
pub struct OutputWindow;

impl Node for OutputWindow {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        // Main Output's module registers the surfaces' gc in the app; it covers every surface.
        let gc = ctx.shared::<SurfaceGc>();
        if !gc.shown.contains(&id) {
            gc.shown.push(id.clone());
        }
        // `instanceof THREE.Texture`; anything else (a canvas aside) clears the surface.
        let input = ctx.input("texture").clone();
        let texture = texture_name(&input).is_some().then_some(input);
        let open = match ctx.net() {
            Some(n) => {
                n.output_surface(&id, texture.as_ref());
                n.output_window_open(&id)
            }
            None => false,
        };
        let mut out = Outputs::new();
        out.insert("open".into(), Value::Bool(open));
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<MainOutput>("main-output").no_outputs("it shows its texture on the output surface"),
    Ported::new::<OutputWindow>("output-window"),
];
