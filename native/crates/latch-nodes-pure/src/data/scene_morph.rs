//! `scene-morph`: src/renderer/registry/data/scene-morph/node.ts. Glides the controls in two of the
//! flow's scenes between their values as runtime overrides (latch_core::scenes), and writes scene A
//! into the flow on Recall. On Stop or delete it lets go of every override it set.

use latch_core::registry::Ported;
use latch_core::scenes::{morph_key, morph_scenes};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, number_to_string};

#[derive(Default)]
pub struct SceneMorph {
    /// What was applied last, to skip unchanged frames.
    key: String,
    /// The controls this node is overriding, by node, in the order first set, so it can let go
    /// of exactly those.
    keys: Vec<(String, Vec<String>)>,
}

impl SceneMorph {
    /// `release`: every override it set cleared.
    fn release(&mut self, ctx: &mut Ctx<'_>) {
        for (node, control) in self.release_overrides() {
            ctx.clear_override_on(&node, &control);
        }
    }
}

/// `ctx.inputs.get(id) ?? ctx.str(id, fallback)`: a wired value as it is, else the text.
fn reference(ctx: &Ctx<'_>, id: &str, fallback: &str) -> Value {
    match ctx.input(id) {
        Value::Undefined | Value::Null => Value::Str(ctx.str(id, fallback)),
        v => v.clone(),
    }
}

impl Node for SceneMorph {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let view = ctx.scenes();
        let a = view.find(&reference(ctx, "a", "0"));
        let b = view.find(&reference(ctx, "b", "1"));
        let amount = js_min(1.0, js_max(0.0, ctx.num("amount", 0.0)));
        let (Some(a), Some(b)) = (a, b) else {
            self.release(ctx);
            return Ok(outputs([
                ("scene", Value::from("")),
                ("status", Value::from("pick two saved scenes (Control Panel → Save scene)")),
            ]));
        };
        if ctx.trig("recall") {
            self.release(ctx);
            for (node, patch) in view.safe_writes(&a.values) {
                ctx.write_data(&node, patch);
            }
        }
        let key = morph_key(a, b, amount);
        if key != self.key {
            self.key = key;
            for (node, row) in view.safe_values(&morph_scenes(a, b, amount)) {
                let at = match self.keys.iter().position(|(n, _)| *n == node) {
                    Some(at) => at,
                    None => {
                        self.keys.push((node.clone(), Vec::new()));
                        self.keys.len() - 1
                    }
                };
                for (id, value) in row {
                    ctx.set_override_on(&node, &id, value);
                    if !self.keys[at].1.contains(&id) {
                        self.keys[at].1.push(id);
                    }
                }
            }
        }
        let status = format!("{} → {} at {}%", a.name, b.name, number_to_string(js_round(amount * 100.0)));
        Ok(outputs([
            ("scene", Value::Str(if amount < 0.5 { a.name.clone() } else { b.name.clone() })),
            ("status", Value::Str(status)),
        ]))
    }

    /// `dispose: release`.
    fn release_overrides(&mut self) -> Vec<(String, String)> {
        self.key.clear();
        std::mem::take(&mut self.keys)
            .into_iter()
            .flat_map(|(node, ids)| ids.into_iter().map(move |id| (node.clone(), id)))
            .collect()
    }
}

pub const NODES: &[Ported] = &[Ported::new::<SceneMorph>("scene-morph")
    .by_flows("it reads the flow's scenes and nodes, which its TypeScript test fakes")];
