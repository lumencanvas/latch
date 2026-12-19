//! Particles 3D (`registry/3d/particles-3d`): a three.quarks particle system
//! ([`latch_core::three::particles`]) in a group that goes into Scene 3D like any object. Settings
//! that change how a particle is born rebuild the system; Rate changes live, and Burst adds
//! particles to what's waiting. It steps only inside a scene, as the app's does.

use latch_core::registry::{Parity, Ported};
use latch_core::three::particles::{Settings, Shape};
use latch_core::three::{Three, color, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min};
use latch_value::{Value, json};
use std::f64::consts::PI;

/// `particles-3d`: its rig lives in the flow's [`Three`] (`particleRigs`), freed with the node.
#[derive(Default)]
pub struct Particles3d;

impl Node for Particles3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let shape = ctx.str("shape", "cone");
        let lifetime = js_max(0.05, ctx.num("lifetime", 2.0));
        let speed = js_max(0.0, ctx.num("speed", 2.0));
        let spread = js_min(90.0, js_max(0.0, ctx.num("spread", 25.0)));
        let size = js_max(0.001, ctx.num("size", 0.15));
        let end_size = js_max(0.0, ctx.num("endSize", 0.2));
        let start_color = ctx.str("startColor", "#ffd27a");
        let end_color = ctx.str("endColor", "#ff3b1f");
        let gravity = ctx.num("gravity", 0.0);
        let glow = ctx.bool("glow", true);
        let rate = js_max(0.0, js_min(5000.0, ctx.num("rate", 40.0)));
        // `JSON.stringify([shape, lifetime, …, glow])`: what sets how a particle is born.
        let key = json::stringify(&Value::array(vec![
            Value::Str(shape.clone()),
            Value::Num(lifetime),
            Value::Num(speed),
            Value::Num(spread),
            Value::Num(size),
            Value::Num(end_size),
            Value::Str(start_color.clone()),
            Value::Str(end_color.clone()),
            Value::Num(gravity),
            Value::Bool(glow),
        ]))
        .unwrap_or_default();

        let mut rig = {
            let three = ctx.shared::<Three>();
            let mut rig = match three.particles.remove(&id) {
                Some(rig) => rig,
                None => three.particle_rig(),
            };
            if key != rig.key || rig.system.is_none() {
                three.drop_particle_system(&mut rig);
                rig.blending = if glow { 2.0 } else { 1.0 };
                let settings = Settings {
                    shape: match shape.as_str() {
                        "sphere" => Shape::Sphere { radius: 0.1 },
                        "point" => Shape::Point,
                        _ => Shape::Cone { radius: 0.05, angle: (spread * PI) / 180.0 },
                    },
                    lifetime,
                    speed,
                    size,
                    end_size,
                    start: color::new(&Value::Str(start_color)),
                    end: color::new(&Value::Str(end_color)),
                    gravity: (gravity != 0.0).then_some(gravity),
                };
                three.build_particle_system(&mut rig, &settings, rate);
                rig.key = key;
            }
            rig
        };
        if let Some(system) = rig.system.as_mut() {
            system.rate = rate;
        }
        if ctx.trig("burst") {
            let n = js_max(1.0, js_min(5000.0, ctx.num("burstCount", 100.0)));
            if let Some(system) = rig.system.as_mut() {
                system.wait += n;
            }
        }
        let position = [ctx.num("posX", 0.0), ctx.num("posY", 0.0), ctx.num("posZ", 0.0)];
        let (in_scene, down) = {
            let three = ctx.shared::<Three>();
            if let Some(g) = three.get_mut(rig.group) {
                g.set_nums("position", &position);
            }
            // Particles live in the emitter's frame, turned to point up and by any Transform 3D:
            // gravity is world down seen from there.
            if rig.gravity.is_some()
                && let Some(e) = rig.emitter
            {
                rig.gravity = Some(three.particle_down(e));
            }
            (three.in_scene(rig.group), rig.gravity.unwrap_or([0.0, -1.0, 0.0]))
        };
        if in_scene {
            let dt = js_max(0.0, js_min(0.1, ctx.delta_time));
            if let Some(system) = rig.system.as_mut() {
                system.update(dt, down, &mut || ctx.random());
            }
            ctx.shared::<Three>().update_particle_batches(&mut rig);
        }
        let out = latch_core::outputs([
            ("object", handle(rig.group)),
            ("count", Value::Num(rig.system.as_ref().map_or(0.0, |s| s.num as f64))),
        ]);
        ctx.shared::<Three>().particles.insert(id, rig);
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Particles3d>("particles-3d").parity(Parity::Exact)];
