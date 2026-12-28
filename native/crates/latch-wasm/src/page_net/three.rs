//! The page's three.js (`host/three/`): an object there for each of the flow's 3D items, and an item
//! for each of the page's own that crosses to the core's nodes.
//!
//! The store counts its changes ([`Three::changed_since`]), so what is shown is what was written
//! since the last time. What was last said of an item, by either side, is kept: only what differs
//! from it crosses, and a page's object read again takes nothing back that the core has changed.

use super::js::{Faults, get, items, num, object, text};
use crate::bridge::{self, fresh_js, to_js, to_value};
use js_sys::{Array, Object, Reflect};
use latch_core::gfx::{EnvFrom, ThreeDraw, ThreeEnv};
use latch_core::host::{MotionClip, SceneFile, SceneHost, SceneLoad};
use latch_core::net::Ticket;
use latch_core::three::animation::{Clip, Interpolation, Track, TrackKind, TrackValues, clip_id};
use latch_core::three::vrm::Cue;
use latch_core::three::{HOST_ITEMS, Item, Three, id_of};
use latch_value::{Map, Value, same_value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// `ThreeHost` (`host/three/index.ts`).
    pub type ThreeHost;
    #[wasm_bindgen(method, getter)]
    fn objects(this: &ThreeHost) -> ObjectsHost;
    #[wasm_bindgen(method, getter)]
    fn environments(this: &ThreeHost) -> EnvironmentsHost;
    #[wasm_bindgen(method, getter)]
    fn files(this: &ThreeHost) -> FilesHost;
    #[wasm_bindgen(method, getter)]
    fn avatars(this: &ThreeHost) -> AvatarsHost;
    #[wasm_bindgen(method, catch, js_name = render)]
    fn js_render(this: &ThreeHost, owner: &str, scene: u32, camera: u32, draw: &JsValue) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, js_name = renderEnd)]
    fn render_end(this: &ThreeHost, owner: &str);
    #[wasm_bindgen(method, js_name = xr)]
    fn js_xr(this: &ThreeHost, owner: &str) -> String;
    #[wasm_bindgen(method, js_name = xrInput)]
    fn js_xr_input(this: &ThreeHost) -> JsValue;

    /// `ThreeObjects` (`host/three/objects.ts`).
    type ObjectsHost;
    #[wasm_bindgen(method, getter, js_name = find)]
    fn find(this: &ObjectsHost) -> js_sys::Function;
    #[wasm_bindgen(method, catch)]
    fn make(this: &ObjectsHost, id: u32, kind: &str, props: &JsValue) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch)]
    fn write(this: &ObjectsHost, id: u32, props: &JsValue) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch)]
    fn arrange(
        this: &ObjectsHost,
        id: u32,
        children: &JsValue,
        skeleton: &JsValue,
        bind: &JsValue,
    ) -> Result<(), JsValue>;
    #[wasm_bindgen(method, js_name = drop)]
    fn js_drop(this: &ObjectsHost, ids: &[u32], clips: &[f64]);
    #[wasm_bindgen(method)]
    fn read(this: &ObjectsHost) -> JsValue;
    #[wasm_bindgen(method, js_name = lend)]
    fn js_lend(this: &ObjectsHost, ids: &[u32]);
    #[wasm_bindgen(method)]
    fn changes(this: &ObjectsHost) -> JsValue;

    /// `SceneFiles` (`host/three/files.ts`).
    type FilesHost;
    #[wasm_bindgen(method, js_name = load)]
    fn file_load(this: &FilesHost, kind: &str, file: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = loaded)]
    fn file_loaded(this: &FilesHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = drop)]
    fn file_drop(this: &FilesHost, ticket: f64);

    /// `Avatars` (`host/three/avatars.ts`).
    type AvatarsHost;
    #[wasm_bindgen(method)]
    fn express(this: &AvatarsHost, root: u32, name: &str, weight: f64);
    #[wasm_bindgen(method)]
    fn pace(this: &AvatarsHost, root: u32, dt: f64);
    #[wasm_bindgen(method)]
    fn hide(this: &AvatarsHost, root: u32, names: &str);
    #[wasm_bindgen(method, catch)]
    fn update(this: &AvatarsHost) -> Result<(), JsValue>;
    #[wasm_bindgen(method)]
    fn moved(this: &AvatarsHost, roots: &[u32]) -> JsValue;
    #[wasm_bindgen(method, js_name = read)]
    fn read_motions(this: &AvatarsHost, url: &str, name: Option<&str>) -> f64;
    #[wasm_bindgen(method, js_name = motions)]
    fn motions_read(this: &AvatarsHost, ticket: f64) -> JsValue;

    /// `Environments` (`host/three/draws.ts`).
    type EnvironmentsHost;
    #[wasm_bindgen(method, catch, js_name = make)]
    fn env_make(this: &EnvironmentsHost, from: &JsValue, planes: &JsValue) -> Result<f64, JsValue>;
    #[wasm_bindgen(method, js_name = free)]
    fn env_free(this: &EnvironmentsHost, n: f64);
    #[wasm_bindgen(method)]
    fn load(this: &EnvironmentsHost, url: &str) -> f64;
    #[wasm_bindgen(method)]
    fn loaded(this: &EnvironmentsHost, n: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = freePicture)]
    fn free_picture(this: &EnvironmentsHost, n: f64);
}

