//! The scene's own numbers, its camera's and its lights'.

use super::Host;
use super::values::{comps, f, rgb};
use latch_core::three::{AIM, Item, Three, id_of};
use latch_three::sys::*;
use latch_value::Value;
use std::collections::HashSet;
use std::ffi::c_void;

/// A camera's numbers, and its projection made from them.
pub(super) fn write_camera(item: &Item, c: &mut t3_camera) {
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
pub(super) fn write_light(item: &Item, l: &mut t3_light) {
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
    // One in the scene is the light's child, set once it's mirrored (`aim`).
    let t = match item.get(AIM) {
        Value::Undefined => comps(item.get("target")),
        Value::Null => vec![0.0; 3],
        _ => Vec::new(),
    };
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

impl Host {
    /// A light aimed at an object of the scene's: three.c's own object for it.
    ///
    /// # Safety
    /// `ptr` is the live object made for `item`.
    pub(super) unsafe fn aim(&self, item: &Item, ptr: *mut t3_object) {
        let Some(target) = id_of(item.get(AIM)).and_then(|t| self.objects.get(&t)) else { return };
        // Safety: a light, by its kind; it holds its target, and lets go of the one it had.
        unsafe {
            let light = &mut *(ptr as *mut t3_light);
            if light.target != target.ptr {
                t3_retain(target.ptr as *mut c_void);
                t3_release(light.target as *mut c_void);
                light.target = target.ptr;
            }
        }
    }

    /// The lights that cast shadows given the lower ids: three.c takes a type's lights by id, and
    /// its programs have the casting ones first (WebGLRenderer sorts them so too).
    pub(super) fn order_lights(&mut self, seen: &HashSet<u32>) {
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

    pub(super) fn write_scene(&mut self, three: &Three, item: &Item, s: &mut t3_scene) {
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
}
