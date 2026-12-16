//! Scenes (node parity plan 2.3): named snapshots of the Control Panel's controls across nodes,
//! saved in the flow, which Scene Morph glides between. The pure part of utils/presets.ts
//! (`interpolate`, `morphScenes`, `safeSceneRow`), services/scenes (`findScene`), the presets
//! store's `safeValues` and `writeValues` filter, and a file's scenes as they load
//! (`sanitizeScenes`).
//!
//! A scene's values are `{ nodeId: { controlId: value } }`, kept as the objects they load as (V8's
//! key order). What may be set is decided by the flow's node and its definition, with the node's
//! own controls (a Shader's uniforms, a Subflow node's parameters): see [`crate::trust`].
//!
//! A node reads scenes through a [`SceneView`], which the engine gives it over the flow it keeps
//! (the store's flow: every write to node data already in it).
//!
//! Known difference: a node id named after an `Object.prototype` member (`constructor`,
//! `toString`) that one scene lacks reads there as having no controls; JavaScript reads that
//! member, a function, whose own properties (`name`, `length`) a control id could name.

use crate::flow::FlowNode;
use crate::trust::{is_presettable, props_password, safe_dynamic_controls};
use latch_value::number::{js_round, js_trim, number_to_string, to_number};
use latch_value::object::{inherited, set};
use latch_value::{Map, Value};
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq)]
pub struct Scene {
    pub id: String,
    pub name: String,
    /// `{ nodeId: { controlId: value } }`: every value an object.
    pub values: Map,
}

/// `sanitizeScenes`: the file's scenes that are well formed (a plain object with a string id and
/// name, and values that are an object of objects), in the file's order.
pub fn sanitize_scenes(raw: &Value) -> Vec<Scene> {
    let Value::Array(list) = raw else { return Vec::new() };
    list.iter()
        .filter_map(|s| {
            let Value::Object(s) = s else { return None };
            let (Some(Value::Str(id)), Some(Value::Str(name)), Some(Value::Object(values))) =
                (s.get("id"), s.get("name"), s.get("values"))
            else {
                return None;
            };
            values.values().all(|v| matches!(v, Value::Object(_))).then(|| Scene {
                id: id.clone(),
                name: name.clone(),
                values: (**values).clone(),
            })
        })
        .collect()
}

/// `findScene(ref)`: by name (trimmed), else by number (0 = the first). A wired number rounds; a
/// string must read as a whole number. `scenes[-0]` is the first, as `-0` names the key `"0"`.
pub fn find_scene<'a>(scenes: &'a [Scene], reference: &Value) -> Option<&'a Scene> {
    let at = |n: f64| -> Option<&'a Scene> {
        // A whole number names an index only from 0 up (`-0` is `"0"`); a large one names none.
        if n < 0.0 || n >= scenes.len() as f64 { None } else { scenes.get(n as usize) }
    };
    match reference {
        Value::Num(n) if n.is_finite() => at(js_round(*n)),
        Value::Str(s) => {
            let name = js_trim(s);
            if name.is_empty() {
                return None;
            }
            if let Some(found) = scenes.iter().find(|sc| sc.name == name) {
                return Some(found);
            }
            let n = to_number(reference);
            (n.is_finite() && n.trunc() == n).then(|| at(n)).flatten()
        }
        _ => None,
    }
}

/// `/^#([0-9a-f]{6})$/i`.
fn is_hex(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 7 && b[0] == b'#' && b[1..].iter().all(u8::is_ascii_hexdigit)
}

/// `lerpHex`: each channel mixed and rounded, written as two lowercase hex digits.
fn lerp_hex(a: &str, b: &str, t: f64) -> String {
    let pa = i64::from_str_radix(&a[1..], 16).unwrap_or(0);
    let pb = i64::from_str_radix(&b[1..], 16).unwrap_or(0);
    let mut out = String::from("#");
    for shift in [16, 8, 0] {
        let ch = js_round(((pa >> shift) & 255) as f64 * (1.0 - t) + ((pb >> shift) & 255) as f64 * t);
        // `toString(16).padStart(2, '0')`: t is between 0 and 1 here, so a channel is 0 to 255.
        out.push_str(&format!("{:02x}", ch as i64));
    }
    out
}

