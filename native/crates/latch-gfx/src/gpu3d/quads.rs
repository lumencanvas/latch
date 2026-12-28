//! Splats, and a particle system's batches: quads drawn instanced from one buffer.

use super::geometry::arrays_geometry;
use super::values::{flag, floats, num};
use super::{Geo, Host, Look, Made, Mat};
use latch_core::three::{Item, Three};
use latch_three::sys::*;
use latch_value::Value;
use latch_value::number::to_number;
use std::ffi::c_void;

/// A splat object's copies' attributes, from its kept splats (`latch-net` `splat::SPLAT_FLOATS`
/// each): name, item size, offset.
pub(super) const SPLAT_LAYOUT: [(&std::ffi::CStr, usize, usize); 4] =
    [(c"splatCenter", 3, 0), (c"splatScale", 3, 3), (c"splatQuat", 4, 6), (c"splatRgba", 4, 10)];

pub(super) const SPLAT_FLOATS: usize = 14;

/// What the host made for a splat object: its quad with the copies' attributes, and its material.
pub(super) struct SplatDraw {
    pub(super) geometry: *mut t3_geometry,
    pub(super) material: *mut t3_material,
    pub(super) capacity: usize,
}

/// The `splat` extension's hook: the draw's size in pixels.
///
/// # Safety
/// `user` is the host's size, alive while its renderer draws.
pub(super) unsafe extern "C" fn fill_render_size(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises.
    unsafe { t3_extension_set_uniform(c, c"renderSize".as_ptr(), user as *const f32, 2) };
}

/// `BILLBOARD_LAYOUT` on a quarks batch's instance buffer: name, item size, offset; its stride.
/// (`color` is `particleColor` here: three.c's `color` is the vertex colour slot.)
pub(super) const BATCH_LAYOUT: [(&std::ffi::CStr, usize, usize); 5] =
    [(c"offset", 3, 0), (c"rotation", 1, 3), (c"size", 3, 4), (c"uvTile", 1, 7), (c"particleColor", 4, 8)];

pub(super) const BATCH_STRIDE: usize = 12;

impl Host {
    /// A splat object made as an InstancedMesh: Spark's quad (`SplatGeometry`, corners -1 to 1) with
    /// the splats' attributes per copy, and a basic material with the `splat` extension, as
    /// SparkRenderer's material is set: double sided, transparent, depth tested, no depth written,
    /// normal blending. Nothing (a group) for one with no splats kept.
    pub(super) fn splat_made(&mut self, id: u32, item: &Item) -> Made {
        let count = match item.get("buffers") {
            Value::Object(m) => m.get("splats").and_then(floats).map_or(0, |s| s.len() / SPLAT_FLOATS),
            _ => 0,
        };
        if count == 0 {
            return Made::Unfilled;
        }
        if let Some(s) = self.splats.get(&id)
            && s.capacity == count
        {
            return Made::Splats { geometry: s.geometry, material: s.material, capacity: count };
        }
        if let Some(old) = self.splats.remove(&id) {
            // Safety: our holds, given up once.
            unsafe {
                t3_release(old.geometry as *mut c_void);
                t3_release(old.material as *mut c_void);
            }
        }
        // Safety: a new geometry and material, given attributes they hold.
        let draw = unsafe {
            let position = [-1.0f32, -1.0, 0.0, 1.0, -1.0, 0.0, 1.0, 1.0, 0.0, -1.0, 1.0, 0.0];
            let geometry = arrays_geometry(&position, &[0.0; 12], &[0.0; 8], &[0, 1, 2, 0, 2, 3]);
            for (name, size, _) in SPLAT_LAYOUT {
                let a = t3_instanced_buffer_attribute_new(T3_FLOAT32, std::ptr::null(), count as i32, size as i32);
                t3_geometry_set_named_attribute(geometry, name.as_ptr(), a);
                t3_release(a as *mut c_void);
            }
            let material = t3_mesh_basic_material_new(0xffffff);
            t3_material_set_extension(material, c"splat".as_ptr());
            let m = &mut *material;
            m.transparent = true;
            m.depth_write = false;
            m.depth_test = true;
            m.blending = 1;
            // (the quad's second axis is the first turned clockwise, so half the splats face away)
            m.side = T3_DOUBLE_SIDE;
            SplatDraw { geometry, material, capacity: count }
        };
        let made = Made::Splats { geometry: draw.geometry, material: draw.material, capacity: count };
        self.splats.insert(id, draw);
        made
    }

