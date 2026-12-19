//! An AI Endpoint connection's chat for a live host ([`QuickJsChat`]): the app's own code, its
//! `services/connections/adapters/aiEndpointChat.ts` and `@hackbuild/chat`'s remote engines (an
//! OpenAI-style server or Anthropic's Messages API, over server-sent events), bundled into
//! `ai_endpoint.js` and run in QuickJS. Each connection has one runtime on a thread of its own, as
//! the app's adapter keeps one engine per connection (a schema its server refused stays off).
//!
//! The runtime gets what the browser would give the chat code (`ai_endpoint.entry.js`): `fetch`,
//! whose requests the host's [`StreamingPost`] sends, each on a thread that hands the response and
//! each read of its body back to the runtime's thread as they come; `TextDecoder`'s UTF-8; and a
//! URL's host. The thread runs the runtime's jobs after each, so replies on one connection go on
//! side by side, as they do in a page. tests/unit/vectors/adapters.test.ts records the app's
//! adapter streaming scripted replies; `latch-nodes/tests/adapters.rs` replays them here and checks
//! the requests sent, the text streamed and how each reply ended.
//!
//! What differs, on purpose: a connection broken mid-reply fails with "network error", which is
//! not Chrome's wording for every case; an abort stops reading at the next bytes the server sends
//! (then drops the connection, which stops the server's generation).

use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;

use latch_core::net::{ChatStep, Ticket};
use latch_net::chat::host::{ChatConnection, ChatHost, StreamingPost};
use latch_value::Value;
use rquickjs::{Ctx as Js, Function, Object, TypedArray};

use crate::js::{bridge, message, runtime, to_js};

/// Each connection's heap.
pub const MEMORY_LIMIT: usize = 64 << 20;

const BUNDLE: &str = include_str!("ai_endpoint.js");

/// The chat a live host gives its AI Endpoint connections.
#[derive(Debug, Default, Clone, Copy)]
pub struct QuickJsChat;

impl ChatHost for QuickJsChat {
    fn connect(&self, config: &Value, transport: Arc<dyn StreamingPost>) -> Box<dyn ChatConnection> {
        Box::new(Connection::new(config.clone(), transport))
    }
}

/// What the connection's thread is told.
enum Msg {
    Start {
        reply: Ticket,
        messages: Value,
        opts: Value,
    },
    Abort(Ticket),
    /// What request `id` got: its response, bytes of its body, the body's end, or a failure.
    Io {
        id: u64,
        io: Io,
    },
    Close,
}

enum Io {
    Head(u16),
    Bytes(Vec<u8>),
    End,
    Fail(String),
}

/// What the replies brought and the nodes haven't taken, and which the nodes aborted. Shared by
/// the connection's thread, its requests' threads and the host.
#[derive(Default)]
struct Replies {
    steps: HashMap<Ticket, Vec<ChatStep>>,
    aborted: HashSet<Ticket>,
}

type Shared = Arc<Mutex<Replies>>;

fn lock(r: &Shared) -> std::sync::MutexGuard<'_, Replies> {
    r.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One connection's chat: its thread and what its replies brought.
struct Connection {
    tx: Sender<Msg>,
    replies: Shared,
    thread: Option<JoinHandle<()>>,
}

impl Connection {
    fn new(config: Value, transport: Arc<dyn StreamingPost>) -> Connection {
        let (tx, rx) = channel();
        let replies = Shared::default();
        let thread = {
            let (tx, replies) = (tx.clone(), replies.clone());
            std::thread::Builder::new()
                .name("latch-ai-endpoint".into())
                .spawn(move || run(&config, &transport, &rx, &tx, &replies))
                .ok()
        };
        Connection { tx, replies, thread }
    }
}

impl ChatConnection for Connection {
    fn stream(&mut self, reply: Ticket, messages: &Value, opts: &Value) {
        lock(&self.replies).steps.insert(reply, Vec::new());
        if self.tx.send(Msg::Start { reply, messages: messages.clone(), opts: opts.clone() }).is_err() {
            let mut r = lock(&self.replies);
            r.steps.insert(reply, vec![ChatStep::Failed("the AI Endpoint's runtime stopped".into())]);
        }
    }

