//! Agent's runs (`host/agents.ts`).

use super::js::{get, items, num, object, text};
use crate::bridge::to_value;
use latch_core::host::{AgentAsk, AgentBrain, AgentHost, AgentNews};
use latch_core::net::Ticket;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type AgentsHost;

    #[wasm_bindgen(method, js_name = start)]
    fn js_start(this: &AgentsHost, ask: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = news)]
    fn js_news(this: &AgentsHost, run: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = stop)]
    fn js_stop(this: &AgentsHost, run: f64);
}

// SAFETY: the page's one thread.
unsafe impl Send for AgentsHost {}

impl AgentHost for AgentsHost {
    fn start(&mut self, ask: &AgentAsk<'_>) -> Ticket {
        let (endpoint, missing) = match ask.brain {
            AgentBrain::BuiltIn => (None, None),
            AgentBrain::Endpoint(id) => (Some(id), None),
            AgentBrain::Missing(why) => (None, Some(why)),
        };
        self.js_start(&object([
            ("owner", ask.owner.into()),
            ("goal", ask.goal.into()),
            ("confirm", ask.confirm.into()),
            ("mayEdit", ask.may_edit.into()),
            ("calls", ask.calls.into()),
            ("endpoint", endpoint.into()),
            ("missing", missing.into()),
        ])) as Ticket
    }

    fn news(&mut self, run: Ticket) -> Vec<AgentNews> {
        items(&self.js_news(run as f64))
            .map(|n| {
                let has = |k: &str| !get(&n, k).is_undefined();
                if has("status") {
                    AgentNews::Status(text(&n, "status"))
                } else if has("said") {
                    AgentNews::Said(text(&n, "said"))
                } else if has("step") {
                    AgentNews::Step(to_value(&get(&n, "step")))
                } else {
                    AgentNews::Ended { how: text(&n, "ended"), at: num(&n, "at") }
                }
            })
            .collect()
    }

    fn stop(&mut self, run: Ticket) {
        self.js_stop(run as f64);
    }
}
