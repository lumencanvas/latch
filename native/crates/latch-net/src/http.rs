//! `http-request`: src/renderer/engine/executors/http.ts (its definition is
//! src/renderer/registry/connectivity/http-request/node.ts).
//!
//! The TypeScript starts a request and returns (fire-and-latch); its promise writes the result
//! into the node's state when it settles. Here the host carries the request and the node asks at
//! the start of each frame whether it ended, which is when the TypeScript node would first show it.

use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::Ported;
use latch_core::trigger::is_high;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_js_string;
use latch_value::{Map, Value, json, object, strict_eq};

/// A request in flight (`:request`), and what reading its end needs.
enum Pending {
    /// Direct URL mode: a fetch, and the timeout its message names.
    Fetch { ticket: Ticket, timeout: Value },
    /// Through a connection's handle.
    Handle(Ticket),
}

/// `httpCache`'s entries for one node.
#[derive(Default)]
struct State {
    /// The latched outputs, unset until a request first ends (`getCached`'s defaults then).
    response: Option<Value>,
    status: Option<Value>,
    error: Option<Value>,
    loading: Option<bool>,
    last_trigger: bool,
    request: Option<Pending>,
}

#[derive(Default)]
pub struct HttpRequest {
    state: State,
}

/// `Settled`: what a request ends with.
struct Settled {
    response: Value,
    status: Value,
    error: Value,
}

impl State {
    /// `latched`.
    fn latched(&self) -> Outputs {
        let mut out = Outputs::new();
        out.insert("response".into(), self.response.clone().unwrap_or(Value::Null));
        out.insert("status".into(), self.status.clone().unwrap_or(Value::Num(0.0)));
        out.insert("error".into(), self.error.clone().unwrap_or(Value::Null));
        out.insert("loading".into(), Value::Bool(self.loading.unwrap_or(false)));
        out
    }

    /// `begin`: in flight from now, Loading on.
    fn begin(&mut self, pending: Pending) {
        self.request = Some(pending);
        self.loading = Some(true);
    }

    /// `begin`'s `.then`: the request's end, latched.
    fn settle(&mut self, settled: Settled) {
        self.request = None;
        self.response = Some(settled.response);
        self.status = Some(settled.status);
        self.error = Some(settled.error);
        self.loading = Some(false);
    }
}

/// `(ctx.inputs.get(id) as T) ?? (ctx.controls.get(id) as T) ?? fallback`, raw.
fn input_or_control(ctx: &Ctx<'_>, id: &str, fallback: Value) -> Value {
    [ctx.input(id), ctx.control(id)].into_iter().find(|v| !v.is_nullish()).cloned().unwrap_or(fallback)
}

/// The own enumerable keys and values a spread (`{ ...v }`) or `Object.keys(v)` sees: an
/// object's entries, an array's or a string's indices; nothing for anything else.
fn own_entries(v: &Value) -> Vec<(String, Value)> {
    match v {
        Value::Object(m) => m.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        Value::Array(items) => items.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        Value::Str(s) => latch_value::jsstr::units(s)
            .into_iter()
            .enumerate()
            .map(|(i, u)| (i.to_string(), Value::Str(String::from_utf16_lossy(&[u]))))
            .collect(),
        _ => Vec::new(),
    }
}

/// The status in an error's message (`/HTTP (\d+)/`), else 0.
fn status_in(message: &str) -> f64 {
    let mut rest = message;
    while let Some(at) = rest.find("HTTP ") {
        let after = &rest[at + 5..];
        let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
        if !digits.is_empty() {
            return digits.parse().unwrap_or(f64::INFINITY);
        }
        rest = &rest[at + 1..];
    }
    0.0
}

/// `directRequest`'s result, from how the host's fetch ended.
fn direct_settled(fetched: Fetched, timeout: &Value) -> Settled {
    let failed =
        |message: String| Settled { response: Value::Null, status: Value::Num(0.0), error: Value::Str(message) };
    match fetched {
        Fetched::Response { status, content_type, text } => {
            let data = if content_type.contains("application/json") {
                match json::parse(&text) {
                    Ok(v) => v,
                    Err(e) => return failed(e),
                }
            } else {
                Value::Str(text)
            };
            let ok = (200.0..=299.0).contains(&status);
            let error =
                if ok { Value::Null } else { Value::Str(format!("HTTP {}", to_js_string(&Value::Num(status)))) };
            Settled { response: data, status: Value::Num(status), error }
        }
        Fetched::Failed(message) => failed(message),
        Fetched::TimedOut => failed(format!("Request timeout after {}ms", to_js_string(timeout))),
    }
}