/// What was last said of an item: its props as the other side has them, and what is under it.
#[derive(Default)]
struct Said {
    props: Map,
    children: Vec<u32>,
}

pub struct PageThree {
    host: ThreeHost,
    objects: ObjectsHost,
    said: HashMap<u32, Said>,
    /// The store's changes shown so far.
    shown: u64,
    /// The page's code has objects it may change ([`SceneHost::lend`]).
    lent: bool,
    /// Clips the page has.
    clips: HashSet<u64>,
    /// Page objects nothing was found holding, the last time that was looked at.
    doubtful: HashSet<u32>,
    /// Page objects a node of the core's has: loaded files.
    loaded: HashSet<u32>,
    /// How much of what was said to the avatars was passed on.
    cued: usize,
    pub faults: Faults,
}

// As `PageNet` is: a page's wasm has one thread.
unsafe impl Send for PageThree {}

/// Props for the core alone, never the page's.
fn kept_here(k: &str) -> bool {
    k.starts_with('_') || k == "page"
}

/// A geometry's vertices: described in one prop and whole in another, so they cross together.
const VERTICES: [&str; 5] = ["attributes", "buffers", "index", "indexType", "morphAttributes"];

/// Whether they say the same, to the sign of a zero.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        _ if same_value(a, b) => true,
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y.iter()).all(|(x, y)| same(x, y)),
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().zip(y.iter()).all(|((k, x), (l, y))| k == l && same(x, y))
        }
        (Value::F32(x), Value::F32(y)) => x.iter().map(|n| n.to_bits()).eq(y.iter().map(|n| n.to_bits())),
        (Value::Bytes(x), Value::Bytes(y)) => x == y,
        _ => false,
    }
}

/// Whether `v`, a texture of the page's, is the one there for the core's `said`.
fn same_texture(said: &Value, v: &Value) -> bool {
    matches!(v, Value::Opaque(h) if h.starts_with("handle:")) && id_of(said).is_some() && to_js(said) == to_js(v)
}

/// What of `item` differs from what was last said of it.
fn news(said: &Map, item: &Item) -> Map {
    let mut out = Map::new();
    for (k, v) in item.props.iter().filter(|(k, _)| !kept_here(k)) {
        if said.get(k).is_none_or(|s| !same(s, v)) {
            out.insert(k.clone(), v.clone());
        }
    }
    for k in said.keys() {
        if !item.props.contains_key(k) && k != "rotation" {
            out.insert(k.clone(), Value::Null);
        }
    }
    // After the quaternion, which has angles of its own: those it was turned by.
    if let Some(e) = item.set_as_euler() {
        let e = Value::Array(e.clone());
        if out.contains_key("quaternion") || said.get("rotation").is_none_or(|s| !same(s, &e)) {
            out.insert("rotation".into(), e);
        }
    }
    out
}

/// What a write of `news` needs beside it.
fn whole(item: &Item, news: &Map) -> Map {
    let mut out = news.clone();
    let mut with = |k: &str| {
        if let Some(v) = item.props.get(k) {
            out.insert(k.to_owned(), v.clone());
        }
    };
    if item.is_texture() && news.contains_key("version") {
        with("image");
    }
    if item.is_geometry() && VERTICES.iter().any(|k| news.contains_key(*k)) {
        VERTICES.iter().for_each(|k| with(k));
    }
    out
}

