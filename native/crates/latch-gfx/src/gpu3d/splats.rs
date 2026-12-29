//! Gaussian Splat's splats: a quad drawn instanced, each copy a splat, its attributes written in Spark's order
//! (back to front) with the colours Spark's accumulator would give them.
//!
//! What Spark does on the GPU every time the view or the look changes (`SplatMesh`'s generator: a splat's colour
//! seen from here, recoloured, rounded into bytes) and in a worker (the sort) is done here on the CPU, over a few
//! threads for a big scan, and not at all while nothing changes.

use super::geometry::arrays_geometry;
use super::values::{floats, num};
use super::{Host, Made, draw_capacity};
use latch_core::three::math::{self, M4};
use latch_core::three::{Item, Three};
use latch_three::sys::*;
use latch_value::Value;
use std::ffi::{CStr, c_void};
use std::sync::Arc;

/// A splat object's copies' attributes, from its kept splats (`latch-net` `splat::SPLAT_FLOATS` each): name, item
/// size, offset.
const LAYOUT: [(&CStr, usize, usize); 4] =
    [(c"splatCenter", 3, 0), (c"splatScale", 3, 3), (c"splatQuat", 4, 6), (c"splatRgba", 4, 10)];

/// Numbers per splat.
const FLOATS: usize = 14;

/// Splats a thread takes at least: below it, one thread is quicker.
const SHARE: usize = 16_384;

/// What the host made for a splat object: its quad with the copies' attributes, and its material.
pub(super) struct SplatDraw {
    pub(super) geometry: *mut t3_geometry,
    pub(super) material: *mut t3_material,
    capacity: usize,
    /// What the attributes were last written for.
    shown: Option<Shown>,
}

/// What a splat object's attributes follow: its splats, where it and the camera are, and its look.
struct Shown {
    /// The kept splats, one allocation as long as they are the same.
    splats: Value,
    world: M4,
    eye: [f64; 3],
    opacity: f32,
    recolor: [f32; 3],
}

/// The `splat` extension's hook: the draw's size in pixels.
///
/// # Safety
/// `user` is the host's size, alive while its renderer draws.
pub(super) unsafe extern "C" fn fill_render_size(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises.
    unsafe { t3_extension_set_uniform(c, c"renderSize".as_ptr(), user as *const f32, 2) };
}

/// Numbers kept as a `Float32Array`, shared; or an array's, copied (a pixel check's).
fn shared(v: &Value) -> Option<Arc<Vec<f32>>> {
    match v {
        Value::F32(xs) => Some(xs.clone()),
        _ => floats(v).map(Arc::new),
    }
}

/// The splats' spherical harmonics (Spark's `extra.sh1` to `sh3`): each band's numbers as the integers Spark packs
/// them into, a splat's together, and what one is worth.
#[derive(Default)]
struct Harmonics {
    bands: Vec<(Arc<Vec<u8>>, f32)>,
}

/// Each band's terms, and the largest integer its numbers are packed as (7, 8 and 6 bits).
const BANDS: [(usize, f32); 3] = [(3, 63.0), (5, 127.0), (7, 31.0)];

impl Harmonics {
    /// From a splat object's `buffers`: `sh` (a `Uint8Array` a band, signed bytes) and `shMax`.
    fn of(buffers: &latch_value::Map) -> Harmonics {
        let Some(Value::Array(sh)) = buffers.get("sh") else { return Harmonics::default() };
        let max = buffers.get("shMax").and_then(floats).unwrap_or_default();
        let bands = sh.iter().zip(BANDS).enumerate().filter_map(|(i, (v, (_, most)))| match v {
            Value::Bytes(b) => Some((b.clone(), max.get(i).copied().unwrap_or(1.0) / most)),
            _ => None,
        });
        Harmonics { bands: bands.collect() }
    }

    /// What splat `i`'s colour gains seen along `dir` (`evaluatePackedSH`).
    fn at(&self, i: usize, dir: [f32; 3]) -> [f32; 3] {
        let terms = terms(dir);
        let mut rgb = [0.0f32; 3];
        let mut first = 0;
        for ((packed, worth), (n, _)) in self.bands.iter().zip(BANDS) {
            let Some(own) = packed.get(i * n * 3..(i + 1) * n * 3) else { break };
            let mut band = [0.0f32; 3];
            for (term, of) in terms[first..first + n].iter().zip(own.chunks_exact(3)) {
                for (sum, v) in band.iter_mut().zip(of) {
                    *sum += f32::from(*v as i8) * term;
                }
            }
            for (sum, v) in rgb.iter_mut().zip(band) {
                *sum += v * worth;
            }
            first += n;
        }
        rgb
    }
}

