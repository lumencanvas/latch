//! three.c drawing through `webgpu` on a wgpu device, against three.js r187 in Chrome: each
//! scene here is `refs/scenes.mjs`'s, built through three.c, rendered, read back and compared
//! with `refs/<scene>.webgpu.png` (r187's WebGPURenderer, whose programs three.c draws with) and
//! `refs/<scene>.webgl.png` (the classic WebGLRenderer, LATCH's app's). `refs/server.mjs` makes
//! them. A state three.c's table lacks (the shadows scene's clearcoat) is built by its runtime
//! builder from r187 itself. `LATCH_THREE_OUT=<dir>` writes each native render there as raw RGBA.
#![cfg(feature = "gpu")]

use latch_three::sys::*;
use latch_three::webgpu::DeviceHandle;
use latch_value::math::{cos, sin};
use std::ffi::c_void;
use std::path::PathBuf;
use std::sync::Mutex;

/// three.c's program tables are process-wide and unguarded: one render at a time.
static THREE_C: Mutex<()> = Mutex::new(());

const W: i32 = 320;
const H: i32 = 240;

/// A device on the first adapter wgpu finds, with 32-bit float filtering where it has it (three.c
/// asks for it, as r187 does), and whether the adapter is a GPU (not a CPU rasteriser such as
/// llvmpipe, whose pictures these references don't describe).
fn device() -> Option<(wgpu::Device, wgpu::Queue, bool)> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle_from_env());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions::default())).ok()?;
    let info = adapter.get_info();
    eprintln!("adapter: {} ({:?}, {:?})", info.name, info.device_type, info.backend);
    let features = adapter.features() & wgpu::Features::FLOAT32_FILTERABLE;
    let (device, queue) = pollster::block_on(
        adapter.request_device(&wgpu::DeviceDescriptor { required_features: features, ..Default::default() }),
    )
    .ok()?;
    Some((device, queue, info.device_type != wgpu::DeviceType::Cpu))
}

/// Adds `child` to `parent` and drops this hold on it (the parent keeps it).
unsafe fn add(parent: *mut t3_scene, child: *mut c_void) {
    unsafe {
        t3_object_add(parent as *mut t3_object, child);
        t3_release(child);
    }
}

/// `object.castShadow` and `object.receiveShadow`.
unsafe fn shadows(o: *mut c_void, cast: bool, receive: bool) {
    let o = unsafe { &mut *(o as *mut t3_object) };
    o.cast_shadow = cast;
    o.receive_shadow = receive;
}

/// A mesh of `geometry` and `material`, which it holds (this hold on them is dropped).
unsafe fn mesh(geometry: *mut t3_geometry, material: *mut t3_material) -> *mut c_void {
    unsafe {
        let m = t3_mesh_new(geometry, material);
        t3_release(geometry as *mut c_void);
        t3_release(material as *mut c_void);
        m as *mut c_void
    }
}

/// A geometry with `positions` (x, y, z each) as its position attribute.
unsafe fn positions(xyz: &[f32]) -> *mut t3_geometry {
    unsafe {
        let g = t3_geometry_new();
        let a = t3_attribute_new(T3_FLOAT32, xyz.as_ptr() as *const c_void, (xyz.len() / 3) as i32, 3);
        t3_geometry_set_attribute(g, T3_ATTR_POSITION, a);
        t3_release(a as *mut c_void);
        g
    }
}

unsafe fn sun(scene: *mut t3_scene, intensity: f32, at: [f32; 3], cast: bool) {
    unsafe {
        let l = t3_directional_light_new(0xffffff, intensity);
        t3_object_set_position(l as *mut c_void, at[0], at[1], at[2]);
        shadows(l as *mut c_void, cast, false);
        add(scene, l as *mut c_void);
    }
}

unsafe fn camera(fov: f32, at: [f32; 3], look: [f32; 3]) -> *mut t3_camera {
    unsafe {
        let c = t3_perspective_camera_new(fov, W as f32 / H as f32, 0.1, 100.0);
        t3_object_set_position(c as *mut c_void, at[0], at[1], at[2]);
        t3_object_look_at(c as *mut c_void, look[0], look[1], look[2]);
        c
    }
}

unsafe fn box_scene(r: *mut t3_renderer, scene: *mut t3_scene) -> *mut t3_camera {
    unsafe {
        t3_renderer_set_clear_color(r, 0x202028, 1.0);
        add(scene, mesh(t3_box_geometry_new(1.0, 1.0, 1.0, 1, 1, 1), t3_mesh_standard_material_new(0x4488ff)));
        add(scene, t3_ambient_light_new(0xffffff, 0.4) as *mut c_void);
        sun(scene, 2.0, [3.0, 4.0, 2.0], false);
        camera(50.0, [2.0, 1.5, 3.0], [0.0, 0.0, 0.0])
    }
}

