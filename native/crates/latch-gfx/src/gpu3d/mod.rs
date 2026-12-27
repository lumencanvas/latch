//! Render 3D's draw on the GPU (docs/agents/plans/N9_3D_2026-12-18.md, step 4): the scene in the
//! store ([`Three`]) mirrored into three.c objects (`latch-three`) and drawn by three.c's WebGPU
//! renderer on the shader renderer's own device. three.c draws three.js r187's node renderer's
//! programs; the app draws with the classic WebGLRenderer, and the two agree within 1 a channel
//! except where §2 of the plan says (PCF shadow edges, a tone-mapped clear colour, translucent
//! blending), which `tests/pixels3d.rs` measures against the app's own pictures. Sized points,
//! which r187's node renderer draws a pixel wide, are drawn as WebGL draws them (the `points`
//! extension on an instanced quad).
//!
//! The mirror: a three.c object for each store item reached, made on first sight and written
//! whole on every draw (transform, visibility, shadows, a light's or a camera's numbers, every
//! field of a material), so a value changed anywhere is drawn as it is. A geometry is built again
//! only when what it's made from changes (its parameters and `applied`, or its buffers). An item
//! gone from the store is let go. Store numbers are never reused within a store; a new store (a
//! new run) may reuse them, which is harmless because everything is rewritten each draw and a
//! mismatched kind is made again.
//!
//! The renderer is set as the app's: MSAA ×4, PCF shadows, sRGB output, cleared to transparent
//! black, with the draw's tone mapping and exposure.
//!
//! Environment 3D's PMREM (room, sky) is the host's (`env3d`), drawn as the scene's environment
//! and background; Render 3D's post effects are `fx3d`'s, after three.c draws into their target;
//! Line 3D's tube is built here (`latch_core::three::tube`). Instances 3D's glow in each copy's
//! colour and Heightfield 3D's displacement and bump maps are LATCH's generator extensions
//! (`latch-three/extensions`: `glow`, `heightfield`, `heightwire`), which three.c's builder makes
//! programs with on first use. Particles 3D's three.quarks batches are InstancedMeshes of the
//! quad, each particle a copy, drawn by the `quarks` extension (quarks' `SpriteBatch` shader) with
//! the node's sprite. A texture on a wire into a material is the renderer's own texture,
//! wrapped for three.c (`t3_texture_from_wgpu`) and sampled as the app's `CanvasTexture`; one
//! whose min filter reads mips is a mipmapped copy, its levels made each draw ([`crate::mips`]).
//! A VRM's toon materials and their outlines are the `mtoon` extension's ([`mtoon`]). A mesh with
//! several materials draws each of its geometry's groups in the one it names, as three.js does.
//! Not drawn yet, each said once: a material three.c has no program for (other
//! `ShaderMaterial`s), textures not from a wire, light, env, specular, gradient and clearcoat
//! maps, a splat's spherical harmonics, ambient occlusion, and Render 3D's depth texture.

mod mtoon;

use latch_core::gfx::ThreeDraw;
use latch_core::three::{Item, Three, id_of};
use latch_three::sys::*;
use latch_three::webgpu::{DeviceHandle, ffi, release_texture_view, texture_handle, texture_view_handle};
use latch_value::Value;
use latch_value::number::to_number;
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::sync::Mutex;

/// LATCH's generator extensions (`latch-three/extensions/<name>.mjs`) that declare no values.
const EXTENSIONS: [&std::ffi::CStr; 1] = [c"glow"];

/// The hook of an extension that declares no values.
unsafe extern "C" fn fill_nothing(_: *mut t3_extension_ctx, _: *mut c_void) {}

/// A Heightfield 3D material's values for the `heightfield` and `heightwire` extensions.
struct Height {
    map: *mut t3_texture,
    displacement: f32,
    bump: f32,
}

/// Heightfield materials by their address: what the extensions' hook fills.
type Heights = HashMap<usize, Height>;

/// The heightfield extensions' hook: the material's height map and scales.
///
/// # Safety
/// `user` is the host's `Heights`, alive while its renderer draws.
unsafe extern "C" fn fill_height(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises; three.c's context for this draw.
    unsafe {
        let heights = &*(user as *const Heights);
        let Some(h) = heights.get(&(t3_extension_material(c) as usize)) else { return };
        t3_extension_set_texture(c, c"heightMap".as_ptr(), h.map);
        t3_extension_set_uniform(c, c"displacementScale".as_ptr(), &h.displacement, 1);
        t3_extension_set_uniform(c, c"bumpScale".as_ptr(), &h.bump, 1);
    }
}

/// three.c's program tables are process-wide and unguarded: one draw at a time in the process.
static THREE_C: Mutex<()> = Mutex::new(());

/// `WGPUTextureFormat_RGBA8Unorm`, the output's format.
const RGBA8: i32 = 0x16;

/// The output three.c draws into (rows top first), and the handle three.c holds to its view.
struct Out {
    texture: wgpu::Texture,
    handle: ffi::WGPUTextureView,
    view: wgpu::TextureView,
}

/// What a mirrored object was made as: a mesh-like one with the three.c geometry and material it
/// holds (made again when either is: a geometry built anew, a material of another kind) and, for
/// instances, its capacity; anything else from its kind alone.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Made {
    Plain,
    /// Something to draw that has nothing in it yet (a mesh before its first depth frame or its
    /// font, splats still loading): a group, as three draws nothing of it.
    Unfilled,
    Mesh {
        geometry: *mut t3_geometry,
        material: *mut t3_material,
        capacity: usize,
    },
    /// A three.quarks `SpriteBatch`: its particles as an InstancedMesh's copies.
    Batch {
        geometry: *mut t3_geometry,
        material: *mut t3_material,
        capacity: usize,
    },
    /// Gaussian Splat's splats (Spark's `SplatMesh`): each an InstancedMesh's copy.
    Splats {
        geometry: *mut t3_geometry,
        material: *mut t3_material,
        capacity: usize,
    },
    /// A `Points` with a PointsMaterial: each point an InstancedMesh's copy of a quad.
    Points {
        geometry: *mut t3_geometry,
        material: *mut t3_material,
        capacity: usize,
    },
}

/// A points object's copies' attributes (the `points` extension's): name, item size, offset.
/// (`pointUv`, Depth to 3D's aUv, read by its `depthpoints` extension only.)
const POINTS_LAYOUT: [(&std::ffi::CStr, usize, usize); 4] =
    [(c"pointPosition", 3, 0), (c"pointSize", 1, 3), (c"pointAttenuate", 1, 4), (c"pointUv", 2, 5)];

/// Depth to 3D's point shader's uniforms, by three.c material (what `fill_depth_points` sets).
#[derive(Clone, Copy)]
struct DepthPoints {
    values: [f32; 8],
    map: *mut t3_texture,
}
type DepthPointsByMaterial = HashMap<usize, DepthPoints>;