/// `interpolate(a, b, t)`: numbers and `#rrggbb` colours glide, and so do number lists of one
/// length; anything else switches at halfway. `t` is past its ends at 0 and 1.
pub fn interpolate(a: &Value, b: &Value, t: f64) -> Value {
    if t <= 0.0 {
        return a.clone();
    }
    if t >= 1.0 {
        return b.clone();
    }
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => return Value::Num(x + (y - x) * t),
        (Value::Str(x), Value::Str(y)) if is_hex(x) && is_hex(y) => return Value::Str(lerp_hex(x, y, t)),
        (Value::Array(x), Value::Array(y))
            if x.len() == y.len() && x.iter().chain(y.iter()).all(|v| matches!(v, Value::Num(_))) =>
        {
            let num = |v: &Value| if let Value::Num(n) = v { *n } else { unreachable!() };
            return Value::Array(Arc::new(
                x.iter().zip(y.iter()).map(|(p, q)| Value::Num(num(p) + (num(q) - num(p)) * t)).collect(),
            ));
        }
        _ => {}
    }
    if t < 0.5 { a.clone() } else { b.clone() }
}

/// `row[id]`, own or inherited from `Object.prototype` (what `id in row` finds): an inherited
/// member is a function (or, through `__proto__`, the prototype), which no recording holds as data.
fn read_in(row: &Map, id: &str) -> Option<Value> {
    match row.get(id) {
        Some(v) => Some(v.clone()),
        None => inherited(id).map(|_| Value::Opaque(if id == "__proto__" { "Object" } else { "Function" }.into())),
    }
}

/// `obj[key] = value` on an object JavaScript made: `__proto__` sets the object's prototype (or
/// nothing), not an own key.
fn assign(map: &mut Map, key: &str, value: Value) {
    if key != "__proto__" {
        set(map, key.to_owned(), value);
    }
}

/// `morphScenes(a, b, t)`: the values `t` of the way from `a` to `b`. A control in only one scene
/// holds its value.
pub fn morph_scenes(a: &Scene, b: &Scene, t: f64) -> Map {
    let empty = Map::new();
    let row_of = |s: &Scene, id: &str| -> Map {
        match s.values.get(id) {
            Some(Value::Object(r)) => (**r).clone(),
            _ => empty.clone(),
        }
    };
    let mut nodes: Vec<&String> = a.values.keys().collect();
    nodes.extend(b.values.keys().filter(|k| !a.values.contains_key(*k)));
    let mut out = Map::new();
    for node in nodes {
        let (av, bv) = (row_of(a, node), row_of(b, node));
        let mut ids: Vec<&String> = av.keys().collect();
        ids.extend(bv.keys().filter(|k| !av.contains_key(*k)));
        let mut row = Map::new();
        for id in ids {
            let v = match (read_in(&av, id), read_in(&bv, id)) {
                (Some(x), Some(y)) => interpolate(&x, &y, t),
                (Some(x), None) => x,
                (None, Some(y)) => y,
                (None, None) => unreachable!("an id comes from one of the rows"),
            };
            assign(&mut row, id, v);
        }
        assign(&mut out, node, Value::Object(Arc::new(row)));
    }
    out
}

/// `presetTarget(data)` then `safeSceneRow(def, row)`: the row's controls the node may take from
/// a scene, in the row's order. Its definition's controls and its own (`_dynamicControls`, not
/// shadowing one of the definition's), less a Subflow or Replicator's `subflowId`; nothing for a
/// node of no known type.
pub fn safe_row(node: &FlowNode, row: &Map) -> Map {
    let Some(def) = latch_defs::get(&node.ty) else { return Map::new() };
    let hosts = node.ty == crate::expand::SUBFLOW_INSTANCE_TYPE || node.ty == crate::expand::REPLICATOR_TYPE;
    let mut ok: Vec<&str> = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for c in &def.controls {
        seen.push(&c.id);
        if !(hosts && c.id == "subflowId") && is_presettable(&def.id, &c.id, &Value::Str(c.ty.clone()), c.password) {
            ok.push(&c.id);
        }
    }
    let own = node.controls.get("_dynamicControls").cloned().unwrap_or(Value::Undefined);
    for c in safe_dynamic_controls(&Value::Str(node.ty.clone()), &own) {
        let Some(Value::Str(id)) = c.get("id") else { continue };
        if seen.contains(&id.as_str()) {
            continue;
        }
        seen.push(id);
        let ty = c.get("type").cloned().unwrap_or(Value::Undefined);
        let props = c.get("props").cloned().unwrap_or(Value::Undefined);
        if !(hosts && id == "subflowId") && is_presettable(&def.id, id, &ty, props_password(&props)) {
            ok.push(id);
        }
    }
    row.iter().filter(|(k, _)| ok.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect()
}

/// What a node sees of the running flow's scenes (services/scenes, connected to the presets
/// store): the flow's scenes, and its nodes as the store has them, which decide what each may take.
/// [`SceneView::NONE`] is the service before the store connects: no scenes, and nothing passes.
#[derive(Clone, Copy)]
pub struct SceneView<'a> {
    scenes: &'a [Scene],
    nodes: &'a [FlowNode],
}

