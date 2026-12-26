//! three's `ExtrudeGeometry` (src/geometries/ExtrudeGeometry.js) for shapes extruded straight
//! along z, as `TextGeometry` makes it: lids and side walls, bevels, world UVs, then
//! `computeVertexNormals`. Points are f64 as three's arrays are; the attributes f32.

use super::earcut::earcut;
use super::shape::{Shape, V2, is_clockwise};
use latch_value::math::{cos, sin};
use latch_value::number::js_max;

/// `ExtrudeGeometry`'s options that `TextGeometry` gives (no path, one step).
pub struct Options {
    pub curve_segments: f64,
    pub depth: f64,
    pub bevel_enabled: bool,
    pub bevel_thickness: f64,
    pub bevel_size: f64,
    pub bevel_segments: f64,
}

/// The made geometry: its attributes in the order three sets them (position, uv, then normal),
/// and its groups (start, count, material index).
pub struct Geometry {
    pub position: Vec<f32>,
    pub uv: Vec<f32>,
    pub normal: Vec<f32>,
    pub groups: Vec<(usize, usize, usize)>,
}

/// `new ExtrudeGeometry(shapes, options)`.
pub fn extrude(shapes: &[Shape], options: &Options) -> Geometry {
    let mut vertices_array: Vec<f64> = Vec::new();
    let mut uv_array: Vec<f64> = Vec::new();
    let mut groups = Vec::new();
    for shape in shapes {
        add_shape(shape, options, &mut vertices_array, &mut uv_array, &mut groups);
    }
    let position: Vec<f32> = vertices_array.iter().map(|v| *v as f32).collect();
    let uv: Vec<f32> = uv_array.iter().map(|v| *v as f32).collect();
    let normal = vertex_normals(&position);
    Geometry { position, uv, normal, groups }
}

/// `scalePt2(pt, vec, size)`: `pt.clone().addScaledVector(vec, size)`.
fn scale_pt2(pt: V2, vec: V2, size: f64) -> V2 {
    V2 { x: pt.x + vec.x * size, y: pt.y + vec.y * size }
}

/// `getBevelVec(inPt, inPrev, inNext)`: which way, and how far, a point moves for the bevel.
fn bevel_vec(pt: V2, prev: V2, next: V2) -> V2 {
    let (v_trans_x, v_trans_y, shrink_by);
    let v_prev_x = pt.x - prev.x;
    let v_prev_y = pt.y - prev.y;
    let v_next_x = next.x - pt.x;
    let v_next_y = next.y - pt.y;
    let v_prev_lensq = v_prev_x * v_prev_x + v_prev_y * v_prev_y;
    // check for collinear edges
    let collinear0 = v_prev_x * v_next_y - v_prev_y * v_next_x;
    if collinear0.abs() > f64::EPSILON {
        // not collinear
        let v_prev_len = v_prev_lensq.sqrt();
        let v_next_len = (v_next_x * v_next_x + v_next_y * v_next_y).sqrt();
        // shift adjacent points by unit vectors to the left
        let pt_prev_shift_x = prev.x - v_prev_y / v_prev_len;
        let pt_prev_shift_y = prev.y + v_prev_x / v_prev_len;
        let pt_next_shift_x = next.x - v_next_y / v_next_len;
        let pt_next_shift_y = next.y + v_next_x / v_next_len;
        // scaling factor for v_prev to intersection point
        let sf = ((pt_next_shift_x - pt_prev_shift_x) * v_next_y - (pt_next_shift_y - pt_prev_shift_y) * v_next_x)
            / (v_prev_x * v_next_y - v_prev_y * v_next_x);
        // vector from inPt to intersection point
        let tx = pt_prev_shift_x + v_prev_x * sf - pt.x;
        let ty = pt_prev_shift_y + v_prev_y * sf - pt.y;
        // Don't normalize!, otherwise sharp corners become ugly
        let v_trans_lensq = tx * tx + ty * ty;
        if v_trans_lensq <= 2.0 {
            return V2 { x: tx, y: ty };
        }
        v_trans_x = tx;
        v_trans_y = ty;
        shrink_by = (v_trans_lensq / 2.0).sqrt();
    } else {
        // handle special case of collinear edges
        let mut direction_eq = false; // assumes: opposite
        if v_prev_x > f64::EPSILON {
            if v_next_x > f64::EPSILON {
                direction_eq = true;
            }
        } else if v_prev_x < -f64::EPSILON {
            if v_next_x < -f64::EPSILON {
                direction_eq = true;
            }
        } else if sign(v_prev_y) == sign(v_next_y) {
            direction_eq = true;
        }
        if direction_eq {
            v_trans_x = -v_prev_y;
            v_trans_y = v_prev_x;
            shrink_by = v_prev_lensq.sqrt();
        } else {
            v_trans_x = v_prev_x;
            v_trans_y = v_prev_y;
            shrink_by = (v_prev_lensq / 2.0).sqrt();
        }
    }
    V2 { x: v_trans_x / shrink_by, y: v_trans_y / shrink_by }
}

