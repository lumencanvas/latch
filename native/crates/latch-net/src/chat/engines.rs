//! packages/engine-ts/src/executors/chatEngines.ts: the LLM nodes' engines besides WebLLM. **Your endpoint** is an
//! AI Endpoint connection (a server such as Ollama or llama-server, or a hosted API), whose host
//! holds the key; **Chrome's built-in model** (the Prompt API) is the page's: no native host has one.

use super::runs::{ChatRuns, GenState, Status};
use super::webllm::WebLlm;
use latch_core::Ctx;
use latch_core::gfx::texture_name;
use latch_value::{Map, Value};

/// `LlmEngine`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Engine {
    /// This GPU: WebLLM ([`super::webllm::WebLlm`]).
    Gpu,
    Chrome,
    Endpoint,
}

/// `engineOf(ctx)`: the Engine control, anything unknown being this GPU.
pub fn engine_of(ctx: &Ctx<'_>) -> Engine {
    match ctx.control("engine") {
        Value::Str(s) if s == "chrome" => Engine::Chrome,
        Value::Str(s) if s == "endpoint" => Engine::Endpoint,
        _ => Engine::Gpu,
    }
}

/// `noEndpointMessage(ctx)`: none chosen, or one chosen that the host doesn't have as an AI
/// Endpoint.
pub fn no_endpoint_message(ctx: &Ctx<'_>) -> &'static str {
    if ctx.control("endpoint").truthy() {
        "The AI Endpoint isn't connected: connect it in Connections"
    } else {
        "Choose an AI Endpoint connection"
    }
}

/// Why Chrome's built-in model can't start.
const NO_BUILT_IN: &str = "This browser has no built-in model (Chrome's Prompt API)";

/// `ChatRequest`.
pub struct ChatRequest {
    pub prompt: String,
    pub system: Option<String>,
    /// `Math.floor` of the control: any number, NaN included.
    pub max_tokens: f64,
    /// As the node read it (the TypeScript's cast checks nothing).
    pub temperature: Value,
    pub schema: Option<Value>,
    /// An image for the endpoint's vision model, as wired.
    pub image: Value,
    /// A whole conversation, sent instead of `system` and `prompt`.
    pub messages: Option<Vec<Value>>,
}

/// `isSupportedImageInput`: a texture, or what the app would read as a picture (ImageData, a
/// canvas, a video, a WebGL texture).
fn is_image(v: &Value) -> bool {
    texture_name(v).is_some()
        || matches!(v, Value::Opaque(name) if ["ImageData", "HTMLCanvasElement", "HTMLVideoElement", "WebGLTexture"].contains(&name.as_str()))
}

fn message(role: &str, content: &str) -> Value {
    let mut m = Map::new();
    m.insert("role".into(), Value::from(role));
    m.insert("content".into(), Value::from(content));
    Value::object(m)
}

/// `startOnEngine(ctx, engine, req)`: starts a reply on the node's engine; why it can't, or `None`
/// when it started.
pub fn start_on_engine(ctx: &mut Ctx<'_>, engine: Engine, req: ChatRequest) -> Option<String> {
    let messages = req.messages.unwrap_or_else(|| {
        let mut m = Vec::new();
        if let Some(system) = req.system.as_deref().filter(|s| !s.is_empty()) {
            m.push(message("system", system));
        }
        m.push(message("user", &req.prompt));
        m
    });
    let mut opts = Map::new();
    opts.insert("maxTokens".into(), Value::Num(req.max_tokens));
    opts.insert("temperature".into(), req.temperature);
    if let Some(schema) = req.schema {
        opts.insert("schema".into(), schema);
    }

    if engine == Engine::Chrome {
        if !ctx.net().is_some_and(|n| n.has_built_in_model()) {
            return Some(NO_BUILT_IN.into());
        }
        let node = ctx.node_id;
        let (runs, net, _) = ctx.shared_net::<ChatRuns>();
        let net = net.expect("a built-in model without a host");
        runs.begin(node, net);
        let reply = net.built_in_stream(&Value::array(messages), &Value::object(opts));
        runs.started(node, reply);
        return None;
    }
    let found = ctx.connection_from("endpoint", Some("ai-endpoint")).is_some_and(|c| c.ai_endpoint().is_some());
    if !found {
        return Some(no_endpoint_message(ctx).into());
    }
    // Found by that id just now, so it is a non-empty string.
    let Value::Str(id) = ctx.read("endpoint") else { unreachable!("an endpoint found by a non-string id") };
    let node = ctx.node_id;
    let (runs, net, _) = ctx.shared_net::<ChatRuns>();
    let net = net.expect("a connection found without a network");
    if !req.image.is_nullish() && is_image(&req.image) {
        // The picture as a JPEG, asked about with the prompt: one answer, not a stream.
        let Some(url) = latch_nodes_pure::ai::infer::picture_url(net, &req.image) else {
            return Some("Couldn't read the image".into());
        };
        runs.begin(node, net);
        let mut ask = Map::new();
        ask.insert("maxTokens".into(), Value::Num(req.max_tokens));
        ask.insert("temperature".into(), opts.get("temperature").cloned().unwrap_or(Value::Undefined));
        // `system || undefined`, as the LLM sends it (the only node that sends a picture).
        ask.insert("system".into(), req.system.filter(|s| !s.is_empty()).map_or(Value::Undefined, Value::Str));
        let reply =
            net.connection(id).and_then(|c| c.ai_endpoint()).map(|a| a.ask(&url, &req.prompt, &Value::object(ask)));
        if let Some(reply) = reply {
            runs.started_ask(node, reply);
        }
        return None;
    }
    runs.begin(node, net);
    let reply = net
        .connection(id)
        .and_then(|c| c.ai_endpoint())
        .map(|a| a.stream(&Value::array(messages), &Value::object(opts)));
    if let Some(reply) = reply {
        runs.started(node, reply);
    }
    None
}

/// `stopReply(nodeId)`: the node's reply stopped, whichever engine is writing it; what it had stays.
pub fn stop_reply(ctx: &mut Ctx<'_>) {
    let node = ctx.node_id;
    let (service, net, _) = ctx.shared_net::<WebLlm>();
    service.interrupt(node, net);
    let (runs, net, _) = ctx.shared_net::<ChatRuns>();
    if let Some(net) = net {
        runs.stop(node, net);
    }
}

/// `engineState(ctx, engine)`: the node's reply state on a non-WebLLM engine. Chrome's, never
/// started, is unsupported where the browser has none.
pub fn engine_state(ctx: &mut Ctx<'_>, engine: Engine) -> GenState {
    let node = ctx.node_id;
    let (runs, net, _) = ctx.shared_net::<ChatRuns>();
    let mut s = runs.state(node, net);
    if engine == Engine::Chrome && s.status == Status::Idle && !ctx.net().is_some_and(|n| n.has_built_in_model()) {
        s.status = Status::Unsupported;
    }
    s
}
