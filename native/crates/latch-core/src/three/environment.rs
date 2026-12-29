//! Environment 3D's light (services/visual/environment.ts, `EnvironmentState`): a PMREM the host
//! makes from three's RoomEnvironment, its Sky or an HDRI ([`Gfx::three_environment`]), put on the
//! scene as its environment (and background), with a shadow-casting sun beside the sky.
//!
//! Each node's is kept in [`Three`] (`environments`), so the `3d` lifecycle lets go of it with the
//! node, as the node's `defineNodeState` dispose does on Stop and delete.

use super::{Three, handle};
use crate::gfx::{EnvFrom, Gfx, ThreeEnv};
use latch_value::math::{cos, log, pow, sin};
use latch_value::number::{js_max, js_min, js_round, js_trim, number_to_string, to_js_string, to_number};
use latch_value::{Value, strict_eq};

/// `scene.userData` flag: an Environment node drives the background; Scene 3D leaves its colour.
pub const ENV_BACKGROUND: &str = "latchEnvBackground";
/// `scene.userData` flag: an Environment node lights the scene; Scene 3D hides its fallback lights.
pub const ENV_LIGHT: &str = "latchEnvLight";
/// Three's physical sky is far brighter than a screen: Intensity 1 brought to daylight.
pub const SKY_GAIN: f64 = 0.4;
/// A sky rebuild costs a cube render and a blur: at most this often while the sun moves.
const SKY_REBUILD_MS: f64 = 100.0;
/// `PMREMGenerator`'s `MIN_SIZE`, and `fromScene`'s default size.
const PMREM_SIZE: f64 = 256.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Room,
    Sky,
    Hdri,
}

/// `EnvSettings`, as `readEnv` reads them.
#[derive(Clone, Debug, PartialEq)]
pub struct EnvSettings {
    pub source: Source,
    pub intensity: f64,
    pub background: bool,
    pub blur: f64,
    pub background_intensity: f64,
    pub only_light: bool,
    pub sun_elevation: f64,
    pub sun_azimuth: f64,
    pub haze: f64,
    pub clouds: f64,
    pub sun_light: bool,
    pub sun_intensity: f64,
    pub hdri_url: String,
}

impl EnvSettings {
    /// `readEnv(get, urlInput)`: `get` is the node's input when wired and not null, else its
    /// control.
    pub fn read(get: impl Fn(&str) -> Value, url_input: &Value) -> EnvSettings {
        let num = |id: &str, d: f64, lo: f64, hi: f64| {
            let v = to_number(&get(id));
            if v.is_finite() { js_min(hi, js_max(lo, v)) } else { d }
        };
        let source = match get("source") {
            v if v.is_nullish() => "room".to_owned(),
            v => to_js_string(&v),
        };
        let typed = match get("hdriUrl") {
            Value::Str(s) => js_trim(&s).to_owned(),
            _ => String::new(),
        };
        let not_false = |id: &str| !matches!(get(id), Value::Bool(false));
        EnvSettings {
            source: match source.as_str() {
                "sky" => Source::Sky,
                "hdri" => Source::Hdri,
                _ => Source::Room,
            },
            intensity: num("intensity", 1.0, 0.0, 10.0),
            background: not_false("background"),
            blur: num("blur", 0.0, 0.0, 1.0),
            background_intensity: num("backgroundIntensity", 1.0, 0.0, 10.0),
            only_light: not_false("onlyLight"),
            sun_elevation: num("sunElevation", 20.0, -10.0, 90.0),
            sun_azimuth: num("sunAzimuth", 180.0, -360.0, 360.0),
            haze: num("haze", 2.0, 0.0, 20.0),
            clouds: num("clouds", 0.4, 0.0, 1.0),
            sun_light: not_false("sunLight"),
            sun_intensity: num("sunIntensity", 2.0, 0.0, 20.0),
            hdri_url: match url_input {
                Value::Str(s) if !s.is_empty() => s.clone(),
                _ => typed,
            },
        }
    }
}

/// `THREE.MathUtils.DEG2RAD`.
const DEG2RAD: f64 = std::f64::consts::PI / 180.0;

/// `sunDirection`: the unit vector toward the sun (`setFromSphericalCoords(1, phi, theta)`).
pub fn sun_direction(elevation: f64, azimuth: f64) -> [f64; 3] {
    let phi = (90.0 - elevation) * DEG2RAD;
    let theta = azimuth * DEG2RAD;
    let sin_phi_radius = sin(phi) * 1.0;
    [sin_phi_radius * sin(theta), cos(phi) * 1.0, sin_phi_radius * cos(theta)]
}

