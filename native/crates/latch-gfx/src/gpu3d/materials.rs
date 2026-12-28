//! Materials, and what LATCH's extensions read of theirs.

use super::mtoon::Toon;
use super::values::{comps, f, flag, num, rgb};
use super::{Host, MAP_SLOTS, Mat};
use latch_core::three::{Item, Three, id_of};
use latch_three::sys::*;
use latch_value::Value;
use std::collections::HashMap;
use std::ffi::c_void;

/// A Heightfield 3D material's values for the `heightfield` and `heightwire` extensions.
pub(super) struct Height {
    pub(super) map: *mut t3_texture,
    pub(super) displacement: f32,
    pub(super) bump: f32,
}

/// Heightfield materials by their address: what the extensions' hook fills.
pub(super) type Heights = HashMap<usize, Height>;

/// The heightfield extensions' hook: the material's height map and scales.
///
/// # Safety
/// `user` is the host's `Heights`, alive while its renderer draws.
pub(super) unsafe extern "C" fn fill_height(c: *mut t3_extension_ctx, user: *mut c_void) {
    // Safety: as the caller promises; three.c's context for this draw.
    unsafe {
        let heights = &*(user as *const Heights);
        let Some(h) = heights.get(&(t3_extension_material(c) as usize)) else { return };
        t3_extension_set_texture(c, c"heightMap".as_ptr(), h.map);
        t3_extension_set_uniform(c, c"displacementScale".as_ptr(), &h.displacement, 1);
        t3_extension_set_uniform(c, c"bumpScale".as_ptr(), &h.bump, 1);
    }
}

/// Every field of a material three.js describes, onto three.c's; what would need `needsUpdate`.
///
/// # Safety
/// `m` is live.
pub(super) unsafe fn write_material(item: &Item, m: &mut t3_material) -> Vec<i64> {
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
    m.iridescence_ior = f(g("iridescenceIOR"), 1.3);
    m.anisotropy = f(g("anisotropy"), 0.0);
    m.anisotropy_rotation = f(g("anisotropyRotation"), 0.0);
    m.diffuse_roughness = f(g("diffuseRoughness"), 0.0);
    m.attenuation_distance = f(g("attenuationDistance"), f64::INFINITY);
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
    let ns = comps(g("clearcoatNormalScale"));
    if ns.len() == 2 {
        m.clearcoat_normal_scale = t3_vec2 { x: ns[0] as f32, y: ns[1] as f32 };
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
        i64::from(m.clearcoat > 0.0),
        i64::from(m.diffuse_roughness > 0.0),
        i64::from(m.sheen > 0.0),
        i64::from(m.iridescence > 0.0),
        i64::from(m.anisotropy > 0.0),
        i64::from(m.transmission > 0.0),
        m.side as i64,
        i64::from(m.blending),
    ]
}

impl Host {
    /// Item `id`'s material, its fields written; `None` for a kind three.c has no programs for.
    pub(super) fn material(&mut self, three: &Three, id: u32) -> Option<*mut t3_material> {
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
            let values = Toon::read(self, three, item, self.white);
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
                    T3_CLEARCOAT_NORMAL_MAP => (*ptr).clearcoat_normal_map,
                    _ => (*ptr).alpha_map,
                };
                let t = t.unwrap_or(std::ptr::null_mut());
                if now != t {
                    t3_material_set_texture(ptr, slot, t);
                }
            }
        }
        const OTHER_MAPS: [&str; 16] = [
            "envMap",
            "lightMap",
            "specularMap",
            "gradientMap",
            "clearcoatMap",
            "clearcoatRoughnessMap",
            "sheenColorMap",
            "sheenRoughnessMap",
            "transmissionMap",
            "thicknessMap",
            "specularIntensityMap",
            "specularColorMap",
            "iridescenceMap",
            "iridescenceThicknessMap",
            "anisotropyMap",
            "diffuseRoughnessMap",
        ];
        if let Some(k) = OTHER_MAPS.iter().find(|k| item.get(k).truthy()) {
            self.say(format!("a material's {k} isn't drawn natively yet"));
        }
        if num(item.get("dispersion"), 0.0) > 0.0 {
            self.say("a material's dispersion isn't drawn natively yet".into());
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

    /// A mesh's several materials, each drawing the groups of its geometry that name it.
    pub(super) fn write_materials(&mut self, three: &Three, item: &Item, m: &mut t3_mesh) {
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
}
