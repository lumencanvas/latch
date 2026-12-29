//! Geometries: three's own shapes by their parameters, buffers as they are, and morph targets.

use super::values::{comps, flag, floats, param, segs};
use super::{Geo, Host};
use latch_core::three::{Item, Three};
use latch_three::sys::*;
use latch_value::Value;
use latch_value::number::to_number;
use std::ffi::c_void;

/// A three.js geometry as three.c builds it: its generator from its parameters, or its kept
/// buffers (else the arrays its description wrote out); then `applied` and the draw range.
pub(super) fn build_geometry(item: &Item) -> Result<*mut t3_geometry, String> {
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
            "CapsuleGeometry" => t3_capsule_geometry_new(
                p("radius", 1.0),
                p("height", 1.0),
                segs(item, "capSegments", 4.0, 1.0),
                segs(item, "radialSegments", 8.0, 3.0),
                segs(item, "heightSegments", 1.0, 1.0),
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

/// A geometry from whole arrays (a tube's).
///
/// # Safety
/// Calls three.c; the geometry returned is the caller's hold.
pub(super) unsafe fn arrays_geometry(position: &[f32], normal: &[f32], uv: &[f32], index: &[u32]) -> *mut t3_geometry {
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
pub(super) fn unfilled(g: &Item) -> bool {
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
pub(super) fn buffer_geometry(item: &Item) -> Option<*mut t3_geometry> {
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
                // (none: WebGL reads zeros, and three.c draws nothing without)
                "uv" => Some(kept(name).or_else(|| described(name)).unwrap_or_else(|| vec![0.0; positions * 2])),
                "normal" => Some(kept(name).or_else(|| described(name)).unwrap_or_else(|| vec![0.0; positions * 3])),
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
pub(super) unsafe fn set_morphs(g: *mut t3_geometry, morphs: &latch_value::Map, relative: bool) {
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

/// A mesh's morph target weights (`morphTargetInfluences`), one for each target its geometry has.
///
/// # Safety
/// `m` is live, with a live geometry.
pub(super) unsafe fn write_morphs(item: &Item, m: &mut t3_mesh) {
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

impl Host {
    /// Item `id`'s geometry, built again when what it's made from changed; `None` for one three.c
    /// can't build (said).
    pub(super) fn geometry(&mut self, three: &Three, id: u32) -> Option<*mut t3_geometry> {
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
}