unsafe fn shadows_scene(r: *mut t3_renderer, scene: *mut t3_scene) -> *mut t3_camera {
    unsafe {
        t3_renderer_set_clear_color(r, 0x101018, 1.0);
        t3_renderer_set_shadow_map(r, true, T3_PCF_SHADOW_MAP);
        t3_renderer_set_tone_mapping(r, T3_ACES_FILMIC_TONE_MAPPING, 1.0);
        let floor = mesh(t3_plane_geometry_new(6.0, 6.0, 1, 1), t3_mesh_standard_material_new(0x808080));
        t3_object_set_rotation(floor, -std::f32::consts::FRAC_PI_2, 0.0, 0.0);
        shadows(floor, false, true);
        add(scene, floor);
        let red = t3_mesh_standard_material_new(0xff6040);
        (*red).roughness = 0.3;
        (*red).metalness = 0.2;
        let ball = mesh(t3_sphere_geometry_new(0.6, 32, 16), red);
        t3_object_set_position(ball, 0.0, 0.8, 0.0);
        shadows(ball, true, false);
        add(scene, ball);
        let blue = t3_mesh_physical_material_new(0x40c0ff);
        (*blue).clearcoat = 1.0;
        let ring = mesh(t3_torus_geometry_new(0.5, 0.18, 16, 48, std::f32::consts::TAU), blue);
        t3_object_set_position(ring, 1.4, 0.6, -0.5);
        t3_object_set_rotation(ring, std::f32::consts::FRAC_PI_3, 0.0, 0.0);
        shadows(ring, true, true);
        add(scene, ring);
        add(scene, t3_ambient_light_new(0x404050, 0.6) as *mut c_void);
        sun(scene, 2.5, [3.0, 5.0, 2.0], true);
        camera(45.0, [4.0, 3.0, 5.0], [0.0, 0.5, 0.0])
    }
}

unsafe fn things_scene(r: *mut t3_renderer, scene: *mut t3_scene) -> *mut t3_camera {
    unsafe {
        t3_renderer_set_clear_color(r, 0x000000, 1.0);
        // An 8x8 checker as a DataTexture on a plane.
        let mut texels = [0u8; 8 * 8 * 4];
        for i in 0..64 {
            let on = ((i % 8) + i / 8) % 2 == 1;
            texels[i * 4..i * 4 + 4].copy_from_slice(if on { &[240, 200, 40, 255] } else { &[30, 60, 120, 255] });
        }
        let checker = t3_data_texture_new(8, 8, texels.as_ptr());
        let flat = t3_mesh_basic_material_new(0xffffff);
        t3_material_set_texture(flat, T3_MAP, checker);
        t3_release(checker as *mut c_void);
        let board = mesh(t3_plane_geometry_new(3.0, 3.0, 1, 1), flat);
        t3_object_set_position(board, -2.0, 0.5, -1.0);
        add(scene, board);
        // A spiral of points.
        let mut pts = Vec::with_capacity(600);
        for i in 0..200 {
            let (a, r) = (i as f64 * 0.25, 0.3 + i as f64 * 0.008);
            pts.extend([(1.8 + cos(a) * r) as f32, (1.2 + i as f64 * 0.004) as f32, (sin(a) * r) as f32]);
        }
        let yellow = t3_points_material_new(0xffff00);
        (*yellow).size = 0.08;
        let points = t3_points_new(positions(&pts), yellow);
        add(scene, points as *mut c_void);
        // A sine line.
        let mut line = Vec::with_capacity(192);
        for i in 0..64 {
            line.extend([(-3.0 + i as f64 * 0.1) as f32, (-1.2 + sin(i as f64 * 0.3) * 0.4) as f32, 1.0]);
        }
        add(scene, t3_line_new(positions(&line), t3_line_basic_material_new(0x00ff88)) as *mut c_void);
        // 5x5 boxes, one coloured instance each.
        let colors = [0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0xff00ff];
        let grid = t3_instanced_mesh_new(
            t3_box_geometry_new(0.3, 0.3, 0.3, 1, 1, 1),
            t3_mesh_lambert_material_new(0xffffff),
            25,
        );
        for i in 0..25 {
            let mut m = t3_mat4::default();
            let at =
                t3_vec3 { x: (0.6 + (i % 5) as f64 * 0.45) as f32, y: -0.6, z: (-1.0 + (i / 5) as f64 * 0.45) as f32 };
            t3_mat4_compose(&mut m, at, t3_quat { x: 0.0, y: 0.0, z: 0.0, w: 1.0 }, t3_vec3 { x: 1.0, y: 1.0, z: 1.0 });
            t3_instanced_mesh_set_matrix_at(grid, i, &m);
            t3_instanced_mesh_set_color_at(grid, i, t3_color_hex(colors[(i as usize * 3) % 5]));
        }
        add(scene, grid as *mut c_void);
        add(scene, t3_ambient_light_new(0xffffff, 0.5) as *mut c_void);
        sun(scene, 1.5, [-2.0, 4.0, 3.0], false);
        camera(60.0, [0.0, 2.0, 6.0], [0.0, 0.0, 0.0])
    }
}