/// `Math.sign(x)`: ±1, or x itself (±0, NaN).
fn sign(x: f64) -> f64 {
    if x > 0.0 {
        1.0
    } else if x < 0.0 {
        -1.0
    } else {
        x
    }
}

/// `mergeOverlappingPoints(points)`: points within 1e-10 (scaled) of the one before dropped,
/// the first against the last too.
fn merge_overlapping_points(points: &mut Vec<V2>) {
    const THRESHOLD: f64 = 1e-10;
    const THRESHOLD_SQ: f64 = THRESHOLD * THRESHOLD;
    if points.is_empty() {
        return;
    }
    let mut prev = points[0];
    let mut i = 1;
    while i <= points.len() {
        let current_index = i % points.len();
        let current = points[current_index];
        let dx = current.x - prev.x;
        let dy = current.y - prev.y;
        let dist_sq = dx * dx + dy * dy;
        let scaling = js_max(js_max(js_max(current.x.abs(), current.y.abs()), prev.x.abs()), prev.y.abs());
        let threshold_sq_scaled = THRESHOLD_SQ * scaling * scaling;
        if dist_sq <= threshold_sq_scaled {
            points.remove(current_index);
            // `i--; continue` and the loop's `i++`.
            if points.is_empty() {
                return;
            }
            continue;
        }
        prev = current;
        i += 1;
    }
}

