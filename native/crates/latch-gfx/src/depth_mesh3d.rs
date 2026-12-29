//! Depth to 3D (`registry/3d/depth-mesh-3d`): a depth map as a point cloud or a closed relief
//! solid, on `hackbuild-depth-mesh`, the Rust crate `@hackbuild/depth-mesh` 0.2.1 builds its wasm
//! from (the same commit; the crate does its own exp, ln and pow, so native and wasm give the
//! same bits). What the package does in JavaScript around the wasm is ported here: its checks
//! (`grid`'s messages), `photoRelief` (bilinear depth per cell, a gaussian blur in `Float32Array`s,
//! the heights, the pinch heal, the rows flipped, the solid) and the STL and PLY writers.
//!
//! The app loads the core on first use and shows "Loading…" meanwhile; natively it's linked in,
//! so the node never waits (the recordings load it before the node runs, as a running flow has
//! it). A relief is made in a promise that settles before the frame is recorded: its solid shows in
//! the frame that made it, its count and status the frame after, as here.

use crate::three3d::map_texture;
use hackbuild_depth_mesh::cloud::{self as dm_cloud, CloudParams};
use hackbuild_depth_mesh::relief::{ReliefParams, heal_pinches, heightfield_mesh, heights};
use latch_core::canvas::{Canvas2d, Op};
use latch_core::registry::{Parity, Ported};
use latch_core::three::depth_mesh::DepthMeshRig;
use latch_core::three::{Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_hypot, js_max, js_min, js_round, number_to_string, to_number};
use latch_value::{Map, Value, js_gt, json, object, strict_eq};
use std::f64::consts::PI;

pub const NODES: &[Ported] = &[
    // Colours go through `Math.pow` (sRGB to linear) and the view through `Math.tan`, which V8
    // takes from the platform: a few ulps.
    Ported::new::<DepthMesh3d>("depth-mesh-3d").parity(Parity::Ulps(4)),
];

