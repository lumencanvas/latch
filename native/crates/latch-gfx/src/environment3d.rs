//! `environment-3d` (registry/3d/environment-3d): light a 3D scene from a studio, a sky or an
//! HDRI, and show it behind. The light itself is `latch_core::three::environment` (the app's
//! `EnvironmentState`); the PMREM and the HDRI's load are the host's ([`Gfx::three_environment`],
//! [`Gfx::three_hdr_load`]).
//!
//! [`Gfx::three_environment`]: latch_core::gfx::Gfx::three_environment
//! [`Gfx::three_hdr_load`]: latch_core::gfx::Gfx::three_hdr_load

use latch_core::registry::{Parity, Ported};
use latch_core::three::Three;
use latch_core::three::environment::EnvSettings;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Environment3d;

impl Node for Environment3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let scene_in = ctx.input("scene").clone();
        // `readEnv`'s `get`: a wired input that isn't null (HDRI URL's aside), else the control.
        let settings = EnvSettings::read(
            |k| match ctx.input(k) {
                v if k != "hdri" && !v.is_nullish() => v.clone(),
                _ => ctx.control(k).clone(),
            },
            ctx.input("hdri"),
        );
        let scene = ctx.shared::<Three>().item(&scene_in).filter(|(_, i)| i.kind == "Scene").map(|(s, _)| s);
        let Some(scene) = scene else {
            let (three, net, _) = ctx.shared_net::<Three>();
            three.environment_dispose(&id, net.and_then(|n| n.gfx()));
            return Ok(latch_core::outputs([
                ("scene", Value::Null),
                ("status", Value::Str("waiting for a scene".into())),
                ("error", Value::Str(String::new())),
            ]));
        };
        // Read only with a scene, as `env.apply(scene, settings, performance.now())` is.
        let now = ctx.performance_now();
        let (three, net, _) = ctx.shared_net::<Three>();
        let (status, error) = three.environment_apply(&id, scene, &settings, now, net.and_then(|n| n.gfx()));
        Ok(latch_core::outputs([
            ("scene", scene_in),
            ("status", Value::Str(status.into())),
            ("error", Value::Str(error)),
        ]))
    }
}

// The sun's direction is `Math.sin` and `Math.cos` (V8's fdlibm, libm's here).
pub const NODES: &[Ported] = &[Ported::new::<Environment3d>("environment-3d").parity(Parity::Ulps(4))];