/// `addShape(shape)`.
fn add_shape(
    shape: &Shape,
    options: &Options,
    vertices_array: &mut Vec<f64>,
    uv_array: &mut Vec<f64>,
    groups: &mut Vec<(usize, usize, usize)>,
) {
    let mut placeholder: Vec<f64> = Vec::new();
    let curve_segments = options.curve_segments;
    let steps = 1usize;
    let depth = options.depth;
    let bevel_enabled = options.bevel_enabled;
    let (mut bevel_thickness, mut bevel_size, mut bevel_offset, mut bevel_segments) =
        (options.bevel_thickness, options.bevel_size, 0.0, options.bevel_segments);
    if !bevel_enabled {
        bevel_segments = 0.0;
        bevel_thickness = 0.0;
        bevel_size = 0.0;
        bevel_offset = 0.0;
    }
    let (mut vertices, mut holes) = shape.extract_points(curve_segments);
    let reverse = !is_clockwise(&vertices);
    if reverse {
        vertices.reverse();
        // Maybe we should also check if holes are in the opposite direction, just to be safe ...
        for hole in holes.iter_mut() {
            if is_clockwise(hole) {
                hole.reverse();
            }
        }
    }
    merge_overlapping_points(&mut vertices);
    for hole in holes.iter_mut() {
        merge_overlapping_points(hole);
    }
    let num_holes = holes.len();
    // vertices has all points but contour has only points of circumference
    let mut contour = vertices.clone();
    for hole in &holes {
        vertices.extend_from_slice(hole);
    }
    let vlen = vertices.len();

    // Find directions for point movement.
    let movements = |ring: &[V2]| -> Vec<V2> {
        let il = ring.len();
        (0..il).map(|i| bevel_vec(ring[i], ring[(i + il - 1) % il], ring[(i + 1) % il])).collect()
    };
    let contour_movements = movements(&contour);
    let holes_movements: Vec<Vec<V2>> = holes.iter().map(|h| movements(h)).collect();
    let mut vertices_movements = contour_movements.clone();
    for m in &holes_movements {
        vertices_movements.extend_from_slice(m);
    }

    let mut v = |x: f64, y: f64, z: f64| placeholder.extend([x, y, z]);

    // Loop bevelSegments, 1 for the front, 1 for the back.
    let faces: Vec<[usize; 3]> = if bevel_segments == 0.0 {
        triangulate_shape(&mut contour, &mut holes)
    } else {
        let mut contracted_contour = Vec::new();
        let mut expanded_holes = Vec::new();
        let mut b = 0.0;
        while b < bevel_segments {
            let t = b / bevel_segments;
            let z = bevel_thickness * cos(t * std::f64::consts::PI / 2.0);
            let bs = bevel_size * sin(t * std::f64::consts::PI / 2.0) + bevel_offset;
            // contract shape
            for i in 0..contour.len() {
                let vert = scale_pt2(contour[i], contour_movements[i], bs);
                v(vert.x, vert.y, -z);
                if t == 0.0 {
                    contracted_contour.push(vert);
                }
            }
            // expand holes
            for h in 0..num_holes {
                let mut one = Vec::new();
                for i in 0..holes[h].len() {
                    let vert = scale_pt2(holes[h][i], holes_movements[h][i], bs);
                    v(vert.x, vert.y, -z);
                    if t == 0.0 {
                        one.push(vert);
                    }
                }
                if t == 0.0 {
                    expanded_holes.push(one);
                }
            }
            b += 1.0;
        }
        triangulate_shape(&mut contracted_contour, &mut expanded_holes)
    };
    let flen = faces.len();
    let bs = bevel_size + bevel_offset;

    // Back facing vertices
    for i in 0..vlen {
        let vert = if bevel_enabled { scale_pt2(vertices[i], vertices_movements[i], bs) } else { vertices[i] };
        v(vert.x, vert.y, 0.0);
    }
    // Add stepped vertices... Including front facing vertices
    for s in 1..=steps {
        for i in 0..vlen {
            let vert = if bevel_enabled { scale_pt2(vertices[i], vertices_movements[i], bs) } else { vertices[i] };
            v(vert.x, vert.y, depth / steps as f64 * s as f64);
        }
    }
    // Add bevel segments planes
    let mut b = bevel_segments - 1.0;
    while b >= 0.0 {
        let t = b / bevel_segments;
        let z = bevel_thickness * cos(t * std::f64::consts::PI / 2.0);
        let bs = bevel_size * sin(t * std::f64::consts::PI / 2.0) + bevel_offset;
        // contract shape
        for i in 0..contour.len() {
            let vert = scale_pt2(contour[i], contour_movements[i], bs);
            v(vert.x, vert.y, depth + z);
        }
        // expand holes
        for h in 0..holes.len() {
            for i in 0..holes[h].len() {
                let vert = scale_pt2(holes[h][i], holes_movements[h][i], bs);
                v(vert.x, vert.y, depth + z);
            }
        }
        b -= 1.0;
    }

    // Faces
    let segs = bevel_segments as usize;
    let f3 = |a: usize, b: usize, c: usize, verts: &mut Vec<f64>, uvs: &mut Vec<f64>| {
        for idx in [a, b, c] {
            verts.extend_from_slice(&placeholder[idx * 3..idx * 3 + 3]);
        }
        let next = verts.len() / 3;
        // `WorldUVGenerator.generateTopUV`: each corner's x and y.
        for k in [next - 3, next - 2, next - 1] {
            uvs.extend([verts[k * 3], verts[k * 3 + 1]]);
        }
    };
    // Top and bottom faces
    let start = vertices_array.len() / 3;
    if bevel_enabled {
        let mut layer = 0;
        let mut offset = vlen * layer;
        // Bottom faces
        for face in &faces {
            f3(face[2] + offset, face[1] + offset, face[0] + offset, vertices_array, uv_array);
        }
        layer = steps + segs * 2;
        offset = vlen * layer;
        // Top faces
        for face in &faces {
            f3(face[0] + offset, face[1] + offset, face[2] + offset, vertices_array, uv_array);
        }
    } else {
        // Bottom faces
        for face in &faces {
            f3(face[2], face[1], face[0], vertices_array, uv_array);
        }
        // Top faces
        for face in &faces {
            f3(face[0] + vlen * steps, face[1] + vlen * steps, face[2] + vlen * steps, vertices_array, uv_array);
        }
    }
    groups.push((start, vertices_array.len() / 3 - start, 0));
    let _ = flen;

    // Sides faces
    let start = vertices_array.len() / 3;
    let mut layer_offset = 0;
    sidewalls(&contour, layer_offset, vlen, steps + segs * 2, &placeholder, vertices_array, uv_array);
    layer_offset += contour.len();
    for hole in &holes {
        sidewalls(hole, layer_offset, vlen, steps + segs * 2, &placeholder, vertices_array, uv_array);
        layer_offset += hole.len();
    }
    groups.push((start, vertices_array.len() / 3 - start, 1));
}