/// A count as `n.toLocaleString()` writes it in the recorders' locale (en-US): grouped in threes.
fn grouped(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// `typeof v === 'object'` for a truthy `v`: anything but a primitive.
fn is_object(v: &Value) -> bool {
    !matches!(v, Value::Undefined | Value::Null | Value::Bool(_) | Value::Num(_) | Value::Str(_))
}

/// `new Float32Array(n)`'s length (`ToIndex`), for the lengths here: NaN as 0. V8 refuses a
/// length past 2^53 - 1 bytes, and fails to allocate a buffer past memory; both are kept as
/// V8 says them, a length this node would only reach with a Smoothing of millions of mm.
fn typed_len(n: f64, bytes: f64) -> Result<usize, String> {
    let n = if n.is_nan() { 0.0 } else { n.trunc() };
    if n < 0.0 || n * bytes > 9_007_199_254_740_991.0 {
        return Err(format!("Invalid typed array length: {}", number_to_string(n)));
    }
    if n > (1u64 << 28) as f64 {
        return Err("Array buffer allocation failed".to_owned());
    }
    Ok(n as usize)
}

/// `for (let i = 0; i < n; i++)` over a number that may be NaN.
fn upto(n: f64) -> usize {
    if n > 0.0 { n.ceil() as usize } else { 0 }
}

/// The settings that shape what's built (`settings(ctx)`): a change to any rebuilds it.
struct Settings {
    relief: bool,
    cut: f64,
    stride: f64,
    depth: f64,
    fov: f64,
    print_width: f64,
    relief_height: f64,
    base: f64,
    smooth: f64,
    cells: f64,
    invert: bool,
}

impl Settings {
    fn read(ctx: &Ctx<'_>) -> Settings {
        Settings {
            relief: ctx.str("mode", "cloud") == "relief",
            cut: js_min(0.99, js_max(0.0, ctx.num("cut", 0.15))),
            stride: js_round(js_min(8.0, js_max(1.0, ctx.num("detail", 2.0)))),
            // Read through the Depth input of the same id: with a map wired, its default.
            depth: ctx.num("depth", 1.0),
            fov: ctx.num("fov", 60.0),
            print_width: js_max(1.0, ctx.num("printWidth", 60.0)),
            relief_height: js_max(0.1, ctx.num("reliefHeight", 4.0)),
            base: js_max(0.0, ctx.num("base", 0.6)),
            smooth: js_max(0.0, ctx.num("smooth", 0.5)),
            cells: js_round(js_min(400.0, js_max(8.0, ctx.num("cells", 160.0)))),
            invert: ctx.bool("invert", false),
        }
    }

    /// `JSON.stringify(s)`.
    fn key(&self) -> String {
        let mut m = Map::new();
        m.insert("mode".into(), Value::Str(if self.relief { "relief" } else { "cloud" }.into()));
        for (k, v) in [
            ("cut", self.cut),
            ("stride", self.stride),
            ("depth", self.depth),
            ("fov", self.fov),
            ("printWidth", self.print_width),
            ("reliefHeight", self.relief_height),
            ("base", self.base),
            ("smooth", self.smooth),
            ("cells", self.cells),
        ] {
            m.insert(k.into(), Value::Num(v));
        }
        m.insert("invert".into(), Value::Bool(self.invert));
        json::stringify(&Value::object(m)).unwrap_or_default()
    }
}

/// `sizeOf(ctx)`: the wired Size if it's a finite number, else the control.
fn size_of(ctx: &Ctx<'_>) -> f64 {
    let wired = match ctx.input("size") {
        Value::Num(n) if n.is_finite() => *n,
        _ => ctx.num("size", 2.0),
    };
    js_max(0.001, wired)
}

/// `cloudFrame(width, fovDeg, depth, size)`: the camera the cloud is unprojected through.
struct Frame {
    near: f64,
    far: f64,
    focal: f64,
    z_mid: f64,
    scale: f64,
}

fn cloud_frame(width: f64, fov_deg: f64, depth: f64, size: f64) -> Frame {
    let fov = (js_min(150.0, js_max(10.0, fov_deg)) * PI) / 180.0;
    let near = 1.0;
    let far = near + js_max(0.01, depth);
    let z_mid = (near + far) / 2.0;
    let half_tan = latch_value::math::tan(fov / 2.0);
    Frame { near, far, focal: width / 2.0 / half_tan, z_mid, scale: js_max(0.001, size) / (2.0 * z_mid * half_tan) }
}

/// A depth map read (`DepthMap`): 0 to 1 a pixel, larger nearer.
struct DepthMap {
    width: f64,
    height: f64,
    data: Vec<f32>,
}

/// `readDepth(v)`: `{ width, height, data }` as 0 to 1 (0–255 if anything is above 1). A width of
/// NaN passes its checks, as in JavaScript, and reads no pixels.
fn read_depth(v: &Value) -> Option<DepthMap> {
    if !v.truthy() || !is_object(v) {
        return None;
    }
    let (wv, hv) = (object::get(v, "width"), object::get(v, "height"));
    let (Value::Num(width), Value::Num(height)) = (&*wv, &*hv) else {
        return None;
    };
    let (w, h) = (width.floor(), height.floor());
    if w < 2.0 || h < 2.0 {
        return None;
    }
    let data = object::get(v, "data").into_owned();
    if !data.truthy() {
        return None;
    }
    let Value::Num(len) = *object::get(&data, "length") else { return None };
    if len < w * h {
        return None;
    }
    let n = upto(w * h);
    // `arr[i]`, as JavaScript reads an element of whatever `data` is.
    let at = |i: usize| -> Value {
        match &data {
            Value::Array(xs) => xs.get(i).cloned().unwrap_or(Value::Undefined),
            Value::Bytes(b) => b.get(i).map_or(Value::Undefined, |x| Value::Num(f64::from(*x))),
            Value::F32(f) => f.get(i).map_or(Value::Undefined, |x| Value::Num(f64::from(*x))),
            other => object::get(other, &i.to_string()).into_owned(),
        }
    };
    // `if (arr[i] > max) max = arr[i]`: the element itself, so strings compare as strings.
    let mut max = Value::Num(0.0);
    for i in 0..n {
        let x = at(i);
        if js_gt(&x, &max) {
            max = x;
        }
    }
    let k = if js_gt(&max, &Value::Num(1.0)) { 1.0 / 255.0 } else { 1.0 };
    let data = (0..n)
        .map(|i| {
            let x = to_number(&at(i)) * k;
            (if x > 0.0 { if x < 1.0 { x } else { 1.0 } } else { 0.0 }) as f32
        })
        .collect();
    Some(DepthMap { width: w, height: h, data })
}

/// `grid(what, have, ...dims)`: the core reads that many values, so the package checks first.
fn grid(what: &str, have: usize, dims: &[f64]) -> Result<(), String> {
    let joined = || dims.iter().map(|d| number_to_string(*d)).collect::<Vec<_>>().join(" x ");
    if dims.iter().any(|d| !(d.is_finite() && d.trunc() == *d) || *d <= 0.0) {
        return Err(format!("{what}: grid size {} must be positive integers", joined()));
    }
    let need: f64 = dims.iter().product();
    if (have as f64) < need {
        return Err(format!("{what}: {have} values for a {} grid, which needs {}", joined(), number_to_string(need)));
    }
    Ok(())
}

/// A cloud as `dm.cloud` gives it: camera-space positions and normals, three floats a point.
struct Cloud {
    positions: Vec<f32>,
    normals: Vec<f32>,
    count: usize,
}

/// A solid as `heightfieldMesh` gives it.
struct Mesh {
    positions: Vec<f32>,
    indices: Vec<u32>,
}

/// What `photoRelief` resolves with, of what the node reads.
struct Relief {
    mesh: Mesh,
    cols: f64,
    rows: f64,
    px: f64,
    warn: Option<String>,
}

/// `sample(g, n, c, u, v)`: channel `c` of `n`, bilinear at (u, v) in 0 to 1.
fn sample(d: &DepthMap, u: f64, v: f64) -> f64 {
    let x = js_min(d.width - 1.0, js_max(0.0, u * d.width - 0.5));
    let y = js_min(d.height - 1.0, js_max(0.0, v * d.height - 0.5));
    let (x0, y0) = (x.floor(), y.floor());
    let x1 = js_min(d.width - 1.0, x0 + 1.0);
    let y1 = js_min(d.height - 1.0, y0 + 1.0);
    let (fx, fy) = (x - x0, y - y0);
    let at = |i: f64, j: f64| d.data.get((j * d.width + i) as usize).map_or(f64::NAN, |x| f64::from(*x));
    (at(x0, y0) * (1.0 - fx) + at(x1, y0) * fx) * (1.0 - fy) + (at(x0, y1) * (1.0 - fx) + at(x1, y1) * fx) * fy
}

/// `blur(v, w, h, sigma)`: a gaussian in place, edges clamped, its kernel and first pass in
/// `Float32Array`s (the kernel's sum from the unrounded weights, as `s += k[i] = …` adds them).
fn blur(v: &mut [f32], w: f64, h: f64, sigma: f64) -> Result<(), String> {
    if sigma < 0.3 {
        return Ok(());
    }
    let r = (sigma * 3.0).ceil();
    let mut k = vec![0f32; typed_len(2.0 * r + 1.0, 4.0)?];
    let mut s = 0.0;
    let ri = r as i64;
    for i in -ri..=ri {
        let e = latch_value::math::exp(-((i * i) as f64) / (2.0 * sigma * sigma));
        k[(i + ri) as usize] = e as f32;
        s += e;
    }
    for x in &mut k {
        *x = (f64::from(*x) / s) as f32;
    }
    let (wi, hi) = (upto(w) as i64, upto(h) as i64);
    let mut t = vec![0f32; v.len()];
    for y in 0..hi {
        for x in 0..wi {
            let mut a = 0.0;
            for i in -ri..=ri {
                let xx = (x + i).clamp(0, wi - 1);
                a += f64::from(v[(y * wi + xx) as usize]) * f64::from(k[(i + ri) as usize]);
            }
            t[(y * wi + x) as usize] = a as f32;
        }
    }
    for y in 0..hi {
        for x in 0..wi {
            let mut a = 0.0;
            for i in -ri..=ri {
                let yy = (y + i).clamp(0, hi - 1);
                a += f64::from(t[(yy * wi + x) as usize]) * f64::from(k[(i + ri) as usize]);
            }
            v[(y * wi + x) as usize] = a as f32;
        }
    }
    Ok(())
}

/// The relief's settings, as the node gives `photoRelief` them (the package's defaults for the
/// rest: gamma 1, heal on).
struct ReliefOpts {
    cells: f64,
    width: f64,
    height: f64,
    base: f64,
    bgcut: f64,
    smooth: f64,
    invert: bool,
}

/// `photoRelief(dm, opaque, { source: 'depth', depth, … })`: an opaque picture of the map's size
/// (`bytes` long) gives every cell, so its coverage is all of them.
fn photo_relief(image: (f64, f64, usize), depth: &DepthMap, o: &ReliefOpts) -> Result<Relief, String> {
    let (iw, ih, bytes) = image;
    if !(iw > 0.0 && ih > 0.0) || (bytes as f64) < iw * ih * 4.0 {
        return Err(format!(
            "photoRelief: {bytes} bytes for a {} x {} RGBA image",
            number_to_string(iw),
            number_to_string(ih)
        ));
    }
    let cols = js_max(2.0, js_round(o.cells));
    let rows = js_max(2.0, js_round((cols * ih) / iw));
    let px = o.width / cols;
    let sigma = o.smooth / px;
    let n = cols * rows;
    // `brightnessHeight`'s coverage (alpha over 127): every cell of an opaque picture.
    let cover = vec![1u8; typed_len(n, 1.0)?];
    // `depthHeight(depth, cols, rows)`.
    let mut values = vec![0f32; typed_len(n, 4.0)?];
    let c = upto(cols);
    for j in 0..upto(rows) {
        for i in 0..c {
            values[j * c + i] = sample(depth, (i as f64 + 0.5) / cols, (j as f64 + 0.5) / rows) as f32;
        }
    }
    blur(&mut values, cols, rows, sigma)?;
    let p = ReliefParams { base: o.base, height: o.height, gamma: 1.0, bgcut: o.bgcut, invert: o.invert };
    let mut h = heights(&values, Some(&cover), &p);
    grid("healPinches", h.len(), &[cols, rows])?;
    heal_pinches(&mut h, c, rows as usize);
    // Row 0 is the top of the picture; the solid has it up on +y.
    let r = rows as usize;
    let mut flipped = vec![0f32; h.len()];
    for j in 0..r {
        flipped[(r - 1 - j) * c..(r - j) * c].copy_from_slice(&h[j * c..(j + 1) * c]);
    }
    grid("heightfieldMesh", flipped.len(), &[cols, rows])?;
    let m = heightfield_mesh(&flipped, c, r, px, (-cols * px) / 2.0, (-rows * px) / 2.0, 0.0);
    let cells = h.iter().filter(|x| **x > 0.0).count();
    let warn = (cells == 0)
        .then(|| "no relief: every cell was cut. lower the background cut or clear the erase brush".to_owned());
    Ok(Relief { mesh: Mesh { positions: m.positions, indices: m.indices }, cols, rows, px, warn })
}

/// `cloudUvs(...)`: each point's texture coordinate, from where the pinhole put it.
fn cloud_uvs(positions: &[f32], count: usize, width: f64, height: f64, focal: f64) -> Vec<f32> {
    let mut uv = vec![0f32; count * 2];
    for i in 0..count {
        let z = -f64::from(positions[i * 3 + 2]);
        // `if (!(z > 0)) continue`: NaN too.
        if z.is_nan() || z <= 0.0 {
            continue;
        }
        let u = width / 2.0 + (focal * f64::from(positions[i * 3])) / z;
        let v = height / 2.0 - (focal * f64::from(positions[i * 3 + 1])) / z;
        uv[i * 2] = ((u + 0.5) / width) as f32;
        uv[i * 2 + 1] = (1.0 - (v + 0.5) / height) as f32;
    }
    uv
}

/// `reliefUvs(positions, cols, rows, px)`: from where each vertex lies on the grid.
fn relief_uvs(positions: &[f32], cols: f64, rows: f64, px: f64) -> Vec<f32> {
    let (w, h) = (cols * px, rows * px);
    let n = positions.len() / 3;
    let mut uv = vec![0f32; n * 2];
    for i in 0..n {
        uv[i * 2] = ((f64::from(positions[i * 3]) + w / 2.0) / w) as f32;
        uv[i * 2 + 1] = ((f64::from(positions[i * 3 + 1]) + h / 2.0) / h) as f32;
    }
    uv
}

/// `pointColors(rgba, width, height, uv, count)`: each point's colour from its pixel.
fn point_colors(rgba: &[u8], width: f64, height: f64, uv: &[f32], count: usize) -> Vec<f32> {
    let mut out = vec![0f32; count * 3];
    for i in 0..count {
        let x = js_min(width - 1.0, js_max(0.0, (f64::from(uv[i * 2]) * width).floor()));
        let y = js_min(height - 1.0, js_max(0.0, ((1.0 - f64::from(uv[i * 2 + 1])) * height).floor()));
        let p = ((y * width + x) * 4.0) as usize;
        for k in 0..3 {
            out[i * 3 + k] = rgba.get(p + k).map_or(f32::NAN, |b| (f64::from(*b) / 255.0) as f32);
        }
    }
    out
}

/// `toStl(m)`: a binary STL, a face normal per triangle.
fn to_stl(m: &Mesh) -> Vec<u8> {
    let n = m.indices.len() / 3;
    let mut out = vec![0u8; 84 + n * 50];
    out[80..84].copy_from_slice(&(n as u32).to_le_bytes());
    let p = |i: usize| m.positions.get(i).map_or(f64::NAN, |x| f64::from(*x));
    let mut o = 84;
    for f in 0..n {
        let [a, b, c] = [0, 1, 2].map(|k| m.indices[f * 3 + k] as usize * 3);
        let (ux, uy, uz) = (p(b) - p(a), p(b + 1) - p(a + 1), p(b + 2) - p(a + 2));
        let (vx, vy, vz) = (p(c) - p(a), p(c + 1) - p(a + 1), p(c + 2) - p(a + 2));
        let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        // `Math.hypot(nx, ny, nz) || 1`: 0 and NaN are falsy.
        let l = js_hypot(&[nx, ny, nz]);
        let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        let values =
            [nx / l, ny / l, nz / l, p(a), p(a + 1), p(a + 2), p(b), p(b + 1), p(b + 2), p(c), p(c + 1), p(c + 2)];
        for v in values {
            out[o..o + 4].copy_from_slice(&(v as f32).to_le_bytes());
            o += 4;
        }
        o += 2;
    }
    out
}

/// `cloudToPly(c, colors)`: a binary little-endian PLY of the points, their normals and, given,
/// their 0 to 1 colours (`toPly`).
fn cloud_to_ply(c: &Cloud, colors: Option<&[f32]>) -> Vec<u8> {
    let n = c.positions.len() / 3;
    let mut head = format!(
        "ply\nformat binary_little_endian 1.0\nelement vertex {n}\nproperty float x\nproperty float y\nproperty float z\n"
    );
    head += "property float nx\nproperty float ny\nproperty float nz\n";
    if colors.is_some() {
        head += "property uchar red\nproperty uchar green\nproperty uchar blue\n";
    }
    head += "end_header\n";
    let mut out = head.into_bytes();
    for i in 0..n {
        for k in 0..3 {
            out.extend_from_slice(&c.positions[i * 3 + k].to_le_bytes());
        }
        for k in 0..3 {
            out.extend_from_slice(&c.normals.get(i * 3 + k).copied().unwrap_or(f32::NAN).to_le_bytes());
        }
        if let Some(colors) = colors {
            for k in 0..3 {
                let x = colors.get(i * 3 + k).map_or(f64::NAN, |x| f64::from(*x));
                // `setUint8(o, Math.round(Math.max(0, Math.min(1, x)) * 255))`: NaN as 0.
                let v = js_round(js_max(0.0, js_min(1.0, x)) * 255.0);
                out.push(if v.is_nan() { 0 } else { v as u8 });
            }
        }
    }
    out
}

/// `DepthMeshState`'s side apart from three.js.
struct State {
    /// The depth array the shape was last built from (null before).
    built_from: Value,
    key: String,
    cloud: Option<Cloud>,
    cloud_uv: Option<Vec<f32>>,
    cloud_size: [f64; 2],
    /// The Color picture (the wire's texture), for a coloured PLY.
    color_image: Option<Value>,
    mesh: Option<Mesh>,
    status: String,
    /// The opaque picture's size and length (`st.opaque`).
    opaque: Option<(f64, f64, usize)>,
    /// The Print Width the relief on show was made at (0 before the first): Size scales it.
    relief_width: f64,
}

impl Default for State {
    fn default() -> State {
        State {
            built_from: Value::Null,
            key: String::new(),
            cloud: None,
            cloud_uv: None,
            cloud_size: [0.0, 0.0],
            color_image: None,
            mesh: None,
            status: String::new(),
            opaque: None,
            relief_width: 0.0,
        }
    }
}

#[derive(Default)]
pub struct DepthMesh3d {
    st: Option<State>,
}

impl DepthMesh3d {
    /// `exportShape(nodeId, controls)`: the relief as STL, the cloud as PLY, saved; nothing before
    /// the node has run.
    fn export(&mut self, ctx: &mut Ctx<'_>) {
        let Some(st) = self.st.as_ref() else { return };
        let relief = ctx.control_or("mode", Value::Str("cloud".into())).is_str("relief");
        let file = if relief {
            st.mesh.as_ref().map(|m| ("depth-relief.stl", to_stl(m)))
        } else {
            match (&st.cloud, &st.cloud_uv) {
                (Some(c), Some(uv)) if c.count > 0 => {
                    let colors = Self::colors_for(ctx, st, c, uv);
                    Some(("depth-cloud.ply", cloud_to_ply(c, colors.as_deref())))
                }
                _ => None,
            }
        };
        if let (Some((name, bytes)), Some(net)) = (file, ctx.net()) {
            net.save_file(name, &bytes);
        }
    }

    /// `colorsFor(st)`: the Color picture drawn at the map's size and read back, once.
    fn colors_for(ctx: &mut Ctx<'_>, st: &State, c: &Cloud, uv: &[f32]) -> Option<Vec<f32>> {
        let [w, h] = st.cloud_size;
        let image = st.color_image.clone()?;
        if w < 1.0 || h < 1.0 {
            return None;
        }
        let owner = ctx.node_id.to_owned();
        let g = ctx.net()?.gfx()?;
        let mut canvas = Canvas2d::new(g, &owner)?;
        canvas.set_width(w);
        canvas.set_height(h);
        canvas.op(Op::DrawImage(image, 0.0, 0.0, w, h));
        let read = canvas.get_image_data(g, 0.0, 0.0, w, h);
        canvas.free(g);
        Some(point_colors(&read.ok()?.rgba, w, h, uv, c.count))
    }
}

impl Node for DepthMesh3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Its button runs before the frame, on the node as the last frame left it.
        if ctx.take_press("export") {
            self.export(ctx);
        }
        let id = ctx.node_id.to_owned();
        let rig = {
            let three = ctx.shared::<Three>();
            match three.depth_meshes.remove(&id) {
                Some(rig) => rig,
                None => three.depth_mesh_rig(),
            }
        };
        let st = self.st.get_or_insert_with(State::default);
        let out = frame(ctx, st, &rig, &id);
        ctx.shared::<Three>().depth_meshes.insert(id, rig);
        out
    }
}