/// Textures first, then what shows them, then what is made of those.
fn rank(item: &Item) -> u8 {
    match item {
        i if i.is_texture() => 0,
        i if i.is_geometry() => 1,
        i if i.is_material() => 2,
        _ => 3,
    }
}

fn clip_to_js(n: u64, c: &Clip) -> JsValue {
    let track = |t: &Track| {
        object([
            ("name", t.name.as_str().into()),
            ("type", t.kind.name().into()),
            ("interpolation", t.interpolation.constant().map_or(JsValue::NULL, JsValue::from)),
            ("times", js_sys::Float32Array::from(t.times.as_slice()).into()),
            (
                "values",
                match &t.values {
                    TrackValues::Numbers(v) => js_sys::Float32Array::from(v.as_slice()).into(),
                    TrackValues::Other(v) => v.iter().map(fresh_js).collect::<Array>().into(),
                },
            ),
        ])
    };
    let clip = object([
        ("name", c.name.as_str().into()),
        ("duration", c.duration.into()),
        ("blendMode", c.blend_mode.into()),
        ("tracks", c.tracks.iter().map(track).collect::<Array>().into()),
    ]);
    object([("n", (n as f64).into()), ("clip", clip)])
}

fn clip_of(js: &JsValue) -> Clip {
    let floats = |v: JsValue| js_sys::Float32Array::new(&v).to_vec();
    let track = |t: JsValue| {
        let values = get(&t, "values");
        Some(Track {
            name: text(&t, "name"),
            kind: TrackKind::from_name(&text(&t, "type"))?,
            interpolation: match get(&t, "interpolation").as_f64() {
                None => Interpolation::GltfCubic,
                Some(n) if n == latch_core::three::animation::INTERPOLATE_DISCRETE => Interpolation::Discrete,
                Some(n) if n == latch_core::three::animation::INTERPOLATE_SMOOTH => Interpolation::Smooth,
                Some(_) => Interpolation::Linear,
            },
            times: floats(get(&t, "times")),
            values: if Array::is_array(&values) {
                TrackValues::Other(items(&values).map(|v| to_value(&v)).collect())
            } else {
                TrackValues::Numbers(floats(values))
            },
        })
    };
    Clip {
        name: text(js, "name"),
        duration: num(js, "duration"),
        blend_mode: num(js, "blendMode"),
        tracks: items(&get(js, "tracks")).filter_map(track).collect(),
    }
}

/// `NamedMotion` (`avatar-motion/motions.ts`).
fn motion_of(js: &JsValue) -> MotionClip {
    let floats = |v: &JsValue| js_sys::Float64Array::new(v).to_vec();
    let motion = get(js, "motion");
    let hips = get(&motion, "hips");
    MotionClip {
        name: text(js, "name"),
        times: floats(&get(&motion, "times")),
        rotations: Object::entries(get(&motion, "rotations").unchecked_ref())
            .iter()
            .map(|e| Array::from(&e))
            .filter(|e| e.get(1).is_object())
            .map(|e| (e.get(0).as_string().unwrap_or_default(), floats(&e.get(1))))
            .collect(),
        hips: hips.is_object().then(|| floats(&hips)),
        duration: num(js, "duration"),
    }
}

/// `{ bones, source }`: the page's object `root` is an avatar's.
fn register_avatar(three: &mut Three, root: u32, avatar: &Map) {
    let of = |v: Option<&Value>| match v {
        Some(Value::Object(o)) => o.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        _ => Vec::new(),
    };
    let bones: Vec<(String, u32)> =
        of(avatar.get("bones")).into_iter().filter_map(|(k, v)| Some((k, id_of(&v)?))).collect();
    let word = |k: &str| match avatar.get("source") {
        Some(Value::Object(s)) => match s.get(k) {
            Some(Value::Str(t)) => Some(t.clone()),
            _ => None,
        },
        _ => None,
    };
    three.avatars.register_hosts(root, &bones, word("url").map(|url| (url, word("name"))));
}

impl PageThree {
    pub fn new(host: ThreeHost) -> PageThree {
        let objects = host.objects();
        bridge::set_scene(objects.find());
        PageThree {
            host,
            objects,
            said: HashMap::new(),
            shown: 0,
            lent: false,
            clips: HashSet::new(),
            doubtful: HashSet::new(),
            loaded: HashSet::new(),
            cued: 0,
            faults: Faults::default(),
        }
    }