impl<'a> SceneView<'a> {
    pub const NONE: SceneView<'static> = SceneView { scenes: &[], nodes: &[] };

    pub fn new(scenes: &'a [Scene], nodes: &'a [FlowNode]) -> Self {
        SceneView { scenes, nodes }
    }

    pub fn scenes(&self) -> &'a [Scene] {
        self.scenes
    }

    /// `findScene(ref)`.
    pub fn find(&self, reference: &Value) -> Option<&'a Scene> {
        find_scene(self.scenes, reference)
    }

    /// Each of `values`' rows that names a node of the flow, limited to what that node may take,
    /// in `values`' order; rows left empty dropped.
    fn rows(&self, values: &Map) -> Vec<(String, Map)> {
        values
            .iter()
            .filter_map(|(id, row)| {
                let (Some(node), Value::Object(row)) = (self.nodes.iter().find(|n| &n.id == id), row) else {
                    return None;
                };
                let safe = safe_row(node, row);
                (!safe.is_empty()).then(|| (id.clone(), safe))
            })
            .collect()
    }

    /// `safeSceneValues` (the store's `safeValues`): the rows a morph may override, as the object
    /// it builds holds them (a node id `__proto__` can't be one of its keys).
    pub fn safe_values(&self, values: &Map) -> Vec<(String, Map)> {
        self.rows(values).into_iter().filter(|(id, _)| id != "__proto__").collect()
    }

    /// The store's `writeValues`: each node's patch a recall writes, in the scene's order.
    pub fn safe_writes(&self, values: &Map) -> Vec<(String, Map)> {
        self.rows(values)
    }
}

