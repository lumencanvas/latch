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
//! colour, Heightfield 3D's displacement and bump maps, and any other material's bump map are LATCH's
//! generator extensions (`latch-three/extensions`: `glow`, `heightfield`, `heightwire`, `bump`), which
//! three.c's builder makes programs with on first use. Particles 3D's three.quarks batches are InstancedMeshes of the
//! quad, each particle a copy, drawn by the `quarks` extension (quarks' `SpriteBatch` shader) with
//! the node's sprite. A texture on a wire into a material is the renderer's own texture,
//! wrapped for three.c (`t3_texture_from_wgpu`) and sampled as the app's `CanvasTexture`; one
//! whose min filter reads mips is a mipmapped copy, its levels made each draw ([`crate::mips`]).
//! A VRM's toon materials and their outlines are the `mtoon` extension's ([`mtoon`]). A mesh with
//! several materials draws each of its geometry's groups in the one it names, as three.js does.
//! Not drawn yet, each said once: a material three.c has no program for (other
//! `ShaderMaterial`s), textures not from a wire, light, env, specular, gradient and clearcoat
//! maps, a splat's spherical harmonics, ambient occlusion, and Render 3D's depth texture.

mod geometry;
mod materials;
mod mtoon;
mod points;
mod quads;
mod scene;
mod textures;
mod values;

use geometry::{unfilled, write_morphs};
use latch_core::gfx::ThreeDraw;
use latch_core::three::{Item, Three, id_of};
use latch_three::sys::*;
use latch_three::webgpu::{DeviceHandle, ffi, release_texture_view, texture_view_handle};
use latch_value::Value;
use latch_value::number::to_number;
use materials::{Heights, fill_height};
use points::{
    DOT_STOPS, DepthPointsByMaterial, POINTS_LAYOUT, PointsDraw, fill_depth_points, fill_sprite, is_depth_points,
    points_of, radial_sprite,
};
use quads::{BATCH_LAYOUT, BATCH_STRIDE, SPLAT_FLOATS, SPLAT_LAYOUT, SplatDraw, fill_render_size};
use scene::{write_camera, write_light};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::sync::Mutex;
use values::{comps, f, flag, floats, mat4, num};

/// LATCH's generator extensions (`latch-three/extensions/<name>.mjs`) that declare no values.
const EXTENSIONS: [&std::ffi::CStr; 1] = [c"glow"];

/// The hook of an extension that declares no values.
unsafe extern "C" fn fill_nothing(_: *mut t3_extension_ctx, _: *mut c_void) {}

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

/// An InstancedMesh's capacity (its matrices' count).
///
/// # Safety
/// `im` is live.
unsafe fn draw_capacity(im: &t3_instanced_mesh) -> usize {
    // Safety: as the caller promises.
    unsafe { if im.instance_matrix.is_null() { 0 } else { (*im.instance_matrix).count as usize } }
}

struct Obj {
    kind: String,
    made: Made,
    ptr: *mut t3_object,
}

/// A material as what draws it needs it: a material item has one of three.c's for each.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Look {
    Own,
    /// Flat shaded, for a mesh with no normals (three.js's `flatShading` parameter).
    Flat,
    /// A mesh's material on lines or points (OBJLoader shares one between a mesh and what comes after
    /// it): its colour, unlit, since three.c lights meshes alone.
    Lines,
    Points,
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
const MAP_SLOTS: [(&str, t3_map_slot); 10] = [
    ("map", T3_MAP),
    ("normalMap", T3_NORMAL_MAP),
    ("aoMap", T3_AO_MAP),
    ("emissiveMap", T3_EMISSIVE_MAP),
    ("roughnessMap", T3_ROUGHNESS_MAP),
    ("metalnessMap", T3_METALNESS_MAP),
    ("alphaMap", T3_ALPHA_MAP),
    ("clearcoatNormalMap", T3_CLEARCOAT_NORMAL_MAP),
    ("lightMap", T3_LIGHT_MAP),
    ("gradientMap", T3_GRADIENT_MAP),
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
    materials: HashMap<(u32, Look), Mat>,
    geometries: HashMap<u32, Geo>,
    /// Texture items by id.
    textures: HashMap<u32, Tx>,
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
            // Any other bump map.
            t3_renderer_set_extension(r, c"bump".as_ptr(), Some(fill_height), user);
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

    /// The models' pictures (`bitmap#<n>`, `image#<n>`) the textures this host holds show.
    pub(crate) fn bitmaps_held(&self, three: &Three) -> HashSet<String> {
        self.textures
            .keys()
            .filter_map(|id| textures::model_picture(three.get(*id)?.get("image")).map(str::to_owned))
            .collect()
    }

    /// Lets go of the objects, materials and geometries of items gone from the store.
    fn sweep(&mut self, three: &Three) {
        let gone = |id: &u32, kind: &str| three.get(*id).is_none_or(|i| i.kind != kind);
        let objects: Vec<u32> = self.objects.iter().filter(|(id, o)| gone(id, &o.kind)).map(|(id, _)| *id).collect();
        for id in objects {
            self.drop_object(id);
        }
        let materials: Vec<(u32, Look)> =
            self.materials.iter().filter(|((id, _), m)| gone(id, &m.kind)).map(|(key, _)| *key).collect();
        for id in materials {
            if let Some(m) = self.materials.remove(&id) {
                self.heights.remove(&(m.ptr as usize));
                self.depth_points.1.remove(&(m.ptr as usize));
                self.toons.remove(&(m.ptr as usize));
                // Safety: our hold on it, given up once.
                unsafe { t3_release(m.ptr as *mut c_void) };
            }
        }
        let textures: Vec<u32> = self
            .textures
            .keys()
            .copied()
            .filter(|id| three.get(*id).is_none_or(|i| !i.kind.ends_with("Texture")))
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
            self.aim(item, ptr);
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
        match (self.geometry(three, geometry), self.material_on(three, item, material)) {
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
