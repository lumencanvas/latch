//! The code nodes' three.js objects (`three.js`): a handle on a wire (`three#<n>`) is, in a
//! runtime, an object over the flow's [`Three`], so a script walks and changes a scene as the
//! browser's does with three's own objects. The functions here are what `three.js` calls; they
//! read the context [`crate::host::scoped`] lends, so the runtime must only run inside it. The
//! methods a script calls are three's own (`three_classes.js`), a runtime's from its first three
//! object on.
//!
//! `rotation` is three's Euler, which the store keeps beside the quaternion ([`Item::rotation`]):
//! set, it turns the quaternion; read after the quaternion moved, it's the quaternion's.
//!
//! A script's canvas texture (canvas.js's, `new seed.constructor(canvas)`) is a 2D texture on a
//! wire, as the browser's is to the visual nodes. Put into the store (`scene.background = tex`,
//! by any node's script), it's a three `Texture` there, one item per texture, the node's whose
//! script made it (freed with it, as the texture goes with the script's state): its own settings
//! and version as its script last uploaded it ([`texture_shown`]),
//! and its canvas as the recorder writes one, `{ canvas: [w, h], ops: [] }`. Its calls are all
//! handed over by then (an upload takes them in the browser too); calls made after the last
//! upload aren't shown.

use std::collections::HashMap;

use latch_core::shared::Shared;
use latch_core::three::{Item, Three, handle};
use latch_value::{Map, Value};
use rquickjs::object::Property;
use rquickjs::{Ctx as Js, Function, Object};

use crate::host::with;
use crate::js::{bridge, from_js, to_js};

const THREE: &str = include_str!("three.js");
/// three.js's maths, its `Object3D` and its cameras (`three_classes.entry.js`).
const CLASSES: &str = include_str!("three_classes.js");
/// Where [`CLASSES`] leaves them.
const CLASSES_GLOBAL: &str = "__latchThreeClasses";
/// Where the runtime keeps `three.js`'s flush. Read-only.
const FLUSH_GLOBAL: &str = "__latchThreeFlush";

/// Give the runtime of `js` three.js's objects over the flow's store (`three.js`).
pub fn install(js: &Js<'_>) -> rquickjs::Result<()> {
    let host = Object::new(js.clone())?;
    host.set("threeKind", Function::new(js.clone(), kind)?)?;
    host.set("threeIsObject", Function::new(js.clone(), is_object)?)?;
    host.set("threeHas", Function::new(js.clone(), has)?)?;
    host.set("threeGet", Function::new(js.clone(), get)?)?;
    host.set("threeSet", Function::new(js.clone(), set)?)?;
    host.set("threeComponent", Function::new(js.clone(), component)?)?;
    host.set("threeSetComponent", Function::new(js.clone(), set_component)?)?;
    host.set("threeEuler", Function::new(js.clone(), euler)?)?;
    host.set("threeSetEuler", Function::new(js.clone(), set_euler)?)?;
    host.set("threeChildren", Function::new(js.clone(), children)?)?;
    host.set("threeParent", Function::new(js.clone(), parent)?)?;
    host.set("threeWorldMatrix", Function::new(js.clone(), world_matrix)?)?;
    host.set("threeAdd", Function::new(js.clone(), add)?)?;
    host.set("threeRemove", Function::new(js.clone(), remove)?)?;
    host.set("threeClone", Function::new(js.clone(), clone)?)?;
    host.set("threeClasses", Function::new(js.clone(), classes)?)?;
    let make: Function = js.eval(THREE)?;
    let made: Object = make.call((host, bridge(js)?))?;
    js.globals().prop(FLUSH_GLOBAL, Property::from(made.get::<_, Function>("flush")?))
}

/// What a script changed in place, to the store: at the end of each run.
pub fn flush(js: &Js<'_>) -> rquickjs::Result<()> {
    js.globals().get::<_, Function>(FLUSH_GLOBAL)?.call(())
}