    // ── the flow's, shown ────────────────────────────────────────────────────────────────────

    /// `props` as the page takes them: an object of values, a clip by number and whole the first time.
    fn props_to_js(&mut self, three: &Three, props: &Map) -> JsValue {
        let o = Object::new();
        for (k, v) in props {
            let js = match (k.as_str(), v) {
                ("animations", Value::Array(clips)) => clips
                    .iter()
                    .filter_map(|c| Some((clip_id(c)?, three.clip(c)?)))
                    .map(
                        |(n, c)| {
                            if self.clips.insert(n) { clip_to_js(n, &c) } else { object([("n", (n as f64).into())]) }
                        },
                    )
                    .collect::<Array>()
                    .into(),
                _ => fresh_js(v),
            };
            let _ = Reflect::set(&o, &JsValue::from_str(k), &js);
        }
        o.into()
    }

    fn make(&mut self, three: &Three, id: u32, item: &Item) {
        let mut said = Map::new();
        let mut props = Map::new();
        if item.kind == "PMREMTexture" {
            let n = three.environment_number(id).map_or(Value::Undefined, |n| Value::Num(n as f64));
            props.insert("environment".into(), n);
        }
        if let Some(page) = item.props.get("page") {
            props.insert("page".into(), page.clone());
        }
        for (k, v) in news(&said, item) {
            // They name objects that may not be made yet.
            if k != "skeleton" && k != "userData" {
                said.insert(k.clone(), v.clone());
                props.insert(k, v);
            }
        }
        let props = self.props_to_js(three, &props);
        let made = self.objects.make(id, &item.kind, &props);
        self.faults.answer(made);
        self.said.insert(id, Said { props: said, children: Vec::new() });
    }

    fn write(&mut self, three: &Three, id: u32, item: &Item) {
        let Some(said) = self.said.get_mut(&id) else { return };
        let mut news = news(&said.props, item);
        let moved = said.children != item.children;
        if news.is_empty() && !moved {
            return;
        }
        said.props.extend(news.iter().map(|(k, v)| (k.clone(), v.clone())));
        if news.contains_key("quaternion") && !news.contains_key("rotation") {
            said.props.shift_remove("rotation");
        }
        let children = if moved {
            said.children.clone_from(&item.children);
            item.children.iter().map(|c| to_js(&latch_core::three::handle(*c))).collect::<Array>().into()
        } else {
            JsValue::UNDEFINED
        };
        let skeleton = news.shift_remove("skeleton").map_or(JsValue::UNDEFINED, |s| fresh_js(&s));
        if !news.is_empty() {
            let props = self.props_to_js(three, &whole(item, &news));
            let written = self.objects.write(id, &props);
            self.faults.answer(written);
        }
        if moved || skeleton.is_object() {
            let arranged = self.objects.arrange(id, &children, &skeleton, &fresh_js(item.get("bindMatrix")));
            self.faults.answer(arranged);
        }
    }

    /// What the nodes said to the avatars since the last time.
    fn cue(&mut self, three: &Three) {
        let (cues, now) = three.avatars.cues(self.cued);
        if self.cued == now {
            return;
        }
        self.cued = now;
        let avatars = self.host.avatars();
        for (root, cue) in cues {
            match cue {
                Cue::Express(name, weight) => avatars.express(*root, name, *weight),
                Cue::Pace(dt) => avatars.pace(*root, *dt),
                Cue::Hide(names) => avatars.hide(*root, names),
            }
        }
    }

    /// Items let go of, here and there.
    fn forget(&mut self, ids: &[u32]) {
        if ids.is_empty() {
            return;
        }
        let mut clips = Vec::new();
        self.loaded.retain(|id| !ids.contains(id));
        for said in ids.iter().filter_map(|id| self.said.remove(id)) {
            if let Some(Value::Array(a)) = said.props.get("animations") {
                clips.extend(a.iter().filter_map(clip_id));
            }
        }
        for c in &clips {
            self.clips.remove(c);
        }
        let clips: Vec<f64> = clips.into_iter().map(|c| c as f64).collect();
        self.objects.js_drop(ids, &clips);
    }

    // ── the page's, read ─────────────────────────────────────────────────────────────────────