/// The executor's body, between taking the node's objects and putting them back.
fn frame(ctx: &mut Ctx<'_>, st: &mut State, rig: &DepthMeshRig, id: &str) -> Result<Outputs, NodeError> {
    let s = Settings::read(ctx);
    let size = size_of(ctx);
    let color = ctx.input("color").clone();
    let hex = ctx.str("colorHex", "#9ad7ff");
    let point_size = js_max(0.0001, ctx.num("pointSize", 0.02));
    let scatter = match ctx.input("scatter") {
        Value::Num(n) if n.is_finite() => *n,
        _ => ctx.num("scatter", 0.0),
    };
    let time = ctx.total_time % 3600.0;
    let video = crate::three3d::texture_video(ctx, &color);
    {
        let three = ctx.shared::<Three>();
        three.depth_mesh_show(rig, if s.relief { rig.relief } else { rig.points });
        // Size scales what's built, each frame.
        three.set_scalar_scale(rig.points, cloud_frame(1.0, s.fov, s.depth, size).scale);
        if st.relief_width > 0.0 {
            three.set_scalar_scale(rig.relief, size / st.relief_width);
        }
        // Colour: the picture on the GPU, else the Color control.
        let tex = map_texture(three, id, "color", &color, video.as_ref());
        // `tex.image` when a `<video>` or a canvas: a camera's video, else the render read back.
        st.color_image = tex.map(|_| video.clone().unwrap_or_else(|| color.clone()));
        let decode = tex.is_some_and(|t| !three.get(t).is_some_and(|t| t.get("colorSpace").is_str("srgb")));
        three.set_depth_mesh_uniform(rig, "uMap", tex.map_or(Value::Null, handle));
        three.set_depth_mesh_uniform(rig, "uHasMap", Value::Bool(tex.is_some()));
        three.set_depth_mesh_uniform(rig, "uDecode", Value::Bool(decode));
        let c = latch_core::three::color::of(&three.depth_mesh_uniform(rig, "uColor"));
        let c = latch_core::three::color::set(c, &Value::Str(hex.clone()));
        three.set_depth_mesh_uniform(rig, "uColor", latch_core::three::color::value(c));
        three.set_depth_mesh_uniform(rig, "uSize", Value::Num(point_size));
        three.set_depth_mesh_uniform(rig, "uScatter", Value::Num(js_min(10.0, js_max(0.0, scatter))));
        three.set_depth_mesh_uniform(rig, "uTime", Value::Num(time));
        three.depth_mesh_relief_look(rig, tex, if tex.is_some() { "#ffffff" } else { &hex });
    }

    // A new depth result is a new data array, so the map is read only when it or a setting changes.
    let raw = ctx.input("depth");
    let source = if raw.truthy() && is_object(raw) { object::get(raw, "data").into_owned() } else { Value::Undefined };
    let key = s.key();
    let mut made = None;
    if source.truthy() && (!strict_eq(&source, &st.built_from) || key != st.key) {
        if let Some(d) = read_depth(raw) {
            st.built_from = source;
            st.key = key;
            if s.relief {
                if st.mesh.is_none() {
                    st.status = "Making the relief…".into();
                }
                made = Some(build_relief(st, &d, &s).map_err(NodeError)?);
            } else {
                build_cloud(ctx, st, rig, &d, &s).map_err(NodeError)?;
            }
        }
    } else if !source.truthy() && !st.built_from.truthy() {
        st.status = "Wire Depth Estimation's Depth Data into Depth".into();
    }

    let count = if s.relief {
        st.mesh.as_ref().map_or(0, |m| m.indices.len() / 3)
    } else {
        st.cloud.as_ref().map_or(0, |c| c.count)
    };
    let out = latch_core::outputs([
        ("object", handle(rig.group)),
        ("count", Value::Num(count as f64)),
        ("status", Value::Str(st.status.clone())),
    ]);

    // The relief's promise settles before the frame is recorded: its solid is in this frame's
    // object, its count and status in the next frame's outputs.
    match made {
        Some(Ok(r)) => {
            let uv = relief_uvs(&r.mesh.positions, r.cols, r.rows, r.px);
            ctx.shared::<Three>().depth_mesh_relief(rig, r.mesh.positions.clone(), uv, &r.mesh.indices);
            st.relief_width = s.print_width;
            let n = r.mesh.indices.len() / 3;
            st.mesh = Some(r.mesh);
            st.status = match r.warn {
                Some(w) => w,
                None => format!("{} triangles, {} mm wide", grouped(n), number_to_string(s.print_width)),
            };
        }
        Some(Err(e)) => st.status = format!("Couldn't make the relief: {e}"),
        None => {}
    }
    Ok(out)
}

