//! What a live host needs to run an AI Endpoint connection's chat, apart from who runs it: the
//! chat itself is the app's code in QuickJS (`latch_code::ai_endpoint`, which this crate can't
//! depend on), sending its requests through the host's HTTP (`live`'s, or a scripted one in the
//! adapter vectors). The host hands each reply a number, as it does publishes and fetches.

use latch_core::net::{ChatStep, Ticket};
use latch_value::Value;
use std::sync::Arc;

/// A response body read as the server sends it.
pub trait BodyReader: Send {
    /// The next bytes, waiting for them; `None` at the body's end; the error's message if the
    /// connection broke.
    fn next(&mut self) -> Result<Option<Vec<u8>>, String>;
}

/// The host's HTTP, for a chat's requests: what `fetch` does with a streamed body.
pub trait StreamingPost: Send + Sync {
    /// Send a request and wait for its response's head: its status and its body to read. `Err`:
    /// no response (what `fetch` rejects with: "Failed to fetch").
    fn post(
        &self,
        url: &str,
        method: &str,
        headers: &[(String, String)],
        body: &str,
    ) -> Result<(u16, Box<dyn BodyReader>), String>;
}

/// One AI Endpoint connection's chat (AiEndpointAdapter's `stream`), its replies numbered by the
/// host.
pub trait ChatConnection: Send {
    /// Start reply `reply`: `messages` and `opts` as the node gave them.
    fn stream(&mut self, reply: Ticket, messages: &Value, opts: &Value);
    /// What reply `reply` brought since last asked, in order: its text, then its end or failure.
    fn take(&mut self, reply: Ticket) -> Vec<ChatStep>;
    /// Reply `reply`'s signal aborted: nothing more comes from it.
    fn abort(&mut self, reply: Ticket);
}

/// What makes a connection's chat from its config (the app's `AiEndpointConfig`).
pub trait ChatHost: Send + Sync {
    fn connect(&self, config: &Value, transport: Arc<dyn StreamingPost>) -> Box<dyn ChatConnection>;
}

/// A host without a chat: every reply fails, saying so.
#[derive(Debug, Default)]
pub struct NoChat {
    replies: Vec<Ticket>,
}

/// What a reply on [`NoChat`] says.
pub const NO_CHAT: &str = "This host can't run an AI Endpoint";

impl ChatConnection for NoChat {
    fn stream(&mut self, reply: Ticket, _messages: &Value, _opts: &Value) {
        self.replies.push(reply);
    }

    fn take(&mut self, reply: Ticket) -> Vec<ChatStep> {
        let Some(i) = self.replies.iter().position(|r| *r == reply) else { return Vec::new() };
        self.replies.remove(i);
        vec![ChatStep::Failed(NO_CHAT.into())]
    }

    fn abort(&mut self, reply: Ticket) {
        self.replies.retain(|r| *r != reply);
    }
}

/// Images go only to OpenAI-style servers (the adapter's refusal).
pub const ASK_NEEDS_OPENAI: &str = "Images go to OpenAI-style endpoints (Ollama, llama-server, LM Studio, vLLM)";

/// AiEndpointAdapter's `ask(imageUrl, question, opts)`: one OpenAI-style request with the picture
/// as an `image_url` part, not streamed, waited for; its answer's text, trimmed. Errors as the
/// adapter throws them, the key scrubbed out of what the server echoes. What differs: an answer
/// that isn't JSON fails in words of ours, not `res.json()`'s SyntaxError, and content that isn't
/// a string is an empty answer where `.trim()` would throw.
pub fn ask(
    config: &Value,
    transport: &dyn StreamingPost,
    image_url: &str,
    question: &str,
    opts: &Value,
) -> Result<String, String> {
    use latch_value::Map;
    let field = |v: &Value, k: &str| match v {
        Value::Object(o) => o.get(k).cloned().unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    };
    let text = |v: Value| match v {
        Value::Str(s) => s,
        _ => String::new(),
    };
    if text(field(config, "api")) != "openai" {
        return Err(ASK_NEEDS_OPENAI.into());
    }
    let key = text(field(config, "apiKey"));
    let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
    if !key.is_empty() {
        headers.push(("authorization".into(), format!("Bearer {key}")));
    }
    let mut body = Map::new();
    body.insert("model".into(), field(config, "model"));
    body.insert("stream".into(), Value::Bool(false));
    let max = field(opts, "maxTokens");
    body.insert("max_tokens".into(), if max.is_nullish() { Value::Num(256.0) } else { max });
    let temperature = field(opts, "temperature");
    if !matches!(temperature, Value::Undefined) {
        body.insert("temperature".into(), temperature);
    }
    let mut messages = Vec::new();
    let system = field(opts, "system");
    if system.truthy() {
        let mut m = Map::new();
        m.insert("role".into(), Value::Str("system".into()));
        m.insert("content".into(), system);
        messages.push(Value::object(m));
    }
    let part = |kind: &str, k: &str, v: Value| {
        let mut p = Map::new();
        p.insert("type".into(), Value::Str(kind.into()));
        p.insert(k.into(), v);
        Value::object(p)
    };
    let mut url = Map::new();
    url.insert("url".into(), Value::Str(image_url.into()));
    let mut user = Map::new();
    user.insert("role".into(), Value::Str("user".into()));
    user.insert(
        "content".into(),
        Value::array(vec![
            part("text", "text", Value::Str(question.into())),
            part("image_url", "image_url", Value::object(url)),
        ]),
    );
    messages.push(Value::object(user));
    body.insert("messages".into(), Value::array(messages));
    let base = text(field(config, "baseUrl"));
    let endpoint = format!("{}/chat/completions", base.trim_end_matches('/'));
    let json = latch_value::json::stringify(&Value::object(body)).unwrap_or_default();
    let (status, mut reader) = transport.post(&endpoint, "POST", &headers, &json)?;
    let mut bytes = Vec::new();
    while let Some(chunk) = reader.next()? {
        bytes.extend(chunk);
    }
    let answer = latch_core::net::body_text(&bytes);
    let scrub = |t: String| if key.is_empty() { t } else { t.replace(&key, "\u{2022}\u{2022}\u{2022}\u{2022}") };
    if !(200..300).contains(&status) {
        let head = String::from_utf16_lossy(&answer.encode_utf16().take(200).collect::<Vec<u16>>());
        return Err(scrub(format!("The endpoint answered {status}: {head}")));
    }
    let parsed = latch_value::json::parse(&answer).map_err(|_| "the endpoint's answer isn't JSON".to_owned())?;
    let content = match field(&parsed, "choices") {
        Value::Array(a) => a.first().map(|c| field(&field(c, "message"), "content")).unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    };
    Ok(latch_value::number::js_trim(&text(content)).to_owned())
}