/// `envKey`: what a rebuild depends on, the sky's values rounded.
pub fn env_key(s: &EnvSettings) -> String {
    match s.source {
        Source::Room => "room".into(),
        Source::Hdri => format!("hdri|{}", s.hdri_url),
        Source::Sky => {
            let r = |v: f64, step: f64| number_to_string(js_round(v / step) * step);
            format!(
                "sky|{}|{}|{}|{}",
                r(s.sun_elevation, 0.25),
                r(s.sun_azimuth, 0.5),
                r(s.haze, 0.05),
                r(s.clouds, 0.01)
            )
        }
    }
}

/// `MathUtils.clamp`.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    js_max(lo, js_min(hi, v))
}

/// `floorPowerOfTwo`.
fn floor_power_of_two(v: f64) -> f64 {
    pow(2.0, (log(v) / std::f64::consts::LN_2).floor())
}

/// The HDRI: its URL, the host's load, and its texture's width once it landed or why it failed.
#[derive(Debug, Clone)]
struct Hdri {
    url: String,
    load: u64,
    width: Option<f64>,
    error: String,
}

/// One Environment 3D node's `EnvironmentState`.
#[derive(Debug)]
pub struct EnvironmentState {
    /// The PMREM: its texture's item and the host's number for it.
    target: Option<(u32, u64)>,
    /// PMREM textures replaced, freed once the scene has let go of them (the app's stay
    /// `Texture`s after `dispose()`, which the background test reads).
    retired: Vec<u32>,
    built_key: String,
    last_build: f64,
    /// The sun and its target.
    sun: Option<(u32, u32)>,
    scene: Option<u32>,
    hdri: Option<Hdri>,
    /// Loads moved on from (`loadToken`): their texture is disposed when it lands.
    stale: Vec<u64>,
    pub status: &'static str,
    pub error: String,
}

impl Default for EnvironmentState {
    fn default() -> Self {
        EnvironmentState {
            target: None,
            retired: Vec::new(),
            built_key: String::new(),
            last_build: 0.0,
            sun: None,
            scene: None,
            hdri: None,
            stale: Vec::new(),
            status: "loading",
            error: String::new(),
        }
    }
}

/// The host, or none (its answers then the trait's defaults).
struct Host<'a>(Option<&'a mut dyn Gfx>);

impl Host<'_> {
    fn environment(&mut self, env: &ThreeEnv) -> u64 {
        self.0.as_deref_mut().map_or(0, |g| g.three_environment(env))
    }
    fn environment_free(&mut self, n: u64) {
        if let Some(g) = self.0.as_deref_mut() {
            g.three_environment_free(n);
        }
    }
    fn hdr_load(&mut self, url: &str) -> u64 {
        self.0.as_deref_mut().map_or(0, |g| g.three_hdr_load(url))
    }
    fn hdr_loaded(&mut self, load: u64) -> Option<Result<[f64; 2], String>> {
        match self.0.as_deref_mut() {
            Some(g) => g.three_hdr_loaded(load),
            None => Some(Err("this host can't load an HDRI".into())),
        }
    }
    fn hdr_free(&mut self, load: u64) {
        if let Some(g) = self.0.as_deref_mut() {
            g.three_hdr_free(load);
        }
    }
    fn hdr_forget(&mut self, load: u64) {
        if let Some(g) = self.0.as_deref_mut() {
            g.three_hdr_forget(load);
        }
    }
}

