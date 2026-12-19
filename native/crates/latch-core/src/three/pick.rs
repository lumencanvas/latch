//! Pick 3D's raycast (registry/3d/pick-3d/node.ts): three r187's `Raycaster.setFromCamera` and
//! `intersectObjects(scene.children, true)` over the store's objects, and the nearest hit on
//! something pickable.
//!
//! three tests a mesh's real triangles, its geometry's Float32 positions, so a geometry is built
//! here as three's generators build it (Box, Plane, Sphere, Cylinder, Cone, Torus, Lathe, the
//! Octahedron and the Tetrahedron, then what `applyMatrix4` did to it), or read from its buffer (a
//! line's points). Each step is three's arithmetic in three's order: the watertight triangle test,
//! the bounding-sphere early outs, the world matrices, the camera's projection and its inverse.
//!
//! Two things three keeps between calls are measured afresh here. A geometry's `boundingSphere` is
//! the same either way: the geometries native nodes make never change their vertices. An
//! InstancedMesh's is cleared by Instances 3D whenever its copies move (it was left stale in the
//! app, so a pick tested where the copies had been). A geometry's `boundingBox`, which three tests
//! only once something has computed it (Collide 3D does), is left out: it only turns away rays that
//! miss its triangles anyway.

use super::math::{self, M4, V3};
use super::{Item, Three, id_of};
use latch_value::Value;
use latch_value::math::{cos, sin, tan};
use latch_value::number::{js_max, js_min, to_number};
use std::cmp::Ordering;
use std::f64::consts::PI;

const FRONT_SIDE: f64 = 0.0;
const BACK_SIDE: f64 = 1.0;
/// pick-3d's `raycaster.params.Line` and `.Points` thresholds.
const THRESHOLD: f64 = 0.05;
/// The raycaster's `near` and `far`.
const NEAR: f64 = 0.0;
const FAR: f64 = f64::INFINITY;

/// A geometry's vertices as three holds them.
#[derive(Debug, Clone, Default)]
pub struct Built {
    /// Three numbers a vertex, Float32 as three stores them.
    pub position: Vec<f32>,
    pub index: Option<Vec<f64>>,
    /// `drawRange`: start and count.
    pub draw: (f64, f64),
    /// `groups`: start, count and material index.
    pub groups: Vec<(f64, f64, f64)>,
}

impl Built {
    /// `fromBufferAttribute(position, i)`: past the end reads `undefined`, which is NaN.
    fn vertex(&self, i: f64) -> V3 {
        let at = |k: f64| {
            if k >= 0.0 && k.fract() == 0.0 {
                self.position.get(k as usize).map_or(f64::NAN, |x| f64::from(*x))
            } else {
                f64::NAN
            }
        };
        [at(i * 3.0), at(i * 3.0 + 1.0), at(i * 3.0 + 2.0)]
    }

    /// `position.count`.
    fn count(&self) -> f64 {
        self.position.len() as f64 / 3.0
    }

    /// `index.getX(i)`.
    fn index_at(index: &[f64], i: f64) -> f64 {
        if i >= 0.0 && i.fract() == 0.0 { index.get(i as usize).copied().unwrap_or(f64::NAN) } else { f64::NAN }
    }
}

/// Numbers pushed as a generator pushes them, kept as f64 until `finish` stores them.
#[derive(Default)]
struct Gen {
    v: Vec<f64>,
    index: Vec<f64>,
    groups: Vec<(f64, f64, f64)>,
}

impl Gen {
    fn push(&mut self, x: f64, y: f64, z: f64) {
        self.v.extend([x, y, z]);
    }
    fn tri(&mut self, a: f64, b: f64, c: f64) {
        self.index.extend([a, b, c]);
    }
    /// `setIndex(indices)` (when indexed) and `new Float32BufferAttribute(vertices, 3)`.
    fn finish(self, indexed: bool) -> Built {
        Built {
            position: self.v.iter().map(|x| *x as f32).collect(),
            index: indexed.then_some(self.index),
            draw: (0.0, f64::INFINITY),
            groups: self.groups,
        }
    }
}

/// A parameter as the constructor reads it: its default when `undefined`, else as arithmetic
/// takes it.
fn param(p: &Value, key: &str, default: f64) -> f64 {
    match p {
        Value::Object(m) => match m.get(key) {
            None | Some(Value::Undefined) => default,
            Some(v) => to_number(v),
        },
        _ => default,
    }
}

/// `BoxGeometry`'s `buildPlane`, for one face.
struct Face {
    axes: [usize; 3],
    dirs: [f64; 2],
    size: [f64; 3],
    grid: [f64; 2],
    material: f64,
}

fn box_geometry(p: &Value) -> Built {
    let (width, height, depth) = (param(p, "width", 1.0), param(p, "height", 1.0), param(p, "depth", 1.0));
    let ws = param(p, "widthSegments", 1.0).floor();
    let hs = param(p, "heightSegments", 1.0).floor();
    let ds = param(p, "depthSegments", 1.0).floor();
    let mut g = Gen::default();
    let (mut vertices, mut group_start) = (0.0, 0.0);
    let faces = [
        Face { axes: [2, 1, 0], dirs: [-1.0, -1.0], size: [depth, height, width], grid: [ds, hs], material: 0.0 },
        Face { axes: [2, 1, 0], dirs: [1.0, -1.0], size: [depth, height, -width], grid: [ds, hs], material: 1.0 },
        Face { axes: [0, 2, 1], dirs: [1.0, 1.0], size: [width, depth, height], grid: [ws, ds], material: 2.0 },
        Face { axes: [0, 2, 1], dirs: [1.0, -1.0], size: [width, depth, -height], grid: [ws, ds], material: 3.0 },
        Face { axes: [0, 1, 2], dirs: [1.0, -1.0], size: [width, height, depth], grid: [ws, hs], material: 4.0 },
        Face { axes: [0, 1, 2], dirs: [-1.0, -1.0], size: [width, height, -depth], grid: [ws, hs], material: 5.0 },
    ];
    for f in faces {
        let [u, v, w] = f.axes;
        let [width, height, depth] = f.size;
        let [grid_x, grid_y] = f.grid;
        let (segment_width, segment_height) = (width / grid_x, height / grid_y);
        let (width_half, height_half, depth_half) = (width / 2.0, height / 2.0, depth / 2.0);
        let (grid_x1, grid_y1) = (grid_x + 1.0, grid_y + 1.0);
        let (mut counter, mut count) = (0.0, 0.0);
        let mut iy = 0.0;
        while iy < grid_y1 {
            let y = iy * segment_height - height_half;
            let mut ix = 0.0;
            while ix < grid_x1 {
                let x = ix * segment_width - width_half;
                let mut vector = [0.0; 3];
                vector[u] = x * f.dirs[0];
                vector[v] = y * f.dirs[1];
                vector[w] = depth_half;
                g.push(vector[0], vector[1], vector[2]);
                counter += 1.0;
                ix += 1.0;
            }
            iy += 1.0;
        }
        let mut iy = 0.0;
        while iy < grid_y {
            let mut ix = 0.0;
            while ix < grid_x {
                let a = vertices + ix + grid_x1 * iy;
                let b = vertices + ix + grid_x1 * (iy + 1.0);
                let c = vertices + (ix + 1.0) + grid_x1 * (iy + 1.0);
                let d = vertices + (ix + 1.0) + grid_x1 * iy;
                g.tri(a, b, d);
                g.tri(b, c, d);
                count += 6.0;
                ix += 1.0;
            }
            iy += 1.0;
        }
        g.groups.push((group_start, count, f.material));
        group_start += count;
        vertices += counter;
    }
    g.finish(true)
}