    /// What the page says of an item: taken where it differs from what was last said. `kind`: of a
    /// page's own object.
    fn land(&mut self, three: &mut Three, id: u32, kind: Option<String>, props: &JsValue, children: &JsValue) {
        let mut told = Map::new();
        for k in Object::keys(props.unchecked_ref::<Object>()).iter() {
            let name = k.as_string().unwrap_or_default();
            let v = Reflect::get(props, &k).unwrap_or(JsValue::UNDEFINED);
            let v = if name == "animations" { self.clips_of(three, &v) } else { to_value(&v) };
            told.insert(name, v);
        }
        if let Some(Value::Object(a)) = told.shift_remove("avatar") {
            register_avatar(three, id, &a);
        }
        let new = three.get(id).is_none();
        if new {
            let Some(kind) = kind else { return };
            let props = Map::from_iter([("page".to_owned(), latch_core::three::handle(id))]);
            three.put(id, Item { kind, props, parent: None, children: Vec::new() });
            self.said.insert(id, Said::default());
        }
        let said = self.said.entry(id).or_default();
        told.retain(|k, v| said.props.get(k).is_none_or(|s| !same(s, v) && !same_texture(s, v)));
        if !told.is_empty() {
            said.props.extend(told.iter().map(|(k, v)| (k.clone(), v.clone())));
            let turned = told.contains_key("quaternion") || told.contains_key("rotation");
            let turn = turned.then(|| {
                let of = |k: &str| said.props.get(k).cloned().unwrap_or(Value::Undefined);
                (of("quaternion"), of("rotation"))
            });
            if let Some(item) = three.get_mut(id) {
                for (k, v) in told {
                    if k != "rotation" {
                        item.set(&k, v);
                    }
                }
                if let Some((quaternion, rotation)) = turn {
                    item.set_turn(quaternion, rotation);
                }
            }
        }
        if Array::is_array(children) {
            let children: Vec<u32> = items(children).filter_map(|c| id_of(&to_value(&c))).collect();
            if self.said.get(&id).is_some_and(|s| s.children != children) {
                self.adopt(three, id, children);
            }
        }
    }

    /// `children` are what is under `id` now, on the page; one taken from another object is under it no
    /// longer.
    fn adopt(&mut self, three: &mut Three, id: u32, children: Vec<u32>) {
        let had = three.get(id).map(|i| i.children.clone()).unwrap_or_default();
        for c in had.iter().filter(|c| !children.contains(c)) {
            three.remove(id, *c);
        }
        for c in &children {
            if let Some(p) = three.parent(*c).filter(|p| *p != id) {
                three.remove(p, *c);
                if let Some(s) = self.said.get_mut(&p) {
                    s.children.retain(|x| x != c);
                }
            }
            if let Some(c) = three.get_mut(*c) {
                c.parent = Some(id);
            }
        }
        if let Some(item) = three.get_mut(id) {
            item.children.clone_from(&children);
        }
        if let Some(s) = self.said.get_mut(&id) {
            s.children = children;
        }
    }

    /// `[{ n, clip? }]` as an object's `animations`, a clip it hasn't seen kept.
    fn clips_of(&mut self, three: &mut Three, js: &JsValue) -> Value {
        let handles = items(js).map(|c| {
            let n = num(&c, "n") as u64;
            let clip = get(&c, "clip");
            if clip.is_object() {
                three.clips.insert(n, Arc::new(clip_of(&clip)));
                self.clips.insert(n);
            }
            Value::Opaque(format!("clip#{n}"))
        });
        Value::array(handles.collect())
    }

    /// The page's objects that came over: what each holds comes too, so they are read until none does.
    fn read(&mut self, three: &mut Three) {
        let mut parents: Vec<(u32, u32)> = Vec::new();
        loop {
            let came = self.objects.read();
            let mut any = false;
            for x in items(&came) {
                any = true;
                let x = Array::from(&x);
                let id = x.get(0).as_f64().unwrap_or(0.0) as u32;
                self.land(three, id, x.get(1).as_string(), &x.get(2), &x.get(3));
                if let Some(item) = three.get(id) {
                    parents.extend(item.children.iter().map(|c| (*c, id)));
                }
            }
            if !any {
                break;
            }
        }
        // A child is read after what it's under.
        for (c, p) in parents {
            if three.get(c).is_some_and(|i| i.parent != Some(p))
                && let Some(c) = three.get_mut(c)
            {
                c.parent = Some(p);
            }
        }
        bridge::take_crossed();
    }