impl Three {
    /// `envs.getOrCreate(node).apply(scene, settings, now)`: the node's status and error after.
    pub fn environment_apply(
        &mut self,
        node: &str,
        scene: u32,
        s: &EnvSettings,
        now: f64,
        gfx: Option<&mut dyn Gfx>,
    ) -> (&'static str, String) {
        let mut host = Host(gfx);
        let i = match self.environments.iter().position(|(n, _)| n == node) {
            Some(i) => i,
            None => {
                self.environments.push((node.to_owned(), EnvironmentState::default()));
                self.environments.len() - 1
            }
        };
        let mut st = std::mem::take(&mut self.environments[i].1);
        self.env_landings(&mut st, &mut host);
        if st.scene.is_some_and(|s| s != scene) {
            self.env_detach(&mut st);
        }
        st.scene = Some(scene);
        let key = env_key(s);
        if key != st.built_key {
            let throttled =
                s.source == Source::Sky && st.built_key.starts_with("sky|") && now - st.last_build < SKY_REBUILD_MS;
            if !throttled {
                self.env_rebuild(&mut st, key, s, now, &mut host);
            }
        }
        let tex = st.target.map(|(t, _)| handle(t));
        let gain = if s.source == Source::Sky { SKY_GAIN } else { 1.0 };
        let show_bg = s.background && tex.is_some();
        let background_is_texture = |three: &Three, bg: &Value| three.item(bg).is_some_and(|(_, i)| i.is_texture());
        let old_bg = self.get(scene).map_or(Value::Undefined, |sc| sc.get("background").clone());
        // A PMREM replaced this frame is still held (`retired`), so it reads as a texture, as the
        // app's disposed one does.
        let clear_bg = !show_bg
            && (strict_eq(&old_bg, tex.as_ref().unwrap_or(&Value::Null)) || background_is_texture(self, &old_bg));
        if let Some(sc) = self.get_mut(scene) {
            sc.set("environment", tex.clone().unwrap_or(Value::Null));
            sc.set("environmentIntensity", Value::Num(s.intensity * gain));
            if show_bg {
                sc.set("background", tex.clone().unwrap_or(Value::Null));
                sc.set("backgroundBlurriness", Value::Num(s.blur));
                sc.set("backgroundIntensity", Value::Num(s.background_intensity * gain));
            } else if clear_bg {
                // Scene 3D puts its colour back next frame.
                sc.set("background", Value::Null);
            }
            sc.set_user_data(ENV_BACKGROUND, Value::Bool(show_bg));
            sc.set_user_data(ENV_LIGHT, Value::Bool(s.only_light && tex.is_some()));
        }
        self.env_sun(&mut st, scene, s);
        for t in std::mem::take(&mut st.retired) {
            self.free(t);
        }
        let out = (st.status, st.error.clone());
        self.environments[i].1 = st;
        out
    }

    /// The host's number for the PMREM `texture` (a store item) stands for, while an Environment
    /// 3D node holds it: what a GPU host draws as the scene's environment.
    pub fn environment_number(&self, texture: u32) -> Option<u64> {
        self.environments.iter().find_map(|(_, st)| st.target.filter(|(t, _)| *t == texture).map(|(_, n)| n))
    }

    /// `envs.delete(node)`: the node's light taken off its scene and let go of.
    pub fn environment_dispose(&mut self, node: &str, gfx: Option<&mut dyn Gfx>) {
        let Some(i) = self.environments.iter().position(|(n, _)| n == node) else { return };
        let mut st = self.environments.remove(i).1;
        let mut host = Host(gfx);
        // What landed before the frame settled first, as the app's promises do.
        self.env_landings(&mut st, &mut host);
        self.env_detach(&mut st);
        // `loadToken++`: what's still on its way is disposed when it lands.
        if let Some(h) = &st.hdri
            && h.width.is_none()
            && h.error.is_empty()
        {
            host.hdr_forget(h.load);
        }
        for load in std::mem::take(&mut st.stale) {
            host.hdr_forget(load);
        }
        self.env_set_target(&mut st, None, &mut host);
        if let Some(h) = st.hdri.take()
            && h.width.is_some()
        {
            host.hdr_free(h.load);
        }
        if let Some((sun, target)) = st.sun.take() {
            self.free(sun);
            self.free(target);
        }
        for t in std::mem::take(&mut st.retired) {
            self.free(t);
        }
    }

    /// The Environment 3D nodes here, in the order they were made.
    pub(super) fn environment_nodes(&self) -> Vec<String> {
        self.environments.iter().map(|(n, _)| n.clone()).collect()
    }

    /// The node's loads that settled since its last frame, as the app's promises settle them
    /// before the frame: the HDRI it waits for kept, one it moved on from disposed.
    fn env_landings(&mut self, st: &mut EnvironmentState, host: &mut Host<'_>) {
        if let Some(h) = &mut st.hdri
            && h.width.is_none()
            && h.error.is_empty()
        {
            match host.hdr_loaded(h.load) {
                Some(Ok([w, _])) => {
                    h.width = Some(w);
                    st.built_key.clear();
                }
                Some(Err(e)) => {
                    h.error = format!("Couldn't load the HDRI: {e}");
                    st.built_key.clear();
                }
                None => {}
            }
        }
        st.stale.retain(|&load| match host.hdr_loaded(load) {
            Some(Ok(_)) => {
                host.hdr_free(load);
                false
            }
            Some(Err(_)) => false,
            None => true,
        });
    }

