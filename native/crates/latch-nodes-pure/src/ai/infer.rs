//! `runModelInference` (registry/ai/shared.ts): the one-shot model nodes' run. The model is never
//! loaded here: one that isn't is asked for ([`Net::ai_model_need`]) and is the error (or Loading,
//! while it downloads). A run is a worker call ([`Net::ai_infer`]) that lands between frames; its
//! answer (or error) is kept for the node, Done pulses for the frame after, and Loading holds while
//! one is out. The state is the AI module's ([`AiModule`]).

use super::depth::AiModule;
use latch_core::net::{AiModel, Net};
use latch_core::{Ctx, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::to_js_string;

const NOT_LOADED: &str = "Model not loaded. Open AI Model Manager to load.";

/// `InferenceState`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    NotLoaded,
    Idle,
    Running,
    Ready,
}

/// `InferenceOutcome`.
pub struct Outcome {
    pub result: Option<Value>,
    pub state: State,
    pub started: bool,
}

/// What a node runs: the node, its model ('' the default), its task, the worker method, and its
/// own message for a model not loaded.
pub struct Ask<'a> {
    pub node: &'a str,
    pub model: &'a str,
    pub task: &'a str,
    pub method: &'a str,
    pub not_loaded: Option<&'a str>,
}

/// The `model` control: '' for the task's default.
pub fn model_id(ctx: &Ctx<'_>) -> String {
    match ctx.control("model") {
        v if v.truthy() => to_js_string(v),
        _ => String::new(),
    }
}

impl AiModule {
    /// The runs that landed: each operation's continuation, in the order asked (before any node
    /// reads the cache, as the browser's run when the worker's message comes).
    pub(super) fn settle_inferences(&mut self, net: &mut dyn Net) {
        for (node, ticket) in std::mem::take(&mut self.inferring) {
            let Some(answer) = net.ai_infer_answer(ticket) else {
                self.inferring.push((node, ticket));
                continue;
            };
            if !self.disposed.contains(&node) {
                let c = self.cached(&node);
                match answer {
                    Ok(value) => {
                        c.result = Some(value);
                        c.error = None;
                        c.done = true;
                    }
                    Err(message) => c.error = Some(message),
                }
            }
            self.pending.remove(&node);
        }
    }

    /// `triggerFired(nodeId, trigger)`, busy while the node's run is out.
    pub(super) fn trigger_fired(&mut self, id: &str, trigger: &Value) -> bool {
        let busy = self.pending.contains(id);
        self.cached(id).live.trigger_fired(trigger, busy)
    }
}

/// `runModelInference(ctx, outputs, opts)`: `args` are what the worker method gets, made only for
/// a run.
pub fn run(
    module: &mut AiModule,
    net: &mut dyn Net,
    out: &mut Outputs,
    ask: &Ask<'_>,
    should_run: bool,
    args: impl FnOnce() -> Vec<Value>,
) -> Outcome {
    let (id, model) = (ask.node, ask.model);
    let result = module.cached(id).result.clone();
    let mut emit = |module: &mut AiModule, net: &mut dyn Net, loading: bool, error: Option<String>| {
        out.insert("loading".into(), Value::Bool(loading));
        out.insert("progress".into(), Value::Num(net.ai_model_progress(ask.task, model)));
        let c = module.cached(id);
        let done = std::mem::take(&mut c.done);
        out.insert("done".into(), Value::Bool(done));
        out.insert("error".into(), Value::Str(error.unwrap_or_default()));
    };

    let state = net.ai_model(ask.task, model);
    if state != AiModel::Loaded {
        net.ai_model_need(id, Some((ask.task, model)));
        let downloading = state == AiModel::Loading;
        let message = (!downloading).then(|| ask.not_loaded.unwrap_or(NOT_LOADED).to_owned());
        emit(module, net, downloading, message);
        return Outcome { result, state: State::NotLoaded, started: false };
    }
    net.ai_model_need(id, None);

    if module.pending.contains(id) {
        emit(module, net, true, None);
        return Outcome { result, state: State::Running, started: false };
    }

    if !should_run {
        let error = module.cached(id).error.clone();
        emit(module, net, false, error);
        let state = if result.is_some() { State::Ready } else { State::Idle };
        return Outcome { result, state, started: false };
    }

    let ticket = net.ai_infer(ask.task, model, ask.method, &args());
    module.inferring.push((id.to_owned(), ticket));
    module.pending.insert(id.to_owned());
    emit(module, net, true, None);
    Outcome { result, state: State::Running, started: true }
}

/// The module and host for an inference node, its runs that landed settled first.
pub fn module<'a>(ctx: &'a mut Ctx<'_>, node: &str) -> Result<(&'a mut AiModule, &'a mut dyn Net), NodeError> {
    let (module, net, _) = ctx.shared_net::<AiModule>();
    let Some(net) = net else { return Err(NodeError::new(format!("{node} runs with a host"))) };
    module.settle_inferences(net);
    Ok((module, net))
}