/// three's classes, evaluated in the runtime that asks (`three.js` asks once; its `Math` is the
/// scripts' by then, code.js).
fn classes(js: Js<'_>) -> rquickjs::Result<Object<'_>> {
    js.eval::<(), _>(CLASSES)?;
    let made = js.globals().get(CLASSES_GLOBAL)?;
    js.globals().remove(CLASSES_GLOBAL)?;
    Ok(made)
}

/// The scripts' canvas textures as a scene shows them, by their 2D handle.
#[derive(Default)]
pub struct ScriptTextures {
    shown: HashMap<String, ScriptTexture>,
}

#[derive(Clone)]
struct ScriptTexture {
    /// The node whose script made it.
    node: String,
    /// Its own settings (`minFilter`, `generateMipmaps`, …) and `version`.
    own: Map,
    size: (f64, f64),
    /// Its item, once a script has put it in the store.
    item: Option<u32>,
}

/// The textures go with their scripts' state: on Stop, and with their node.
impl Shared for ScriptTextures {
    fn dispose_all(&mut self, _net: &mut dyn latch_core::net::Net) {
        self.shown.clear();
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn latch_core::net::Net) {
        self.shown.retain(|_, t| valid(&t.node));
    }
}

impl ScriptTexture {
    /// Its item made (or given what it has now).
    fn item_in(&self, name: &str, three: &mut Three) -> u32 {
        let n = match self.item.filter(|n| three.get(*n).is_some()) {
            Some(n) => n,
            None => {
                let n = three.make("Texture");
                three.node_textures.entry(self.node.clone()).or_default().push(("script", n));
                n
            }
        };
        if let Some(item) = three.get_mut(n) {
            for (k, v) in self.own.iter() {
                item.set(k, v.clone());
            }
            let mut image = Map::new();
            image.insert("canvas".into(), Value::array(vec![Value::Num(self.size.0), Value::Num(self.size.1)]));
            image.insert("ops".into(), Value::array(Vec::new()));
            item.set("image", Value::object(image));
            // Where a native renderer finds it drawn.
            item.set("picture", Value::Opaque(name.to_owned()));
        }
        n
    }
}

/// A script's canvas texture uploaded (canvas.js): what a scene shows of it from now, the item
/// it is in the store given it too.
pub(crate) fn texture_shown<'js>(
    js: Js<'js>,
    name: String,
    own: rquickjs::Value<'js>,
    w: f64,
    h: f64,
) -> rquickjs::Result<()> {
    let own = match from_js(&bridge(&js)?, own)? {
        Value::Object(m) => (*m).clone(),
        _ => Map::new(),
    };
    with(|c| {
        let node = c.node_id.to_owned();
        let textures = c.shared::<ScriptTextures>();
        let entry = textures.shown.entry(name.clone()).or_insert(ScriptTexture {
            node,
            own: Map::new(),
            size: (0.0, 0.0),
            item: None,
        });
        entry.own = own;
        entry.size = (w, h);
        let shown = entry.clone();
        if shown.item.is_some() {
            shown.item_in(&name, c.shared::<Three>());
        }
    });
    Ok(())
}

/// What a value set on an item is in the store: a script's canvas texture its item.
fn stored(v: Value) -> Value {
    let Value::Opaque(name) = &v else { return v };
    with(|c| {
        let shown = c.shared::<ScriptTextures>().shown.get(name)?.clone();
        let n = shown.item_in(name, c.shared::<Three>());
        if let Some(t) = c.shared::<ScriptTextures>().shown.get_mut(name) {
            t.item = Some(n);
        }
        Some(handle(n))
    })
    .flatten()
    .unwrap_or(v)
}

/// Item `n` of the flow's store, read.
fn read<R>(n: f64, f: impl FnOnce(&Item) -> R) -> Option<R> {
    with(|c| c.shared::<Three>().get(n as u32).map(f)).flatten()
}

/// Item `n` of the flow's store, changed.
fn write(n: f64, f: impl FnOnce(&mut Item)) {
    with(|c| {
        if let Some(item) = c.shared::<Three>().get_mut(n as u32) {
            f(item);
        }
    });
}

fn out<'js>(js: &Js<'js>, v: &Value) -> rquickjs::Result<rquickjs::Value<'js>> {
    to_js(js, &bridge(js)?, v)
}

/// Its class (`constructor.name`), or nothing for an item that's gone.
fn kind(n: f64) -> Option<String> {
    read(n, |i| i.kind.clone())
}

fn is_object(n: f64) -> bool {
    read(n, Item::is_object).unwrap_or(false)
}

/// three's `is<Class>` flags an item answers `true` to: its class's and its ancestors'.
fn flag(item: &Item, key: &str) -> Option<bool> {
    let k = item.kind.as_str();
    let mesh = matches!(k, "Mesh" | "SkinnedMesh" | "InstancedMesh");
    let yes = match key {
        "isObject3D" => item.is_object(),
        "isMaterial" => item.is_material(),
        "isTexture" => item.is_texture(),
        "isBufferGeometry" => item.is_geometry(),
        "isMesh" => mesh,
        "isSkinnedMesh" => k == "SkinnedMesh",
        "isInstancedMesh" => k == "InstancedMesh",
        "isScene" => k == "Scene",
        "isGroup" => k == "Group",
        "isBone" => k == "Bone",
        "isLight" => item.is_light(),
        "isCamera" => item.is_camera(),
        "isPoints" => k == "Points",
        "isLine" => matches!(k, "Line" | "LineSegments" | "LineLoop"),
        "isSprite" => k == "Sprite",
        _ => return None,
    };
    yes.then_some(true)
}