    /// `setTarget(t)`: the PMREM replaced, the old one disposed.
    fn env_set_target(&mut self, st: &mut EnvironmentState, t: Option<(u32, u64)>, host: &mut Host<'_>) {
        if let Some(old) = st.target
            && Some(old) != t
        {
            host.environment_free(old.1);
            st.retired.push(old.0);
        }
        st.target = t;
    }

    /// A PMREM from the host: its texture as three's generator makes it, `size` a side.
    fn env_make(&mut self, env: &ThreeEnv, host: &mut Host<'_>) -> (u32, u64) {
        let n = host.environment(env);
        let t = self.make("PMREMTexture");
        if env.size != PMREM_SIZE
            && let Some(it) = self.get_mut(t)
        {
            let mut side = latch_value::Map::new();
            side.insert("width".into(), Value::Num(env.size));
            side.insert("height".into(), Value::Num(env.size));
            side.insert("depth".into(), Value::Num(1.0));
            let side = Value::object(side);
            it.set("image", Value::array(vec![side; 6]));
        }
        (t, n)
    }

    fn env_done(st: &mut EnvironmentState, key: String, now: f64) {
        st.built_key = key;
        st.last_build = now;
        st.status = "ready";
        st.error.clear();
    }

    /// `rebuild(key, s, now)`.
    fn env_rebuild(&mut self, st: &mut EnvironmentState, key: String, s: &EnvSettings, now: f64, host: &mut Host<'_>) {
        match s.source {
            Source::Room => {
                let env = ThreeEnv { from: EnvFrom::Room, size: PMREM_SIZE, planes: Some([0.04, 0.1, 100.0]) };
                let made = self.env_make(&env, host);
                self.env_set_target(st, Some(made), host);
                Three::env_done(st, key, now);
            }
            Source::Sky => {
                let [x, y, z] = sun_direction(s.sun_elevation, s.sun_azimuth);
                let sun = Value::array(vec![Value::Num(x), Value::Num(y), Value::Num(z)]);
                // `Sky.SkyShader.uniforms` in order, as `rebuild` sets them.
                let uniforms = vec![
                    ("turbidity", Value::Num(s.haze)),
                    ("rayleigh", Value::Num(3.0)),
                    ("mieCoefficient", Value::Num(0.005)),
                    ("mieDirectionalG", Value::Num(0.8)),
                    ("sunPosition", sun),
                    ("cloudScale", Value::Num(0.0002)),
                    ("cloudSpeed", Value::Num(0.00002)),
                    ("cloudCoverage", Value::Num(s.clouds)),
                    ("cloudDensity", Value::Num(0.4)),
                    ("cloudElevation", Value::Num(0.5)),
                    ("showSunDisc", Value::Num(1.0)),
                    ("time", Value::Num(0.0)),
                ];
                let from = EnvFrom::Sky { uniforms, scale: [50.0; 3] };
                let env = ThreeEnv { from, size: PMREM_SIZE, planes: Some([0.0, 0.1, 100.0]) };
                let made = self.env_make(&env, host);
                self.env_set_target(st, Some(made), host);
                Three::env_done(st, key, now);
            }
            Source::Hdri => self.env_rebuild_hdri(st, key, &s.hdri_url, now, host),
        }
    }

    /// `rebuildHdri(key, url, now)`.
    fn env_rebuild_hdri(&mut self, st: &mut EnvironmentState, key: String, url: &str, now: f64, host: &mut Host<'_>) {
        if url.is_empty() {
            self.env_set_target(st, None, host);
            st.built_key = key;
            st.status = "needs a file";
            st.error.clear();
            return;
        }
        if let Some(h) = &st.hdri
            && h.url == url
        {
            // Loaded (or failed) already: build from it.
            if let Some(width) = h.width {
                let size = js_max(PMREM_SIZE, floor_power_of_two(width / 4.0));
                let env = ThreeEnv { from: EnvFrom::Equirect(h.load), size, planes: None };
                let made = self.env_make(&env, host);
                self.env_set_target(st, Some(made), host);
                Three::env_done(st, key, now);
            } else if !h.error.is_empty() {
                st.built_key = key;
                st.status = "failed";
                st.error = h.error.clone();
            }
            return;
        }
        // Start a load; the light stays as it was until it arrives.
        if let Some(old) = st.hdri.take() {
            if old.width.is_some() {
                host.hdr_free(old.load);
            } else if old.error.is_empty() {
                st.stale.push(old.load);
            }
        }
        let load = host.hdr_load(url);
        st.hdri = Some(Hdri { url: url.to_owned(), load, width: None, error: String::new() });
        st.status = "loading";
    }