/// The request `fetch` gets from `directRequest`.
fn direct_request(url: &str, method: &Value, headers: &Value, body: &Value, timeout: &Value) -> Request {
    let mut merged = Map::new();
    object::set(&mut merged, "Content-Type".into(), Value::Str("application/json".into()));
    for (k, v) in own_entries(headers) {
        object::set(&mut merged, k, v);
    }
    let get = Value::Str("GET".into());
    let head = Value::Str("HEAD".into());
    let body = (body.truthy() && !strict_eq(method, &get) && !strict_eq(method, &head)).then(|| match body {
        Value::Str(s) => s.clone(),
        other => json::stringify(other).unwrap_or_default(),
    });
    Request {
        url: url.to_owned(),
        method: method.clone(),
        headers: Value::object(merged),
        body,
        timeout: timeout.clone(),
    }
}

impl Node for HttpRequest {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // What the request's promise wrote in since the last frame.
        if let Some(net) = ctx.net() {
            match &self.state.request {
                Some(Pending::Fetch { ticket, timeout }) => {
                    if let Some(f) = net.fetched(*ticket) {
                        let settled = direct_settled(f, timeout);
                        self.state.settle(settled);
                    }
                }
                Some(Pending::Handle(ticket)) => {
                    if let Some(answer) = net.answered(*ticket) {
                        self.state.settle(match answer {
                            Ok(response) => Settled { response, status: Value::Num(200.0), error: Value::Null },
                            Err(message) => Settled {
                                response: Value::Null,
                                status: Value::Num(status_in(&message)),
                                error: Value::Str(message),
                            },
                        });
                    }
                }
                None => {}
            }
        }

        let empty = || Value::Str(String::new());
        let connection_id = input_or_control(ctx, "connectionId", empty());
        let template_id = input_or_control(ctx, "templateId", empty());
        let params = match ctx.input("params") {
            v if v.is_nullish() => Value::object(Map::new()),
            v => v.clone(),
        };
        let url = input_or_control(ctx, "url", empty());
        let method = ctx.control_or("method", Value::Str("GET".into()));
        let headers = match ctx.input("headers") {
            v if v.is_nullish() => Value::object(Map::new()),
            v => v.clone(),
        };
        let body = ctx.input("body").clone();
        let trigger = ctx.input("trigger");
        let timeout = ctx.control_or("timeout", Value::Num(30000.0));

        // The rising edge only, and never while a request is in flight.
        let is_triggered = is_high(trigger);
        let last_trigger = self.state.last_trigger;
        self.state.last_trigger = is_triggered;
        let in_flight = self.state.loading.unwrap_or(false);
        if !(is_triggered && !last_trigger && !in_flight) {
            return Ok(self.state.latched());
        }

        let has_connection = connection_id.truthy();
        let has_template = template_id.truthy();
        let Value::Str(url_text) = &url else {
            return Err(NodeError::new("url.startsWith is not a function"));
        };
        let has_direct_url = url_text.starts_with("http://") || url_text.starts_with("https://");

        // Mode 3: a direct URL, no connection.
        if !has_connection && has_direct_url {
            let request = direct_request(url_text, &method, &headers, &body, &timeout);
            let Some(net) = ctx.net() else { return Ok(self.state.latched()) };
            let ticket = net.fetch(request);
            self.state.begin(Pending::Fetch { ticket, timeout });
            return Ok(self.state.latched());
        }

        let unlatched = |error: &str| {
            let mut out = Outputs::new();
            out.insert("response".into(), Value::Null);
            out.insert("status".into(), Value::Num(0.0));
            out.insert("error".into(), Value::Str(error.into()));
            out.insert("loading".into(), Value::Bool(false));
            Ok(out)
        };
        if !has_connection {
            return unlatched("No connection selected");
        }
        let Some(conn) = ctx.connection(Some("http")) else {
            return unlatched("Connection not found or not available");
        };
        let http = conn.http().expect("a host's http connection has an HTTP handle");
        let ticket = if has_template {
            // Mode 1: a template.
            let header_count = own_entries(&headers).len();
            let opts = if header_count > 0 || !matches!(body, Value::Undefined) {
                let mut o = Map::new();
                o.insert("headers".into(), if header_count > 0 { headers.clone() } else { Value::Undefined });
                o.insert("body".into(), body.clone());
                Value::object(o)
            } else {
                Value::Undefined
            };
            http.execute_template(&template_id, &params, &opts)
        } else {
            // Mode 2: inline, through the connection.
            let path = if url.truthy() { url.clone() } else { Value::Str("/".into()) };
            http.request(&method, &path, &headers, &body)
        };
        self.state.begin(Pending::Handle(ticket));
        Ok(self.state.latched())
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(Pending::Fetch { ticket, .. }) = self.state.request {
            net.cancel(ticket);
        }
        self.state = State::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<HttpRequest>("http-request")];

#[cfg(test)]
mod tests {
    use super::status_in;

    #[test]
    fn the_status_is_the_first_http_and_digits() {
        assert_eq!(status_in("HTTP 404: Not Found"), 404.0);
        assert_eq!(status_in("upstream said HTTP x, then HTTP 502"), 502.0);
        assert_eq!(status_in("HTTP"), 0.0);
        assert_eq!(status_in("no status"), 0.0);
    }
}