/// `buildCloud(st, d, s, core)`: the cloud, each point's texture coordinate, the positions moved
/// back by the middle of the depth range.
fn build_cloud(
    ctx: &mut Ctx<'_>,
    st: &mut State,
    rig: &DepthMeshRig,
    d: &DepthMap,
    s: &Settings,
) -> Result<(), String> {
    let f = cloud_frame(d.width, s.fov, s.depth, 1.0);
    // `dm.cloud(depth, w, h, o)`: checked, then the core (`dm_cloud`, its integers as wasm takes them).
    grid("cloud", d.data.len(), &[d.width, d.height])?;
    let p = CloudParams {
        near: f.near,
        far: f.far,
        focal: f.focal,
        stride: latch_value::number::to_uint32(s.stride) as usize,
        dmin: s.cut,
        dmax: 1.0,
    };
    let (positions, normals) = dm_cloud::build_cloud(&d.data, d.width as usize, d.height as usize, &p);
    let count = positions.len() / 3;
    let uv = cloud_uvs(&positions, count, d.width, d.height, f.focal);
    let mut pos = positions.clone();
    for i in 0..count {
        pos[i * 3 + 2] = (f64::from(pos[i * 3 + 2]) + f.z_mid) as f32;
    }
    ctx.shared::<Three>().depth_mesh_cloud(rig, pos, uv.clone());
    st.cloud = Some(Cloud { positions, normals, count });
    st.cloud_uv = Some(uv);
    st.cloud_size = [d.width, d.height];
    st.status = if count > 0 { format!("{} points", grouped(count)) } else { "No points: lower Cut Background".into() };
    Ok(())
}