    /// `detach()`: what this put on the scene taken back off (only what is still its own).
    fn env_detach(&mut self, st: &mut EnvironmentState) {
        let Some(scene) = st.scene.take() else { return };
        let tex = st.target.map(|(t, _)| handle(t));
        if let Some(sc) = self.get_mut(scene) {
            if let Some(tex) = &tex {
                if strict_eq(sc.get("environment"), tex) {
                    sc.set("environment", Value::Null);
                }
                if strict_eq(sc.get("background"), tex) {
                    sc.set("background", Value::Null);
                }
            }
            if let Value::Object(u) = sc.get("userData") {
                let mut u = (**u).clone();
                u.shift_remove(ENV_BACKGROUND);
                u.shift_remove(ENV_LIGHT);
                sc.set("userData", Value::object(u));
            }
        }
        if let Some((sun, target)) = st.sun {
            self.remove(scene, sun);
            self.remove(scene, target);
        }
    }

    /// `applySun(scene, s)`: the sky's sun, a shadow-casting directional light, warmer and weaker
    /// when low.
    fn env_sun(&mut self, st: &mut EnvironmentState, scene: u32, s: &EnvSettings) {
        let want = s.source == Source::Sky && s.sun_light && s.sun_elevation > -2.0;
        if !want {
            if let Some((sun, _)) = st.sun
                && let Some(p) = self.parent(sun)
            {
                self.remove(p, sun);
            }
            return;
        }
        let (sun, target) = match st.sun {
            Some(pair) => pair,
            None => {
                // `new THREE.DirectionalLight(0xffffff, s.sunIntensity)`, its shadow set up.
                let sun = self.make("DirectionalLight");
                let target = self.make("Object3D");
                if let Some(it) = self.get_mut(sun) {
                    it.set("intensity", Value::Num(s.sun_intensity));
                    it.set("castShadow", Value::Bool(true));
                    if let Value::Object(sh) = it.get("shadow") {
                        let mut sh = (**sh).clone();
                        sh.insert("mapSize".into(), Value::array(vec![Value::Num(2048.0), Value::Num(2048.0)]));
                        if let Some(Value::Object(c)) = sh.get("camera") {
                            let mut c = (**c).clone();
                            for (k, v) in [
                                ("left", -12.0),
                                ("bottom", -12.0),
                                ("right", 12.0),
                                ("top", 12.0),
                                ("near", 0.5),
                                ("far", 60.0),
                            ] {
                                c.insert(k.into(), Value::Num(v));
                            }
                            sh.insert("camera".into(), Value::object(c));
                        }
                        sh.insert("bias".into(), Value::Num(-0.0005));
                        it.set("shadow", Value::object(sh));
                    }
                }
                st.sun = Some((sun, target));
                (sun, target)
            }
        };
        if self.parent(sun) != Some(scene) {
            self.add(scene, sun);
        }
        if self.parent(target) != Some(scene) {
            self.add(scene, target);
        }
        let [x, y, z] = sun_direction(s.sun_elevation, s.sun_azimuth);
        let k = clamp(s.sun_elevation / 30.0, 0.0, 1.0);
        if let Some(it) = self.get_mut(sun) {
            it.set_nums("position", &[x * 25.0, y * 25.0, z * 25.0]);
            it.set_nums("color", &[1.0, 0.75 + 0.25 * k, 0.55 + 0.45 * k]);
            it.set("intensity", Value::Num(s.sun_intensity * clamp((s.sun_elevation + 2.0) / 12.0, 0.0, 1.0)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sky() -> EnvSettings {
        EnvSettings::read(
            |id| if id == "source" { Value::Str("sky".into()) } else { Value::Undefined },
            &Value::Undefined,
        )
    }

    #[test]
    fn the_sky_key_rounds_as_the_app_does() {
        let mut s = sky();
        s.sun_elevation = 28.13;
        s.haze = 2.0;
        assert_eq!(env_key(&s), "sky|28.25|180|2|0.4");
        s.sun_elevation = -0.1;
        assert_eq!(env_key(&s), "sky|0|180|2|0.4", "-0 is written 0");
    }

    #[test]
    fn floor_power_of_two_is_threes() {
        assert_eq!(floor_power_of_two(512.0), 512.0);
        assert_eq!(floor_power_of_two(1000.0), 512.0);
        assert!(js_max(PMREM_SIZE, floor_power_of_two(f64::NAN)).is_nan());
    }
}