#[cfg(test)]
mod ask_tests {
    use super::{BodyReader, StreamingPost, ask};
    use latch_value::{Map, Value};
    use std::sync::Mutex;

    /// A request: its URL, headers and body.
    type Sent = (String, Vec<(String, String)>, String);

    /// A server that answers every request with `status` and `body`, keeping what it was sent.
    struct Server {
        status: u16,
        body: &'static str,
        sent: Mutex<Vec<Sent>>,
    }
    struct Once(Option<Vec<u8>>);
    impl BodyReader for Once {
        fn next(&mut self) -> Result<Option<Vec<u8>>, String> {
            Ok(self.0.take())
        }
    }
    impl StreamingPost for Server {
        fn post(
            &self,
            url: &str,
            _: &str,
            headers: &[(String, String)],
            body: &str,
        ) -> Result<(u16, Box<dyn BodyReader>), String> {
            self.sent.lock().unwrap().push((url.into(), headers.to_vec(), body.into()));
            Ok((self.status, Box::new(Once(Some(self.body.as_bytes().to_vec())))))
        }
    }
    fn obj(pairs: &[(&str, Value)]) -> Value {
        let mut m = Map::new();
        for (k, v) in pairs {
            m.insert((*k).into(), v.clone());
        }
        Value::object(m)
    }
    fn config(api: &str) -> Value {
        obj(&[
            ("api", Value::Str(api.into())),
            ("baseUrl", Value::Str("http://localhost:11434/v1//".into())),
            ("apiKey", Value::Str("sk-1".into())),
            ("model", Value::Str("gemma".into())),
        ])
    }

    #[test]
    fn asks_as_the_adapter_does() {
        let server = Server {
            status: 200,
            body: r#"{"choices":[{"message":{"content":"  A cat. "}}]}"#,
            sent: Mutex::default(),
        };
        let opts = obj(&[
            ("maxTokens", Value::Num(40.0)),
            ("temperature", Value::Undefined),
            ("system", Value::Str("Be brief".into())),
        ]);
        assert_eq!(ask(&config("openai"), &server, "data:image/jpeg;base64,x", "What?", &opts), Ok("A cat.".into()));
        let sent = server.sent.lock().unwrap();
        assert_eq!(sent[0].0, "http://localhost:11434/v1/chat/completions");
        assert!(sent[0].1.contains(&("authorization".into(), "Bearer sk-1".into())));
        assert_eq!(
            sent[0].2,
            r#"{"model":"gemma","stream":false,"max_tokens":40,"messages":[{"role":"system","content":"Be brief"},{"role":"user","content":[{"type":"text","text":"What?"},{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,x"}}]}]}"#
        );
    }

    #[test]
    fn refusals_and_failures() {
        let server = Server { status: 500, body: "bad key sk-1", sent: Mutex::default() };
        assert_eq!(
            ask(&config("anthropic"), &server, "u", "q", &Value::Undefined),
            Err(super::ASK_NEEDS_OPENAI.into())
        );
        assert_eq!(
            ask(&config("openai"), &server, "u", "q", &Value::Undefined),
            Err("The endpoint answered 500: bad key \u{2022}\u{2022}\u{2022}\u{2022}".into())
        );
        let body = server.sent.lock().unwrap()[0].2.clone();
        assert!(body.contains(r#""max_tokens":256"#), "{body}");
    }
}