fn plane_geometry(p: &Value) -> Built {
    let (width, height) = (param(p, "width", 1.0), param(p, "height", 1.0));
    let (width_half, height_half) = (width / 2.0, height / 2.0);
    let grid_x = param(p, "widthSegments", 1.0).floor();
    let grid_y = param(p, "heightSegments", 1.0).floor();
    let (grid_x1, grid_y1) = (grid_x + 1.0, grid_y + 1.0);
    let (segment_width, segment_height) = (width / grid_x, height / grid_y);
    let mut g = Gen::default();
    let mut iy = 0.0;
    while iy < grid_y1 {
        let y = iy * segment_height - height_half;
        let mut ix = 0.0;
        while ix < grid_x1 {
            g.push(ix * segment_width - width_half, -y, 0.0);
            ix += 1.0;
        }
        iy += 1.0;
    }
    let mut iy = 0.0;
    while iy < grid_y {
        let mut ix = 0.0;
        while ix < grid_x {
            let a = ix + grid_x1 * iy;
            let b = ix + grid_x1 * (iy + 1.0);
            let c = (ix + 1.0) + grid_x1 * (iy + 1.0);
            let d = (ix + 1.0) + grid_x1 * iy;
            g.tri(a, b, d);
            g.tri(b, c, d);
            ix += 1.0;
        }
        iy += 1.0;
    }
    g.finish(true)
}

fn sphere_geometry(p: &Value) -> Built {
    let radius = param(p, "radius", 1.0);
    let ws = js_max(3.0, param(p, "widthSegments", 32.0).floor());
    let hs = js_max(2.0, param(p, "heightSegments", 16.0).floor());
    let (phi_start, phi_length) = (param(p, "phiStart", 0.0), param(p, "phiLength", PI * 2.0));
    let (theta_start, theta_length) = (param(p, "thetaStart", 0.0), param(p, "thetaLength", PI));
    let theta_end = js_min(theta_start + theta_length, PI);
    let mut g = Gen::default();
    let mut grid: Vec<Vec<f64>> = Vec::new();
    let mut index = 0.0;
    let mut iy = 0.0;
    while iy <= hs {
        let mut row = Vec::new();
        let v = iy / hs;
        let theta = theta_start + v * theta_length;
        let y = radius * cos(theta);
        let ring = (radius * radius - y * y).sqrt();
        let mut ix = 0.0;
        while ix <= ws {
            let u = ix / ws;
            let phi = phi_start + u * phi_length;
            g.push(-ring * cos(phi), y, ring * sin(phi));
            row.push(index);
            index += 1.0;
            ix += 1.0;
        }
        grid.push(row);
        iy += 1.0;
    }
    let mut iy = 0.0;
    while iy < hs {
        let mut ix = 0.0;
        while ix < ws {
            let (r, x) = (iy as usize, ix as usize);
            let (a, b, c, d) = (grid[r][x + 1], grid[r][x], grid[r + 1][x], grid[r + 1][x + 1]);
            if iy != 0.0 || theta_start > 0.0 {
                g.tri(a, b, d);
            }
            if iy != hs - 1.0 || theta_end < PI {
                g.tri(b, c, d);
            }
            ix += 1.0;
        }
        iy += 1.0;
    }
    g.finish(true)
}

/// `CylinderGeometry` (a cone is one with no top).
#[allow(clippy::too_many_arguments)]
fn cylinder_geometry(
    radius_top: f64,
    radius_bottom: f64,
    height: f64,
    radial: f64,
    height_segments: f64,
    open_ended: bool,
    theta_start: f64,
    theta_length: f64,
) -> Built {
    let (radial, height_segments) = (radial.floor(), height_segments.floor());
    let half = height / 2.0;
    let mut g = Gen::default();
    let mut index = 0.0;
    let mut rows: Vec<Vec<f64>> = Vec::new();
    let mut group_start = 0.0;
    // The torso.
    let mut count = 0.0;
    let mut y = 0.0;
    while y <= height_segments {
        let mut row = Vec::new();
        let v = y / height_segments;
        let radius = v * (radius_bottom - radius_top) + radius_top;
        let mut x = 0.0;
        while x <= radial {
            let u = x / radial;
            let theta = u * theta_length + theta_start;
            let (s, c) = (sin(theta), cos(theta));
            g.push(radius * s, -v * height + half, radius * c);
            row.push(index);
            index += 1.0;
            x += 1.0;
        }
        rows.push(row);
        y += 1.0;
    }
    let mut x = 0.0;
    while x < radial {
        let mut y = 0.0;
        while y < height_segments {
            let (r, c) = (y as usize, x as usize);
            let (a, b, cc, d) = (rows[r][c], rows[r + 1][c], rows[r + 1][c + 1], rows[r][c + 1]);
            if radius_top > 0.0 || y != 0.0 {
                g.tri(a, b, d);
                count += 3.0;
            }
            if radius_bottom > 0.0 || y != height_segments - 1.0 {
                g.tri(b, cc, d);
                count += 3.0;
            }
            y += 1.0;
        }
        x += 1.0;
    }
    g.groups.push((group_start, count, 0.0));
    group_start += count;
    // The caps.
    let mut cap = |g: &mut Gen, top: bool| {
        let center_start = index;
        let radius = if top { radius_top } else { radius_bottom };
        let sign = if top { 1.0 } else { -1.0 };
        let mut x = 1.0;
        while x <= radial {
            g.push(0.0, half * sign, 0.0);
            index += 1.0;
            x += 1.0;
        }
        let center_end = index;
        let mut x = 0.0;
        while x <= radial {
            let u = x / radial;
            let theta = u * theta_length + theta_start;
            let (c, s) = (cos(theta), sin(theta));
            g.push(radius * s, half * sign, radius * c);
            index += 1.0;
            x += 1.0;
        }
        let mut count = 0.0;
        let mut x = 0.0;
        while x < radial {
            let (c, i) = (center_start + x, center_end + x);
            if top {
                g.tri(i, i + 1.0, c);
            } else {
                g.tri(i + 1.0, i, c);
            }
            count += 3.0;
            x += 1.0;
        }
        g.groups.push((group_start, count, if top { 1.0 } else { 2.0 }));
        group_start += count;
    };
    if !open_ended {
        if radius_top > 0.0 {
            cap(&mut g, true);
        }
        if radius_bottom > 0.0 {
            cap(&mut g, false);
        }
    }
    g.finish(true)
}

