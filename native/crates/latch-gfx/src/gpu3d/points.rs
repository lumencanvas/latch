//! Sized points: a cloud's and depth's, drawn as instanced quads.

use super::geometry::{arrays_geometry, unfilled};
use super::values::{f, flag, floats, rgb};
use super::{Host, Look, Made, Mat};
use latch_core::three::{Item, Three, id_of};
use latch_three::sys::*;
use latch_value::Value;
use latch_value::number::to_number;
use std::collections::HashMap;
use std::ffi::c_void;

/// A points object's copies' attributes (the `points` extension's): name, item size, offset.
/// (`pointUv`, Depth to 3D's aUv, read by its `depthpoints` extension only.)
pub(super) const POINTS_LAYOUT: [(&std::ffi::CStr, usize, usize); 4] =
    [(c"pointPosition", 3, 0), (c"pointSize", 1, 3), (c"pointAttenuate", 1, 4), (c"pointUv", 2, 5)];
/// Each point's own colour (the `points` extension's), white unless its material has `vertexColors`.
pub(super) const POINT_COLOR: &std::ffi::CStr = c"pointColor";

/// Depth to 3D's point shader's uniforms, by three.c material (what `fill_depth_points` sets).
#[derive(Clone, Copy)]
pub(super) struct DepthPoints {
    pub(super) values: [f32; 8],
    pub(super) map: *mut t3_texture,
}

pub(super) type DepthPointsByMaterial = HashMap<usize, DepthPoints>;

/// The `depthpoints` extension's hook: the draw's size and the material's uniforms.
///
/// # Safety
/// `user` is the host's `DepthPointsByMaterial`, its first entry the draw's size; alive while its
/// renderer draws.
pub(super) unsafe extern "C" fn fill_depth_points(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises; three.c's context for this draw.
    unsafe {
        let (size, all) = &*(user as *const (Box<[f32; 2]>, DepthPointsByMaterial));
        t3_extension_set_uniform(c, c"renderSize".as_ptr(), size.as_ptr(), 2);
        let Some(d) = all.get(&(t3_extension_material(c) as usize)) else { return };
        for (i, name) in [c"uSize", c"uScatter", c"uTime", c"uHasMap", c"uDecode"].iter().enumerate() {
            t3_extension_set_uniform(c, name.as_ptr(), &d.values[i], 1);
        }
        t3_extension_set_uniform(c, c"uColor".as_ptr(), d.values[5..8].as_ptr(), 3);
        if !d.map.is_null() {
            t3_extension_set_texture(c, c"uMap".as_ptr(), d.map);
        }
    }
}

/// What the host made for a points object: its quad with the copies' attributes, by capacity.
pub(super) struct PointsDraw {
    pub(super) geometry: *mut t3_geometry,
    pub(super) capacity: usize,
    /// Whether its points' colours were written, and so aren't all white.
    pub(super) coloured: bool,
}

/// A 64 × 64 white sprite whose alpha is a radial gradient through `stops` (at a fraction of the
/// radius, an alpha), sampled at each pixel's centre and past the last stop its alpha, as Chrome's
/// canvas fills `createRadialGradient(32, 32, 0, 32, 32, 32)` and WebGL uploads it (not
/// premultiplied: white wherever it shows). Against Chrome's bytes for Points 3D's dot, the alpha
/// is the same on 4032 of 4096 pixels and one less on the rest (Skia's rounding at .5).
pub(super) fn radial_sprite(stops: &[(f64, f64)]) -> Vec<u8> {
    let mut rgba = Vec::with_capacity(64 * 64 * 4);
    for y in 0..64 {
        for x in 0..64 {
            let (dx, dy) = (f64::from(x) + 0.5 - 32.0, f64::from(y) + 0.5 - 32.0);
            let t: f64 = (dx * dx + dy * dy).sqrt() / 32.0;
            let mut a = stops.last().map_or(0.0, |s| s.1);
            for w in stops.windows(2) {
                let ((t0, a0), (t1, a1)) = (w[0], w[1]);
                if t <= t1 {
                    a = if t <= t0 { a0 } else { a0 + (a1 - a0) * (t - t0) / (t1 - t0) };
                    break;
                }
            }
            let a = (a * 255.0).round() as u8;
            let c = if a > 0 { 255 } else { 0 };
            rgba.extend_from_slice(&[c, c, c, a]);
        }
    }
    rgba
}

/// Points 3D's dot (its node's `dotSprite()`): alpha 1 at the centre, 0.8 at 0.4 of the radius, 0
/// at the edge.
pub(super) const DOT_STOPS: [(f64, f64); 3] = [(0.0, 1.0), (0.4, 0.8), (1.0, 0.0)];