/// `build`'s scene rendered at W x H, as RGBA rows, top first.
fn render(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    build: unsafe fn(*mut t3_renderer, *mut t3_scene) -> *mut t3_camera,
) -> Vec<u8> {
    let handle = DeviceHandle::new(device, queue);
    let mut rgba = vec![0u8; (W * H * 4) as usize];
    unsafe {
        let r = t3_renderer_new(W, H);
        t3_renderer_use_wgpu(
            r,
            handle.device() as *mut c_void,
            handle.queue() as *mut c_void,
            0x16, /* RGBA8Unorm */
        );
        let scene = t3_scene_new();
        let camera = build(r, scene);
        t3_renderer_render(r, scene, camera);
        let error = t3_renderer_last_error(r);
        assert!(error.is_null(), "{}", std::ffi::CStr::from_ptr(error).to_string_lossy());
        assert_eq!((*t3_renderer_info(r)).skipped, 0, "every draw has a program");
        // States the table lacks, which the builder made from r187 (a LATCH table would save
        // building them).
        let built = t3_renderer_generated_missing(r);
        if !built.is_null() && *built != 0 {
            eprint!("built: {}", std::ffi::CStr::from_ptr(built).to_string_lossy());
        }
        assert!(t3_renderer_wgpu_read(r, rgba.as_mut_ptr()), "the readback");
        t3_release(scene as *mut c_void);
        t3_release(camera as *mut c_void);
        t3_renderer_destroy(r);
    }
    rgba
}

/// How far two pictures differ: the pixels whose largest channel difference is over 1 and over 8,
/// and the largest.
struct Diff {
    over1: usize,
    over8: usize,
    max: u8,
}

fn diff(a: &[u8], b: &[u8]) -> Diff {
    let mut d = Diff { over1: 0, over8: 0, max: 0 };
    for (p, q) in a.chunks(4).zip(b.chunks(4)) {
        let m = (0..3).map(|c| p[c].abs_diff(q[c])).max().unwrap();
        d.over1 += (m > 1) as usize;
        d.over8 += (m > 8) as usize;
        d.max = d.max.max(m);
    }
    d
}

fn reference(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("refs").join(format!("{name}.png"));
    let decoder = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(&path).unwrap()));
    let mut reader = decoder.read_info().unwrap();
    let mut buf = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut buf).unwrap();
    assert_eq!((info.width, info.height, info.color_type), (W as u32, H as u32, png::ColorType::Rgba), "{name}");
    buf
}

/// Renders `name` and compares it with its two references. r187's WebGPU picture must match to
/// within 1 a channel (three.c draws with its programs). The WebGL picture must too where `gl`
/// is true; elsewhere it is only reported, as three.js's two renderers disagree there:
///   - the node renderer tone-maps the clear colour (its output pass covers the whole frame), the
///     classic one does not;
///   - their PCF shadow edges differ (up to 23 levels);
///   - the node renderer draws a `Points` object as 1-pixel points whatever its size (sized ones
///     are a `PointsNodeMaterial` on a `Sprite`), the classic one in world units.
///
/// Measured 2026-12-18 on an Apple M1 (wgpu on Metal; Chrome's Dawn on Metal). On a CPU
/// adapter (CI's Linux, if it has llvmpipe) the scenes are drawn and the differences reported,
/// not held to that.
fn check(name: &str, build: unsafe fn(*mut t3_renderer, *mut t3_scene) -> *mut t3_camera, gl: bool) {
    let _one = THREE_C.lock().unwrap_or_else(|e| e.into_inner());
    let Some((device, queue, gpu)) = device() else {
        eprintln!("no GPU adapter: {name} skipped");
        return;
    };
    let native = render(&device, &queue, build);
    if let Ok(dir) = std::env::var("LATCH_THREE_OUT") {
        std::fs::write(PathBuf::from(dir).join(format!("{name}.rgba")), &native).unwrap();
    }
    for (kind, held) in [("webgpu", true), ("webgl", gl)] {
        let d = diff(&native, &reference(&format!("{name}.{kind}")));
        eprintln!("{name} against r187 {kind}: {} pixels past 1, {} past 8, at most {}", d.over1, d.over8, d.max);
        assert!(!gpu || !held || d.over1 == 0, "{name} against r187's {kind}: {} pixels past 1", d.over1);
    }
}

#[test]
fn a_lit_box() {
    check("box", box_scene, true);
}

#[test]
fn shadows_tone_mapping_and_physical() {
    check("shadows", shadows_scene, false);
}

#[test]
fn a_data_texture_points_a_line_and_instances() {
    check("things", things_scene, false);
}