/// `${a.id}|${b.id}|${amount}`: what a morph last applied, to skip unchanged frames.
pub fn morph_key(a: &Scene, b: &Scene, amount: f64) -> String {
    format!("{}|{}|{}", a.id, b.id, number_to_string(amount))
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::json::parse;

    fn scenes(text: &str) -> Vec<Scene> {
        sanitize_scenes(&parse(text).unwrap())
    }

    #[test]
    fn a_files_scenes_keep_only_the_well_formed() {
        let s = scenes(
            r#"[{"id":"a","name":"A","values":{"n":{"x":1}}}, {"id":1,"name":"B","values":{}},
                {"id":"c","name":"C","values":{"n":5}}, {"id":"d","name":"D","values":[]}, "e",
                {"id":"f","name":"F","values":{}, "extra": true}]"#,
        );
        assert_eq!(s.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["a", "f"]);
        assert!(sanitize_scenes(&Value::Null).is_empty());
    }

    #[test]
    fn a_scene_is_found_by_name_or_number() {
        let s = scenes(
            r#"[{"id":"a","name":"Calm","values":{}}, {"id":"b","name":"2","values":{}}, {"id":"c","name":" x","values":{}}]"#,
        );
        let id = |r: Value| find_scene(&s, &r).map(|s| s.id.clone());
        assert_eq!(id(Value::from("Calm")), Some("a".into()));
        assert_eq!(id(Value::from("  Calm ")), Some("a".into()));
        // A name wins over a number; " x" is never found by name (the reference is trimmed).
        assert_eq!(id(Value::from("2")), Some("b".into()));
        assert_eq!(id(Value::from(" x")), None);
        assert_eq!(id(Value::from("1")), Some("b".into()));
        assert_eq!(id(Value::from("-0")), Some("a".into()));
        assert_eq!(id(Value::from("1.5")), None);
        assert_eq!(id(Value::from("0x1")), Some("b".into()));
        assert_eq!(id(Value::from("")), None);
        assert_eq!(id(Value::Num(1.5)), Some("c".into()));
        assert_eq!(id(Value::Num(-0.4)), Some("a".into()));
        assert_eq!(id(Value::Num(-0.6)), None);
        assert_eq!(id(Value::Num(3.0)), None);
        assert_eq!(id(Value::Num(f64::INFINITY)), None);
        assert_eq!(id(Value::Bool(true)), None);
    }

    #[test]
    fn values_glide_or_switch() {
        let n = |x: f64| Value::Num(x);
        assert_eq!(interpolate(&n(0.0), &n(10.0), 0.25), n(2.5));
        assert_eq!(interpolate(&Value::from("#000000"), &Value::from("#FF8001"), 0.5), Value::from("#804001"));
        assert_eq!(interpolate(&Value::from("#000000"), &Value::from("#ff800"), 0.5), Value::from("#ff800"));
        assert_eq!(interpolate(&Value::from("a"), &Value::from("b"), 0.49), Value::from("a"));
        assert_eq!(interpolate(&Value::from("a"), &n(1.0), 0.5), n(1.0));
        let list = |v: &[f64]| Value::Array(Arc::new(v.iter().map(|x| n(*x)).collect()));
        assert_eq!(interpolate(&list(&[0.0, 2.0]), &list(&[2.0, 4.0]), 0.5), list(&[1.0, 3.0]));
        assert_eq!(interpolate(&list(&[0.0]), &list(&[2.0, 4.0]), 0.4), list(&[0.0]));
        assert_eq!(interpolate(&n(0.0), &n(10.0), 0.0), n(0.0));
        assert_eq!(interpolate(&n(0.0), &n(10.0), 1.0), n(10.0));
    }

    #[test]
    fn a_proto_key_is_no_key_of_a_morph() {
        let s = scenes(
            r#"[{"id":"a","name":"A","values":{"__proto__":{"x":1},"n":{"__proto__":2,"y":0}}},
                {"id":"b","name":"B","values":{"n":{"y":4}}}]"#,
        );
        let m = morph_scenes(&s[0], &s[1], 0.5);
        assert_eq!(m.keys().collect::<Vec<_>>(), ["n"]);
        let Some(Value::Object(row)) = m.get("n") else { panic!() };
        assert_eq!(row.keys().collect::<Vec<_>>(), ["y"]);
    }

    #[test]
    fn a_view_lets_through_what_each_node_may_take() {
        let flow = crate::flow::Flow::from_doc(
            &serde_json::from_str(
                r#"{"format":"latch-flow","formatVersion":2,"flow":{"id":"f","name":"f","nodes":[
                    {"id":"c","type":"constant","controls":{}},
                    {"id":"fn","type":"function","controls":{}},
                    {"id":"sh","type":"shader","controls":{"_dynamicControls":[{"id":"glow","type":"number"},{"id":"code","type":"number"},{"id":"api_key","type":"number"}]}},
                    {"id":"__proto__","type":"constant","controls":{}}],"edges":[]}}"#,
            )
            .unwrap(),
        )
        .unwrap();
        let view = SceneView::new(&[], &flow.nodes);
        let values = match parse(
            r#"{"c":{"value":5,"nodeType":"x","label":"y"},"fn":{"code":"evil()","inputCount":2},
                "sh":{"glow":1,"code":"x","api_key":"k","fragmentCode":"y"},"gone":{"value":1},"__proto__":{"value":2}}"#,
        )
        .unwrap()
        {
            Value::Object(m) => (*m).clone(),
            _ => panic!(),
        };
        let keys = |rows: Vec<(String, Map)>| {
            rows.into_iter()
                .map(|(id, row)| format!("{id}:{}", row.keys().cloned().collect::<Vec<_>>().join(",")))
                .collect::<Vec<_>>()
        };
        assert_eq!(keys(view.safe_values(&values)), ["c:value", "sh:glow"]);
        assert_eq!(keys(view.safe_writes(&values)), ["c:value", "sh:glow", "__proto__:value"]);
        assert!(SceneView::NONE.safe_values(&values).is_empty());
    }

    #[test]
    fn a_control_named_after_an_inherited_member_reads_it() {
        let s = scenes(
            r#"[{"id":"a","name":"A","values":{"n":{"toString":1,"x":1}}}, {"id":"b","name":"B","values":{"n":{"x":3}}}]"#,
        );
        let m = morph_scenes(&s[0], &s[1], 0.75);
        let row = match m.get("n") {
            Some(Value::Object(r)) => r.clone(),
            _ => panic!(),
        };
        assert_eq!(row.get("x"), Some(&Value::Num(2.5)));
        assert_eq!(row.get("toString"), Some(&Value::Opaque("Function".into())));
    }
}