/// `sidewalls(contour, layeroffset)`: a quad per edge per layer, as two triangles (`f4`).
fn sidewalls(
    contour: &[V2],
    layer_offset: usize,
    vlen: usize,
    layers: usize,
    placeholder: &[f64],
    verts: &mut Vec<f64>,
    uvs: &mut Vec<f64>,
) {
    let mut i = contour.len();
    while i > 0 {
        i -= 1;
        let j = i;
        let k = if i == 0 { contour.len() - 1 } else { i - 1 };
        for s in 0..layers {
            let slen1 = vlen * s;
            let slen2 = vlen * (s + 1);
            let a = layer_offset + j + slen1;
            let b = layer_offset + k + slen1;
            let c = layer_offset + k + slen2;
            let d = layer_offset + j + slen2;
            for idx in [a, b, d, b, c, d] {
                verts.extend_from_slice(&placeholder[idx * 3..idx * 3 + 3]);
            }
            let next = verts.len() / 3;
            let quad = side_wall_uv(verts, next - 6, next - 3, next - 2, next - 1);
            for q in [0, 1, 3, 1, 2, 3] {
                uvs.extend(quad[q]);
            }
        }
    }
}

/// `WorldUVGenerator.generateSideWallUV`: x or y (whichever the wall runs along) against 1 − z.
fn side_wall_uv(v: &[f64], a: usize, b: usize, c: usize, d: usize) -> [[f64; 2]; 4] {
    let p = |i: usize| (v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
    let (ax, ay, az) = p(a);
    let (bx, by, bz) = p(b);
    let (cx, cy, cz) = p(c);
    let (dx, dy, dz) = p(d);
    if (ay - by).abs() < (ax - bx).abs() {
        [[ax, 1.0 - az], [bx, 1.0 - bz], [cx, 1.0 - cz], [dx, 1.0 - dz]]
    } else {
        [[ay, 1.0 - az], [by, 1.0 - bz], [cy, 1.0 - cz], [dy, 1.0 - dz]]
    }
}

/// `ShapeUtils.triangulateShape(contour, holes)`: a closing duplicate of the first point dropped
/// (from the given arrays, as three does), then earcut over the outline and its holes.
fn triangulate_shape(contour: &mut Vec<V2>, holes: &mut [Vec<V2>]) -> Vec<[usize; 3]> {
    let remove_dup_end = |points: &mut Vec<V2>| {
        let l = points.len();
        if l > 2 && points[l - 1] == points[0] {
            points.pop();
        }
    };
    let mut vertices = Vec::new();
    let mut hole_indices = Vec::new();
    remove_dup_end(contour);
    for p in contour.iter() {
        vertices.extend([p.x, p.y]);
    }
    let mut hole_index = contour.len();
    for h in holes.iter_mut() {
        remove_dup_end(h);
    }
    for h in holes.iter() {
        hole_indices.push(hole_index);
        hole_index += h.len();
        for p in h {
            vertices.extend([p.x, p.y]);
        }
    }
    let triangles = earcut(&vertices, &hole_indices, 2);
    triangles.chunks(3).filter(|t| t.len() == 3).map(|t| [t[0], t[1], t[2]]).collect()
}

/// `computeVertexNormals()` of a geometry without an index: each triangle's face normal on its
/// three corners, then `normalizeNormals`.
fn vertex_normals(position: &[f32]) -> Vec<f32> {
    let mut normal = vec![0f32; position.len()];
    let at = |i: usize| (f64::from(position[i * 3]), f64::from(position[i * 3 + 1]), f64::from(position[i * 3 + 2]));
    let count = position.len() / 3;
    let mut i = 0;
    while i + 2 < count {
        let (ax, ay, az) = at(i);
        let (bx, by, bz) = at(i + 1);
        let (cx, cy, cz) = at(i + 2);
        // cb = c − b, ab = a − b, cb × ab.
        let (cbx, cby, cbz) = (cx - bx, cy - by, cz - bz);
        let (abx, aby, abz) = (ax - bx, ay - by, az - bz);
        let n = [cby * abz - cbz * aby, cbz * abx - cbx * abz, cbx * aby - cby * abx];
        for k in 0..3 {
            for (c, v) in n.iter().enumerate() {
                normal[(i + k) * 3 + c] = *v as f32;
            }
        }
        i += 3;
    }
    normalize_all(&mut normal);
    normal
}

/// `Vector3.normalize()` over every normal (`divideScalar(length || 1)`), back into f32.
pub fn normalize_all(normal: &mut [f32]) {
    for n in normal.chunks_mut(3) {
        let (x, y, z) = (f64::from(n[0]), f64::from(n[1]), f64::from(n[2]));
        let len = (x * x + y * y + z * z).sqrt();
        let s = 1.0 / if len == 0.0 || len.is_nan() { 1.0 } else { len };
        n[0] = (x * s) as f32;
        n[1] = (y * s) as f32;
        n[2] = (z * s) as f32;
    }
}