/// `openEnded === false`, its default when not given.
fn closed(p: &Value) -> bool {
    match p {
        Value::Object(m) => matches!(m.get("openEnded"), None | Some(Value::Undefined) | Some(Value::Bool(false))),
        _ => true,
    }
}

fn torus_geometry(p: &Value) -> Built {
    let (radius, tube) = (param(p, "radius", 1.0), param(p, "tube", 0.4));
    let radial = param(p, "radialSegments", 12.0).floor();
    let tubular = param(p, "tubularSegments", 48.0).floor();
    let arc = param(p, "arc", PI * 2.0);
    let (theta_start, theta_length) = (param(p, "thetaStart", 0.0), param(p, "thetaLength", PI * 2.0));
    let mut g = Gen::default();
    let mut j = 0.0;
    while j <= radial {
        let v = theta_start + (j / radial) * theta_length;
        let mut i = 0.0;
        while i <= tubular {
            let u = i / tubular * arc;
            g.push((radius + tube * cos(v)) * cos(u), (radius + tube * cos(v)) * sin(u), tube * sin(v));
            i += 1.0;
        }
        j += 1.0;
    }
    let mut j = 1.0;
    while j <= radial {
        let mut i = 1.0;
        while i <= tubular {
            let a = (tubular + 1.0) * j + i - 1.0;
            let b = (tubular + 1.0) * (j - 1.0) + i - 1.0;
            let c = (tubular + 1.0) * (j - 1.0) + i;
            let d = (tubular + 1.0) * j + i;
            g.tri(a, b, d);
            g.tri(b, c, d);
            i += 1.0;
        }
        j += 1.0;
    }
    g.finish(true)
}

fn lathe_geometry(p: &Value) -> Option<Built> {
    let points: Vec<[f64; 2]> = match p {
        Value::Object(m) => match m.get("points") {
            Some(Value::Array(xs)) => xs
                .iter()
                .map(|x| match x {
                    Value::Array(v) => Some([to_number(v.first()?), to_number(v.get(1)?)]),
                    _ => None,
                })
                .collect::<Option<_>>()?,
            _ => return None,
        },
        _ => return None,
    };
    // three reads past the ends of a profile under two points (a TypeError): Lathe 3D never makes one.
    if points.len() < 2 {
        return None;
    }
    let segments = param(p, "segments", 12.0).floor();
    let phi_start = param(p, "phiStart", 0.0);
    let phi_length = js_max(0.0, js_min(PI * 2.0, param(p, "phiLength", PI * 2.0)));
    let inverse = 1.0 / segments;
    let n = points.len() as f64;
    let mut g = Gen::default();
    let mut i = 0.0;
    while i <= segments {
        let phi = phi_start + i * inverse * phi_length;
        let (s, c) = (sin(phi), cos(phi));
        for [x, y] in &points {
            g.push(x * s, *y, x * c);
        }
        i += 1.0;
    }
    let mut i = 0.0;
    while i < segments {
        let mut j = 0.0;
        while j < n - 1.0 {
            let base = j + i * n;
            let (a, b, c, d) = (base, base + n, base + n + 1.0, base + 1.0);
            g.tri(a, b, d);
            g.tri(c, d, b);
            j += 1.0;
        }
        i += 1.0;
    }
    Some(g.finish(true))
}

/// `PolyhedronGeometry(vertices, indices, radius, detail)`: unindexed, each face cut `detail` times,
/// then pushed out to the radius. Only a whole `detail` makes sense to three.
fn polyhedron(vertices: &[f64], indices: &[usize], radius: f64, detail: f64) -> Option<Built> {
    if !(detail >= 0.0 && detail.fract() == 0.0 && detail < 64.0) {
        return None;
    }
    let cols = detail as usize + 1;
    let at = |i: usize| [vertices[i * 3], vertices[i * 3 + 1], vertices[i * 3 + 2]];
    let lerp = |a: V3, b: V3, t: f64| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    let mut g = Gen::default();
    for f in indices.chunks(3) {
        let (a, b, c) = (at(f[0]), at(f[1]), at(f[2]));
        let mut v: Vec<Vec<V3>> = Vec::new();
        for i in 0..=cols {
            let t = i as f64 / cols as f64;
            let (aj, bj) = (lerp(a, c, t), lerp(b, c, t));
            let rows = cols - i;
            v.push(
                (0..=rows)
                    .map(|j| if j == 0 && i == cols { aj } else { lerp(aj, bj, j as f64 / rows as f64) })
                    .collect(),
            );
        }
        for i in 0..cols {
            for j in 0..(2 * (cols - i) - 1) {
                let k = j / 2;
                let tri = if j % 2 == 0 {
                    [v[i][k + 1], v[i + 1][k], v[i][k]]
                } else {
                    [v[i][k + 1], v[i + 1][k + 1], v[i + 1][k]]
                };
                for p in tri {
                    g.push(p[0], p[1], p[2]);
                }
            }
        }
    }
    for p in g.v.chunks_mut(3) {
        let n = math::normalize([p[0], p[1], p[2]]);
        p.copy_from_slice(&[n[0] * radius, n[1] * radius, n[2] * radius]);
    }
    Some(g.finish(false))
}

/// Numbers in a described array (written out, not hashed) or a Float32Array.
fn numbers(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::F32(xs) => Some(xs.iter().map(|x| f64::from(*x)).collect()),
        Value::Array(xs) => xs.iter().map(|x| x.as_num()).collect(),
        _ => None,
    }
}

