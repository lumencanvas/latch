//! Points 3D (`registry/3d/points-3d`): many points in one draw, from GPU Particles' Positions
//! (x, y, z, w a point) or a list of points, as an object for Scene 3D. Its object lives in the
//! flow's [`Three`] ([`latch_core::three::points`]), freed with the node.

use crate::shapes3d::parse_points;
use latch_core::registry::{Parity, Ported};
use latch_core::three::{Three, color, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Value, js_add, object};
use std::sync::Arc;

/// `isFloatBuffer(v)`: an object whose `data` is a Float32Array and whose `stride` is a number.
fn float_buffer(v: &Value) -> Option<(Arc<Vec<f32>>, Value)> {
    let Value::Object(m) = v else { return None };
    match (m.get("data"), m.get("stride")) {
        (Some(Value::F32(data)), Some(stride @ Value::Num(_))) => Some((data.clone(), stride.clone())),
        _ => None,
    }
}

#[derive(Default)]
pub struct Points3d;

impl Node for Points3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let mut rig = {
            let three = ctx.shared::<Three>();
            match three.points.remove(&id) {
                Some(rig) => rig,
                None => three.points_rig(),
            }
        };
        let buf = ctx.input("positions").clone();
        let count = match float_buffer(&buf) {
            Some((data, Value::Num(4.0))) => {
                let count = object::get(&buf, "count").into_owned();
                let version = object::get(&buf, "version").into_owned();
                ctx.shared::<Three>().points_upload(&mut rig, &data, count.clone(), version);
                count
            }
            _ => {
                // `ctx.inputs.get('points') ?? []`.
                let none = Value::array(Vec::new());
                let wired = ctx.input("points");
                let list = parse_points(if wired.is_nullish() { &none } else { wired }, 3);
                if list.is_empty() {
                    ctx.shared::<Three>().points_draw_range(&rig, Value::Num(0.0));
                    Value::Num(0.0)
                } else {
                    let mut data = vec![0.0f32; list.len() * 4];
                    for (i, [x, y, z]) in list.iter().enumerate() {
                        data[i * 4..i * 4 + 4].copy_from_slice(&[*x as f32, *y as f32, *z as f32, 1.0]);
                    }
                    let same = rig
                        .array
                        .as_ref()
                        .is_some_and(|a| a.len() == data.len() && a.iter().zip(&data).all(|(a, b)| a == b));
                    let version = if same { rig.version.clone() } else { js_add(&rig.version, &Value::Num(1.0)) };
                    let n = Value::Num(list.len() as f64);
                    ctx.shared::<Three>().points_upload(&mut rig, &Arc::new(data), n.clone(), version);
                    n
                }
            }
        };
        // `outputs(st, ctx, count)`: the material from the controls each frame.
        let size = match ctx.input("size") {
            Value::Num(n) => *n,
            _ => ctx.num("size", 0.03),
        };
        let tint = ctx.str("color", "#7dd3fc");
        let opacity = ctx.num("opacity", 0.8);
        let attenuate = ctx.bool("scaleWithDistance", true);
        let blending = if ctx.bool("glow", true) { 2.0 } else { 1.0 };
        let three = ctx.shared::<Three>();
        if let Some(m) = three.get_mut(rig.material) {
            m.set("size", Value::Num(size));
            let c = color::set(color::of(m.get("color")), &Value::Str(tint));
            m.set("color", color::value(c));
            m.set("opacity", Value::Num(opacity));
            m.set("sizeAttenuation", Value::Bool(attenuate));
            m.set("blending", Value::Num(blending));
        }
        let out = latch_core::outputs([("object", handle(rig.points)), ("count", count)]);
        three.points.insert(id, rig);
        Ok(out)
    }
}

/// Its colour goes through `Math.pow` (sRGB to linear), which V8 takes from the platform: a few ulps.
pub const NODES: &[Ported] = &[Ported::new::<Points3d>("points-3d").parity(Parity::Ulps(4))];