/// The fifteen spherical harmonics past the constant one, along a unit direction (`evaluatePackedSH1` to `3`).
fn terms([x, y, z]: [f32; 3]) -> [f32; 15] {
    let (xx, yy, zz) = (x * x, y * y, z * z);
    [
        -0.488_602_5 * y,
        0.488_602_5 * z,
        -0.488_602_5 * x,
        1.092_548_4 * x * y,
        -1.092_548_4 * y * z,
        0.315_391_5 * (2.0 * zz - xx - yy),
        -1.092_548_4 * x * z,
        0.546_274_2 * (xx - yy),
        -0.590_043_6 * y * (3.0 * xx - yy),
        2.890_611_4 * x * y * z,
        -0.457_045_8 * y * (4.0 * zz - xx - yy),
        0.373_176_3 * z * (2.0 * zz - 3.0 * xx - 3.0 * yy),
        -0.457_045_8 * x * (4.0 * zz - xx - yy),
        1.445_305_7 * z * (xx - yy),
        -0.590_043_6 * x * (xx - 3.0 * yy),
    ]
}

/// The splats' order, furthest from the camera first (Spark's `sortRadial`), nearest last; those as far, as kept.
fn order(splats: &[f32], world: &M4, eye: [f64; 3]) -> Vec<u32> {
    let m = world.map(|v| v as f32);
    let e = eye.map(|v| v as f32);
    let far = |s: &[f32]| {
        let p = [0, 1, 2].map(|r| m[r] * s[0] + m[4 + r] * s[1] + m[8 + r] * s[2] + m[12 + r] - e[r]);
        p[0] * p[0] + p[1] * p[1] + p[2] * p[2]
    };
    // (a distance's bits order as it does, so one integer holds the key and whose it is)
    let mut keys: Vec<u64> =
        splats.chunks_exact(FLOATS).enumerate().map(|(i, s)| u64::from(!far(s).to_bits()) << 32 | i as u64).collect();
    keys.sort_unstable();
    keys.into_iter().map(|k| k as u32).collect()
}

/// A colour's part as Spark's accumulator packs it.
fn byte(x: f32) -> f32 {
    (x.clamp(0.0, 1.0) * 255.0).round() / 255.0
}

/// A splat's colour as it is drawn: what is added seen from `eye` (in the splats' own frame), recoloured and faded,
/// in bytes (alpha halved into one, as Spark keeps it).
fn colour(s: &[f32], i: usize, sh: &Harmonics, eye: [f32; 3], look: &Shown) -> [f32; 4] {
    let mut rgb = [s[10], s[11], s[12]];
    if !sh.bands.is_empty() {
        let d = [s[0] - eye[0], s[1] - eye[1], s[2] - eye[2]];
        let far = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt().max(f32::MIN_POSITIVE);
        for (c, more) in rgb.iter_mut().zip(sh.at(i, d.map(|v| v / far))) {
            *c += more;
        }
    }
    let [r, g, b] = [0, 1, 2].map(|c| byte(rgb[c] * look.recolor[c]));
    [r, g, b, byte(s[13] * look.opacity / 2.0) * 2.0]
}