/// A geometry with no parameters: its position attribute (the buffer a native node keeps, or the
/// numbers its description wrote out), index, draw range and groups.
fn buffer_geometry(item: &Item) -> Option<Built> {
    let kept = match item.get("buffers") {
        Value::Object(m) => m.get("position").and_then(numbers),
        _ => None,
    };
    let position = match kept {
        Some(p) => p,
        None => {
            let Value::Object(attrs) = item.get("attributes") else { return None };
            // No vertices (`new THREE.BufferGeometry()`): its bounding sphere is empty, so no ray
            // meets it.
            if attrs.get("position").is_none() {
                return Some(Built {
                    position: Vec::new(),
                    index: None,
                    draw: (0.0, f64::INFINITY),
                    groups: Vec::new(),
                });
            }
            let Some(Value::Object(pos)) = attrs.get("position") else { return None };
            if pos.get("itemSize").and_then(Value::as_num) != Some(3.0) {
                return None;
            }
            numbers(pos.get("array")?)?
        }
    };
    // A loaded model's index is kept whole (its description hashes a long one).
    let kept_index = match item.get("buffers") {
        Value::Object(m) => m.get("index").and_then(numbers),
        _ => None,
    };
    let index = match (kept_index, item.get("index")) {
        (Some(i), _) => Some(i),
        (None, Value::Undefined | Value::Null) => None,
        (None, v) => Some(numbers(v)?),
    };
    let draw = match item.get("drawRange") {
        Value::Array(d) if d.len() == 2 => (to_number(&d[0]), to_number(&d[1])),
        _ => (0.0, f64::INFINITY),
    };
    let groups = match item.get("groups") {
        Value::Array(gs) => {
            gs.iter().filter_map(|g| numbers(g).filter(|g| g.len() == 3).map(|g| (g[0], g[1], g[2]))).collect()
        }
        _ => Vec::new(),
    };
    Some(Built { position: position.iter().map(|x| *x as f32).collect(), index, draw, groups })
}

/// A geometry's vertices as three built them.
///
/// # Errors
/// A geometry this can't build (a tube, text, a loaded model's), named.
pub fn build(item: &Item) -> Result<Built, String> {
    let p = item.get("parameters");
    let built = match item.kind.as_str() {
        "BoxGeometry" => Some(box_geometry(p)),
        "PlaneGeometry" => Some(plane_geometry(p)),
        "SphereGeometry" => Some(sphere_geometry(p)),
        "CylinderGeometry" => Some(cylinder_geometry(
            param(p, "radiusTop", 1.0),
            param(p, "radiusBottom", 1.0),
            param(p, "height", 1.0),
            param(p, "radialSegments", 32.0),
            param(p, "heightSegments", 1.0),
            !closed(p),
            param(p, "thetaStart", 0.0),
            param(p, "thetaLength", PI * 2.0),
        )),
        "ConeGeometry" => Some(cylinder_geometry(
            0.0,
            param(p, "radius", 1.0),
            param(p, "height", 1.0),
            param(p, "radialSegments", 32.0),
            param(p, "heightSegments", 1.0),
            !closed(p),
            param(p, "thetaStart", 0.0),
            param(p, "thetaLength", PI * 2.0),
        )),
        "TorusGeometry" => Some(torus_geometry(p)),
        "LatheGeometry" => lathe_geometry(p),
        "OctahedronGeometry" => polyhedron(
            &[1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0],
            &[0, 2, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 3, 1, 3, 4, 1, 4, 2],
            param(p, "radius", 1.0),
            param(p, "detail", 0.0),
        ),
        "TetrahedronGeometry" => polyhedron(
            &[1.0, 1.0, 1.0, -1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, -1.0],
            &[2, 1, 0, 0, 3, 2, 1, 3, 0, 2, 3, 1],
            param(p, "radius", 1.0),
            param(p, "detail", 0.0),
        ),
        "BufferGeometry" | "TextGeometry" => buffer_geometry(item),
        "TubeGeometry" => super::tube::of_item(item).map(|t| Built {
            position: t.position,
            index: Some(t.index.iter().map(|i| f64::from(*i)).collect()),
            draw: (0.0, f64::INFINITY),
            groups: Vec::new(),
        }),
        _ => None,
    };
    let Some(mut built) = built else { return Err(format!("Pick 3D can't test a {} natively yet", item.kind)) };
    // `applyMatrix4` (rotateX and the rest): each vertex moved and stored back as a Float32.
    if let Some(m) = numbers(item.get("applied")).filter(|m| m.len() == 16) {
        let m: M4 = m.try_into().unwrap_or(math::IDENTITY);
        for v in built.position.chunks_mut(3) {
            let p = apply_m4([f64::from(v[0]), f64::from(v[1]), f64::from(v[2])], &m);
            v.copy_from_slice(&[p[0] as f32, p[1] as f32, p[2] as f32]);
        }
    }
    Ok(built)
}

// ---- three's math ----

fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn scale(a: V3, s: f64) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
/// `a.distanceToSquared(b)`.
fn dist_sq(a: V3, b: V3) -> f64 {
    let (dx, dy, dz) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    dx * dx + dy * dy + dz * dz
}