/// `buildRelief(st, d, s, core)`: the opaque picture remade for a new size (a size too large to
/// allocate throws from the executor), then the relief, whose failure is its promise's.
fn build_relief(st: &mut State, d: &DepthMap, s: &Settings) -> Result<Result<Relief, String>, String> {
    // `!st.opaque || st.opaque.width !== d.width || …`: NaN differs from itself.
    if st.opaque.is_none_or(|(w, h, _)| w != d.width || h != d.height) {
        st.opaque = Some((d.width, d.height, typed_len(d.width * d.height * 4.0, 1.0)?));
    }
    let image = st.opaque.unwrap_or_default();
    let o = ReliefOpts {
        cells: s.cells,
        width: s.print_width,
        height: s.relief_height,
        base: s.base,
        bgcut: s.cut,
        smooth: s.smooth,
        invert: s.invert,
    };
    Ok(photo_relief(image, d, &o))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_messages_are_the_packages() {
        assert_eq!(
            grid("cloud", 0, &[f64::NAN, 3.0]),
            Err("cloud: grid size NaN x 3 must be positive integers".into())
        );
        assert_eq!(grid("cloud", 5, &[2.0, 3.0]), Err("cloud: 5 values for a 2 x 3 grid, which needs 6".into()));
        assert_eq!(grid("cloud", 6, &[2.0, 3.0]), Ok(()));
    }

    #[test]
    fn counts_are_grouped() {
        assert_eq!(grouped(7), "7");
        assert_eq!(grouped(1234), "1,234");
        assert_eq!(grouped(1_234_567), "1,234,567");
    }
}