    fn release(&mut self, three: &mut Three, ids: &[u32]) {
        for id in ids {
            if let Some(Value::Array(clips)) = three.get(*id).map(|i| i.get("animations").clone()) {
                three.free_clips(&clips);
            }
            three.avatars.unregister(*id);
            three.free(*id);
        }
        self.forget(ids);
    }

    // ── drawn ────────────────────────────────────────────────────────────────────────────────

    pub fn render(&mut self, d: &ThreeDraw<'_>) -> Option<(Value, Option<Value>)> {
        self.show(d.three);
        if !d.three.avatars.hosted().is_empty() {
            let updated = self.host.avatars().update();
            self.faults.answer(updated);
        }
        let numbers = |v: &[f64]| v.iter().map(|n| JsValue::from(*n)).collect::<Array>().into();
        let effects = d.effects.as_ref().map_or(JsValue::UNDEFINED, |e| {
            object([
                ("ao", e.ao.map_or(JsValue::UNDEFINED, |v| numbers(&v))),
                // (the page's own pass divides the aperture and knows the aspect)
                ("dof", e.dof.map_or(JsValue::UNDEFINED, |v| numbers(&[v[0], v[1] * 1000.0, v[2]]))),
                ("bloom", e.bloom.map_or(JsValue::UNDEFINED, |v| numbers(&v))),
                ("vignette", e.vignette.map_or(JsValue::UNDEFINED, JsValue::from)),
            ])
        });
        let draw = object([
            ("width", to_js(&d.asked[0])),
            ("height", to_js(&d.asked[1])),
            ("depth", d.depth.map_or(JsValue::UNDEFINED, JsValue::from)),
            ("toneMapping", d.tone_mapping.into()),
            ("exposure", d.exposure.into()),
            ("effects", effects),
        ]);
        let drawn = self.host.js_render(d.owner, d.scene, d.camera, &draw);
        let drawn = self.faults.answer(drawn)?;
        let picture = |k: &str| Some(get(&drawn, k)).filter(JsValue::is_object).map(|t| to_value(&t));
        Some((picture("texture")?, picture("depth")))
    }

    pub fn end(&mut self, owner: &str) {
        self.host.render_end(owner);
    }

    pub fn xr(&mut self, owner: &str) -> String {
        self.host.js_xr(owner)
    }

    pub fn xr_input(&mut self) -> Map {
        bridge::map_from_js(&self.host.js_xr_input())
    }

    pub fn environment(&mut self, env: &ThreeEnv) -> u64 {
        let numbers = |v: &[f64]| v.iter().map(|n| JsValue::from(*n)).collect::<Array>().into();
        let from = match &env.from {
            EnvFrom::Room => object([("room", true.into())]),
            EnvFrom::Sky { uniforms, scale } => {
                let values = Object::new();
                for (k, v) in uniforms {
                    let _ = Reflect::set(&values, &(*k).into(), &fresh_js(v));
                }
                object([("sky", object([("uniforms", values.into()), ("scale", numbers(scale))]))])
            }
            EnvFrom::Equirect(n) => object([("equirect", (*n as f64).into())]),
        };
        let planes = env.planes.map_or(JsValue::UNDEFINED, |p| numbers(&p));
        let made = self.host.environments().env_make(&from, &planes);
        self.faults.answer(made).unwrap_or_default() as u64
    }

    pub fn environment_free(&mut self, n: u64) {
        self.host.environments().env_free(n as f64);
    }

    pub fn picture_load(&mut self, url: &str) -> u64 {
        self.host.environments().load(url) as u64
    }

    pub fn picture_loaded(&mut self, n: u64) -> Option<Result<[f64; 2], String>> {
        let got = self.host.environments().loaded(n as f64);
        if let Some(e) = got.as_string() {
            return Some(Err(e));
        }
        super::js::pair(&got).map(|(w, h)| Ok([w, h]))
    }

    pub fn picture_free(&mut self, n: u64) {
        self.host.environments().free_picture(n as f64);
    }
}

impl SceneHost for PageThree {
    fn show(&mut self, three: &Three) {
        self.cue(three);
        let now = three.revision();
        if now == self.shown {
            return;
        }
        let gone: Vec<u32> = self.said.keys().copied().filter(|id| three.get(*id).is_none()).collect();
        self.forget(&gone);
        let mut changed: Vec<(u32, &Item)> = three.changed_since(self.shown).collect();
        changed.sort_unstable_by_key(|(id, item)| (rank(item), *id));
        for (id, item) in &changed {
            if !self.said.contains_key(id) && *id < HOST_ITEMS {
                self.make(three, *id, item);
            }
        }
        for (id, item) in changed {
            self.write(three, id, item);
        }
        self.shown = now;
    }