    fn take(&mut self, reply: Ticket) -> Vec<ChatStep> {
        let mut r = lock(&self.replies);
        let steps = r.steps.get_mut(&reply).map(std::mem::take).unwrap_or_default();
        if steps.iter().any(|s| !matches!(s, ChatStep::Text(_))) {
            r.steps.remove(&reply);
        }
        steps
    }

    fn abort(&mut self, reply: Ticket) {
        {
            let mut r = lock(&self.replies);
            r.aborted.insert(reply);
            r.steps.remove(&reply);
        }
        let _ = self.tx.send(Msg::Abort(reply));
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        {
            // Requests still reading stop at their next bytes.
            let mut r = lock(&self.replies);
            let all: Vec<Ticket> = r.steps.keys().copied().collect();
            r.aborted.extend(all);
        }
        let _ = self.tx.send(Msg::Close);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// Push a step for `reply`, unless it was aborted: the runtime may say a step between the host's
/// abort and its thread seeing it, which no one would take.
fn step(replies: &Shared, reply: f64, s: ChatStep) {
    let mut r = lock(replies);
    let reply = reply as Ticket;
    if !r.aborted.contains(&reply) {
        r.steps.entry(reply).or_default().push(s);
    }
}

/// The connection's thread: the runtime, the bundle on the connection's config, then each message
/// handled and the jobs it set going run.
fn run(config: &Value, transport: &Arc<dyn StreamingPost>, rx: &Receiver<Msg>, tx: &Sender<Msg>, replies: &Shared) {
    let fail_all = |why: String| {
        for msg in rx.iter() {
            if let Msg::Start { reply, .. } = msg {
                step(replies, reply as f64, ChatStep::Failed(why.clone()));
            } else if let Msg::Close = msg {
                return;
            }
        }
    };
    let Ok((_runtime, context)) = runtime(MEMORY_LIMIT) else {
        return fail_all("the AI Endpoint's runtime couldn't be made".into());
    };
    let made = context.with(|js| -> Result<(), String> {
        let thrown = |e: rquickjs::Error| match e {
            rquickjs::Error::Exception => message(&js.catch()),
            e => e.to_string(),
        };
        install_host(&js, transport, tx, replies).map_err(thrown)?;
        js.eval::<(), _>(BUNDLE).map_err(thrown)?;
        let bridge = bridge(&js).map_err(thrown)?;
        let api: Object = js.globals().get("__latchChat").map_err(thrown)?;
        let configure: Function = api.get("configure").map_err(thrown)?;
        configure.call::<_, ()>((to_js(&js, &bridge, config).map_err(thrown)?,)).map_err(thrown)
    });
    if let Err(why) = made {
        return fail_all(why);
    }
    for msg in rx.iter() {
        if let Msg::Close = msg {
            return;
        }
        context.with(|js| {
            // A call that throws is the chat's own bug; the reply it was for then never ends, as
            // in the app.
            let _ = handle(&js, msg);
            // A job that throws stops the drain; the rest still run.
            while js.drain_jobs().is_err() {}
        });
    }
}

fn handle<'js>(js: &Js<'js>, msg: Msg) -> rquickjs::Result<()> {
    let api: Object = js.globals().get("__latchChat")?;
    match msg {
        Msg::Start { reply, messages, opts } => {
            let bridge = bridge(js)?;
            let start: Function = api.get("start")?;
            start.call::<_, ()>((reply as f64, to_js(js, &bridge, &messages)?, to_js(js, &bridge, &opts)?))
        }
        Msg::Abort(reply) => api.get::<_, Function>("abort")?.call::<_, ()>((reply as f64,)),
        Msg::Io { id, io } => {
            let io_fn: Function = api.get("io")?;
            let id = id as f64;
            match io {
                Io::Head(status) => io_fn.call::<_, ()>((id, "head", f64::from(status))),
                Io::Bytes(bytes) => io_fn.call::<_, ()>((id, "bytes", TypedArray::<u8>::new(js.clone(), bytes)?)),
                Io::End => io_fn.call::<_, ()>((id, "end")),
                Io::Fail(why) => io_fn.call::<_, ()>((id, "fail", why)),
            }
        }
        Msg::Close => Ok(()),
    }
}

/// `__latchChatHost`: what `ai_endpoint.entry.js` asks of the host.
fn install_host<'js>(
    js: &Js<'js>,
    transport: &Arc<dyn StreamingPost>,
    tx: &Sender<Msg>,
    replies: &Shared,
) -> rquickjs::Result<()> {
    let host = Object::new(js.clone())?;
    {
        let (transport, tx, replies) = (transport.clone(), tx.clone(), replies.clone());
        host.set(
            "post",
            Function::new(
                js.clone(),
                move |id: f64, reply: f64, url: String, method: String, headers: Vec<Vec<String>>, body: String| {
                    let headers: Vec<(String, String)> = headers
                        .into_iter()
                        .filter_map(|h| <[String; 2]>::try_from(h).ok())
                        .map(|[k, v]| (k, v))
                        .collect();
                    let (transport, tx, replies) = (transport.clone(), tx.clone(), replies.clone());
                    let id = id as u64;
                    let reply = reply as Ticket;
                    let aborted = move || lock(&replies).aborted.contains(&reply);
                    let _ = std::thread::Builder::new().name("latch-ai-request".into()).spawn(move || {
                        let send = |io| tx.send(Msg::Io { id, io }).is_ok();
                        let mut body = match transport.post(&url, &method, &headers, &body) {
                            Ok((status, body)) => {
                                if !send(Io::Head(status)) {
                                    return;
                                }
                                body
                            }
                            Err(why) => {
                                send(Io::Fail(why));
                                return;
                            }
                        };
                        loop {
                            if aborted() {
                                return;
                            }
                            let io = match body.next() {
                                Ok(Some(bytes)) => Io::Bytes(bytes),
                                Ok(None) => Io::End,
                                Err(why) => Io::Fail(why),
                            };
                            let last = !matches!(io, Io::Bytes(_));
                            if !send(io) || last {
                                return;
                            }
                        }
                    });
                },
            )?,
        )?;
    }
    host.set(
        "utf8",
        Function::new(js.clone(), |bytes: TypedArray<'js, u8>| -> String {
            // SAFETY: the array is read at once, while the runtime's thread holds it.
            let b = unsafe { bytes.as_slice() };
            String::from_utf8_lossy(b).into_owned()
        })?,
    )?;
    host.set("urlHost", Function::new(js.clone(), |u: String| url_host(&u))?)?;
    for (name, kind) in [("text", 0), ("end", 1), ("fail", 2)] {
        let replies = replies.clone();
        host.set(
            name,
            Function::new(js.clone(), move |reply: f64, text: rquickjs::function::Opt<String>| {
                let s = match kind {
                    0 => ChatStep::Text(text.0.unwrap_or_default()),
                    1 => ChatStep::End,
                    _ => ChatStep::Failed(text.0.unwrap_or_default()),
                };
                step(&replies, reply, s);
            })?,
        )?;
    }
    js.globals().set("__latchChatHost", host)
}