    /// A quarks batch made as an InstancedMesh: its geometry (the quad, and the five particle
    /// attributes as per-copy ones, kept per geometry item: quarks makes a new one when the buffer
    /// grows) and its material (a basic one with the `quarks` extension).
    pub(super) fn batch_made(&mut self, three: &Three, gid: u32, mid: u32) -> Made {
        let g = three.get(gid).expect("checked");
        let attribute = |name: &str| match g.get("attributes") {
            Value::Object(m) => m.get(name).cloned(),
            _ => None,
        };
        let capacity = attribute("offset").map_or(0.0, |a| match a {
            Value::Object(a) => a.get("count").map_or(0.0, to_number),
            _ => 0.0,
        }) as usize;
        if capacity == 0 {
            return Made::Plain;
        }
        let from = vec![Value::Str("quarks".into()), Value::Num(capacity as f64)];
        let geometry = match self.geometries.get(&gid) {
            Some(k) if k.from == from => k.ptr,
            _ => {
                let quad = |name: &str| attribute(name).as_ref().and_then(floats).unwrap_or_default();
                let index: Vec<u32> = floats(g.get("index")).unwrap_or_default().iter().map(|x| *x as u32).collect();
                // Safety: a new geometry, given attributes it holds.
                let ptr = unsafe {
                    let ptr = arrays_geometry(&quad("position"), &quad("normal"), &quad("uv"), &index);
                    for (name, size, _) in BATCH_LAYOUT {
                        let a = t3_instanced_buffer_attribute_new(
                            T3_FLOAT32,
                            std::ptr::null(),
                            capacity as i32,
                            size as i32,
                        );
                        t3_geometry_set_named_attribute(ptr, name.as_ptr(), a);
                        t3_release(a as *mut c_void);
                    }
                    ptr
                };
                if let Some(old) = self.geometries.insert(gid, Geo { from, ptr }) {
                    // Safety: our hold, given up once.
                    unsafe { t3_release(old.ptr as *mut c_void) };
                }
                ptr
            }
        };
        let Some(m) = three.get(mid) else { return Made::Plain };
        if self.materials.get(&(mid, Look::Own)).is_some_and(|k| k.kind != m.kind)
            && let Some(k) = self.materials.remove(&(mid, Look::Own))
        {
            // Safety: our hold, given up once.
            unsafe { t3_release(k.ptr as *mut c_void) };
        }
        let material = match self.materials.get(&(mid, Look::Own)) {
            Some(k) => k.ptr,
            None => {
                // Safety: a three.c constructor; the extension the renderer has a hook for.
                let ptr = unsafe {
                    let ptr = t3_mesh_basic_material_new(0xffffff);
                    (*ptr).force_single_pass = true;
                    t3_material_set_extension(ptr, c"quarks".as_ptr());
                    ptr
                };
                self.materials.insert((mid, Look::Own), Mat { kind: m.kind.clone(), ptr, key: Vec::new() });
                ptr
            }
        };
        // Safety: a live material of ours. The batch's material: transparent, no depth written,
        // its blending (Glow: additive).
        unsafe {
            let k = &mut *material;
            k.transparent = flag(m.get("transparent"), false);
            k.depth_write = flag(m.get("depthWrite"), true);
            k.depth_test = flag(m.get("depthTest"), true);
            k.blending = num(m.get("blending"), 1.0) as i32;
        }
        Made::Batch { geometry, material, capacity }
    }
}
