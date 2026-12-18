//! `pick-3d` (registry/3d/pick-3d): what's under a point of the camera's view, the nearest
//! pickable object a ray from the camera through it meets (`latch_core::three::pick`, three's
//! raycast over the objects' real triangles, lines and points).

use latch_core::registry::Ported;
use latch_core::three::pick::transform_direction;
use latch_core::three::{Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Pick3d {
    /// The object under the point last frame (`st.last`).
    last: Option<u32>,
}

fn nums(v: [f64; 3]) -> Value {
    Value::array(v.iter().map(|x| Value::Num(*x)).collect())
}

impl Node for Pick3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let scene_in = ctx.input("scene").clone();
        let camera_in = ctx.input("camera").clone();
        let (x, y) = (ctx.num("x", 0.5), ctx.num("y", 0.5));
        let three = ctx.shared::<Three>();
        let mut out = latch_core::outputs([
            ("hit", Value::Bool(false)),
            ("object", Value::Null),
            ("name", Value::Str(String::new())),
            ("point", Value::array(Vec::new())),
            ("normal", Value::array(Vec::new())),
            ("distance", Value::Num(0.0)),
            ("changed", Value::Num(0.0)),
        ]);
        // `scene instanceof THREE.Object3D`, `camera instanceof THREE.Camera`.
        let scene = three.item(&scene_in).filter(|(_, i)| i.is_object()).map(|(s, _)| s);
        let camera = three.item(&camera_in).filter(|(_, i)| i.is_camera()).map(|(c, _)| c);
        let (Some(scene), Some(camera)) = (scene, camera) else {
            if self.last.take().is_some() {
                out.insert("changed".into(), Value::Num(1.0));
            }
            return Ok(out);
        };
        let hit = three.pick(scene, camera, x, y).map_err(NodeError::new)?;
        let object = hit.map(|h| h.object);
        if object != self.last {
            self.last = object;
            out.insert("changed".into(), Value::Num(1.0));
        }
        let (Some(hit), Some(item)) = (hit, object.and_then(|o| three.get(o))) else { return Ok(out) };
        // `hit.object.name || hit.object.type`.
        let name = match item.get("name") {
            v if v.truthy() => v.clone(),
            _ => Value::Str(item.type_name().to_owned()),
        };
        let normal = match hit.face_normal {
            Some(n) => nums(transform_direction(n, &three.world_matrix(hit.object))),
            None => Value::array(Vec::new()),
        };
        out.insert("hit".into(), Value::Bool(true));
        out.insert("object".into(), handle(hit.object));
        out.insert("name".into(), name);
        out.insert("point".into(), nums(hit.point));
        out.insert("normal".into(), normal);
        out.insert("distance".into(), Value::Num(hit.distance));
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Pick3d>("pick-3d")];