/// Particles 3D's sprite (its node's `spriteTexture()`): 64 × 64, white, its alpha a radial
/// gradient from 1 at the centre through 0.6 at 0.4 of the radius to 0 at the edge, sampled at
/// each pixel's centre, as Chrome's canvas fills it and WebGL uploads it (not premultiplied).
#[cfg(test)]
pub(super) fn sprite_pixels() -> Vec<u8> {
    let mut rgba = Vec::with_capacity(64 * 64 * 4);
    for y in 0..64 {
        for x in 0..64 {
            let (dx, dy) = (f64::from(x) + 0.5 - 32.0, f64::from(y) + 0.5 - 32.0);
            let t: f64 = (dx * dx + dy * dy).sqrt() / 32.0;
            let a: f64 = if t <= 0.4 {
                1.0 - t / 0.4 * 0.4
            } else if t < 1.0 {
                0.6 * (1.0 - (t - 0.4) / 0.6)
            } else {
                0.0
            };
            let a = (a * 255.0).round() as u8;
            let c = if a > 0 { 255 } else { 0 };
            rgba.extend_from_slice(&[c, c, c, a]);
        }
    }
    rgba
}

/// The `quarks` extension's hook: the sprite.
///
/// # Safety
/// `user` is the host's sprite, alive while its renderer draws.
pub(super) unsafe extern "C" fn fill_sprite(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises.
    unsafe { t3_extension_set_texture(c, c"sprite".as_ptr(), user as *mut t3_texture) };
}

/// Whether a material is Depth to 3D's point shader (a `ShaderMaterial` with its uniforms).
pub(super) fn is_depth_points(m: &Item) -> bool {
    m.kind == "ShaderMaterial"
        && matches!(m.get("uniforms"), Value::Object(u) if ["uSize", "uScatter", "uHasMap", "uDecode", "uColor"].iter().all(|k| u.contains_key(*k)))
}

/// A geometry's positions as a points object reads them: the kept buffer (Points 3D's, x y z w
/// each) or the described array, how many there are (the attribute's count), and the stride
/// between them.
pub(super) fn points_of(g: &Item) -> (Vec<f32>, usize, usize) {
    let attribute = match g.get("attributes") {
        Value::Object(m) => m.get("position").cloned().unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    };
    let array = match g.get("buffers") {
        Value::Object(m) => m.get("position").and_then(floats),
        _ => None,
    }
    .or_else(|| floats(&attribute))
    .unwrap_or_default();
    let count = match &attribute {
        Value::Object(a) => a.get("count").map_or(0.0, to_number),
        _ => 0.0,
    };
    let count = if count.is_finite() && count > 0.0 { count as usize } else { 0 };
    let stride = array.len().checked_div(count).map_or(3, |s| s.max(3));
    let count = count.min(array.len() / stride);
    (array, count, stride)
}

/// Each point's colour and alpha, for a material with `vertexColors`: white for one without, black for a geometry
/// that has none (what WebGL reads where there's no attribute), opaque where a colour is three numbers.
pub(super) fn colours_of(g: &Item, count: usize) -> Vec<[f32; 4]> {
    let attribute = match g.get("attributes") {
        Value::Object(m) => m.get("color").cloned().unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    };
    let array = match g.get("buffers") {
        Value::Object(m) => m.get("color").and_then(floats),
        _ => None,
    }
    .or_else(|| floats(&attribute))
    .unwrap_or_default();
    let size = match &attribute {
        Value::Object(a) => a.get("itemSize").map_or(3.0, to_number),
        _ => 3.0,
    };
    let size = if size == 4.0 { 4 } else { 3 };
    (0..count)
        .map(|i| {
            let mut c = [0.0, 0.0, 0.0, 1.0];
            if let Some(from) = array.get(i * size..(i + 1) * size) {
                c[..size].copy_from_slice(from);
            }
            c
        })
        .collect()
}

