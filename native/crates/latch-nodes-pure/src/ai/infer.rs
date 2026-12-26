//! `runModelInference` (registry/ai/shared.ts): the one-shot model nodes' run. The model is never
//! loaded here: one that isn't is asked for ([`Net::ai_model_need`]) and is the error (or Loading,
//! while it downloads). A run is a worker call ([`Net::ai_infer`]) that lands between frames; its
//! answer (or error) is kept for the node, Done pulses for the frame after, and Loading holds while
//! one is out. The state is the AI module's ([`AiModule`]).

use super::depth::{AiModule, Read, read_back, supported};
use latch_core::net::{AiModel, ChatStep, Net, Ticket};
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

/// What a node runs: the node, its model ('' the default), its task, and its own message for a
/// model not loaded.
pub struct Ask<'a> {
    pub node: &'a str,
    pub model: &'a str,
    pub task: &'a str,
    pub not_loaded: Option<&'a str>,
    /// On an AI Endpoint (`remote`): no model of this device's to wait for.
    pub remote: bool,
}

/// Which call a run went out on, so its answer is asked of the same one.
#[derive(Clone, PartialEq, Debug)]
pub enum Via {
    /// [`Net::ai_infer`]: a worker method.
    Infer,
    /// [`Net::ai_detect`]: `detectObjects`.
    Detect,
    /// An AI Endpoint's `ask` (`endpointRequest`): a reply read as a chat's, its text so far.
    Ask(String),
    /// It failed before it went out (`askEndpoint`'s "Couldn't read the image"): its message.
    Failed(String),
}

/// A run in flight: the node, its answer's ticket, which call, and when it started (an ask's
/// timeout counts from there).
#[derive(Debug)]
pub struct Running {
    pub node: String,
    pub ticket: Ticket,
    pub via: Via,
    pub started_at: f64,
}

/// `ENDPOINT_TIMEOUT_MS`: an ask with no answer by then is aborted.
pub const ENDPOINT_TIMEOUT_MS: f64 = 120_000.0;
/// What an aborted fetch rejects with: `abort()`'s reason (Stop, delete).
pub const ABORTED: &str = "This operation was aborted";

/// A worker method's run ([`Net::ai_infer`]), for [`run`].
pub fn worker<'a>(
    ask: &'a Ask<'a>,
    method: &'a str,
    args: impl FnOnce() -> Vec<Value> + 'a,
) -> impl FnOnce(&mut dyn Net) -> (Ticket, Via) + 'a {
    move |net| (net.ai_infer(ask.task, ask.model, method, &args()), Via::Infer)
}

/// `askEndpoint(nodeId, handle, image, question, maxTokens)`: the picture as a JPEG, asked of the
/// connection `endpoint` (one the node found just now).
pub(crate) fn endpoint<'a>(
    endpoint: &'a str,
    image: &'a Value,
    read: Option<&'a Read>,
    question: &'a Value,
    max_tokens: Value,
) -> impl FnOnce(&mut dyn Net) -> (Ticket, Via) + 'a {
    move |net| {
        let Some(url) = read.and_then(|r| image_data_url(net, image, r)) else {
            return (0, Via::Failed("Couldn't read the image".into()));
        };
        let mut opts = latch_value::Map::new();
        opts.insert("maxTokens".into(), max_tokens);
        let question = match question {
            Value::Str(q) => q.clone(),
            other => latch_value::number::to_js_string(other),
        };
        let asked = net
            .connection(endpoint)
            .and_then(|c| c.ai_endpoint())
            .map(|a| a.ask(&url, &question, &Value::Object(opts.into())));
        match asked {
            Some(t) => (t, Via::Ask(String::new())),
            None => (0, Via::Failed("Couldn't read the image".into())),
        }
    }
}

/// `imageDataUrl(input)` of a picture as wired (a texture, a canvas, a video): read, then as
/// [`image_data_url`]. `None` when it can't be read.
pub fn picture_url(net: &mut dyn Net, image: &Value) -> Option<String> {
    let read = super::depth::read_back(net, image)?;
    image_data_url(net, image, &read)
}

/// `imageDataUrl(image)`: the picture at most 1024 px on its longer side, as a JPEG at 0.85 (a
/// canvas of the picture drawn onto one of that size). A video's read draws the video itself.
pub(crate) fn image_data_url(net: &mut dyn Net, image: &Value, read: &Read) -> Option<String> {
    use latch_core::canvas::Op;
    use latch_value::number::{js_max, js_min, js_round};
    let (w, h) = (f64::from(read.width), f64::from(read.height));
    let k = js_min(1.0, 1024.0 / js_max(w, h));
    let (ow, oh) = (js_round(w * k), js_round(h * k));
    let g = net.gfx()?;
    let out = g.canvas_new("")?;
    let source = if read.pixels.is_some() { image.clone() } else { read.image.clone() };
    g.canvas_draw(out, &[Op::Width(ow), Op::Height(oh), Op::DrawImage(source, 0.0, 0.0, ow, oh)]);
    let url = if ow == 0.0 || oh == 0.0 { None } else { g.canvas_jpeg_url(out, ow as u32, oh as u32, 0.85) };
    g.canvas_free(out);
    Some(url.unwrap_or_else(|| "data:,".into()))
}

