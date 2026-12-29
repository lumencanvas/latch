//! The Live2D node's renderer as tests/helpers/fakeLive2D.ts is: each view logged as it's made
//! (or the story's error), each load logged with the `.model3.json`'s hash and answered as the
//! recording's `l2dModel` says when it lands (`l2dLanded`, or as each frame starts in a flow), and
//! what the node asks of a view logged as asked. Play answers from the model the view has.

use latch_core::net::{Live2DDrive, Live2DInfo, ModelFiles, Ticket};
use latch_value::Value;
use serde_json::Value as J;
use std::collections::HashMap;

/// A model's answer to a load (`FakeLive2DModel`).
#[derive(Clone, Default)]
struct Model {
    info: Live2DInfo,
    unplayable: Vec<String>,
    error: Option<String>,
}

fn strings(j: &J) -> Vec<String> {
    j.as_array()
        .map(|a| a.iter().map(|s| s.as_str().expect("recording: a string").to_owned()).collect())
        .unwrap_or_default()
}

impl Model {
    fn of(j: &J) -> Model {
        if let Some(e) = j.get("error") {
            return Model {
                error: Some(e.as_str().expect("recording: l2dModel's error").to_owned()),
                ..Model::default()
            };
        }
        let motions = j
            .get("motions")
            .and_then(J::as_array)
            .map(|a| {
                a.iter()
                    .map(|g| {
                        (
                            g["name"].as_str().expect("a group's name").to_owned(),
                            g["count"].as_u64().expect("a count") as u32,
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        Model {
            info: Live2DInfo {
                expressions: j.get("expressions").map(strings).unwrap_or_default(),
                motions,
                parameters: j.get("parameters").map(strings).unwrap_or_default(),
                warnings: j.get("warnings").map(strings).unwrap_or_default(),
            },
            unplayable: j.get("unplayable").map(strings).unwrap_or_default(),
            error: None,
        }
    }
}

#[derive(Default)]
pub struct ReplayLive2D {
    pub view_fail: Option<String>,
    models: HashMap<String, Model>,
    views: u32,
    loads: Ticket,
    /// Loads waiting to land, in the order asked: each one's answer.
    queued: Vec<(Ticket, Model)>,
    /// Loads landed, until the node takes them.
    landed: HashMap<Ticket, Model>,
    /// Each view's model, once the node took one for it.
    current: HashMap<u32, Model>,
}

impl ReplayLive2D {
    /// A story's `l2dModel`.
    pub fn set_model(&mut self, name: &str, answer: &J) {
        if answer.is_null() {
            self.models.remove(name);
        } else {
            self.models.insert(name.to_owned(), Model::of(answer));
        }
    }

    /// The loads asked so far land. How many.
    pub fn land(&mut self) -> usize {
        let due = std::mem::take(&mut self.queued);
        let n = due.len();
        self.landed.extend(due);
        n
    }

    pub fn view(&mut self, width: u32, height: u32, calls: &mut Vec<Value>) -> Result<u32, String> {
        self.views += 1;
        let n = Value::Num(f64::from(self.views));
        let (w, h) = (Value::Num(f64::from(width)), Value::Num(f64::from(height)));
        if let Some(m) = self.view_fail.clone() {
            let mut e = latch_value::Map::new();
            e.insert("error".into(), Value::Str(m.clone()));
            calls.push(Value::array(vec!["l2dView".into(), n, w, h, Value::Object(e.into())]));
            return Err(m);
        }
        calls.push(Value::array(vec!["l2dView".into(), n, w, h]));
        Ok(self.views)
    }

    pub fn load(&mut self, view: u32, files: &ModelFiles, calls: &mut Vec<Value>) -> Ticket {
        self.loads += 1;
        let hash = latch_gfx::presets::bytes_hash(&files.settings);
        calls.push(Value::array(vec![
            "l2dLoad".into(),
            Value::Num(f64::from(view)),
            Value::Num(self.loads as f64),
            Value::Str(files.name.clone()),
            Value::Str(hash),
        ]));
        let answer = self.models.get(&files.name).cloned().unwrap_or_default();
        self.queued.push((self.loads, answer));
        self.loads
    }

    pub fn loaded(&mut self, ticket: Ticket) -> Option<Result<Live2DInfo, String>> {
        let m = self.landed.get(&ticket)?;
        Some(match &m.error {
            Some(e) => {
                let e = e.clone();
                self.landed.remove(&ticket);
                Err(e)
            }
            None => Ok(m.info.clone()),
        })
    }

    pub fn use_model(&mut self, view: u32, ticket: Ticket) {
        let m = self.landed.remove(&ticket).expect("a landed load");
        self.current.insert(view, m);
    }

    pub fn play(&mut self, view: u32, group: &str, index: Option<u32>, calls: &mut Vec<Value>) -> bool {
        calls.push(Value::array(vec![
            "l2dPlay".into(),
            Value::Num(f64::from(view)),
            Value::Str(group.to_owned()),
            index.map_or(Value::Null, |i| Value::Num(f64::from(i))),
        ]));
        let Some(m) = self.current.get(&view) else { return false };
        let count = m.info.motions.iter().find(|(n, _)| n == group).map_or(0, |(_, c)| *c);
        let loaded = |i: u32| i < count && !m.unplayable.contains(&format!("{group}_{i}"));
        match index {
            Some(i) => loaded(i),
            None => (0..count).any(loaded),
        }
    }

    pub fn expression(&mut self, view: u32, name: Option<&str>, calls: &mut Vec<Value>) {
        calls.push(Value::array(vec![
            "l2dExpression".into(),
            Value::Num(f64::from(view)),
            name.map_or(Value::Null, |n| Value::Str(n.to_owned())),
        ]));
    }

    pub fn frame(&mut self, view: u32, dt: f64, d: &Live2DDrive<'_>, calls: &mut Vec<Value>) {
        let values =
            d.values.iter().map(|(id, v)| Value::array(vec![Value::Str(id.clone()), Value::Num(*v)])).collect();
        calls.push(Value::array(vec![
            "l2dFrame".into(),
            Value::Num(f64::from(view)),
            Value::Num(dt),
            Value::array(values),
            Value::Num(d.mouth),
            Value::array(vec![Value::Num(d.look[0]), Value::Num(d.look[1])]),
            Value::Bool(d.blink),
            Value::Bool(d.breath),
            Value::Bool(d.idle),
            Value::Num(d.zoom),
            Value::Num(d.x),
            Value::Num(d.y),
        ]));
    }

    pub fn unload(&mut self, view: u32, calls: &mut Vec<Value>) {
        calls.push(Value::array(vec!["l2dUnload".into(), Value::Num(f64::from(view))]));
        self.current.remove(&view);
    }

    pub fn dispose(&mut self, view: u32, calls: &mut Vec<Value>) {
        calls.push(Value::array(vec!["l2dDispose".into(), Value::Num(f64::from(view))]));
        self.current.remove(&view);
    }
}