impl Host {
    /// A splat object made as an InstancedMesh: Spark's quad (`SplatGeometry`, corners -1 to 1) with the splats'
    /// attributes per copy, and a basic material with the `splat` extension, as SparkRenderer's material is set:
    /// double sided, transparent, depth tested, no depth written, normal blending. Nothing (a group) for one with
    /// no splats kept.
    pub(super) fn splat_made(&mut self, id: u32, item: &Item) -> Made {
        let count = match item.get("buffers") {
            Value::Object(m) => match m.get("splats") {
                Some(Value::F32(s)) => s.len() / FLOATS,
                Some(Value::Array(s)) => s.len() / FLOATS,
                _ => 0,
            },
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
            for (name, size, _) in LAYOUT {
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
            SplatDraw { geometry, material, capacity: count, shown: None }
        };
        let made = Made::Splats { geometry: draw.geometry, material: draw.material, capacity: count };
        self.splats.insert(id, draw);
        made
    }

    /// A splat object's splats for this draw, never culled; written again only when they, the camera, where they
    /// are or their look changed.
    ///
    /// # Safety
    /// `im` is live, made by [`Host::splat_made`] for this item.
    pub(super) unsafe fn write_splats(&mut self, three: &Three, id: u32, item: &Item, im: &mut t3_instanced_mesh) {
        let Some(draw) = self.splats.get_mut(&id) else { return };
        // Safety: as the caller promises.
        unsafe {
            im.count = draw.capacity.min(draw_capacity(im)) as i32;
            (*(im as *mut t3_instanced_mesh as *mut t3_object)).frustum_culled = false;
        }
        let Value::Object(buffers) = item.get("buffers") else { return };
        let Some(kept) = buffers.get("splats") else { return };
        let look = item.get("splats");
        let get = |k: &str| match look {
            Value::Object(m) => m.get(k).cloned().unwrap_or(Value::Undefined),
            _ => Value::Undefined,
        };
        let now = Shown {
            splats: kept.clone(),
            world: three.world_matrix(id),
            eye: self.eye,
            opacity: num(&get("opacity"), 1.0) as f32,
            recolor: floats(&get("recolor")).and_then(|c| c.try_into().ok()).unwrap_or([1.0; 3]),
        };
        let same = |was: &Shown| {
            was.splats.same_ref(&now.splats)
                && (was.world, was.eye, was.opacity, was.recolor) == (now.world, now.eye, now.opacity, now.recolor)
        };
        if draw.shown.as_ref().is_some_and(same) {
            return;
        }
        let Some(splats) = shared(kept) else { return };
        let sh = Harmonics::of(buffers);
        let eye = math::apply_m4(now.eye, &math::invert(&now.world)).map(|v| v as f32);
        let order = order(&splats, &now.world, now.eye);

        // Safety: as the caller promises; the attributes are `splat_made`'s, `capacity` copies long.
        let mut to = unsafe {
            LAYOUT.map(|(name, size, _)| {
                let a = t3_geometry_get_named_attribute(draw.geometry, name.as_ptr());
                (*a).version = (*a).version.wrapping_add(1);
                std::slice::from_raw_parts_mut((*a).array as *mut f32, draw.capacity * size)
            })
        };
        let write = |order: &[u32], to: [&mut [f32]; 4]| {
            let [center, scale, quat, rgba] = to;
            for (slot, i) in order.iter().enumerate() {
                let i = *i as usize;
                let s = &splats[i * FLOATS..(i + 1) * FLOATS];
                center[slot * 3..slot * 3 + 3].copy_from_slice(&s[0..3]);
                scale[slot * 3..slot * 3 + 3].copy_from_slice(&s[3..6]);
                quat[slot * 4..slot * 4 + 4].copy_from_slice(&s[6..10]);
                rgba[slot * 4..slot * 4 + 4].copy_from_slice(&colour(s, i, &sh, eye, &now));
            }
        };
        let threads = std::thread::available_parallelism().map_or(1, usize::from);
        let share = order.len().div_ceil(threads).max(SHARE);
        std::thread::scope(|on| {
            let write = &write;
            let mut shares = order.chunks(share).peekable();
            while let Some(part) = shares.next() {
                let mine: [&mut [f32]; 4] = std::array::from_fn(|k| {
                    let (a, rest) = std::mem::take(&mut to[k]).split_at_mut(part.len() * LAYOUT[k].1);
                    to[k] = rest;
                    a
                });
                // The last share is this thread's own.
                if shares.peek().is_some() {
                    on.spawn(move || write(part, mine));
                } else {
                    write(part, mine);
                }
            }
        });
        draw.shown = Some(now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Along each axis only the harmonics that point there answer, with Spark's constants.
    #[test]
    fn harmonics_answer_along_the_axes() {
        let near = |a: f32, b: f32| (a - b).abs() < 1e-6;
        let up = terms([0.0, 1.0, 0.0]);
        assert!(near(up[0], -0.488_602_5) && near(up[1], 0.0) && near(up[2], 0.0));
        assert!(near(up[5], -0.315_391_5) && near(up[7], -0.546_274_2) && near(up[8], 0.590_043_6));
        let on = terms([0.0, 0.0, 1.0]);
        assert!(near(on[1], 0.488_602_5) && near(on[5], 0.630_783) && near(on[11], 0.746_352_6));
    }

    /// One splat red from the right and not from the left: its packed numbers, signed, times what one is worth.
    #[test]
    fn a_band_reads_its_signed_bytes() {
        let mut sh1 = vec![0u8; 18];
        sh1[9 + 6] = -63i8 as u8; // the second splat's third term (along x), red
        let sh = Harmonics { bands: vec![(Arc::new(sh1), 2.0 / 63.0)] };
        assert_eq!(sh.at(0, [1.0, 0.0, 0.0]), [0.0; 3]);
        assert!((sh.at(1, [1.0, 0.0, 0.0])[0] - 0.977_205).abs() < 1e-5);
        assert!((sh.at(1, [-1.0, 0.0, 0.0])[0] + 0.977_205).abs() < 1e-5);
    }

    #[test]
    fn the_furthest_splat_comes_first_and_ties_stay_as_kept() {
        let at = |z: f32| {
            let mut s = [0.0f32; FLOATS];
            s[2] = z;
            s
        };
        let splats: Vec<f32> = [at(1.0), at(-3.0), at(1.0), at(0.5)].concat();
        assert_eq!(order(&splats, &math::IDENTITY, [0.0, 0.0, 2.0]), [1, 3, 0, 2]);
    }
}