/// The `depthpoints` extension's hook: the draw's size and the material's uniforms.
///
/// # Safety
/// `user` is the host's `DepthPointsByMaterial`, its first entry the draw's size; alive while its
/// renderer draws.
unsafe extern "C" fn fill_depth_points(c: *mut t3_extension_ctx, user: *mut c_void) {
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
struct PointsDraw {
    geometry: *mut t3_geometry,
    capacity: usize,
}

/// A splat object's copies' attributes, from its kept splats (`latch-net` `splat::SPLAT_FLOATS`
/// each): name, item size, offset.
const SPLAT_LAYOUT: [(&std::ffi::CStr, usize, usize); 4] =
    [(c"splatCenter", 3, 0), (c"splatScale", 3, 3), (c"splatQuat", 4, 6), (c"splatRgba", 4, 10)];
const SPLAT_FLOATS: usize = 14;

/// What the host made for a splat object: its quad with the copies' attributes, and its material.
struct SplatDraw {
    geometry: *mut t3_geometry,
    material: *mut t3_material,
    capacity: usize,
}

/// The `splat` extension's hook: the draw's size in pixels.
///
/// # Safety
/// `user` is the host's size, alive while its renderer draws.
unsafe extern "C" fn fill_render_size(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises.
    unsafe { t3_extension_set_uniform(c, c"renderSize".as_ptr(), user as *const f32, 2) };
}

/// `BILLBOARD_LAYOUT` on a quarks batch's instance buffer: name, item size, offset; its stride.
/// (`color` is `particleColor` here: three.c's `color` is the vertex colour slot.)
const BATCH_LAYOUT: [(&std::ffi::CStr, usize, usize); 5] =
    [(c"offset", 3, 0), (c"rotation", 1, 3), (c"size", 3, 4), (c"uvTile", 1, 7), (c"particleColor", 4, 8)];
const BATCH_STRIDE: usize = 12;

/// An InstancedMesh's capacity (its matrices' count).
///
/// # Safety
/// `im` is live.
unsafe fn draw_capacity(im: &t3_instanced_mesh) -> usize {
    // Safety: as the caller promises.
    unsafe { if im.instance_matrix.is_null() { 0 } else { (*im.instance_matrix).count as usize } }
}

/// A 64 × 64 white sprite whose alpha is a radial gradient through `stops` (at a fraction of the
/// radius, an alpha), sampled at each pixel's centre and past the last stop its alpha, as Chrome's
/// canvas fills `createRadialGradient(32, 32, 0, 32, 32, 32)` and WebGL uploads it (not
/// premultiplied: white wherever it shows). Against Chrome's bytes for Points 3D's dot, the alpha
/// is the same on 4032 of 4096 pixels and one less on the rest (Skia's rounding at .5).
fn radial_sprite(stops: &[(f64, f64)]) -> Vec<u8> {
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
const DOT_STOPS: [(f64, f64); 3] = [(0.0, 1.0), (0.4, 0.8), (1.0, 0.0)];

/// Particles 3D's sprite (its node's `spriteTexture()`): 64 × 64, white, its alpha a radial
/// gradient from 1 at the centre through 0.6 at 0.4 of the radius to 0 at the edge, sampled at
/// each pixel's centre, as Chrome's canvas fills it and WebGL uploads it (not premultiplied).
#[cfg(test)]
fn sprite_pixels() -> Vec<u8> {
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
unsafe extern "C" fn fill_sprite(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises.
    unsafe { t3_extension_set_texture(c, c"sprite".as_ptr(), user as *mut t3_texture) };
}

struct Obj {
    kind: String,
    made: Made,
    ptr: *mut t3_object,
}

struct Mat {
    kind: String,
    ptr: *mut t3_material,
    /// What three.js would need `needsUpdate` for (the program's choices), as last written.
    key: Vec<i64>,
}

struct Geo {
    from: Vec<Value>,
    ptr: *mut t3_geometry,
}

/// A texture item a material samples: three.c's texture over the renderer's texture it shows.
struct Tx {
    src: wgpu::Texture,
    ptr: *mut t3_texture,
    /// The mipmapped copy three.c samples, for a map whose min filter reads mips
    /// ([`crate::mips`]): filled from `src` before each draw, its levels averaged in linear light
    /// for an sRGB map (the bool).
    mips: Option<(wgpu::Texture, bool)>,
    /// Sampled through an sRGB view (decoded as read): an sRGB map.
    srgb: bool,
}

/// The renderer's textures by name, as a draw finds them (`gpu::Renderer`'s, handles cloned).
pub(crate) type Pictures = HashMap<String, (wgpu::Texture, wgpu::TextureView)>;

/// The material maps three.c samples: the item's key, three.c's slot.
const MAP_SLOTS: [(&str, t3_map_slot); 7] = [
    ("map", T3_MAP),
    ("normalMap", T3_NORMAL_MAP),
    ("aoMap", T3_AO_MAP),
    ("emissiveMap", T3_EMISSIVE_MAP),
    ("roughnessMap", T3_ROUGHNESS_MAP),
    ("metalnessMap", T3_METALNESS_MAP),
    ("alphaMap", T3_ALPHA_MAP),
];

/// A skinned mesh's binding: its item's skeleton and bind matrix as they were, the bones' objects,
/// and three.c's skeleton of them, which meshes of one skeleton share (each with its own hold).
struct Skin {
    skeleton: Value,
    bind: Vec<f64>,
    bones: Vec<*mut t3_object>,
    ptr: *mut t3_skeleton,
}

pub(crate) struct Host {
    _device: DeviceHandle,
    r: *mut t3_renderer,
    size: (u32, u32),
    out: Option<Out>,
    objects: HashMap<u32, Obj>,
    materials: HashMap<u32, Mat>,
    geometries: HashMap<u32, Geo>,
    /// Texture items by id.
    /// By item, and whether it's the one a scene has as its background.
    textures: HashMap<(u32, bool), Tx>,
    /// What the heightfield extensions fill, at an address their hook keeps.
    heights: Box<Heights>,
    /// Particles 3D's sprite, which the `quarks` extension samples.
    sprite: *mut t3_texture,
    /// Points 3D's dot, the map of its PointsMaterial.
    dot: *mut t3_texture,
    /// Each points object's quad, by item.
    points: HashMap<u32, PointsDraw>,
    /// The draw's size and each Depth to 3D point material's uniforms, at an address the
    /// `depthpoints` hook keeps.
    depth_points: Box<(Box<[f32; 2]>, DepthPointsByMaterial)>,
    /// Each toon material's values, at an address the `mtoon` hook keeps.
    toons: Box<mtoon::Toons>,
    /// A white texel: a map a toon material hasn't got.
    white: *mut t3_texture,
    /// An invisible material: one of a mesh's several that can't be drawn.
    unseen: *mut t3_material,
    /// Each splat object's quad and material, by item.
    splats: HashMap<u32, SplatDraw>,
    /// What each skinned mesh is bound to, by item.
    skins: HashMap<u32, Skin>,
    /// The draw's size in pixels, which the `splat` extension reads.
    render_size: Box<[f32; 2]>,
    /// The camera's world position this draw (splats are sorted by distance from it).
    eye: [f64; 3],
    /// The renderer's textures during a draw.
    pictures: Pictures,
    said: HashSet<String>,
    /// Environment 3D's PMREMs (`Gfx::three_environment`).
    envs: crate::env3d::Envs,
    /// Render 3D's post effects, made on the first draw with them.
    fx: Option<crate::fx3d::Fx>,
    /// The mip chains' generator, and the device and queue this draw has (for a map's chain).
    mips: Option<crate::mips::Mips>,
    gpu: Option<(wgpu::Device, wgpu::Queue)>,
}

// Safety: three.c's objects are reached only through the host, by whoever holds it, and every
// call into three.c is made under `THREE_C`.
unsafe impl Send for Host {}

fn num(v: &Value, default: f64) -> f64 {
    match v {
        Value::Undefined => default,
        v => to_number(v),
    }
}

fn f(v: &Value, default: f64) -> f32 {
    num(v, default) as f32
}

fn flag(v: &Value, default: bool) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Undefined => default,
        v => v.truthy(),
    }
}

/// A stored vector's components (`position`, a colour).
fn comps(v: &Value) -> Vec<f64> {
    match v {
        Value::Array(xs) => xs.iter().map(to_number).collect(),
        Value::F32(xs) => xs.iter().map(|x| f64::from(*x)).collect(),
        _ => Vec::new(),
    }
}

fn rgb(v: &Value) -> Option<t3_color> {
    let c = match v {
        // `{ kind: 'Color', rgb }`, as a scene's background is held.
        Value::Object(m) => comps(m.get("rgb")?),
        v => comps(v),
    };
    (c.len() == 3).then(|| t3_color { r: c[0] as f32, g: c[1] as f32, b: c[2] as f32 })
}

/// A long array's numbers as floats: the kept buffer, or the numbers a description wrote out.
fn floats(v: &Value) -> Option<Vec<f32>> {
    match v {
        Value::F32(xs) => Some(xs.to_vec()),
        Value::Array(xs) => xs.iter().map(|x| x.as_num().map(|n| n as f32)).collect(),
        Value::Object(m) => m.get("array").and_then(floats),
        _ => None,
    }
}

/// `parameters[name]`, or three's default for it.
fn param(item: &Item, name: &str, default: f64) -> f64 {
    match item.get("parameters") {
        Value::Object(p) => num(p.get(name).unwrap_or(&Value::Undefined), default),
        _ => default,
    }
}

/// A segment count as three's generators take one (`Math.floor`), at least `min`.
fn segs(item: &Item, name: &str, default: f64, min: f64) -> i32 {
    param(item, name, default).floor().max(min) as i32
}

impl Host {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Host {
        let _one = THREE_C.lock().unwrap_or_else(|e| e.into_inner());
        let handle = DeviceHandle::new(device, queue);
        let heights: Box<Heights> = Box::default();
        let mut render_size = Box::new([1.0f32, 1.0]);
        let size_ptr = render_size.as_mut_ptr() as *mut c_void;
        let pixels = radial_sprite(&[(0.0, 1.0), (0.4, 0.6), (1.0, 0.0)]);
        // Safety: a new texture from 64 × 64 RGBA pixels.
        let sprite = unsafe { t3_texture_new(64, 64, pixels.as_ptr()) };
        let depth_points: Box<(Box<[f32; 2]>, DepthPointsByMaterial)> =
            Box::new((Box::new([1.0, 1.0]), HashMap::new()));
        let pixels = radial_sprite(&DOT_STOPS);
        // Safety: as above; the dot is an sRGB canvas texture (`colorSpace = SRGBColorSpace`).
        let dot = unsafe {
            let t = t3_texture_new(64, 64, pixels.as_ptr());
            (*t).color_space = T3_SRGB_COLOR_SPACE;
            t
        };
        let toons: Box<mtoon::Toons> = Box::default();
        // Safety: a new texture from one RGBA pixel.
        let white = unsafe { t3_texture_new(1, 1, [255u8; 4].as_ptr()) };
        // Safety: a new material, ours to write.
        let unseen = unsafe {
            let m = t3_mesh_basic_material_new(0xffffff);
            (*m).visible = false;
            m
        };
        // Safety: a new renderer on a live device; settings as ThreeRenderer's.
        let r = unsafe {
            let r = t3_renderer_new(1, 1);
            t3_renderer_use_wgpu(r, handle.device() as *mut c_void, handle.queue() as *mut c_void, RGBA8);
            t3_renderer_set_antialias(r, 4);
            t3_renderer_set_shadow_map(r, true, T3_PCF_SHADOW_MAP);
            t3_renderer_set_output_color_space(r, T3_SRGB_COLOR_SPACE);
            t3_renderer_set_clear_color(r, 0x000000, 0.0);
            // LATCH's generator extensions (latch-three/extensions, built by three.c's builder on
            // first use): none declares values, so their hooks fill nothing.
            for name in EXTENSIONS {
                t3_renderer_set_extension(r, name.as_ptr(), Some(fill_nothing), std::ptr::null_mut());
                t3_renderer_set_extension_batching(r, name.as_ptr(), true);
            }
            // Heightfield 3D's (its height map and scales, per material).
            let user = &*heights as *const Heights as *mut c_void;
            t3_renderer_set_extension(r, c"heightfield".as_ptr(), Some(fill_height), user);
            t3_renderer_set_extension(r, c"heightwire".as_ptr(), Some(fill_height), user);
            // Particles 3D's sprites (three.quarks' SpriteBatch shader).
            t3_renderer_set_extension(r, c"quarks".as_ptr(), Some(fill_sprite), sprite as *mut c_void);
            // Gaussian Splat's splats (Spark's splat shaders).
            t3_renderer_set_extension(r, c"splat".as_ptr(), Some(fill_render_size), size_ptr);
            // Sized points (WebGL's PointsMaterial program).
            t3_renderer_set_extension(r, c"points".as_ptr(), Some(fill_render_size), size_ptr);
            // Depth to 3D's point cloud (its node's point shader).
            let user = &*depth_points as *const (Box<[f32; 2]>, DepthPointsByMaterial) as *mut c_void;
            t3_renderer_set_extension(r, c"depthpoints".as_ptr(), Some(fill_depth_points), user);
            // A VRM's toon materials (three-vrm's MToon shader).
            let user = &*toons as *const mtoon::Toons as *mut c_void;
            t3_renderer_set_extension(r, c"mtoon".as_ptr(), Some(mtoon::fill), user);
            r
        };
        Host {
            _device: handle,
            r,
            size: (1, 1),
            out: None,
            objects: HashMap::new(),
            materials: HashMap::new(),
            geometries: HashMap::new(),
            textures: HashMap::new(),
            heights,
            sprite,
            dot,
            points: HashMap::new(),
            depth_points,
            toons,
            white,
            unseen,
            splats: HashMap::new(),
            skins: HashMap::new(),
            render_size,
            eye: [0.0; 3],
            pictures: HashMap::new(),
            said: HashSet::new(),
            envs: crate::env3d::Envs::new(),
            fx: None,
            mips: None,
            gpu: None,
        }
    }

    /// A PMREM for Environment 3D: its number, 0 when it can't be made (said once).
    pub(crate) fn environment(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        env: &latch_core::gfx::ThreeEnv,
        hdr: Option<&crate::hdr::Hdr>,
    ) -> u64 {
        let _one = THREE_C.lock().unwrap_or_else(|e| e.into_inner());
        // Safety: our live renderer, under the lock.
        match unsafe { self.envs.make(self.r, device, queue, env, hdr) } {
            Ok(n) => n,
            Err(e) => {
                self.say(e);
                0
            }
        }
    }

    pub(crate) fn environment_free(&mut self, n: u64) {
        let _one = THREE_C.lock().unwrap_or_else(|e| e.into_inner());
        self.envs.free(n);
    }

    /// The PMREM a store texture stands for, while Environment 3D holds it.
    fn pmrem(&self, three: &Three, v: &Value) -> Option<*mut t3_texture> {
        let (id, item) = three.item(v)?;
        if item.kind != "PMREMTexture" {
            return None;
        }
        self.envs.texture(three.environment_number(id)?)
    }

    /// Says `what` once.
    fn say(&mut self, what: String) {
        if self.said.insert(what.clone()) {
            eprintln!("latch: 3D: {what}");
        }
    }

    /// Draws `d` at `w` × `h`: three.c's picture, rows top first, colours as drawn (premultiplied
    /// by their alpha, as a WebGL canvas holds them). `None` when the scene or camera isn't one.
    pub(crate) fn draw(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        d: &ThreeDraw<'_>,
        w: u32,
        h: u32,
        pictures: Pictures,
    ) -> Option<wgpu::Texture> {
        let _one = THREE_C.lock().unwrap_or_else(|e| e.into_inner());
        self.pictures = pictures;
        self.gpu = Some((device.clone(), queue.clone()));
        if d.effects.as_ref().is_some_and(|e| e.ao.is_some()) {
            self.say("Render 3D's ambient occlusion isn't drawn natively yet".into());
        }
        let fx = d.effects.as_ref().filter(|e| e.dof.is_some() || e.bloom.is_some() || e.vignette.is_some());
        self.output(device, w, h);
        self.sweep(d.three);
        *self.render_size = [w as f32, h as f32];
        *self.depth_points.0 = [w as f32, h as f32];
        let eye = d.three.world_matrix(d.camera);
        self.eye = [eye[12], eye[13], eye[14]];
        let mut seen = HashSet::new();
        let scene = self.object(d.three, d.scene, &mut seen)?;
        let camera = self.object(d.three, d.camera, &mut seen)?;
        self.bind_skins(d.three, &seen);
        self.order_lights(&seen);
        // The mipmapped maps' chains, from this frame's pictures (as the app's maps upload).
        let chains: Vec<_> = self.textures.values().filter_map(|t| Some((t.src.clone(), t.mips.clone()?))).collect();
        if !chains.is_empty() {
            let mips = self.mips.get_or_insert_with(|| crate::mips::Mips::new(device));
            for (src, (dst, srgb)) in &chains {
                mips.fill(device, queue, src, dst, *srgb);
            }
        }
        // Safety: live objects this host made; the renderer is ours.
        unsafe {
            if (*scene).type_ != T3_SCENE {
                return None;
            }
            let cam = &*(camera as *const t3_object);
            if cam.type_ != T3_PERSPECTIVE_CAMERA && cam.type_ != T3_ORTHOGRAPHIC_CAMERA {
                return None;
            }
            match fx {
                None => {
                    t3_renderer_set_tone_mapping(self.r, d.tone_mapping as t3_tone_mapping, d.exposure as f32);
                    t3_renderer_render(self.r, scene as *mut t3_scene, camera as *mut t3_camera);
                }
                Some(e) => {
                    // The composer's render pass: into its half-float target in linear light, not
                    // tone mapped (three tone maps only on the way to the screen), then the passes.
                    let post = self.fx.get_or_insert_with(|| crate::fx3d::Fx::new(device));
                    let (color, depth) = post.scene(device, w, h);
                    let (color, depth) = (texture_view_handle(color), texture_view_handle(depth));
                    let mut target: t3_external_target = std::mem::zeroed();
                    target.color = color as usize;
                    target.depth = depth as usize;
                    target.color_format = ffi::WGPUTextureFormat_RGBA16Float as i32;
                    target.depth_format = ffi::WGPUTextureFormat_Depth32Float as i32;
                    target.samples = 1;
                    target.clear_depth = 1.0;
                    (target.w, target.h) = (w as i32, h as i32);
                    t3_renderer_set_tone_mapping(self.r, T3_NO_TONE_MAPPING, 1.0);
                    t3_renderer_set_output_color_space(self.r, T3_LINEAR_SRGB_COLOR_SPACE);
                    t3_renderer_set_external_target(self.r, &target);
                    t3_renderer_render(self.r, scene as *mut t3_scene, camera as *mut t3_camera);
                    t3_renderer_set_external_target(self.r, std::ptr::null());
                    t3_renderer_set_output_color_space(self.r, T3_SRGB_COLOR_SPACE);
                    release_texture_view(color);
                    release_texture_view(depth);
                    let cam = &*(camera as *const t3_camera);
                    let perspective = if cam.base.type_ == T3_PERSPECTIVE_CAMERA { 1.0 } else { 0.0 };
                    let settings = crate::fx3d::Settings {
                        dof: e.dof.map(|v| (v.map(|x| x as f32), [cam.near, cam.far, perspective])),
                        bloom: e.bloom.map(|v| v.map(|x| x as f32)),
                        vignette: e.vignette.map(|v| v as f32),
                        tone_mapping: d.tone_mapping as i32,
                        exposure: d.exposure as f32,
                    };
                    if let (Some(post), Some(out)) = (self.fx.as_mut(), self.out.as_ref()) {
                        post.run(device, queue, &out.view, &settings);
                    }
                }
            }
            // three.c keeps the first problem it noted (a material it has no program for, say) for
            // good: the draw went on without what it names.
            let error = t3_renderer_last_error(self.r);
            if !error.is_null() {
                let e = std::ffi::CStr::from_ptr(error).to_string_lossy().into_owned();
                self.say(format!("three.c: {e}"));
            }
            let skipped = (*t3_renderer_info(self.r)).skipped;
            if skipped > 0 {
                self.say(format!("{skipped} draws had no program in three.c's tables"));
            }
        }
        self.out.as_ref().map(|o| o.texture.clone())
    }

    /// The lights that cast shadows given the lower ids: three.c takes a type's lights by id, and
    /// its programs have the casting ones first (WebGLRenderer sorts them so too).
    fn order_lights(&mut self, seen: &HashSet<u32>) {
        let mut lights: Vec<*mut t3_object> = Vec::new();
        for o in seen.iter().filter_map(|id| self.objects.get(id)) {
            // Safety: live objects this host made.
            if [T3_DIRECTIONAL_LIGHT, T3_POINT_LIGHT, T3_SPOT_LIGHT].contains(&unsafe { (*o.ptr).type_ }) {
                lights.push(o.ptr);
            }
        }
        // Safety: as above.
        unsafe {
            let mut ids: Vec<u32> = lights.iter().map(|l| (**l).id).collect();
            ids.sort_unstable();
            lights.sort_by_key(|l| (!(**l).cast_shadow, (**l).id));
            for (l, id) in lights.into_iter().zip(ids) {
                (*l).id = id;
            }
        }
    }

    /// The output at `w` × `h`, made anew when the size changes.
    fn output(&mut self, device: &wgpu::Device, w: u32, h: u32) {
        if self.out.is_some() && self.size == (w, h) {
            return;
        }
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("latch 3D"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let view = texture.create_view(&Default::default());
        let handle = texture_view_handle(&view);
        // Safety: the renderer is ours; the view handle lives until replaced (below) or dropped.
        unsafe {
            t3_renderer_set_size(self.r, w as i32, h as i32);
            t3_renderer_wgpu_set_output(self.r, handle as *mut c_void, RGBA8);
        }
        if let Some(old) = self.out.replace(Out { texture, handle, view }) {
            // Safety: the handle `texture_view_handle` gave, no longer set on the renderer.
            unsafe { release_texture_view(old.handle) };
        }
        self.size = (w, h);
    }

    /// The bitmaps (`bitmap#<n>`'s n) the textures this host holds show.
    pub(crate) fn bitmaps_held(&self, three: &Three) -> HashSet<u32> {
        self.textures
            .keys()
            .filter_map(|(id, _)| match three.get(*id)?.get("image") {
                Value::Opaque(s) => s.strip_prefix("handle:bitmap#")?.parse().ok(),
                _ => None,
            })
            .collect()
    }

    /// Lets go of the objects, materials and geometries of items gone from the store.
    fn sweep(&mut self, three: &Three) {
        let gone = |id: &u32, kind: &str| three.get(*id).is_none_or(|i| i.kind != kind);
        let objects: Vec<u32> = self.objects.iter().filter(|(id, o)| gone(id, &o.kind)).map(|(id, _)| *id).collect();
        for id in objects {
            self.drop_object(id);
        }
        let materials: Vec<u32> =
            self.materials.iter().filter(|(id, m)| gone(id, &m.kind)).map(|(id, _)| *id).collect();
        for id in materials {
            if let Some(m) = self.materials.remove(&id) {
                self.heights.remove(&(m.ptr as usize));
                self.depth_points.1.remove(&(m.ptr as usize));
                self.toons.remove(&(m.ptr as usize));
                // Safety: our hold on it, given up once.
                unsafe { t3_release(m.ptr as *mut c_void) };
            }
        }
        let textures: Vec<(u32, bool)> = self
            .textures
            .keys()
            .copied()
            .filter(|(id, _)| three.get(*id).is_none_or(|i| !i.kind.ends_with("Texture")))
            .collect();
        for id in textures {
            if let Some(t) = self.textures.remove(&id) {
                // Safety: our hold on it, given up once.
                unsafe { t3_release(t.ptr as *mut c_void) };
            }
        }
        let points: Vec<u32> = self.points.keys().copied().filter(|id| gone(id, "Points")).collect();
        for id in points {
            if let Some(p) = self.points.remove(&id) {
                // Safety: our hold, given up once.
                unsafe { t3_release(p.geometry as *mut c_void) };
            }
        }
        let splats: Vec<u32> = self.splats.keys().copied().filter(|id| gone(id, "SplatMesh")).collect();
        for id in splats {
            if let Some(s) = self.splats.remove(&id) {
                // Safety: our holds, given up once.
                unsafe {
                    t3_release(s.geometry as *mut c_void);
                    t3_release(s.material as *mut c_void);
                }
            }
        }
        let geometries: Vec<u32> =
            self.geometries.keys().copied().filter(|id| three.get(*id).is_none_or(|i| !i.is_geometry())).collect();
        for id in geometries {
            if let Some(g) = self.geometries.remove(&id) {
                // Safety: as above.
                unsafe { t3_release(g.ptr as *mut c_void) };
            }
        }
    }

    /// Each skinned mesh drawn, bound to its skeleton: once its bones have objects, and again when
    /// one is made anew.
    fn bind_skins(&mut self, three: &Three, drawn: &HashSet<u32>) {
        for &id in drawn {
            let Some(item) = three.get(id).filter(|i| i.kind == "SkinnedMesh") else { continue };
            let Some(mesh) = self.objects.get(&id).filter(|o| matches!(o.made, Made::Mesh { .. })) else { continue };
            let mesh = mesh.ptr as *mut t3_skinned_mesh;
            let skeleton = item.get("skeleton");
            let Value::Object(sk) = skeleton else { continue };
            let Some(Value::Array(bones)) = sk.get("bones") else { continue };
            let object =
                |b: &Value| id_of(b).and_then(|b| self.objects.get(&b)).map_or(std::ptr::null_mut(), |o| o.ptr);
            let bones: Vec<*mut t3_object> = bones.iter().map(object).collect();
            let bind = comps(item.get("bindMatrix"));
            let same = |s: &Skin| (s.skeleton.same_ref(skeleton) || s.skeleton == *skeleton) && s.bones == bones;
            if self.skins.get(&id).is_some_and(|s| s.bind == bind && same(s)) {
                continue;
            }
            // Safety: live objects of ours; the skeleton is held once here for the mesh's `Skin`
            // (a shared one's own hold is retained), and by the mesh it's bound to.
            unsafe {
                let ptr = match self.skins.values().find(|s| same(s)) {
                    Some(shared) => t3_retain(shared.ptr as *mut c_void) as *mut t3_skeleton,
                    None => {
                        let inverses: Vec<t3_mat4> = match sk.get("boneInverses") {
                            Some(Value::Array(ms)) => ms.iter().map(mat4).collect(),
                            _ => Vec::new(),
                        };
                        let given = if inverses.len() == bones.len() { inverses.as_ptr() } else { std::ptr::null() };
                        t3_skeleton_new(bones.as_ptr(), bones.len() as i32, given)
                    }
                };
                t3_skinned_mesh_bind(mesh, ptr, &mat4(item.get("bindMatrix")));
                let skin = Skin { skeleton: skeleton.clone(), bind, bones, ptr };
                if let Some(old) = self.skins.insert(id, skin) {
                    t3_release(old.ptr as *mut c_void);
                }
            }
        }
    }

    fn drop_object(&mut self, id: u32) {
        if let Some(skin) = self.skins.remove(&id) {
            // Safety: our hold on it, given up once (the mesh has its own until it goes).
            unsafe { t3_release(skin.ptr as *mut c_void) };
        }
        if let Some(o) = self.objects.remove(&id) {
            // Safety: our object; out of its parent first, then our hold given up.
            unsafe {
                let parent = (*o.ptr).parent;
                if !parent.is_null() {
                    t3_object_remove(parent, o.ptr as *mut c_void);
                }
                t3_release(o.ptr as *mut c_void);
            }
        }
    }

    /// Item `id`'s three.c object, made or rewritten, with its children.
    fn object(&mut self, three: &Three, id: u32, seen: &mut HashSet<u32>) -> Option<*mut t3_object> {
        let item = three.get(id)?;
        if !item.is_object() {
            return None;
        }
        if !seen.insert(id) {
            return self.objects.get(&id).map(|o| o.ptr);
        }
        let made = self.made(three, id, item);
        if self.objects.get(&id).is_some_and(|o| o.kind != item.kind || o.made != made) {
            self.drop_object(id);
        }
        if !self.objects.contains_key(&id) {
            let ptr = self.make(item, made)?;
            self.objects.insert(id, Obj { kind: item.kind.clone(), made, ptr });
        }
        let ptr = self.objects[&id].ptr;
        // Safety: a live object of the kind `make` made for this item.
        unsafe { self.write(three, id, item, ptr) };
        let want: Vec<*mut t3_object> = item.children.iter().filter_map(|c| self.object(three, *c, seen)).collect();
        // Safety: as above; children are live objects of ours.
        unsafe {
            let o = &*ptr;
            let have: Vec<*mut t3_object> = if o.child_count > 0 {
                std::slice::from_raw_parts(o.children, o.child_count as usize).to_vec()
            } else {
                Vec::new()
            };
            if have != want {
                for c in have {
                    t3_object_remove(ptr, c as *mut c_void);
                }
                for c in want {
                    t3_object_add(ptr, c as *mut c_void);
                }
            }
        }
        Some(ptr)
    }

    /// What `item` is made as: a mesh-like kind with a geometry and a material three.c can draw,
    /// else a plain object (its children still drawn).
    fn made(&mut self, three: &Three, id: u32, item: &Item) -> Made {
        if item.kind == "SplatMesh" {
            return self.splat_made(id, item);
        }
        if item.kind == "Points"
            && let Some(m) = id_of(item.get("material"))
            && three.get(m).is_some_and(|m| m.kind == "PointsMaterial" || is_depth_points(m))
        {
            return self.points_made(three, id, item, m);
        }
        // Gaussian Splat's hook: an empty mesh writing nothing, there only to put Spark's renderer
        // in the scene (`sparkHook`); the splats are drawn above, so it is a plain object.
        if matches!(item.get("name"), Value::Str(n) if n.as_str() == "spark-hook") {
            return Made::Plain;
        }
        let meshy = matches!(
            item.kind.as_str(),
            "Mesh"
                | "SkinnedMesh"
                | "InstancedMesh"
                | "Points"
                | "Line"
                | "LineSegments"
                | "LineLoop"
                | "GridHelper"
                | "VFXBatch"
        );
        if !meshy {
            return Made::Plain;
        }
        let geometry = id_of(item.get("geometry"));
        let material = match item.get("material") {
            Value::Array(ms) => ms.first().and_then(id_of),
            v => id_of(v),
        };
        let (Some(geometry), Some(material)) = (geometry, material) else { return Made::Plain };
        if three.get(geometry).is_some_and(unfilled) {
            return Made::Unfilled;
        }
        if three.get(geometry).is_some_and(|g| g.kind == "InstancedBufferGeometry")
            && three.get(material).is_some_and(|m| m.kind == "ShaderMaterial")
        {
            return self.batch_made(three, geometry, material);
        }
        let capacity = match item.get("instanceMatrix") {
            Value::F32(m) => m.len() / 16,
            v => floats(v).map_or(0, |m| m.len() / 16),
        };
        if item.kind == "InstancedMesh" && capacity == 0 {
            self.say("an InstancedMesh whose matrices aren't kept isn't drawn".into());
            return Made::Plain;
        }
        match (self.geometry(three, geometry), self.material(three, material)) {
            (Some(geometry), Some(material)) => Made::Mesh { geometry, material, capacity },
            _ => Made::Plain,
        }
    }

    fn make(&mut self, item: &Item, made: Made) -> Option<*mut t3_object> {
        let white = 0xffffff;
        // Safety: three.c constructors; each returns a hold this host keeps.
        let ptr: *mut c_void = unsafe {
            match (item.kind.as_str(), made) {
                ("Scene", _) => t3_scene_new() as *mut c_void,
                ("PerspectiveCamera", _) => t3_perspective_camera_new(50.0, 1.0, 0.1, 2000.0) as *mut c_void,
                ("OrthographicCamera", _) => {
                    t3_orthographic_camera_new(-1.0, 1.0, 1.0, -1.0, 0.1, 2000.0) as *mut c_void
                }
                ("AmbientLight", _) => t3_ambient_light_new(white, 1.0) as *mut c_void,
                ("HemisphereLight", _) => t3_hemisphere_light_new(white, white, 1.0) as *mut c_void,
                ("DirectionalLight", _) => t3_directional_light_new(white, 1.0) as *mut c_void,
                ("PointLight", _) => t3_point_light_new(white, 1.0, 0.0, 2.0) as *mut c_void,
                ("SpotLight", _) => {
                    t3_spot_light_new(white, 1.0, 0.0, std::f32::consts::FRAC_PI_3, 0.0, 2.0) as *mut c_void
                }
                (_, Made::Splats { geometry: g, material: m, capacity }) => {
                    t3_instanced_mesh_new(g, m, capacity as i32) as *mut c_void
                }
                (_, Made::Batch { geometry: g, material: m, capacity }) => {
                    t3_instanced_mesh_new(g, m, capacity as i32) as *mut c_void
                }
                (_, Made::Points { geometry: g, material: m, capacity }) => {
                    t3_instanced_mesh_new(g, m, capacity as i32) as *mut c_void
                }
                (kind, Made::Mesh { geometry: g, material: m, capacity }) => match kind {
                    "InstancedMesh" => t3_instanced_mesh_new(g, m, capacity as i32) as *mut c_void,
                    "SkinnedMesh" => t3_skinned_mesh_new(g, m) as *mut c_void,
                    "Points" => t3_points_new(g, m) as *mut c_void,
                    "Line" => t3_line_new(g, m) as *mut c_void,
                    "LineSegments" | "GridHelper" => t3_line_segments_new(g, m) as *mut c_void,
                    "LineLoop" => t3_line_loop_new(g, m) as *mut c_void,
                    _ => t3_mesh_new(g, m) as *mut c_void,
                },
                (_, Made::Unfilled) => t3_group_new() as *mut c_void,
                (kind, Made::Plain) => {
                    // (quarks' BatchedRenderer and ParticleEmitter are Object3Ds: their particles are
                    // the batches' to draw; so are a VRM's expressions, which only hold weights)
                    if !matches!(
                        kind,
                        "Group" | "Object3D" | "Bone" | "BatchedRenderer" | "ParticleEmitter" | "VRMExpression"
                    ) && !matches!(item.get("name"), Value::Str(n) if n.as_str() == "spark-hook")
                    {
                        let what = if matches!(
                            kind,
                            "Mesh" | "SkinnedMesh" | "InstancedMesh" | "Points" | "Line" | "LineSegments" | "LineLoop"
                        ) {
                            format!("a {kind} whose geometry or material three.c can't draw yet isn't drawn")
                        } else {
                            format!("a {kind} is drawn as a group (its own look isn't drawn natively yet)")
                        };
                        self.say(what);
                    }
                    t3_group_new() as *mut c_void
                }
            }
        };
        (!ptr.is_null()).then_some(ptr as *mut t3_object)
    }

    /// Writes `item`'s props onto its object.
    ///
    /// # Safety
    /// `ptr` is the live object `make` made for this item.
    unsafe fn write(&mut self, three: &Three, id: u32, item: &Item, ptr: *mut t3_object) {
        unsafe {
            let p = comps(item.get("position"));
            if p.len() == 3 {
                t3_object_set_position(ptr as *mut c_void, p[0] as f32, p[1] as f32, p[2] as f32);
            }
            let q = comps(item.get("quaternion"));
            if q.len() == 4 {
                let q = t3_quat { x: q[0] as f32, y: q[1] as f32, z: q[2] as f32, w: q[3] as f32 };
                t3_object_set_quaternion(ptr as *mut c_void, q);
            }
            let s = comps(item.get("scale"));
            if s.len() == 3 {
                t3_object_set_scale(ptr as *mut c_void, s[0] as f32, s[1] as f32, s[2] as f32);
            }
            let o = &mut *ptr;
            o.visible = flag(item.get("visible"), true);
            o.cast_shadow = flag(item.get("castShadow"), false);
            o.receive_shadow = flag(item.get("receiveShadow"), false);
            o.render_order = num(item.get("renderOrder"), 0.0) as i32;
            // A skinned mesh's bounds are its bones', which three.c doesn't take: never culled.
            o.frustum_culled = o.type_ != T3_SKINNED_MESH && flag(item.get("frustumCulled"), true);
            match o.type_ {
                t if t == T3_SCENE => self.write_scene(three, item, &mut *(ptr as *mut t3_scene)),
                t if t == T3_PERSPECTIVE_CAMERA || t == T3_ORTHOGRAPHIC_CAMERA => {
                    write_camera(item, &mut *(ptr as *mut t3_camera))
                }
                t if [T3_AMBIENT_LIGHT, T3_HEMISPHERE_LIGHT, T3_DIRECTIONAL_LIGHT, T3_POINT_LIGHT, T3_SPOT_LIGHT]
                    .contains(&t) =>
                {
                    write_light(item, &mut *(ptr as *mut t3_light))
                }
                t if t == T3_INSTANCED_MESH && item.kind == "SplatMesh" => {
                    self.write_splats(three, id, item, &mut *(ptr as *mut t3_instanced_mesh))
                }
                t if t == T3_INSTANCED_MESH && item.kind == "Points" => {
                    self.write_points(three, id, item, &mut *(ptr as *mut t3_instanced_mesh))
                }
                t if t == T3_INSTANCED_MESH => {
                    let im = &mut *(ptr as *mut t3_instanced_mesh);
                    match id_of(item.get("geometry")).and_then(|g| three.get(g).map(|i| (g, i))) {
                        Some((g, gi)) if gi.kind == "InstancedBufferGeometry" => self.write_batch(g, gi, im),
                        _ => self.write_instances(three, item, im),
                    }
                }
                t if t == T3_MESH || t == T3_SKINNED_MESH => {
                    self.write_materials(three, item, &mut *(ptr as *mut t3_mesh));
                    write_morphs(item, &mut *(ptr as *mut t3_mesh))
                }
                _ => {}
            }
        }
    }

    /// A mesh's several materials, each drawing the groups of its geometry that name it.
    fn write_materials(&mut self, three: &Three, item: &Item, m: &mut t3_mesh) {
        let Value::Array(materials) = item.get("material") else { return };
        // (one that can't be drawn, said by `material`, keeps its place: the groups count by it)
        let materials: Vec<*mut t3_material> =
            materials.iter().map(|v| id_of(v).and_then(|id| self.material(three, id)).unwrap_or(self.unseen)).collect();
        // Safety: a live mesh and its own list; live materials of ours, which it holds from here.
        unsafe {
            if std::slice::from_raw_parts(m.materials, m.material_count as usize) != materials {
                t3_mesh_set_materials(m, materials.as_ptr(), materials.len() as i32);
            }
        }
    }

    fn write_scene(&mut self, three: &Three, item: &Item, s: &mut t3_scene) {
        let mut background = std::ptr::null_mut();
        match item.get("background") {
            Value::Null | Value::Undefined => s.has_background = false,
            v => match rgb(v) {
                Some(c) => {
                    s.has_background = true;
                    s.background = c;
                }
                None => {
                    s.has_background = false;
                    // Environment 3D's, or a picture drawn over the whole view (a script's canvas).
                    let backdrop = |s: &mut Self| s.texture_as(three, id_of(v)?, true);
                    if let Some(t) = self.pmrem(three, v).or_else(|| backdrop(self)) {
                        background = t;
                    }
                }
            },
        }
        let env = item.get("environment");
        let environment = match self.pmrem(three, env) {
            Some(t) => t,
            None => {
                if env.truthy() {
                    self.say("a scene's environment that isn't Environment 3D's isn't drawn natively yet".into());
                }
                std::ptr::null_mut()
            }
        };
        // Safety: a live scene; textures the host holds (retained by the scene).
        unsafe {
            if s.background_texture != background {
                t3_scene_set_background_texture(s, background);
            }
            if s.environment != environment {
                t3_scene_set_environment(s, environment);
            }
        }
        s.background_intensity = f(item.get("backgroundIntensity"), 1.0);
        s.background_blurriness = f(item.get("backgroundBlurriness"), 0.0);
        s.environment_intensity = f(item.get("environmentIntensity"), 1.0);
    }

    /// Depth to 3D's point material: a basic one with the `depthpoints` extension (opaque, depth
    /// tested and written, as a ShaderMaterial is by default), its uniforms this draw read from
    /// the store's for the hook.
    fn depth_points_material(&mut self, three: &Three, mid: u32) -> Option<*mut t3_material> {
        let item = three.get(mid)?;
        if self.materials.get(&mid).is_some_and(|m| m.kind != item.kind)
            && let Some(m) = self.materials.remove(&mid)
        {
            self.depth_points.1.remove(&(m.ptr as usize));
            // Safety: our hold, given up once.
            unsafe { t3_release(m.ptr as *mut c_void) };
        }
        let ptr = match self.materials.get(&mid) {
            Some(m) => m.ptr,
            None => {
                // Safety: a three.c constructor; the extension the renderer has a hook for.
                let ptr = unsafe {
                    let ptr = t3_mesh_basic_material_new(0xffffff);
                    t3_material_set_extension(ptr, c"depthpoints".as_ptr());
                    ptr
                };
                self.materials.insert(mid, Mat { kind: item.kind.clone(), ptr, key: Vec::new() });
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
    fn points_made(&mut self, three: &Three, id: u32, item: &Item, mid: u32) -> Made {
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
            geometry
        };
        self.points.insert(id, PointsDraw { geometry, capacity });
        Made::Points { geometry, material, capacity }
    }

    /// A points object's points this frame: the draw range's positions, each with the material's
    /// size (times the pixel ratio, 1) and size attenuation; never culled (its copies are
    /// placed in the vertex stage, so the quad's own bounds say nothing).
    ///
    /// # Safety
    /// `im` is live, made by `points_made` for this item.
    unsafe fn write_points(&mut self, three: &Three, id: u32, item: &Item, im: &mut t3_instanced_mesh) {
        let Some(draw) = self.points.get(&id) else { return };
        let geometry = draw.geometry;
        let Some(g) = id_of(item.get("geometry")).and_then(|g| three.get(g)) else { return };
        let Some(m) = id_of(item.get("material")).and_then(|m| three.get(m)) else { return };
        let uv = match g.get("buffers") {
            Value::Object(b) => b.get("aUv").and_then(floats),
            _ => None,
        }
        .or_else(|| match g.get("attributes") {
            Value::Object(a) => a.get("aUv").and_then(floats),
            _ => None,
        })
        .unwrap_or_default();
        if flag(m.get("vertexColors"), false) {
            self.say("a PointsMaterial's vertex colours aren't drawn natively yet".into());
        }
        let (array, count, stride) = points_of(g);
        let (start, range) = match g.get("drawRange") {
            Value::Array(r) if r.len() == 2 => (to_number(&r[0]), to_number(&r[1])),
            _ => (0.0, f64::INFINITY),
        };
        let start = if start.is_finite() && start > 0.0 { start as usize } else { 0 };
        let end = if range.is_finite() { start.saturating_add(range.max(0.0) as usize) } else { usize::MAX };
        let end = end.min(count);
        let size = f(m.get("size"), 1.0);
        let attenuate = if flag(m.get("sizeAttenuation"), true) { 1.0 } else { 0.0 };
        // Safety: as the caller promises; attributes `points_made` made with the capacity.
        unsafe {
            let mut drawn = 0;
            for (name, width, at) in POINTS_LAYOUT {
                let a = t3_geometry_get_named_attribute(geometry, name.as_ptr());
                if a.is_null() {
                    return;
                }
                let a = &mut *a;
                let out = std::slice::from_raw_parts_mut(a.array as *mut f32, a.count as usize * width);
                drawn = 0;
                for (slot, i) in (start..end).take(a.count as usize).enumerate() {
                    let o = &mut out[slot * width..(slot + 1) * width];
                    match at {
                        0 => o.copy_from_slice(&array[i * stride..i * stride + 3]),
                        3 => o[0] = size,
                        4 => o[0] = attenuate,
                        _ => {
                            o[0] = uv.get(i * 2).copied().unwrap_or(0.0);
                            o[1] = uv.get(i * 2 + 1).copied().unwrap_or(0.0);
                        }
                    }
                    drawn = slot + 1;
                }
                a.version = a.version.wrapping_add(1);
            }
            im.count = drawn as i32;
            (*(im as *mut t3_instanced_mesh as *mut t3_object)).frustum_culled = false;
        }
    }

    /// A splat object made as an InstancedMesh: Spark's quad (`SplatGeometry`, corners -1 to 1) with
    /// the splats' attributes per copy, and a basic material with the `splat` extension, as
    /// SparkRenderer's material is set: double sided, transparent, depth tested, no depth written,
    /// normal blending. Nothing (a group) for one with no splats kept.
    fn splat_made(&mut self, id: u32, item: &Item) -> Made {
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

    /// A splat object's splats this frame, in Spark's order (back to front by distance from the
    /// camera, `sortRadial`), recoloured and faded as its SplatMesh is, rounded as Spark's
    /// accumulator packs them (8-bit colour, alpha halved into 8 bits), never culled.
    ///
    /// # Safety
    /// `im` is live, made by `splat_made` for this item.
    unsafe fn write_splats(&mut self, three: &Three, id: u32, item: &Item, im: &mut t3_instanced_mesh) {
        let Some(draw) = self.splats.get(&id) else { return };
        let geometry = draw.geometry;
        let data = match item.get("buffers") {
            Value::Object(m) => {
                if m.get("shDegree").and_then(Value::as_num).is_some_and(|d| d > 0.0) {
                    self.say("a splat's view-dependent colour (spherical harmonics) isn't drawn natively yet".into());
                }
                m.get("splats").and_then(floats).unwrap_or_default()
            }
            _ => Vec::new(),
        };
        let look = item.get("splats");
        let get = |k: &str| match look {
            Value::Object(m) => m.get(k).cloned().unwrap_or(Value::Undefined),
            _ => Value::Undefined,
        };
        let opacity = num(&get("opacity"), 1.0) as f32;
        let recolor = floats(&get("recolor")).filter(|c| c.len() == 3).unwrap_or_else(|| vec![1.0; 3]);
        let n = data.len() / SPLAT_FLOATS;
        let world = three.world_matrix(id);
        let eye = self.eye;
        let distance = |s: &[f32]| {
            let (x, y, z) = (f64::from(s[0]), f64::from(s[1]), f64::from(s[2]));
            let p = [
                world[0] * x + world[4] * y + world[8] * z + world[12] - eye[0],
                world[1] * x + world[5] * y + world[9] * z + world[13] - eye[1],
                world[2] * x + world[6] * y + world[10] * z + world[14] - eye[2],
            ];
            p[0] * p[0] + p[1] * p[1] + p[2] * p[2]
        };
        let mut order: Vec<(f64, usize)> =
            data.chunks_exact(SPLAT_FLOATS).enumerate().map(|(i, s)| (distance(s), i)).collect();
        order.sort_by(|a, b| b.0.total_cmp(&a.0));
        let byte = |x: f32| (x.clamp(0.0, 1.0) * 255.0).round() / 255.0;
        // Safety: as the caller promises; attributes `splat_made` made with the capacity.
        unsafe {
            for (name, size, at) in SPLAT_LAYOUT {
                let a = t3_geometry_get_named_attribute(geometry, name.as_ptr());
                if a.is_null() {
                    return;
                }
                let a = &mut *a;
                let out = std::slice::from_raw_parts_mut(a.array as *mut f32, a.count as usize * size);
                for (slot, (_, i)) in order.iter().enumerate().take(a.count as usize) {
                    let s = &data[i * SPLAT_FLOATS..(i + 1) * SPLAT_FLOATS];
                    let o = &mut out[slot * size..(slot + 1) * size];
                    if name == c"splatRgba" {
                        for c in 0..3 {
                            o[c] = byte(s[at + c] * recolor[c]);
                        }
                        o[3] = byte(s[at + 3] * opacity / 2.0) * 2.0;
                    } else {
                        o.copy_from_slice(&s[at..at + size]);
                    }
                }
                a.version = a.version.wrapping_add(1);
            }
            im.count = n.min(draw_capacity(im)) as i32;
            (*(im as *mut t3_instanced_mesh as *mut t3_object)).frustum_culled = false;
        }
    }

    /// A quarks batch made as an InstancedMesh: its geometry (the quad, and the five particle
    /// attributes as per-copy ones, kept per geometry item: quarks makes a new one when the buffer
    /// grows) and its material (a basic one with the `quarks` extension).
    fn batch_made(&mut self, three: &Three, gid: u32, mid: u32) -> Made {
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
        if self.materials.get(&mid).is_some_and(|k| k.kind != m.kind)
            && let Some(k) = self.materials.remove(&mid)
        {
            // Safety: our hold, given up once.
            unsafe { t3_release(k.ptr as *mut c_void) };
        }
        let material = match self.materials.get(&mid) {
            Some(k) => k.ptr,
            None => {
                // Safety: a three.c constructor; the extension the renderer has a hook for.
                let ptr = unsafe {
                    let ptr = t3_mesh_basic_material_new(0xffffff);
                    t3_material_set_extension(ptr, c"quarks".as_ptr());
                    ptr
                };
                self.materials.insert(mid, Mat { kind: m.kind.clone(), ptr, key: Vec::new() });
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

    /// A quarks batch's particles this frame: the instance buffer's five attributes written into
    /// the copies' own, `instanceCount` of them drawn, never culled (quarks' `VFXBatch` isn't).
    ///
    /// # Safety
    /// `im` is live, made by `batch_made` for this geometry item.
    unsafe fn write_batch(&mut self, gid: u32, g: &Item, im: &mut t3_instanced_mesh) {
        let Some(geo) = self.geometries.get(&gid) else { return };
        let array = match g.get("buffers") {
            Value::Object(m) => m.get("instance").and_then(floats).unwrap_or_default(),
            _ => Vec::new(),
        };
        // Safety: as the caller promises; attributes `batch_made` made with the capacity.
        unsafe {
            let mut capacity = 0;
            for (name, size, at) in BATCH_LAYOUT {
                let a = t3_geometry_get_named_attribute(geo.ptr, name.as_ptr());
                if a.is_null() {
                    return;
                }
                let a = &mut *a;
                capacity = a.count as usize;
                let out = std::slice::from_raw_parts_mut(a.array as *mut f32, capacity * size);
                for (i, row) in array.chunks_exact(BATCH_STRIDE).take(capacity).enumerate() {
                    out[i * size..(i + 1) * size].copy_from_slice(&row[at..at + size]);
                }
                a.version = a.version.wrapping_add(1);
            }
            im.count = (num(g.get("instanceCount"), 0.0) as i32).clamp(0, capacity as i32);
            (*(im as *mut t3_instanced_mesh as *mut t3_object)).frustum_culled = false;
        }
    }

    /// An InstancedMesh's count, matrices and colours.
    ///
    /// # Safety
    /// `im` is live, made with the capacity of the item's matrices.
    unsafe fn write_instances(&mut self, _three: &Three, item: &Item, im: &mut t3_instanced_mesh) {
        unsafe {
            let Some(matrix) = floats(item.get("instanceMatrix")) else { return };
            let a = &mut *im.instance_matrix;
            let n = (a.count as usize * 16).min(matrix.len());
            std::ptr::copy_nonoverlapping(matrix.as_ptr(), a.array as *mut f32, n);
            a.version = a.version.wrapping_add(1);
            im.count = (num(item.get("count"), a.count as f64) as i32).clamp(0, a.count);
            if let Some(colors) = floats(item.get("instanceColor")) {
                if im.instance_color.is_null() {
                    t3_instanced_mesh_set_color_at(im, 0, t3_color { r: 1.0, g: 1.0, b: 1.0 });
                }
                let c = &mut *im.instance_color;
                let n = (c.count as usize * 3).min(colors.len());
                std::ptr::copy_nonoverlapping(colors.as_ptr(), c.array as *mut f32, n);
                c.version = c.version.wrapping_add(1);
            }
        }
    }

    /// Item `id`'s geometry, built again when what it's made from changed; `None` for one three.c
    /// can't build (said).
    fn geometry(&mut self, three: &Three, id: u32) -> Option<*mut t3_geometry> {
        let item = three.get(id)?;
        let from: Vec<Value> = ["parameters", "applied", "buffers", "attributes", "index", "drawRange", "groups"]
            .iter()
            .map(|k| item.get(k).clone())
            .chain(std::iter::once(Value::Str(item.kind.clone())))
            .collect();
        if let Some(g) = self.geometries.get(&id)
            && g.from.len() == from.len()
            && g.from.iter().zip(&from).all(|(a, b)| a.same_ref(b) || a == b)
        {
            return Some(g.ptr);
        }
        let built = build_geometry(item);
        let ptr = match built {
            Ok(g) => g,
            Err(what) => {
                self.say(what);
                if let Some(old) = self.geometries.remove(&id) {
                    // Safety: our hold, given up once.
                    unsafe { t3_release(old.ptr as *mut c_void) };
                }
                return None;
            }
        };
        if let Some(old) = self.geometries.insert(id, Geo { from, ptr }) {
            // Safety: as above.
            unsafe { t3_release(old.ptr as *mut c_void) };
        }
        Some(ptr)
    }

    /// Item `id`'s material, its fields written; `None` for a kind three.c has no programs for.
    fn material(&mut self, three: &Three, id: u32) -> Option<*mut t3_material> {
        let item = three.get(id)?;
        let kind = item.kind.as_str();
        if self.materials.get(&id).is_some_and(|m| m.kind != kind)
            && let Some(m) = self.materials.remove(&id)
        {
            self.heights.remove(&(m.ptr as usize));
            self.toons.remove(&(m.ptr as usize));
            // Safety: our hold, given up once.
            unsafe { t3_release(m.ptr as *mut c_void) };
        }
        if !self.materials.contains_key(&id) {
            // Safety: three.c constructors.
            let ptr = unsafe {
                match kind {
                    "MeshBasicMaterial" => t3_mesh_basic_material_new(0xffffff),
                    "MeshLambertMaterial" => t3_mesh_lambert_material_new(0xffffff),
                    "MeshPhongMaterial" => t3_mesh_phong_material_new(0xffffff),
                    "MeshStandardMaterial" => t3_mesh_standard_material_new(0xffffff),
                    "MeshPhysicalMaterial" => t3_mesh_physical_material_new(0xffffff),
                    "MeshToonMaterial" => t3_mesh_toon_material_new(0xffffff),
                    "MeshNormalMaterial" => t3_mesh_normal_material_new(),
                    // (the lights, shadows and fog its extension's shader draws with)
                    "MToonMaterial" => t3_mesh_lambert_material_new(0xffffff),
                    // (drawn as quads: `points_made`)
                    "PointsMaterial" => t3_mesh_basic_material_new(0xffffff),
                    "LineBasicMaterial" => t3_line_basic_material_new(0xffffff),
                    _ => {
                        self.say(format!("a {kind} isn't drawn natively yet"));
                        return None;
                    }
                }
            };
            self.materials.insert(id, Mat { kind: kind.to_owned(), ptr, key: Vec::new() });
        }
        let ptr = self.materials[&id].ptr;
        let toon = kind == "MToonMaterial";
        // Safety: a live material of ours.
        let key = unsafe {
            let key = write_material(item, &mut *ptr);
            if toon {
                // (three-vrm's `ignoreVertexColor`)
                (*ptr).vertex_colors = false;
            }
            key
        };
        if toon {
            let values = mtoon::Toon::read(self, three, item, self.white);
            self.toons.insert(ptr as usize, values);
        }
        // The material's extension: Instances 3D's glow taking each copy's colour (the app's
        // `onBeforeCompile`), or Heightfield 3D's displacement and bump maps (one texture, which
        // three.c's material hasn't: r187's code for them as an extension).
        let height = id_of(item.get("displacementMap")).and_then(|t| self.texture(three, t));
        let bump = item.get("bumpMap");
        if bump.truthy() && (height.is_none() || id_of(bump) != id_of(item.get("displacementMap"))) {
            self.say("a bump map other than a displacement map's texture isn't drawn natively yet".into());
        }
        let extension = if kind == "PointsMaterial" {
            Some(c"points")
        } else if toon {
            Some(c"mtoon")
        } else if flag(item.get("instanceGlow"), false) {
            Some(c"glow")
        } else if height.is_some() {
            // Safety: a live material of ours.
            Some(if unsafe { (*ptr).wireframe } { c"heightwire" } else { c"heightfield" })
        } else {
            None
        };
        match height {
            Some(map) => {
                let bump = if bump.truthy() { f(item.get("bumpScale"), 1.0) } else { 0.0 };
                let displacement = f(item.get("displacementScale"), 1.0);
                self.heights.insert(ptr as usize, Height { map, displacement, bump });
            }
            None => {
                self.heights.remove(&(ptr as usize));
            }
        }
        // Safety: a live material; a name the renderer has a hook for.
        unsafe {
            let now = t3_material_get_extension(ptr);
            let now = (!now.is_null()).then(|| std::ffi::CStr::from_ptr(now));
            if now != extension {
                t3_material_set_extension(ptr, extension.map_or(std::ptr::null(), |e| e.as_ptr()));
            }
        }
        // The maps three.c samples, each the renderer's texture the item shows (`map_texture`'s
        // `CanvasTexture` over a texture on a wire); the rest said.
        let mut key = key;
        for (k, slot) in MAP_SLOTS {
            // (a toon material's maps are its extension's)
            let t = id_of(item.get(k)).filter(|_| !toon).and_then(|t| self.texture(three, t));
            if let Some(t) = id_of(item.get(k)).filter(|_| !toon).and_then(|t| three.get(t)) {
                self.check_turn(t);
            }
            key.push(i64::from(t.is_some()));
            // Safety: a live material; a live texture of ours, or none.
            unsafe {
                let now = match slot {
                    T3_MAP => (*ptr).map,
                    T3_NORMAL_MAP => (*ptr).normal_map,
                    T3_AO_MAP => (*ptr).ao_map,
                    T3_EMISSIVE_MAP => (*ptr).emissive_map,
                    T3_ROUGHNESS_MAP => (*ptr).roughness_map,
                    T3_METALNESS_MAP => (*ptr).metalness_map,
                    _ => (*ptr).alpha_map,
                };
                let t = t.unwrap_or(std::ptr::null_mut());
                if now != t {
                    t3_material_set_texture(ptr, slot, t);
                }
            }
        }
        const OTHER_MAPS: [&str; 6] =
            ["envMap", "lightMap", "specularMap", "gradientMap", "clearcoatMap", "clearcoatNormalMap"];
        if OTHER_MAPS.iter().any(|k| item.get(k).truthy()) {
            self.say("a material's light, env, specular, gradient or clearcoat map isn't drawn natively yet".into());
        }
        let m = self.materials.get_mut(&id).expect("made above");
        if m.key != key {
            // three.js's `needsUpdate`: the program's choices changed.
            // Safety: as above.
            unsafe { (*ptr).version = (*ptr).version.wrapping_add(1) };
            m.key = key;
        }
        Some(ptr)
    }

    /// Says a map three.c can't transform as three.js does: a glTF's turned transform sets the
    /// texture's own matrix (T * R * S), and three.c's (T * S * R about the centre) is the same for an
    /// even scale at the centre 0.
    fn check_turn(&mut self, texture: &Item) {
        let (repeat, center) = (comps(texture.get("repeat")), comps(texture.get("center")));
        if let Value::Array(_) = texture.get("matrix")
            && (repeat.first() != repeat.get(1) || center.iter().any(|c| *c != 0.0))
        {
            self.say("a texture turned by a glTF's transform, scaled unevenly, isn't drawn natively yet".into());
        }
    }

    /// Texture item `id` as three.c's texture: the renderer's texture its `image` is, sampled
    /// as the item says (wrap, filters, repeat, offset, colour space). `None` for an item that
    /// isn't one (said once) or a texture the renderer hasn't got (blank, as an unloaded image).
    fn texture(&mut self, three: &Three, id: u32) -> Option<*mut t3_texture> {
        self.texture_as(three, id, false)
    }

    /// [`Self::texture`], or as the scene's `backdrop`: a texture of its own, its `v` turned over
    /// (three.c reads a background from its first row down; the renderer's rows are bottom first).
    fn texture_as(&mut self, three: &Three, id: u32, backdrop: bool) -> Option<*mut t3_texture> {
        let item = three.get(id)?;
        if matches!(item.get("buffers"), Value::Object(b)
            if matches!(b.get("sprite"), Some(Value::Str(s)) if s.as_str() == "points-dot"))
        {
            return Some(self.dot);
        }
        // A camera's `VideoTexture` holds its `<video>`; the frames are in the camera's texture.
        let image = match item.get("image") {
            Value::Opaque(s) if s.starts_with("handle:video#") => item.get("cameraTexture"),
            // A script's canvas (latch-code's three.rs): the texture it's drawn into.
            Value::Object(_) => item.get("picture"),
            image => image,
        };
        let Some(name) = image_name(image) else {
            self.say(format!("a {} that isn't a picture from a wire isn't drawn natively yet", item.kind));
            return None;
        };
        let (src, view) = self.pictures.get(name)?.clone();
        // WebGL makes mips when the min filter reads them and `generateMipmaps` is on (three's
        // `textureNeedsGenerateMipmaps`; WebGL 2 any size): a canvas's map, not a video's.
        let mipmapped = matches!(num(item.get("minFilter"), 1008.0) as u32, 1004 | 1005 | 1007 | 1008)
            && flag(item.get("generateMipmaps"), true)
            && src.width().max(src.height()) > 1;
        let srgb = matches!(item.get("colorSpace"), Value::Str(s) if s == "srgb");
        let key = (id, backdrop);
        if self.textures.get(&key).is_some_and(|t| {
            t.src != src || t.srgb != srgb || t.mips.as_ref().map(|m| m.1) != mipmapped.then_some(srgb)
        }) {
            let t = self.textures.remove(&key).expect("there");
            // Safety: our hold, given up once (three.c keeps it while a material holds it).
            unsafe { t3_release(t.ptr as *mut c_void) };
        }
        if let std::collections::hash_map::Entry::Vacant(e) = self.textures.entry(key) {
            let mips = match (&self.gpu, mipmapped) {
                (Some((device, _)), true) => {
                    Some((crate::mips::Mips::texture(device, src.width(), src.height()), srgb))
                }
                _ => None,
            };
            // An sRGB map read through an sRGB view: three.c decodes by the format, as WebGL does.
            let srgb_view = |t: &wgpu::Texture| {
                t.create_view(&wgpu::TextureViewDescriptor {
                    format: Some(wgpu::TextureFormat::Rgba8UnormSrgb),
                    ..Default::default()
                })
            };
            let (texture, view) = match (&mips, srgb) {
                (Some((m, _)), true) => (m.clone(), srgb_view(m)),
                (Some((m, _)), false) => (m.clone(), m.create_view(&Default::default())),
                (None, true) => (src.clone(), srgb_view(&src)),
                (None, false) => (src.clone(), view),
            };
            // Safety: handles three.c owns from here (it releases them with the texture).
            let ptr = unsafe {
                t3_texture_from_wgpu(
                    texture_handle(&texture) as *mut c_void,
                    texture_view_handle(&view) as *mut c_void,
                    texture.width() as i32,
                    texture.height() as i32,
                    texture.mip_level_count() as i32,
                    false,
                    true,
                )
            };
            if ptr.is_null() {
                return None;
            }
            e.insert(Tx { src, ptr, mips, srgb });
        }
        let ptr = self.textures[&key].ptr;
        let g = |k: &str| item.get(k);
        // Safety: a live texture of ours.
        unsafe {
            let t = &mut *ptr;
            t.wrap_s = num(g("wrapS"), 1001.0) as t3_wrapping;
            t.wrap_t = num(g("wrapT"), 1001.0) as t3_wrapping;
            t.mag_filter = num(g("magFilter"), 1006.0) as t3_filter;
            t.min_filter = num(g("minFilter"), 1008.0) as t3_filter;
            let two = |v: &Value, d: f32| match comps(v)[..] {
                [x, y] => t3_vec2 { x: x as f32, y: y as f32 },
                _ => t3_vec2 { x: d, y: d },
            };
            t.repeat = two(g("repeat"), 1.0);
            t.offset = two(g("offset"), 0.0);
            t.rotation = num(g("rotation"), 0.0) as f32;
            t.center = two(g("center"), 0.0);
            if backdrop {
                t.offset.y += t.repeat.y * (1.0 - 2.0 * t.center.y);
                t.repeat.y = -t.repeat.y;
            }
            t.channel = num(g("channel"), 0.0) as i32;
            t.color_space = match g("colorSpace") {
                Value::Str(s) if s == "srgb" => T3_SRGB_COLOR_SPACE,
                Value::Str(s) if s == "srgb-linear" => T3_LINEAR_SRGB_COLOR_SPACE,
                _ => T3_NO_COLOR_SPACE,
            };
        }
        Some(ptr)
    }
}

/// The renderer's name for a texture's `image`: a wired texture's, or a decoded bitmap's
/// (`bitmap#<n>`).
fn image_name(image: &Value) -> Option<&str> {
    match image {
        Value::Opaque(s) if s.starts_with("handle:bitmap#") => s.strip_prefix("handle:"),
        v => latch_core::gfx::texture_name(v),
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        let _one = THREE_C.lock().unwrap_or_else(|e| e.into_inner());
        // The PMREMs and their generator before the renderer they were made with.
        self.envs = crate::env3d::Envs::new();
        let ids: Vec<u32> = self.objects.keys().copied().collect();
        for id in ids {
            self.drop_object(id);
        }
        // Safety: our holds, each given up once; the renderer last, then the view it drew into.
        unsafe {
            for (_, m) in self.materials.drain() {
                t3_release(m.ptr as *mut c_void);
            }
            for (_, g) in self.geometries.drain() {
                t3_release(g.ptr as *mut c_void);
            }
            for (_, t) in self.textures.drain() {
                t3_release(t.ptr as *mut c_void);
            }
            t3_release(self.sprite as *mut c_void);
            t3_release(self.dot as *mut c_void);
            t3_release(self.white as *mut c_void);
            t3_release(self.unseen as *mut c_void);
            for (_, p) in self.points.drain() {
                t3_release(p.geometry as *mut c_void);
            }
            for (_, s) in self.splats.drain() {
                t3_release(s.geometry as *mut c_void);
                t3_release(s.material as *mut c_void);
            }
            t3_renderer_destroy(self.r);
            if let Some(o) = self.out.take() {
                release_texture_view(o.handle);
            }
        }
    }
}

/// A stored matrix's sixteen numbers, or the identity.
fn mat4(v: &Value) -> t3_mat4 {
    let mut out = t3_mat4::default();
    let m = comps(v);
    for i in 0..16 {
        out.e[i] = if m.len() == 16 { m[i] as f32 } else { f32::from(u8::from(i % 5 == 0)) };
    }
    out
}

/// A mesh's morph target weights (`morphTargetInfluences`), one for each target its geometry has.
///
/// # Safety
/// `m` is live, with a live geometry.
unsafe fn write_morphs(item: &Item, m: &mut t3_mesh) {
    // Safety: as the caller promises; three.c makes room for as many weights as it counts.
    unsafe {
        if (*m.geometry).morph_count == 0 {
            return;
        }
        t3_mesh_update_morph_targets(m);
        let weights = comps(item.get("morphTargetInfluences"));
        let slots = std::slice::from_raw_parts_mut(m.morph_influences, m.morph_influence_count as usize);
        for (i, slot) in slots.iter_mut().enumerate() {
            *slot = weights.get(i).map_or(0.0, |w| *w as f32);
        }
        // Its bounds are the unmorphed geometry's.
        m.base.frustum_culled = false;
    }
}

/// A camera's numbers, and its projection made from them.
fn write_camera(item: &Item, c: &mut t3_camera) {
    c.near = f(item.get("near"), 0.1);
    c.far = f(item.get("far"), 2000.0);
    c.zoom = f(item.get("zoom"), 1.0);
    if c.base.type_ == T3_PERSPECTIVE_CAMERA {
        c.fov = f(item.get("fov"), 50.0);
        c.aspect = f(item.get("aspect"), 1.0);
    } else {
        c.left = f(item.get("left"), -1.0);
        c.right = f(item.get("right"), 1.0);
        c.top = f(item.get("top"), 1.0);
        c.bottom = f(item.get("bottom"), -1.0);
    }
    // Safety: a live camera.
    unsafe { t3_camera_update_projection_matrix(c) };
}

/// A light's colour, intensity and reach, its target, and its shadow.
fn write_light(item: &Item, l: &mut t3_light) {
    if let Some(c) = rgb(item.get("color")) {
        l.color = c;
    }
    if let Some(c) = rgb(item.get("groundColor")) {
        l.ground_color = c;
    }
    l.intensity = f(item.get("intensity"), 1.0);
    l.distance = f(item.get("distance"), 0.0);
    l.decay = f(item.get("decay"), 2.0);
    l.angle = f(item.get("angle"), std::f64::consts::FRAC_PI_3);
    l.penumbra = f(item.get("penumbra"), 0.0);
    let t = comps(item.get("target"));
    if t.len() == 3 && !l.target.is_null() {
        // Safety: the light's own target, in no scene: its world matrix is brought up to date here, as
        // Spot Light 3D does (without it, every light aims at the origin).
        unsafe {
            let target = l.target as *mut c_void;
            t3_object_set_position(target, t[0] as f32, t[1] as f32, t[2] as f32);
            t3_object_update_matrix_world(target, true);
        }
    }
    let Value::Object(s) = item.get("shadow") else { return };
    if l.shadow.is_null() {
        return;
    }
    // Safety: the light's own shadow and its camera.
    let sh = unsafe { &mut *l.shadow };
    let none = Value::Undefined;
    let get = |k: &str| s.get(k).unwrap_or(&none);
    let size = comps(get("mapSize"));
    if size.len() == 2 {
        sh.map_width = size[0] as i32;
        sh.map_height = size[1] as i32;
    }
    sh.bias = f(get("bias"), 0.0);
    sh.normal_bias = f(get("normalBias"), 0.0);
    sh.radius = f(get("radius"), 1.0);
    if let Value::Object(cam) = get("camera")
        && !sh.camera.is_null()
    {
        // Safety: as above.
        let c = unsafe { &mut *sh.camera };
        let g = |k: &str, d: f64| f(cam.get(k).unwrap_or(&none), d);
        c.near = g("near", 0.5);
        c.far = g("far", 500.0);
        c.zoom = g("zoom", 1.0);
        if c.base.type_ == T3_PERSPECTIVE_CAMERA {
            c.fov = g("fov", 90.0);
            c.aspect = g("aspect", 1.0);
        } else {
            c.left = g("left", -5.0);
            c.right = g("right", 5.0);
            c.top = g("top", 5.0);
            c.bottom = g("bottom", -5.0);
        }
        // Safety: as above.
        unsafe { t3_camera_update_projection_matrix(c) };
    }
}

/// Every field of a material three.js describes, onto three.c's; what would need `needsUpdate`.
///
/// # Safety
/// `m` is live.
unsafe fn write_material(item: &Item, m: &mut t3_material) -> Vec<i64> {
    let g = |k: &str| item.get(k);
    if let Some(c) = rgb(g("color")) {
        m.color = c;
    }
    if let Some(c) = rgb(g("emissive")) {
        m.emissive = c;
    }
    if let Some(c) = rgb(g("specular")) {
        m.specular = c;
    }
    if let Some(c) = rgb(g("specularColor")) {
        m.specular_color = c;
    }
    if let Some(c) = rgb(g("sheenColor")) {
        m.sheen_color = c;
    }
    if let Some(c) = rgb(g("attenuationColor")) {
        m.attenuation_color = c;
    }
    m.opacity = f(g("opacity"), 1.0);
    m.alpha_test = f(g("alphaTest"), 0.0);
    m.roughness = f(g("roughness"), 1.0);
    m.metalness = f(g("metalness"), 0.0);
    m.emissive_intensity = f(g("emissiveIntensity"), 1.0);
    m.env_map_intensity = f(g("envMapIntensity"), 1.0);
    m.clearcoat = f(g("clearcoat"), 0.0);
    m.clearcoat_roughness = f(g("clearcoatRoughness"), 0.0);
    m.transmission = f(g("transmission"), 0.0);
    m.thickness = f(g("thickness"), 0.0);
    m.ior = f(g("ior"), 1.5);
    m.iridescence = f(g("iridescence"), 0.0);
    m.sheen = f(g("sheen"), 0.0);
    m.sheen_roughness = f(g("sheenRoughness"), 1.0);
    m.specular_intensity = f(g("specularIntensity"), 1.0);
    m.shininess = f(g("shininess"), 30.0);
    if matches!(item.kind.as_str(), "MeshBasicMaterial" | "MeshLambertMaterial" | "MeshPhongMaterial") {
        m.reflectivity = f(g("reflectivity"), 1.0);
        m.refraction_ratio = f(g("refractionRatio"), 0.98);
    }
    m.size = f(g("size"), 1.0);
    m.rotation = f(g("rotation"), 0.0);
    m.ao_map_intensity = f(g("aoMapIntensity"), 1.0);
    m.light_map_intensity = f(g("lightMapIntensity"), 1.0);
    let ns = comps(g("normalScale"));
    if ns.len() == 2 {
        m.normal_scale = t3_vec2 { x: ns[0] as f32, y: ns[1] as f32 };
    }
    m.transparent = flag(g("transparent"), false);
    m.wireframe = flag(g("wireframe"), false);
    m.flat_shading = flag(g("flatShading"), false);
    m.depth_test = flag(g("depthTest"), true);
    m.depth_write = flag(g("depthWrite"), true);
    m.color_write = flag(g("colorWrite"), true);
    m.vertex_colors = flag(g("vertexColors"), false);
    m.size_attenuation = flag(g("sizeAttenuation"), true);
    m.tone_mapped = flag(g("toneMapped"), true);
    m.fog = flag(g("fog"), true);
    m.visible = flag(g("visible"), true);
    m.dithering = flag(g("dithering"), false);
    m.premultiplied_alpha = flag(g("premultipliedAlpha"), false);
    m.alpha_to_coverage = flag(g("alphaToCoverage"), false);
    m.side = num(g("side"), 0.0) as t3_side;
    m.blending = num(g("blending"), 1.0) as i32;
    if let Value::Num(s) = g("shadowSide") {
        m.shadow_side = *s as i32;
    }
    vec![
        i64::from(m.transparent),
        i64::from(m.wireframe),
        i64::from(m.flat_shading),
        i64::from(m.vertex_colors),
        i64::from(m.size_attenuation),
        i64::from(m.tone_mapped),
        i64::from(m.fog),
        i64::from(m.dithering),
        i64::from(m.premultiplied_alpha),
        i64::from(m.alpha_to_coverage),
        i64::from(m.alpha_test > 0.0),
        m.side as i64,
        i64::from(m.blending),
    ]
}

/// A three.js geometry as three.c builds it: its generator from its parameters, or its kept
/// buffers (else the arrays its description wrote out); then `applied` and the draw range.
fn build_geometry(item: &Item) -> Result<*mut t3_geometry, String> {
    use std::f64::consts::{PI, TAU};
    let k = item.kind.as_str();
    let p = |name: &str, d: f64| param(item, name, d) as f32;
    let full = |start: &str, len: &str, l: f64| param(item, start, 0.0) == 0.0 && param(item, len, l) == l;
    // Safety: three.c's generators, each giving a hold the caller keeps.
    let g = unsafe {
        match k {
            "BoxGeometry" => t3_box_geometry_new(
                p("width", 1.0),
                p("height", 1.0),
                p("depth", 1.0),
                segs(item, "widthSegments", 1.0, 1.0),
                segs(item, "heightSegments", 1.0, 1.0),
                segs(item, "depthSegments", 1.0, 1.0),
            ),
            "PlaneGeometry" => t3_plane_geometry_new(
                p("width", 1.0),
                p("height", 1.0),
                segs(item, "widthSegments", 1.0, 1.0),
                segs(item, "heightSegments", 1.0, 1.0),
            ),
            "SphereGeometry" => t3_sphere_geometry_new_ex(
                p("radius", 1.0),
                segs(item, "widthSegments", 32.0, 3.0),
                segs(item, "heightSegments", 16.0, 2.0),
                p("phiStart", 0.0),
                p("phiLength", TAU),
                p("thetaStart", 0.0),
                p("thetaLength", PI),
            ),
            "CylinderGeometry" if full("thetaStart", "thetaLength", TAU) => t3_cylinder_geometry_new(
                p("radiusTop", 1.0),
                p("radiusBottom", 1.0),
                p("height", 1.0),
                segs(item, "radialSegments", 32.0, 1.0),
                segs(item, "heightSegments", 1.0, 1.0),
                param(item, "openEnded", 0.0) != 0.0,
            ),
            "ConeGeometry" if full("thetaStart", "thetaLength", TAU) => t3_cone_geometry_new(
                p("radius", 1.0),
                p("height", 1.0),
                segs(item, "radialSegments", 32.0, 1.0),
                segs(item, "heightSegments", 1.0, 1.0),
                param(item, "openEnded", 0.0) != 0.0,
            ),
            "TorusGeometry" if full("thetaStart", "thetaLength", TAU) => t3_torus_geometry_new(
                p("radius", 1.0),
                p("tube", 0.4),
                segs(item, "radialSegments", 12.0, 1.0),
                segs(item, "tubularSegments", 48.0, 1.0),
                p("arc", TAU),
            ),
            "OctahedronGeometry" => t3_octahedron_geometry_new(p("radius", 1.0), param(item, "detail", 0.0) as i32),
            "TetrahedronGeometry" => t3_tetrahedron_geometry_new(p("radius", 1.0), param(item, "detail", 0.0) as i32),
            "IcosahedronGeometry" => t3_icosahedron_geometry_new(p("radius", 1.0), param(item, "detail", 0.0) as i32),
            "DodecahedronGeometry" => t3_dodecahedron_geometry_new(p("radius", 1.0), param(item, "detail", 0.0) as i32),
            "LatheGeometry" => {
                let points: Vec<t3_vec2> = match item.get("parameters") {
                    Value::Object(m) => match m.get("points") {
                        Some(Value::Array(ps)) => ps
                            .iter()
                            .filter_map(|pt| {
                                let c = comps(pt);
                                (c.len() >= 2).then(|| t3_vec2 { x: c[0] as f32, y: c[1] as f32 })
                            })
                            .collect(),
                        _ => Vec::new(),
                    },
                    _ => Vec::new(),
                };
                t3_lathe_geometry_new(
                    points.as_ptr(),
                    points.len() as i32,
                    segs(item, "segments", 12.0, 1.0),
                    p("phiStart", 0.0),
                    p("phiLength", TAU),
                )
            }
            "TubeGeometry" => {
                let t = latch_core::three::tube::of_item(item).ok_or("a tube without its points isn't drawn")?;
                arrays_geometry(&t.position, &t.normal, &t.uv, &t.index)
            }
            _ if !matches!(item.get("parameters"), Value::Object(_)) || k == "TextGeometry" => {
                buffer_geometry(item).ok_or_else(|| format!("a {k} whose buffers aren't kept isn't drawn"))?
            }
            _ => return Err(format!("a {k} isn't built natively yet, so it isn't drawn")),
        }
    };
    if g.is_null() {
        return Err(format!("three.c couldn't build a {k}"));
    }
    // Safety: the geometry just made.
    unsafe {
        let m = comps(item.get("applied"));
        if m.len() == 16 {
            let mut e = t3_mat4::default();
            for (i, x) in m.iter().enumerate() {
                e.e[i] = *x as f32;
            }
            t3_geometry_apply_matrix4(g, &e);
        }
        if let Value::Array(r) = item.get("drawRange")
            && r.len() == 2
        {
            let (start, count) = (to_number(&r[0]), to_number(&r[1]));
            (*g).draw_start = start as i32;
            (*g).draw_count = if count.is_finite() { count as i32 } else { -1 };
        }
    }
    Ok(g)
}

/// Whether a material is Depth to 3D's point shader (a `ShaderMaterial` with its uniforms).
fn is_depth_points(m: &Item) -> bool {
    m.kind == "ShaderMaterial"
        && matches!(m.get("uniforms"), Value::Object(u) if ["uSize", "uScatter", "uHasMap", "uDecode", "uColor"].iter().all(|k| u.contains_key(*k)))
}

/// A geometry's positions as a points object reads them: the kept buffer (Points 3D's, x y z w
/// each) or the described array, how many there are (the attribute's count), and the stride
/// between them.
fn points_of(g: &Item) -> (Vec<f32>, usize, usize) {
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

/// A geometry from whole arrays (a tube's).
///
/// # Safety
/// Calls three.c; the geometry returned is the caller's hold.
unsafe fn arrays_geometry(position: &[f32], normal: &[f32], uv: &[f32], index: &[u32]) -> *mut t3_geometry {
    unsafe {
        let g = t3_geometry_new();
        for (data, slot, size) in [(position, T3_ATTR_POSITION, 3), (normal, T3_ATTR_NORMAL, 3), (uv, T3_ATTR_UV, 2)] {
            let a = t3_attribute_new(T3_FLOAT32, data.as_ptr() as *const c_void, data.len() as i32 / size, size);
            t3_geometry_set_attribute(g, slot, a);
            t3_release(a as *mut c_void);
        }
        let a = t3_attribute_new(T3_UINT32, index.as_ptr() as *const c_void, index.len() as i32, 1);
        t3_geometry_set_index(g, a);
        t3_release(a as *mut c_void);
        g
    }
}

/// Whether a geometry of attributes has no positions yet.
fn unfilled(g: &Item) -> bool {
    if matches!(g.get("parameters"), Value::Object(_)) && g.kind != "TextGeometry" {
        return false;
    }
    let position = |key: &str| match g.get(key) {
        Value::Object(m) => m.get("position").cloned(),
        _ => None,
    };
    match (position("buffers"), position("attributes")) {
        (None, None) => true,
        (_, Some(Value::Object(a))) => a.get("count").is_some_and(|c| c.as_num() == Some(0.0)),
        _ => false,
    }
}

/// A geometry from its attributes, its index and groups, and its morph targets.
fn buffer_geometry(item: &Item) -> Option<*mut t3_geometry> {
    let kept = |name: &str| match item.get("buffers") {
        Value::Object(m) => m.get(name).and_then(floats),
        _ => None,
    };
    let described = |name: &str| match item.get("attributes") {
        Value::Object(m) => m.get(name).and_then(floats),
        _ => None,
    };
    let item_size = |name: &str| match item.get("attributes") {
        Value::Object(m) => match m.get(name) {
            Some(Value::Object(a)) => a.get("itemSize").and_then(Value::as_num).map(|n| n as i32),
            _ => None,
        },
        _ => None,
    };
    let position = kept("position").or_else(|| described("position"))?;
    let positions = position.len() / item_size("position").unwrap_or(3).max(1) as usize;
    // Safety: a new geometry, given attributes it holds.
    unsafe {
        let g = t3_geometry_new();
        for (name, slot, default_size) in [
            ("position", T3_ATTR_POSITION, 3),
            ("normal", T3_ATTR_NORMAL, 3),
            ("uv", T3_ATTR_UV, 2),
            ("uv1", T3_ATTR_UV1, 2),
            ("color", T3_ATTR_COLOR, 3),
            ("tangent", T3_ATTR_TANGENT, 4),
            ("skinIndex", T3_ATTR_SKIN_INDEX, 4),
            ("skinWeight", T3_ATTR_SKIN_WEIGHT, 4),
        ] {
            let data = match name {
                "position" => Some(position.clone()),
                // (none: WebGL reads zeros for a map's, and three.c draws nothing without)
                "uv" => Some(kept(name).or_else(|| described(name)).unwrap_or_else(|| vec![0.0; positions * 2])),
                _ => kept(name).or_else(|| described(name)),
            };
            let Some(data) = data else { continue };
            let size = item_size(name).unwrap_or(default_size).max(1);
            let a = t3_attribute_new(T3_FLOAT32, data.as_ptr() as *const c_void, data.len() as i32 / size, size);
            t3_geometry_set_attribute(g, slot, a);
            t3_release(a as *mut c_void);
        }
        let index: Option<Vec<u32>> = match item.get("buffers") {
            Value::Object(m) => m.get("index").and_then(floats).map(|i| i.iter().map(|x| *x as u32).collect()),
            _ => None,
        }
        .or_else(|| match item.get("index") {
            Value::Array(xs) => xs.iter().map(|x| x.as_num().map(|n| n as u32)).collect(),
            Value::F32(xs) => Some(xs.iter().map(|x| *x as u32).collect()),
            _ => None,
        });
        if let Some(index) = index {
            let a = t3_attribute_new(T3_UINT32, index.as_ptr() as *const c_void, index.len() as i32, 1);
            t3_geometry_set_index(g, a);
            t3_release(a as *mut c_void);
        }
        // The kept values, or those a description wrote out.
        let kept = match item.get("buffers") {
            Value::Object(m) => m.get("morph"),
            _ => None,
        };
        if let Value::Object(morphs) = kept.unwrap_or_else(|| item.get("morphAttributes")) {
            set_morphs(g, morphs, flag(item.get("morphTargetsRelative"), false));
        }
        if let Value::Array(gs) = item.get("groups") {
            for gr in gs.iter() {
                let c = comps(gr);
                if c.len() == 3 {
                    t3_geometry_add_group(g, c[0] as i32, c[1] as i32, c[2] as i32);
                }
            }
        }
        Some(g)
    }
}

/// A geometry's morph targets: each one's positions, and normals where the file has them.
///
/// # Safety
/// `g` is live; it takes its own holds of the attributes made here.
unsafe fn set_morphs(g: *mut t3_geometry, morphs: &latch_value::Map, relative: bool) {
    let targets = |name: &str| -> Vec<*mut t3_attribute> {
        let Some(Value::Array(list)) = morphs.get(name) else { return Vec::new() };
        list.iter()
            .map(|t| {
                let data = floats(t).unwrap_or_default();
                // Safety: a new attribute, copied from the array.
                unsafe { t3_attribute_new(T3_FLOAT32, data.as_ptr() as *const c_void, data.len() as i32 / 3, 3) }
            })
            .collect()
    };
    let (mut positions, mut normals) = (targets("position"), targets("normal"));
    let count = positions.len().max(normals.len());
    let list = |of: &mut Vec<*mut t3_attribute>| if of.len() == count { of.as_mut_ptr() } else { std::ptr::null_mut() };
    // Safety: as the caller promises; our holds, given up once.
    unsafe {
        if count > 0 {
            t3_geometry_set_morph_attributes(g, list(&mut positions), list(&mut normals), count as i32, relative);
        }
        for a in positions.into_iter().chain(normals) {
            t3_release(a as *mut c_void);
        }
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