impl Host {
    /// Depth to 3D's point material: a basic one with the `depthpoints` extension (opaque, depth
    /// tested and written, as a ShaderMaterial is by default), its uniforms this draw read from
    /// the store's for the hook.
    pub(super) fn depth_points_material(&mut self, three: &Three, mid: u32) -> Option<*mut t3_material> {
        let item = three.get(mid)?;
        if self.materials.get(&(mid, Look::Own)).is_some_and(|m| m.kind != item.kind)
            && let Some(m) = self.materials.remove(&(mid, Look::Own))
        {
            self.depth_points.1.remove(&(m.ptr as usize));
            // Safety: our hold, given up once.
            unsafe { t3_release(m.ptr as *mut c_void) };
        }
        let ptr = match self.materials.get(&(mid, Look::Own)) {
            Some(m) => m.ptr,
            None => {
                // Safety: a three.c constructor; the extension the renderer has a hook for.
                let ptr = unsafe {
                    let ptr = t3_mesh_basic_material_new(0xffffff);
                    t3_material_set_extension(ptr, c"depthpoints".as_ptr());
                    ptr
                };
                self.materials.insert((mid, Look::Own), Mat { kind: item.kind.clone(), ptr, key: Vec::new() });
                ptr
            }
        };
        let u = |k: &str| match item.get("uniforms") {
            Value::Object(m) => m.get(k).cloned().unwrap_or(Value::Undefined),
            _ => Value::Undefined,
        };
        // (with no picture, a texture still bound for three.c, never read: uHasMap is off)
        let map = id_of(&u("uMap")).and_then(|t| self.texture(three, t)).unwrap_or(self.dot);
        let c = rgb(&u("uColor")).unwrap_or(t3_color { r: 1.0, g: 1.0, b: 1.0 });
        let on = |k: &str| if flag(&u(k), false) { 1.0 } else { 0.0 };
        let values = [
            f(&u("uSize"), 0.02),
            f(&u("uScatter"), 0.0),
            f(&u("uTime"), 0.0),
            on("uHasMap"),
            on("uDecode"),
            c.r,
            c.g,
            c.b,
        ];
        self.depth_points.1.insert(ptr as usize, DepthPoints { values, map });
        Some(ptr)
    }

    /// A points object made as an InstancedMesh of a quad, its copies as many as its position
    /// buffer holds, with its material (a basic one with the `points` extension). Nothing (a group)
    /// for one with no positions kept.
    pub(super) fn points_made(&mut self, three: &Three, id: u32, item: &Item, mid: u32) -> Made {
        let geometry = id_of(item.get("geometry")).and_then(|g| three.get(g));
        if geometry.is_none_or(unfilled) {
            return Made::Unfilled;
        }
        let capacity = geometry.map_or(0, |g| points_of(g).1);
        if capacity == 0 {
            return Made::Plain;
        }
        let material = if three.get(mid).is_some_and(is_depth_points) {
            self.depth_points_material(three, mid)
        } else {
            self.material(three, mid)
        };
        let Some(material) = material else { return Made::Plain };
        if let Some(p) = self.points.get(&id)
            && p.capacity == capacity
        {
            return Made::Points { geometry: p.geometry, material, capacity };
        }
        if let Some(old) = self.points.remove(&id) {
            // Safety: our hold, given up once.
            unsafe { t3_release(old.geometry as *mut c_void) };
        }
        // Safety: a new geometry, given attributes it holds.
        let geometry = unsafe {
            let position = [-1.0f32, -1.0, 0.0, 1.0, -1.0, 0.0, 1.0, 1.0, 0.0, -1.0, 1.0, 0.0];
            let uv = [0.0f32, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0];
            let geometry = arrays_geometry(&position, &[0.0; 12], &uv, &[0, 1, 2, 0, 2, 3]);
            for (name, size, _) in POINTS_LAYOUT {
                let a = t3_instanced_buffer_attribute_new(T3_FLOAT32, std::ptr::null(), capacity as i32, size as i32);
                t3_geometry_set_named_attribute(geometry, name.as_ptr(), a);
                t3_release(a as *mut c_void);
            }
            let white = vec![1.0f32; capacity * 4];
            let a = t3_instanced_buffer_attribute_new(T3_FLOAT32, white.as_ptr() as *const c_void, capacity as i32, 4);
            t3_geometry_set_named_attribute(geometry, POINT_COLOR.as_ptr(), a);
            t3_release(a as *mut c_void);
            geometry
        };
        self.points.insert(id, PointsDraw { geometry, capacity, coloured: false });
        Made::Points { geometry, material, capacity }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn points_3ds_dot_is_chromes_gradient() {
        // Chrome's alpha along the middle row (y = 32) at x = 0, 10, 20 and 31, read back from the
        // node's own canvas; white wherever it shows.
        let dot = super::radial_sprite(&super::DOT_STOPS);
        let alpha = |x: usize| dot[(32 * 64 + x) * 4 + 3];
        assert_eq!([0, 10, 20, 31].map(alpha), [5, 112, 209, 252]);
        assert_eq!(&dot[(32 * 64 + 31) * 4..(32 * 64 + 31) * 4 + 3], &[255, 255, 255]);
        // Particles 3D's sprite comes out as it did.
        assert_eq!(super::radial_sprite(&[(0.0, 1.0), (0.4, 0.6), (1.0, 0.0)]), super::sprite_pixels());
    }
}