/// `new URL(url).host`: the host and a port that isn't the scheme's default; `None` for a URL the
/// WHATWG parser refuses.
fn url_host(u: &str) -> Option<String> {
    let parsed = url::Url::parse(u).ok()?;
    let host = parsed.host_str().unwrap_or_default();
    Some(match parsed.port() {
        Some(p) => format!("{host}:{p}"),
        None => host.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::{QuickJsChat, Shared, lock, step, url_host};
    use latch_core::net::ChatStep;
    use latch_net::chat::host::{BodyReader, ChatConnection, ChatHost, StreamingPost};
    use latch_value::Value;
    use std::sync::mpsc::{Receiver, Sender, channel};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    /// A server the test feeds: each request's body is what the test sends down its channel.
    struct Fed(Mutex<Vec<Receiver<Vec<u8>>>>);

    struct FedBody(Receiver<Vec<u8>>);

    impl BodyReader for FedBody {
        fn next(&mut self) -> Result<Option<Vec<u8>>, String> {
            Ok(self.0.recv().ok())
        }
    }

    impl StreamingPost for Fed {
        fn post(
            &self,
            _: &str,
            _: &str,
            _: &[(String, String)],
            _: &str,
        ) -> Result<(u16, Box<dyn BodyReader>), String> {
            let body = self.0.lock().unwrap().remove(0);
            Ok((200, Box::new(FedBody(body))))
        }
    }

    fn fed(n: usize) -> (Arc<Fed>, Vec<Sender<Vec<u8>>>) {
        let (txs, rxs): (Vec<_>, Vec<_>) = (0..n).map(|_| channel()).unzip();
        (Arc::new(Fed(Mutex::new(rxs))), txs)
    }

    fn data(text: &str) -> Vec<u8> {
        format!("data: {{\"choices\":[{{\"delta\":{{\"content\":\"{text}\"}}}}]}}\n\n").into_bytes()
    }

    /// Take from `reply` until `done` says so, or fail after a while.
    fn until(chat: &mut dyn ChatConnection, reply: u64, done: impl Fn(&[ChatStep]) -> bool) -> Vec<ChatStep> {
        let mut steps = Vec::new();
        let by = Instant::now() + Duration::from_secs(10);
        while !done(&steps) {
            assert!(Instant::now() < by, "reply {reply}: only {steps:?}");
            steps.extend(chat.take(reply));
            std::thread::sleep(Duration::from_millis(1));
        }
        steps
    }

    fn config() -> Value {
        latch_value::json::parse(r#"{"api":"openai","baseUrl":"http://localhost:11434/v1","model":"m"}"#).unwrap()
    }

    /// Two replies on one connection go on side by side; one aborted says nothing more, and its
    /// request stops reading (the connection to the server is dropped) at its next bytes.
    #[test]
    fn an_aborted_reply_stops_and_others_go_on() {
        let (server, bodies) = fed(2);
        let mut chat = QuickJsChat.connect(&config(), server);
        let none = Value::Object(Arc::default());
        chat.stream(1, &latch_value::json::parse(r#"[{"role":"user","content":"a"}]"#).unwrap(), &none);
        bodies[0].send(data("one")).unwrap();
        assert_eq!(until(chat.as_mut(), 1, |s| !s.is_empty()), vec![ChatStep::Text("one".into())]);
        chat.stream(2, &latch_value::json::parse(r#"[{"role":"user","content":"b"}]"#).unwrap(), &none);
        chat.abort(1);
        // Its next bytes arrive; the request then drops the body (and its server's connection).
        bodies[0].send(data("lost")).unwrap();
        let by = Instant::now() + Duration::from_secs(10);
        while bodies[0].send(data("lost")).is_ok() {
            assert!(Instant::now() < by, "the aborted request kept reading");
            std::thread::sleep(Duration::from_millis(1));
        }
        bodies[1].send(data("two")).unwrap();
        bodies[1].send(b"data: [DONE]\n\n".to_vec()).unwrap();
        drop(bodies);
        let steps = until(chat.as_mut(), 2, |s| s.last() == Some(&ChatStep::End));
        assert_eq!(steps, vec![ChatStep::Text("two".into()), ChatStep::End]);
        assert_eq!(chat.take(1), Vec::new());
    }

    #[test]
    fn a_step_said_after_the_abort_is_dropped() {
        let replies = Shared::default();
        lock(&replies).aborted.insert(1);
        step(&replies, 1.0, ChatStep::Text("late".into()));
        step(&replies, 2.0, ChatStep::Text("kept".into()));
        let r = lock(&replies);
        assert!(!r.steps.contains_key(&1));
        assert_eq!(r.steps[&2], vec![ChatStep::Text("kept".into())]);
    }

    /// A connection dropped with a reply still reading ends its thread (nothing waits on it).
    #[test]
    fn a_connection_dropped_mid_reply_ends() {
        let (server, bodies) = fed(1);
        let mut chat = QuickJsChat.connect(&config(), server);
        chat.stream(1, &latch_value::json::parse(r#"[{"role":"user","content":"a"}]"#).unwrap(), &Value::Undefined);
        bodies[0].send(data("one")).unwrap();
        until(chat.as_mut(), 1, |s| !s.is_empty());
        drop(chat);
        drop(bodies);
    }

    /// What `new URL(u).host` gives in V8, for the URLs an endpoint has.
    #[test]
    fn a_urls_host_is_whatwgs() {
        assert_eq!(url_host("http://localhost:11434/v1/chat/completions").as_deref(), Some("localhost:11434"));
        assert_eq!(url_host("https://api.test:443/v1").as_deref(), Some("api.test"));
        assert_eq!(url_host("HTTP://API.Test/x").as_deref(), Some("api.test"));
        assert_eq!(url_host("http://[::1]:8080/").as_deref(), Some("[::1]:8080"));
        assert_eq!(url_host("/v1/chat"), None);
    }
}