    fn lend(&mut self, three: &Three, values: &Map) {
        let mut ids = Vec::new();
        values.values().for_each(|v| bridge::three_in(v, &mut ids));
        if !ids.is_empty() {
            self.show(three);
            self.objects.js_lend(&ids);
            self.lent = true;
        }
    }

    fn back(&mut self, three: &mut Three) {
        if std::mem::take(&mut self.lent) {
            for x in items(&self.objects.changes()) {
                let x = Array::from(&x);
                self.land(three, x.get(0).as_f64().unwrap_or(0.0) as u32, None, &x.get(1), &x.get(2));
            }
        }
        if bridge::take_crossed() {
            self.read(three);
        }
    }

    /// Let go of when they weren't in use the last time either.
    fn sweep(&mut self, three: &mut Three, held: Vec<u32>) {
        let mut used = HashSet::new();
        let mut left = held;
        left.extend(three.item_ids().into_iter().filter(|id| *id < HOST_ITEMS || self.loaded.contains(id)));
        while let Some(id) = left.pop() {
            if !used.insert(id) {
                continue;
            }
            let Some(item) = three.get(id) else { continue };
            left.extend(item.children.iter().copied().chain(item.parent));
            for v in item.props.iter().filter(|(k, _)| *k != "page" || id < HOST_ITEMS).map(|(_, v)| v) {
                bridge::three_in(v, &mut left);
            }
        }
        let unused: HashSet<u32> =
            three.item_ids().into_iter().filter(|id| *id >= HOST_ITEMS && !used.contains(id)).collect();
        let gone: Vec<u32> = unused.intersection(&self.doubtful).copied().collect();
        self.doubtful = unused.into_iter().filter(|id| !gone.contains(id)).collect();
        self.release(three, &gone);
    }

    fn stop(&mut self, three: &mut Three) {
        let theirs: Vec<u32> = three.item_ids().into_iter().filter(|id| *id >= HOST_ITEMS).collect();
        self.release(three, &theirs);
        self.show(three);
        self.doubtful.clear();
    }

    fn load(&mut self, file: &SceneFile<'_>) -> Ticket {
        let o = object([("url", to_js(file.url)), ("file", file.file.into()), ("format", file.format.into())]);
        self.host.files().file_load(file.kind, &o) as Ticket
    }

    fn loaded(&mut self, ticket: Ticket, three: &mut Three) -> SceneLoad {
        let got = self.host.files().file_loaded(ticket as f64);
        if let Some(m) = got.as_string() {
            return SceneLoad::Failed(m);
        }
        if let Some(part) = got.as_f64() {
            return SceneLoad::Waiting(part);
        }
        let root = id_of(&to_value(&get(&got, "object"))).unwrap_or(0);
        self.back(three);
        self.loaded.insert(root);
        SceneLoad::Here { root, about: bridge::map_from_js(&get(&got, "about")) }
    }

    fn unload(&mut self, ticket: Ticket) {
        self.host.files().file_drop(ticket as f64);
    }

    fn settle(&mut self, three: &mut Three) {
        let roots = three.avatars.hosted();
        if roots.is_empty() {
            return;
        }
        self.show(three);
        let avatars = self.host.avatars();
        let updated = avatars.update();
        self.faults.answer(updated);
        for x in items(&avatars.moved(&roots)) {
            let x = Array::from(&x);
            self.land(three, x.get(0).as_f64().unwrap_or(0.0) as u32, None, &x.get(1), &x.get(2));
        }
    }

    fn read_motions(&mut self, url: &str, name: Option<&str>) -> Ticket {
        self.host.avatars().read_motions(url, name) as Ticket
    }

    fn motions(&mut self, ticket: Ticket) -> Option<Result<Vec<MotionClip>, String>> {
        let got = self.host.avatars().motions_read(ticket as f64);
        if let Some(m) = got.as_string() {
            return Some(Err(m));
        }
        got.is_object().then(|| Ok(items(&got).map(|m| motion_of(&m)).collect()))
    }
}
