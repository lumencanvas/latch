//! `GLTFLightsExtension` (`KHR_lights_punctual`): a node's light.

use super::{Parser, extras, field, index, key_part, list, obj, text};
use latch_core::three::{Three, handle};
use latch_value::number::to_number;
use latch_value::{Map, Value};
use std::f64::consts::FRAC_PI_4;

pub(super) const LIGHTS: &str = "KHR_lights_punctual";

/// Where a light keeps the object it aims at when that's in the scene: a child of its own.
const AIM: &str = latch_core::three::AIM;

/// The light a node names.
pub(super) fn of_node(node: &Map) -> Option<usize> {
    index(field(obj(field(obj(field(node, "extensions"))?, LIGHTS))?, "light"))
}

impl<'a> Parser<'a> {
    fn light_def(&self, l: usize) -> Result<&'a Map, String> {
        obj(field(&self.doc.json, "extensions"))
            .and_then(|e| obj(field(e, LIGHTS)))
            .and_then(|e| obj(list(field(e, "lights")).get(l)?))
            .ok_or_else(|| "Cannot read properties of undefined (reading 'color')".to_owned())
    }

    /// `_loadLight(i)` as far as the name it takes.
    pub(super) fn walk_light(&mut self, l: usize) -> Result<(), String> {
        if self.light_names.contains_key(&l) {
            return Ok(());
        }
        let ld = self.light_def(l)?;
        if !matches!(text(field(ld, "type")), Some("directional" | "point" | "spot")) {
            return Err(format!("THREE.GLTFLoader: Unexpected light type: {}", key_part(field(ld, "type"))));
        }
        let name = match text(field(ld, "name")).filter(|n| !n.is_empty()) {
            Some(n) => self.unique_name(n),
            None => self.unique_name(&format!("light_{l}")),
        };
        self.light_names.insert(l, name);
        Ok(())
    }

    /// `_loadLight(i)`: one light, that each node naming it gets (a copy, where several do).
    pub(super) fn light(&mut self, three: &mut Three, l: usize) -> Result<u32, String> {
        if let Some(&id) = self.light_objects.get(&l) {
            return Ok(id);
        }
        let ld = self.light_def(l)?;
        let kind = match text(field(ld, "type")) {
            Some("directional") => "DirectionalLight",
            Some("point") => "PointLight",
            _ => "SpotLight",
        };
        let given = |m: &Map, k: &str, d: f64| match field(m, k) {
            Value::Undefined => Value::Num(d),
            v => v.clone(),
        };
        let mut props = vec![
            ("position", Value::array(vec![Value::Num(0.0); 3])),
            ("intensity", given(ld, "intensity", 1.0)),
            ("name", Value::Str(self.light_names.get(&l).cloned().unwrap_or_default())),
        ];
        if !matches!(field(ld, "color"), Value::Undefined) {
            props.push(("color", super::materials::rgb(list(field(ld, "color")))));
        }
        if kind != "DirectionalLight" {
            props.push(("distance", given(ld, "range", 0.0)));
        }
        if kind == "SpotLight" {
            let none = Map::new();
            let spot = obj(field(ld, "spot")).unwrap_or(&none);
            let (inner, outer) = (given(spot, "innerConeAngle", 0.0), given(spot, "outerConeAngle", FRAC_PI_4));
            props.push(("penumbra", Value::Num(1.0 - to_number(&inner) / to_number(&outer))));
            props.push(("angle", outer));
        }
        let mut ud = Map::new();
        extras(&mut ud, ld);
        if !ud.is_empty() {
            props.push(("userData", Value::object(ud)));
        }
        let id = three.make(kind);
        if kind != "PointLight" {
            // It shines along its own -Z: its target is a child, a step that way.
            let ahead = Value::array(vec![Value::Num(0.0), Value::Num(0.0), Value::Num(-1.0)]);
            let target = three.make("Object3D");
            if let Some(item) = three.get_mut(target) {
                item.set("position", ahead.clone());
            }
            three.add(id, target);
            props.push(("target", ahead));
            props.push((AIM, handle(target)));
        }
        if let Some(item) = three.get_mut(id) {
            for (k, v) in props {
                item.set(k, v);
            }
        }
        self.light_objects.insert(l, id);
        Ok(id)
    }
}