/// `imageForInference(ctx, task, image, due, fired)`: the picture read back for a run that's due,
/// none while one is out or the model isn't loaded (a press then waits for it).
pub(crate) fn image_for_inference(
    module: &mut AiModule,
    net: &mut dyn Net,
    ask: &Ask<'_>,
    image: &Value,
    due: bool,
    fired: bool,
) -> Option<Read> {
    if !due || !image.truthy() || module.pending.contains(ask.node) {
        return None;
    }
    if !ask.remote && net.ai_model(ask.task, ask.model) != AiModel::Loaded {
        if fired {
            module.cached(ask.node).live.queue();
        }
        return None;
    }
    if !supported(image) {
        return None;
    }
    read_back(net, image)
}

/// A read picture as a worker method gets it: its texture (or read), and size.
pub(crate) fn image_arg(read: &Read) -> Value {
    let mut m = latch_value::Map::new();
    m.insert("image".into(), read.image.clone());
    m.insert("width".into(), Value::Num(f64::from(read.width)));
    m.insert("height".into(), Value::Num(f64::from(read.height)));
    Value::Object(m.into())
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
    pub(super) fn settle_inferences(&mut self, net: &mut dyn Net, now: f64) {
        for mut run in std::mem::take(&mut self.inferring) {
            let answer = match &mut run.via {
                Via::Infer => net.ai_infer_answer(run.ticket),
                Via::Detect => net.ai_detect_answer(run.ticket),
                Via::Failed(m) => Some(Err(std::mem::take(m))),
                Via::Ask(text) => {
                    let mut end = None;
                    for step in net.chat(run.ticket) {
                        match step {
                            ChatStep::Text(t) => text.push_str(&t),
                            ChatStep::End => end = Some(Ok(Value::Str(std::mem::take(text)))),
                            ChatStep::Failed(m) => end = Some(Err(m)),
                        }
                    }
                    if end.is_none() && now - run.started_at >= ENDPOINT_TIMEOUT_MS {
                        net.chat_abort(run.ticket);
                        end = Some(Err(format!("no answer from the endpoint in {} s", ENDPOINT_TIMEOUT_MS / 1000.0)));
                    }
                    end
                }
            };
            let Some(answer) = answer else {
                self.inferring.push(run);
                continue;
            };
            let node = run.node;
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

/// `runModelInference(ctx, outputs, opts)`: `start` sends the run (only for one).
pub fn run(
    module: &mut AiModule,
    net: &mut dyn Net,
    out: &mut Outputs,
    ask: &Ask<'_>,
    should_run: bool,
    now: f64,
    start: impl FnOnce(&mut dyn Net) -> (Ticket, Via),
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

    let state = if ask.remote { AiModel::Loaded } else { net.ai_model(ask.task, model) };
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

    let (ticket, via) = start(net);
    module.inferring.push(Running { node: id.to_owned(), ticket, via, started_at: now });
    module.pending.insert(id.to_owned());
    emit(module, net, true, None);
    Outcome { result, state: State::Running, started: true }
}

/// The module and host for an inference node, its runs that landed settled first, and the time
/// since Play in ms (an ask's timeout counts on it: the page's `setTimeout`, which reads no clock
/// a node logs; Stop aborts every ask, so the reset at Play loses none).
pub fn module<'a>(ctx: &'a mut Ctx<'_>, node: &str) -> Result<(&'a mut AiModule, &'a mut dyn Net, f64), NodeError> {
    let now = ctx.total_time * 1000.0;
    let (module, net, _) = ctx.shared_net::<AiModule>();
    let Some(net) = net else { return Err(NodeError::new(format!("{node} runs with a host"))) };
    module.settle_inferences(net, now);
    Ok((module, net, now))
}

impl AiModule {
    /// `abortEndpoint(node)` (all, with none): each ask still out aborted, rejecting with the
    /// abort's reason.
    pub(super) fn abort_asks(&mut self, net: &mut dyn Net, node: Option<&str>) {
        for run in &mut self.inferring {
            if node.is_some_and(|n| n != run.node) || !matches!(run.via, Via::Ask(_)) {
                continue;
            }
            net.chat_abort(run.ticket);
            run.via = Via::Failed(ABORTED.into());
        }
    }
}