/// What the item has under `key`: a stored value, its `type` and `name`, a flag it answers.
fn has(n: f64, key: String) -> bool {
    read(n, |i| i.props.contains_key(&key) || matches!(key.as_str(), "type" | "name") || flag(i, &key).is_some())
        .unwrap_or(false)
}

fn value_of(item: &Item, key: &str) -> Value {
    if let Some(yes) = flag(item, key) {
        return Value::Bool(yes);
    }
    match (key, item.props.get(key)) {
        ("type", _) => Value::Str(item.type_name().to_owned()),
        // Every object, material and texture has a name, '' until given one.
        ("name", None) => Value::Str(String::new()),
        (_, Some(v)) => v.clone(),
        (_, None) => Value::Undefined,
    }
}

fn get<'js>(js: Js<'js>, n: f64, key: String) -> rquickjs::Result<rquickjs::Value<'js>> {
    let v = read(n, |i| value_of(i, &key)).unwrap_or(Value::Undefined);
    out(&js, &v)
}

/// `item[key] = v`, kept as given.
fn set<'js>(js: Js<'js>, n: f64, key: String, v: rquickjs::Value<'js>) -> rquickjs::Result<()> {
    let v = stored(from_js(&bridge(&js)?, v)?);
    write(n, |i| i.set(&key, v));
    Ok(())
}

/// Part `i` of a vector, colour or quaternion, as stored.
fn component<'js>(js: Js<'js>, n: f64, key: String, i: usize) -> rquickjs::Result<rquickjs::Value<'js>> {
    let v = read(n, |item| item.vec(&key).get(i).cloned()).flatten().unwrap_or(Value::Undefined);
    out(&js, &v)
}

/// Part `i` of a vector, colour or quaternion set as given (a quaternion's turns the Euler, as
/// three's `onChange` does, by no longer being the one the Euler was set for).
fn set_component<'js>(js: Js<'js>, n: f64, key: String, i: usize, v: rquickjs::Value<'js>) -> rquickjs::Result<()> {
    let v = from_js(&bridge(&js)?, v)?;
    write(n, |item| {
        let mut parts = item.vec(&key);
        if let Some(p) = parts.get_mut(i) {
            *p = v;
            item.set(&key, Value::array(parts));
        }
    });
    Ok(())
}

fn euler<'js>(js: Js<'js>, n: f64, i: usize) -> rquickjs::Result<rquickjs::Value<'js>> {
    let v = read(n, |item| item.rotation().get(i).cloned()).flatten().unwrap_or(Value::Undefined);
    out(&js, &v)
}

/// `rotation.x = v` (or y, z): kept as given, and the quaternion set from it (`setFromEuler`).
fn set_euler<'js>(js: Js<'js>, n: f64, i: usize, v: rquickjs::Value<'js>) -> rquickjs::Result<()> {
    let v = from_js(&bridge(&js)?, v)?;
    write(n, |item| {
        let mut e = item.rotation();
        let Some(slot) = e.get_mut(i) else { return };
        *slot = v;
        item.set_rotation(e);
    });
    Ok(())
}

fn children<'js>(js: Js<'js>, n: f64) -> rquickjs::Result<rquickjs::Value<'js>> {
    let list = read(n, |i| i.children.iter().map(|c| handle(*c)).collect()).unwrap_or_default();
    out(&js, &Value::array(list))
}

fn parent<'js>(js: Js<'js>, n: f64) -> rquickjs::Result<rquickjs::Value<'js>> {
    let v = read(n, |i| i.parent.map_or(Value::Null, handle)).unwrap_or(Value::Null);
    out(&js, &v)
}

/// `matrixWorld`'s elements, the parents' up to date.
fn world_matrix(n: f64) -> Vec<f64> {
    with(|c| c.shared::<Three>().world_matrix(n as u32).to_vec()).unwrap_or_default()
}

fn add(parent: f64, child: f64) {
    with(|c| c.shared::<Three>().add(parent as u32, child as u32));
}

fn remove(parent: f64, child: f64) {
    with(|c| c.shared::<Three>().remove(parent as u32, child as u32));
}

/// `clone()`: an object with its children, or a copy of a material, geometry or texture. The
/// script's node's, so freed with it and on Stop (a browser's script leaves them to its collector).
fn clone(n: f64) -> f64 {
    with(|c| {
        let node = c.node_id.to_owned();
        c.shared::<Three>().clone_for_script(&node, n as u32)
    })
    .flatten()
    .map_or(-1.0, f64::from)
}