/// `Vector3.applyMatrix4`: with the divide by w.
pub fn apply_m4(v: V3, e: &M4) -> V3 {
    let [x, y, z] = v;
    let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    [
        (e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
        (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
        (e[2] * x + e[6] * y + e[10] * z + e[14]) * w,
    ]
}

/// `Vector3.transformDirection`: the matrix's rotation and scale, then normalized.
pub fn transform_direction(v: V3, e: &M4) -> V3 {
    let [x, y, z] = v;
    math::normalize([e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z])
}

/// `Matrix4.invert()`: all zeros when it has none.
pub fn invert(te: &M4) -> M4 {
    let (n11, n21, n31, n41) = (te[0], te[1], te[2], te[3]);
    let (n12, n22, n32, n42) = (te[4], te[5], te[6], te[7]);
    let (n13, n23, n33, n43) = (te[8], te[9], te[10], te[11]);
    let (n14, n24, n34, n44) = (te[12], te[13], te[14], te[15]);
    let t1 = n11 * n22 - n21 * n12;
    let t2 = n11 * n32 - n31 * n12;
    let t3 = n11 * n42 - n41 * n12;
    let t4 = n21 * n32 - n31 * n22;
    let t5 = n21 * n42 - n41 * n22;
    let t6 = n31 * n42 - n41 * n32;
    let t7 = n13 * n24 - n23 * n14;
    let t8 = n13 * n34 - n33 * n14;
    let t9 = n13 * n44 - n43 * n14;
    let t10 = n23 * n34 - n33 * n24;
    let t11 = n23 * n44 - n43 * n24;
    let t12 = n33 * n44 - n43 * n34;
    let det = t1 * t12 - t2 * t11 + t3 * t10 + t4 * t9 - t5 * t8 + t6 * t7;
    if det == 0.0 {
        return [0.0; 16];
    }
    let i = 1.0 / det;
    [
        (n22 * t12 - n32 * t11 + n42 * t10) * i,
        (n31 * t11 - n21 * t12 - n41 * t10) * i,
        (n24 * t6 - n34 * t5 + n44 * t4) * i,
        (n33 * t5 - n23 * t6 - n43 * t4) * i,
        (n32 * t9 - n12 * t12 - n42 * t8) * i,
        (n11 * t12 - n31 * t9 + n41 * t8) * i,
        (n34 * t3 - n14 * t6 - n44 * t2) * i,
        (n13 * t6 - n33 * t3 + n43 * t2) * i,
        (n12 * t11 - n22 * t9 + n42 * t7) * i,
        (n21 * t9 - n11 * t11 - n41 * t7) * i,
        (n14 * t5 - n24 * t3 + n44 * t1) * i,
        (n23 * t3 - n13 * t5 - n43 * t1) * i,
        (n22 * t8 - n12 * t10 - n32 * t7) * i,
        (n11 * t10 - n21 * t8 + n31 * t7) * i,
        (n24 * t2 - n14 * t4 - n34 * t1) * i,
        (n13 * t4 - n23 * t2 + n33 * t1) * i,
    ]
}

/// `Matrix4.getMaxScaleOnAxis()`.
fn max_scale(te: &M4) -> f64 {
    let x = te[0] * te[0] + te[1] * te[1] + te[2] * te[2];
    let y = te[4] * te[4] + te[5] * te[5] + te[6] * te[6];
    let z = te[8] * te[8] + te[9] * te[9] + te[10] * te[10];
    js_max(js_max(x, y), z).sqrt()
}

#[derive(Debug, Clone, Copy)]
struct Ray {
    o: V3,
    d: V3,
}

impl Ray {
    /// `ray.at(t)`.
    fn at(&self, t: f64) -> V3 {
        add(self.o, scale(self.d, t))
    }

    /// `ray.applyMatrix4(m)`.
    fn apply(&self, m: &M4) -> Ray {
        Ray { o: apply_m4(self.o, m), d: transform_direction(self.d, m) }
    }

    fn distance_sq_to_point(&self, p: V3) -> f64 {
        let along = dot(sub(p, self.o), self.d);
        if along < 0.0 {
            return dist_sq(self.o, p);
        }
        dist_sq(self.at(along), p)
    }

    fn closest_point_to_point(&self, p: V3) -> V3 {
        let along = dot(sub(p, self.o), self.d);
        if along < 0.0 { self.o } else { self.at(along) }
    }

    fn intersect_sphere(&self, s: Sphere) -> Option<V3> {
        if s.r < 0.0 {
            return None;
        }
        let v = sub(s.c, self.o);
        let tca = dot(v, self.d);
        let d2 = dot(v, v) - tca * tca;
        let radius2 = s.r * s.r;
        if d2 > radius2 {
            return None;
        }
        let thc = (radius2 - d2).sqrt();
        let (t0, t1) = (tca - thc, tca + thc);
        if t1 < 0.0 {
            return None;
        }
        Some(self.at(if t0 < 0.0 { t1 } else { t0 }))
    }

    fn intersects_sphere(&self, s: Sphere) -> bool {
        s.r >= 0.0 && self.distance_sq_to_point(s.c) <= s.r * s.r
    }

    /// `distanceSqToSegment(v0, v1, pointOnRay, pointOnSegment)`.
    fn distance_sq_to_segment(&self, v0: V3, v1: V3) -> (f64, V3, V3) {
        let seg_center = scale(add(v0, v1), 0.5);
        let seg_dir = math::normalize(sub(v1, v0));
        let diff = sub(self.o, seg_center);
        let seg_extent = dist_sq(v0, v1).sqrt() * 0.5;
        let a01 = -dot(self.d, seg_dir);
        let b0 = dot(diff, self.d);
        let b1 = -dot(diff, seg_dir);
        let c = math::length_sq(diff);
        let det = (1.0 - a01 * a01).abs();
        let (s0, s1, sqr_dist);
        if det > 0.0 {
            let (mut t0, mut t1) = (a01 * b1 - b0, a01 * b0 - b1);
            let ext_det = seg_extent * det;
            if t0 >= 0.0 {
                if t1 >= -ext_det {
                    if t1 <= ext_det {
                        let inv_det = 1.0 / det;
                        t0 *= inv_det;
                        t1 *= inv_det;
                        sqr_dist = t0 * (t0 + a01 * t1 + 2.0 * b0) + t1 * (a01 * t0 + t1 + 2.0 * b1) + c;
                    } else {
                        t1 = seg_extent;
                        t0 = js_max(0.0, -(a01 * t1 + b0));
                        sqr_dist = -t0 * t0 + t1 * (t1 + 2.0 * b1) + c;
                    }
                } else {
                    t1 = -seg_extent;
                    t0 = js_max(0.0, -(a01 * t1 + b0));
                    sqr_dist = -t0 * t0 + t1 * (t1 + 2.0 * b1) + c;
                }
            } else if t1 <= -ext_det {
                t0 = js_max(0.0, -(-a01 * seg_extent + b0));
                t1 = if t0 > 0.0 { -seg_extent } else { js_min(js_max(-seg_extent, -b1), seg_extent) };
                sqr_dist = -t0 * t0 + t1 * (t1 + 2.0 * b1) + c;
            } else if t1 <= ext_det {
                t0 = 0.0;
                t1 = js_min(js_max(-seg_extent, -b1), seg_extent);
                sqr_dist = t1 * (t1 + 2.0 * b1) + c;
            } else {
                t0 = js_max(0.0, -(a01 * seg_extent + b0));
                t1 = if t0 > 0.0 { seg_extent } else { js_min(js_max(-seg_extent, -b1), seg_extent) };
                sqr_dist = -t0 * t0 + t1 * (t1 + 2.0 * b1) + c;
            }
            (s0, s1) = (t0, t1);
        } else {
            s1 = if a01 > 0.0 { -seg_extent } else { seg_extent };
            s0 = js_max(0.0, -(a01 * s1 + b0));
            sqr_dist = -s0 * s0 + s1 * (s1 + 2.0 * b1) + c;
        }
        (sqr_dist, self.at(s0), add(seg_center, scale(seg_dir, s1)))
    }

    /// `intersectTriangle(a, b, c, backfaceCulling)`: the watertight test.
    fn intersect_triangle(&self, a: V3, b: V3, c: V3, cull: bool) -> Option<V3> {
        let [dx, dy, dz] = self.d;
        let o = self.o;
        let (aox, aoy, aoz) = (a[0] - o[0], a[1] - o[1], a[2] - o[2]);
        let (box_, boy, boz) = (b[0] - o[0], b[1] - o[1], b[2] - o[2]);
        let (cox, coy, coz) = (c[0] - o[0], c[1] - o[1], c[2] - o[2]);
        let (adx, ady, adz) = (dx.abs(), dy.abs(), dz.abs());
        // (dkx, dky, dkz), then a, b and c's (kx, ky, kz).
        let (dk, ak, bk, ck);
        if adx >= ady && adx >= adz {
            if dx >= 0.0 {
                dk = [dy, dz, dx];
                (ak, bk, ck) = ([aoy, aoz, aox], [boy, boz, box_], [coy, coz, cox]);
            } else {
                dk = [dz, dy, dx];
                (ak, bk, ck) = ([aoz, aoy, aox], [boz, boy, box_], [coz, coy, cox]);
            }
        } else if ady >= adz {
            if dy >= 0.0 {
                dk = [dz, dx, dy];
                (ak, bk, ck) = ([aoz, aox, aoy], [boz, box_, boy], [coz, cox, coy]);
            } else {
                dk = [dx, dz, dy];
                (ak, bk, ck) = ([aox, aoz, aoy], [box_, boz, boy], [cox, coz, coy]);
            }
        } else if dz >= 0.0 {
            dk = [dx, dy, dz];
            (ak, bk, ck) = ([aox, aoy, aoz], [box_, boy, boz], [cox, coy, coz]);
        } else {
            dk = [dy, dx, dz];
            (ak, bk, ck) = ([aoy, aox, aoz], [boy, box_, boz], [coy, cox, coz]);
        }
        if dk[2] == 0.0 {
            return None;
        }
        let (sx, sy, sz) = (dk[0] / dk[2], dk[1] / dk[2], 1.0 / dk[2]);
        let (ax, ay) = (ak[0] - sx * ak[2], ak[1] - sy * ak[2]);
        let (bx, by) = (bk[0] - sx * bk[2], bk[1] - sy * bk[2]);
        let (cx, cy) = (ck[0] - sx * ck[2], ck[1] - sy * ck[2]);
        let u = cx * by - cy * bx;
        let v = ax * cy - ay * cx;
        let w = bx * ay - by * ax;
        if cull {
            if u < 0.0 || v < 0.0 || w < 0.0 {
                return None;
            }
        } else if (u < 0.0 || v < 0.0 || w < 0.0) && (u > 0.0 || v > 0.0 || w > 0.0) {
            return None;
        }
        let det = u + v + w;
        if det == 0.0 {
            return None;
        }
        let t_scaled = sz * (u * ak[2] + v * bk[2] + w * ck[2]);
        if if det > 0.0 { t_scaled < 0.0 } else { t_scaled > 0.0 } {
            return None;
        }
        Some(self.at(t_scaled / det))
    }
}

#[derive(Debug, Clone, Copy)]
struct Sphere {
    c: V3,
    r: f64,
}

impl Sphere {
    const EMPTY: Sphere = Sphere { c: [0.0; 3], r: -1.0 };

    /// `sphere.applyMatrix4(m)`.
    fn apply(self, m: &M4) -> Sphere {
        Sphere { c: apply_m4(self.c, m), r: self.r * max_scale(m) }
    }

    fn contains(&self, p: V3) -> bool {
        dist_sq(p, self.c) <= self.r * self.r
    }

    fn expand_by_point(&mut self, p: V3) {
        if self.r < 0.0 {
            *self = Sphere { c: p, r: 0.0 };
            return;
        }
        let v = sub(p, self.c);
        let length_sq = math::length_sq(v);
        if length_sq > self.r * self.r {
            let length = length_sq.sqrt();
            let delta = (length - self.r) * 0.5;
            self.c = add(self.c, scale(v, delta / length));
            self.r += delta;
        }
    }

    fn union(&mut self, s: Sphere) {
        if s.r < 0.0 {
            return;
        }
        if self.r < 0.0 {
            *self = s;
            return;
        }
        if self.c == s.c {
            self.r = js_max(self.r, s.r);
        } else {
            let to = scale(math::normalize(sub(s.c, self.c)), s.r);
            self.expand_by_point(add(s.c, to));
            self.expand_by_point(sub(s.c, to));
        }
    }

    /// `geometry.computeBoundingSphere()`: the middle of its box, out to its farthest vertex.
    fn of(g: &Built) -> Sphere {
        let (mut min, mut max) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
        let mut i = 0.0;
        while i < g.count() {
            let v = g.vertex(i);
            for k in 0..3 {
                min[k] = js_min(min[k], v[k]);
                max[k] = js_max(max[k], v[k]);
            }
            i += 1.0;
        }
        let empty = max[0] < min[0] || max[1] < min[1] || max[2] < min[2];
        let c = if empty { [0.0; 3] } else { scale(add(min, max), 0.5) };
        let mut r2: f64 = 0.0;
        let mut i = 0.0;
        while i < g.count() {
            r2 = js_max(r2, dist_sq(c, g.vertex(i)));
            i += 1.0;
        }
        Sphere { c, r: r2.sqrt() }
    }
}

/// `distance < raycaster.near || distance > raycaster.far`: false for NaN, which three keeps (a
/// range's `contains` would drop it).
#[allow(clippy::manual_range_contains)]
fn outside(distance: f64) -> bool {
    distance < NEAR || distance > FAR
}

/// A ray's hit: how far, where, which way the face faced (in its geometry's space; none for a line
/// or a point) and on what.
#[derive(Debug, Clone, Copy)]
pub struct Hit {
    pub distance: f64,
    pub point: V3,
    pub face_normal: Option<V3>,
    pub object: u32,
}

/// What a mesh is drawn with, for which faces it shows (`side`).
enum Materials {
    One(Option<f64>),
    Many(Vec<Option<f64>>),
}

fn side_of(three: &Three, v: &Value) -> Option<f64> {
    id_of(v).and_then(|m| three.get(m)).and_then(|m| m.get("side").as_num())
}

/// `Triangle.getNormal(a, b, c)`.
fn triangle_normal(a: V3, b: V3, c: V3) -> V3 {
    let n = math::cross(sub(c, b), sub(a, b));
    let length_sq = math::length_sq(n);
    if length_sq > 0.0 { scale(n, 1.0 / length_sq.sqrt()) } else { [0.0; 3] }
}

/// `Mesh.raycast` with this world matrix (an instance's, for an InstancedMesh).
fn raycast_mesh(object: u32, mw: &M4, g: &Built, sphere: Sphere, materials: &Materials, ray: &Ray, out: &mut Vec<Hit>) {
    let s = sphere.apply(mw);
    let near = Ray { o: ray.at(NEAR), d: ray.d };
    if !s.contains(near.o) {
        let Some(at) = near.intersect_sphere(s) else { return };
        // `(far - near) ** 2`.
        if dist_sq(near.o, at) > (FAR - NEAR) * (FAR - NEAR) {
            return;
        }
    }
    let local = ray.apply(&invert(mw));
    let mut check = |side: Option<f64>, a: f64, b: f64, c: f64| {
        let (va, vb, vc) = (g.vertex(a), g.vertex(b), g.vertex(c));
        let hit = if side == Some(BACK_SIDE) {
            local.intersect_triangle(vc, vb, va, true)
        } else {
            local.intersect_triangle(va, vb, vc, side == Some(FRONT_SIDE))
        };
        let Some(p) = hit else { return };
        let point = apply_m4(p, mw);
        let distance = dist_sq(ray.o, point).sqrt();
        if outside(distance) {
            return;
        }
        out.push(Hit { distance, point, face_normal: Some(triangle_normal(va, vb, vc)), object });
    };
    let (ds, dc) = g.draw;
    let count = match &g.index {
        Some(index) => index.len() as f64,
        None => g.count(),
    };
    let vertex = |i: f64| match &g.index {
        Some(index) => Built::index_at(index, i),
        None => i,
    };
    let mut run = |side: Option<f64>, start: f64, end: f64| {
        let mut i = start;
        while i < end {
            check(side, vertex(i), vertex(i + 1.0), vertex(i + 2.0));
            i += 3.0;
        }
    };
    match materials {
        Materials::Many(sides) => {
            for &(start, n, material) in &g.groups {
                let side = if material >= 0.0 { sides.get(material as usize).copied().flatten() } else { None };
                run(side, js_max(start, ds), js_min(count, js_min(start + n, ds + dc)));
            }
        }
        Materials::One(side) => run(*side, js_max(0.0, ds), js_min(count, ds + dc)),
    }
}

/// `Line.raycast` (and LineLoop's, LineSegments'), or `Points.raycast`.
fn raycast_points_or_line(object: u32, item: &Item, mw: &M4, g: &Built, ray: &Ray, out: &mut Vec<Hit>) {
    let mut s = Sphere::of(g).apply(mw);
    s.r += THRESHOLD;
    if !ray.intersects_sphere(s) {
        return;
    }
    let local = ray.apply(&invert(mw));
    let sc = item.vec_num("scale");
    let local_threshold = THRESHOLD / ((sc[0] + sc[1] + sc[2]) / 3.0);
    let threshold_sq = local_threshold * local_threshold;
    let (ds, dc) = g.draw;
    let (count, vertex): (f64, Box<dyn Fn(f64) -> f64>) = match &g.index {
        Some(index) => (index.len() as f64, Box::new(|i| Built::index_at(index, i))),
        None => (g.count(), Box::new(|i| i)),
    };
    let start = js_max(0.0, ds);
    let end = js_min(count, ds + dc);
    if item.kind == "Points" {
        let mut i = start;
        while i < end {
            let p = g.vertex(vertex(i));
            if local.distance_sq_to_point(p) < threshold_sq {
                let point = apply_m4(local.closest_point_to_point(p), mw);
                let distance = dist_sq(ray.o, point).sqrt();
                if !outside(distance) {
                    out.push(Hit { distance, point, face_normal: None, object });
                }
            }
            i += 1.0;
        }
        return;
    }
    let mut check = |a: f64, b: f64| {
        let (dist_sq_seg, on_ray, on_segment) = local.distance_sq_to_segment(g.vertex(a), g.vertex(b));
        if dist_sq_seg > threshold_sq {
            return;
        }
        let distance = dist_sq(ray.o, apply_m4(on_ray, mw)).sqrt();
        if outside(distance) {
            return;
        }
        out.push(Hit { distance, point: apply_m4(on_segment, mw), face_normal: None, object });
    };
    let step = if item.kind == "LineSegments" { 2.0 } else { 1.0 };
    let mut i = start;
    while i < end - 1.0 {
        check(vertex(i), vertex(i + 1.0));
        i += step;
    }
    if item.kind == "LineLoop" {
        check(vertex(end - 1.0), vertex(start));
    }
}

/// `!p.visible || p.userData?.noPick || p.type.endsWith('Helper')`, negated: what pick-3d's
/// `pickable` asks of an object and each that holds it.
fn pickable(item: &Item) -> bool {
    let no_pick = match item.get("userData") {
        Value::Object(m) => m.get("noPick").is_some_and(Value::truthy),
        _ => false,
    };
    item.get("visible").truthy() && !no_pick && !item.type_name().ends_with("Helper")
}

/// `PerspectiveCamera.updateProjectionMatrix()`'s matrix (no view offset: LATCH sets none).
fn perspective(c: &Item) -> M4 {
    let n = |k: &str| to_number(c.get(k));
    let (near, far, aspect) = (n("near"), n("far"), n("aspect"));
    let top = near * tan(PI / 180.0 * 0.5 * n("fov")) / n("zoom");
    let height = 2.0 * top;
    let width = aspect * height;
    let mut left = -0.5 * width;
    let skew = n("filmOffset");
    if skew != 0.0 {
        left += near * skew / (n("filmGauge") * js_min(aspect, 1.0));
    }
    let (right, bottom) = (left + width, top - height);
    let x = 2.0 * near / (right - left);
    let y = 2.0 * near / (top - bottom);
    let a = (right + left) / (right - left);
    let b = (top + bottom) / (top - bottom);
    let cc = -(far + near) / (far - near);
    let d = (-2.0 * far * near) / (far - near);
    [x, 0.0, 0.0, 0.0, 0.0, y, 0.0, 0.0, a, b, cc, -1.0, 0.0, 0.0, d, 0.0]
}

/// `OrthographicCamera.updateProjectionMatrix()`'s matrix.
fn orthographic(c: &Item) -> M4 {
    let n = |k: &str| to_number(c.get(k));
    let (l, r, t, b, zoom) = (n("left"), n("right"), n("top"), n("bottom"), n("zoom"));
    let dx = (r - l) / (2.0 * zoom);
    let dy = (t - b) / (2.0 * zoom);
    let cx = (r + l) / 2.0;
    let cy = (t + b) / 2.0;
    let (left, right, top, bottom) = (cx - dx, cx + dx, cy + dy, cy - dy);
    let (near, far) = (n("near"), n("far"));
    let x = 2.0 / (right - left);
    let y = 2.0 / (top - bottom);
    let a = -(right + left) / (right - left);
    let bb = -(top + bottom) / (top - bottom);
    let cc = -2.0 / (far - near);
    let d = -(far + near) / (far - near);
    [x, 0.0, 0.0, 0.0, 0.0, y, 0.0, 0.0, 0.0, 0.0, cc, 0.0, a, bb, d, 1.0]
}

impl Three {
    /// `raycaster.setFromCamera(coords, camera)`: none for a camera three can't cast from.
    fn camera_ray(&self, camera: u32, cx: f64, cy: f64) -> Option<Ray> {
        let item = self.get(camera)?;
        let mw = self.world_matrix(camera);
        match item.kind.as_str() {
            "PerspectiveCamera" => {
                let inverse = invert(&perspective(item));
                let o = [mw[12], mw[13], mw[14]];
                let p = apply_m4(apply_m4([cx, cy, 0.5], &inverse), &mw);
                Some(Ray { o, d: math::normalize(sub(p, o)) })
            }
            "OrthographicCamera" => {
                let projection = orthographic(item);
                let o = apply_m4(apply_m4([cx, cy, projection[14]], &invert(&projection)), &mw);
                Some(Ray { o, d: transform_direction([0.0, 0.0, -1.0], &mw) })
            }
            _ => None,
        }
    }

    /// An object's intersections with the ray, pushed as three pushes them.
    fn raycast(&self, id: u32, ray: &Ray, out: &mut Vec<Hit>) -> Result<(), String> {
        let Some(item) = self.get(id) else { return Ok(()) };
        let kind = item.kind.as_str();
        if !matches!(kind, "Mesh" | "InstancedMesh" | "Line" | "LineLoop" | "LineSegments" | "Points") {
            return Ok(());
        }
        let Some(geometry) = id_of(item.get("geometry")).and_then(|g| self.get(g)) else { return Ok(()) };
        let g = build(geometry)?;
        let mw = self.world_matrix(id);
        if !matches!(kind, "Mesh" | "InstancedMesh") {
            raycast_points_or_line(id, item, &mw, &g, ray, out);
            return Ok(());
        }
        let materials = match item.get("material") {
            Value::Undefined => return Ok(()),
            Value::Array(ms) => Materials::Many(ms.iter().map(|m| side_of(self, m)).collect()),
            m => Materials::One(side_of(self, m)),
        };
        let sphere = Sphere::of(&g);
        // An InstancedMesh's `type` is `Mesh`, so a described one loads as a Mesh with its matrices.
        if kind == "Mesh" && matches!(item.get("instanceMatrix"), Value::Undefined) {
            raycast_mesh(id, &mw, &g, sphere, &materials, ray, out);
            return Ok(());
        }
        // `InstancedMesh.raycast`: its copies' sphere first, then each copy as a mesh.
        let matrices = numbers(item.get("instanceMatrix")).ok_or("Pick 3D needs an InstancedMesh's matrices")?;
        let count = to_number(item.get("count"));
        let instance = |i: usize| -> M4 {
            let mut m = [f64::NAN; 16];
            for (k, x) in m.iter_mut().enumerate() {
                *x = matrices.get(i * 16 + k).copied().unwrap_or(f64::NAN);
            }
            m
        };
        let mut all = Sphere::EMPTY;
        let mut i = 0.0;
        while i < count {
            all.union(sphere.apply(&instance(i as usize)));
            i += 1.0;
        }
        if !ray.intersects_sphere(all.apply(&mw)) {
            return Ok(());
        }
        let mut i = 0.0;
        while i < count {
            raycast_mesh(id, &math::multiply(&mw, &instance(i as usize)), &g, sphere, &materials, ray, out);
            i += 1.0;
        }
        Ok(())
    }

    /// `intersect(object, raycaster, intersects, true)` for each child, skipping what pick-3d would
    /// throw away (an object it can't pick, and all it holds).
    fn raycast_tree(&self, id: u32, ray: &Ray, out: &mut Vec<Hit>) -> Result<(), String> {
        let Some(item) = self.get(id) else { return Ok(()) };
        if !pickable(item) {
            return Ok(());
        }
        // three.quarks' batches (an invisible plane at the emitter) aren't picked; what they hold is.
        if item.kind != "VFXBatch" {
            self.raycast(id, ray, out)?;
        }
        for c in &item.children {
            self.raycast_tree(*c, ray, out)?;
        }
        Ok(())
    }

    /// pick-3d: the nearest pickable object under `(x, y)` (0–1 from the left and the bottom) of the
    /// camera's view, after `scene.updateMatrixWorld()`.
    ///
    /// # Errors
    /// A geometry under test this can't build yet, named.
    pub fn pick(&self, scene: u32, camera: u32, x: f64, y: f64) -> Result<Option<Hit>, String> {
        // pickable() looks up to the root: the scene and what holds it count too.
        let mut up = Some(scene);
        while let Some(id) = up {
            let Some(item) = self.get(id) else { break };
            if !pickable(item) {
                return Ok(None);
            }
            up = item.parent;
        }
        let Some(ray) = self.camera_ray(camera, x * 2.0 - 1.0, y * 2.0 - 1.0) else { return Ok(None) };
        let mut hits = Vec::new();
        for c in self.get(scene).map(|s| s.children.clone()).unwrap_or_default() {
            self.raycast_tree(c, &ray, &mut hits)?;
        }
        // `intersects.sort((a, b) => a.distance - b.distance)`: stable.
        hits.sort_by(|a, b| a.distance.partial_cmp(&b.distance).unwrap_or(Ordering::Equal));
        Ok(hits.first().copied())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::Map;

    fn params(pairs: &[(&str, f64)]) -> Value {
        let mut m = Map::new();
        for (k, v) in pairs {
            m.insert((*k).into(), Value::Num(*v));
        }
        Value::object(m)
    }

    #[test]
    fn generators_make_three_s_counts() {
        let b = box_geometry(&params(&[]));
        assert_eq!((b.position.len() / 3, b.index.as_ref().map(Vec::len)), (24, Some(36)));
        assert_eq!(b.groups.len(), 6);
        let s = sphere_geometry(&params(&[("widthSegments", 8.0), ("heightSegments", 6.0)]));
        // (8 + 1) · (6 + 1) vertices; the poles' rows make one triangle a quad.
        assert_eq!((s.position.len() / 3, s.index.as_ref().map(Vec::len)), (63, Some(3 * (8 * 6 * 2 - 16))));
        let c = cylinder_geometry(0.5, 0.5, 1.0, 16.0, 1.0, false, 0.0, PI * 2.0);
        assert_eq!(c.position.len() / 3, 17 * 2 + 2 * (16 + 17));
        let o = polyhedron(
            &[1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0],
            &[0, 2, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 3, 1, 3, 4, 1, 4, 2],
            0.6,
            0.0,
        )
        .unwrap();
        assert_eq!(o.position.len() / 3, 24);
        assert!(polyhedron(&[], &[], 1.0, 0.5).is_none());
    }

    #[test]
    fn invert_undoes_a_matrix() {
        let m = math::compose([1.0, 2.0, 3.0], [0.0, 0.0, 0.0, 1.0], [2.0, 2.0, 2.0]);
        let p = apply_m4(apply_m4([0.5, -1.0, 4.0], &m), &invert(&m));
        assert_eq!(p, [0.5, -1.0, 4.0]);
        assert_eq!(invert(&[0.0; 16]), [0.0; 16]);
    }

    #[test]
    fn a_ray_hits_a_triangle_from_either_side_unless_culled() {
        let ray = Ray { o: [0.0, 0.0, 5.0], d: [0.0, 0.0, -1.0] };
        let (a, b, c) = ([-1.0, -1.0, 0.0], [1.0, -1.0, 0.0], [0.0, 1.0, 0.0]);
        assert_eq!(ray.intersect_triangle(a, b, c, true), Some([0.0, 0.0, 0.0]));
        assert_eq!(ray.intersect_triangle(c, b, a, true), None);
        assert_eq!(ray.intersect_triangle(c, b, a, false), Some([0.0, 0.0, 0.0]));
    }
}
