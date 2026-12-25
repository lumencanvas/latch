//! Replay the connection adapters (tests/unit/vectors/adapters.test.ts): each recorded call into
//! the app's HTTP adapter, run through `latch_net::http_conn`. The request it builds must be the
//! one the adapter handed `fetch` (or the same error before it), and the reply must come back as
//! the adapter gave it. Also the CLASP codec, the AI endpoint adapter, and the Stream Deck protocol
//! (`latch_net::stream_deck`) against @elgato-stream-deck/webhid, packet by packet.

mod common;

use common::{Cmp, compare, vectors_dir};
use latch_core::net::Fetched;
use latch_net::http_conn;
use latch_value::Value;
use latch_value::tagged::decode;
use serde_json::Value as J;

fn same(what: &str, expected: &Value, got: &Value, failures: &mut Vec<String>) {
    if !matches!(compare(expected, got, 0), Cmp::Exact) {
        failures.push(format!("{what}: expected {expected:?}, got {got:?}"));
    }
}

/// How the scripted fetch answered (`AdapterReply`; none is 200 with empty text).
fn fetched(reply: Option<&J>) -> Fetched {
    let Some(r) = reply else {
        return Fetched::Response { status: 200.0, content_type: String::new(), body: Vec::new() };
    };
    if let Some(m) = r.get("fail") {
        return Fetched::Failed(m.as_str().unwrap().into());
    }
    if r.get("timeout").is_some() {
        return Fetched::TimedOut;
    }
    Fetched::Response {
        status: r["status"].as_f64().unwrap(),
        content_type: r.get("contentType").and_then(J::as_str).unwrap_or("").into(),
        body: r["body"].as_str().unwrap().as_bytes().to_vec(),
    }
}

#[test]
fn replay_http_adapter() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_adapters/http.json");
    let doc: J =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
            .unwrap();
    let cases = doc["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    let mut failures = Vec::new();
    for (i, c) in cases.iter().enumerate() {
        let config = decode(&c["config"]).unwrap();
        let connected = c["connected"].as_bool().unwrap();
        let call = c["call"].as_array().unwrap();
        let arg = |k: usize| decode(&call[k]).unwrap();
        let built = match call[0].as_str().unwrap() {
            "request" => {
                let o = arg(1);
                let get = |k: &str| latch_value::object::get(&o, k).into_owned();
                http_conn::request(&config, connected, &get("method"), &get("path"), &get("headers"), &get("body"))
            }
            _ => http_conn::execute_template(&config, connected, &arg(1), &arg(2), &arg(3)),
        };
        let label = format!("case {i} {}", c["call"]);
        let result = match (&c["fetch"], built) {
            (J::Null, Err(e)) => Err(e),
            (J::Null, Ok(r)) => {
                failures.push(format!("{label}: the adapter threw before fetching, the port built {r:?}"));
                continue;
            }
            (_, Err(e)) => {
                failures.push(format!("{label}: the adapter fetched, the port threw {e:?}"));
                continue;
            }
            (f, Ok(r)) => {
                let d = |k: &str| decode(&f[k]).unwrap();
                same(&format!("{label} url"), &d("url"), &Value::Str(r.url.clone()), &mut failures);
                same(&format!("{label} method"), &d("method"), &r.method, &mut failures);
                same(&format!("{label} headers"), &d("headers"), &r.headers, &mut failures);
                same(
                    &format!("{label} body"),
                    &d("body"),
                    &r.body.clone().map_or(Value::Undefined, Value::Str),
                    &mut failures,
                );
                same(&format!("{label} timeout"), &d("timeout"), &r.timeout, &mut failures);
                http_conn::reply(fetched(c.get("reply")))
            }
        };
        match (&c["result"].get("ok"), &c["result"].get("err"), result) {
            (Some(ok), _, Ok(v)) => same(&format!("{label} result"), &decode(ok).unwrap(), &v, &mut failures),
            (_, Some(err), Err(e)) => {
                if err.as_str() != Some(e.as_str()) {
                    failures.push(format!("{label}: error {err}, got {e:?}"));
                }
            }
            (_, _, got) => failures.push(format!("{label}: expected {}, got {got:?}", c["result"])),
        }
    }
    println!("http adapter: {} cases, {} differ", cases.len(), failures.len());
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// A decoded value as the recording writes it: bytes as `{ $bytes }`, an object with a swapped
/// prototype as `{ $opaque }` (tests/unit/vectors/adapters.test.ts, `plain`).
fn plain(v: &Value) -> Value {
    use std::sync::Arc;
    let tag = |k: &str, v: Value| {
        let mut m = latch_value::Map::new();
        m.insert(k.into(), v);
        Value::Object(Arc::new(m))
    };
    match v {
        Value::Opaque(name) => match name.strip_prefix("bytes:") {
            Some(hex) => tag(
                "$bytes",
                Value::Array(Arc::new(
                    hex.as_bytes()
                        .chunks(2)
                        .map(|c| {
                            Value::Num(f64::from(u8::from_str_radix(std::str::from_utf8(c).unwrap(), 16).unwrap()))
                        })
                        .collect(),
                )),
            ),
            None => tag("$opaque", Value::Str(name.clone())),
        },
        Value::Array(a) => Value::Array(Arc::new(a.iter().map(plain).collect())),
        Value::Object(m) => Value::Object(Arc::new(m.iter().map(|(k, v)| (k.clone(), plain(v))).collect())),
        v => v.clone(),
    }
}

/// The client's message as recorded (`codec.vectors.ts`), as the port takes it.
fn out(m: &Value) -> latch_net::clasp::codec::Out {
    use latch_net::clasp::codec::Out;
    let get = |k: &str| latch_value::object::get(m, k).into_owned();
    let has = |k: &str| matches!(m, Value::Object(o) if o.contains_key(k));
    match get("type") {
        Value::Str(t) => match t.as_str() {
            "HELLO" => Out::Hello { name: get("name"), token: get("token"), features: get("features") },
            "SUBSCRIBE" => {
                Out::Subscribe { id: latch_value::number::to_number(&get("id")) as u32, pattern: get("pattern") }
            }
            "UNSUBSCRIBE" => Out::Unsubscribe { id: latch_value::number::to_number(&get("id")) as u32 },
            "SET" => Out::Set { address: get("address"), value: get("value") },
            "GET" => Out::Get {
                address: get("address"),
                correlation: match get("correlationId") {
                    Value::Num(n) => Some(n as u32),
                    _ => None,
                },
            },
            "PUBLISH" if get("signal") == Value::Str("stream".into()) => {
                Out::Stream { address: get("address"), value: get("value"), timestamp: get("timestamp") }
            }
            "PUBLISH" => Out::Event {
                address: get("address"),
                payload: has("payload").then(|| get("payload")),
                timestamp: has("timestamp").then(|| get("timestamp")),
            },
            "BUNDLE" => Out::Bundle {
                timestamp: get("timestamp"),
                messages: match get("messages") {
                    Value::Array(a) => a.iter().map(out).collect(),
                    _ => vec![],
                },
            },
            "PONG" => Out::Pong,
            other => panic!("not a message the client sends: {other}"),
        },
        other => panic!("no type: {other:?}"),
    }
}

#[test]
fn replay_clasp_codec() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_adapters/clasp-codec.json");
    let doc: J =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
            .unwrap();
    let mut failures = Vec::new();
    let encodes = doc["encodes"].as_array().unwrap();
    for (i, c) in encodes.iter().enumerate() {
        let m = decode(&c["message"]).unwrap();
        let got = latch_net::clasp::codec::encode(&out(&m), c["qos"].as_u64().unwrap() as u8);
        let want = &c["result"];
        let ok = match (&got, want.get("ok"), want.get("err")) {
            (Ok(bytes), Some(w), _) => {
                w.as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).eq(bytes.iter().copied())
            }
            (Err(e), _, Some(w)) => e == w.as_str().unwrap(),
            _ => false,
        };
        if !ok {
            let short = |s: String| s.chars().take(300).collect::<String>();
            failures.push(format!(
                "encode {i}: expected {}, got {}",
                short(want.to_string()),
                short(format!("{got:?}"))
            ));
        }
    }
    let decodes = doc["decodes"].as_array().unwrap();
    let mut legacy = 0;
    for (i, c) in decodes.iter().enumerate() {
        let bytes: Vec<u8> = c["bytes"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
        let hex =
            |b: &[u8]| Value::Opaque(format!("bytes:{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>()));
        let got = latch_net::clasp::codec::decode_with(&bytes, &hex);
        let want = &c["result"];
        match (&got, want.get("ok")) {
            (Err(e), Some(_)) if e.contains("MessagePack") => legacy += 1,
            (Ok(v), Some(w)) => same(&format!("decode {i}"), &decode(w).unwrap(), &plain(v), &mut failures),
            (Err(_), None) => {}
            _ => failures.push(format!("decode {i}: expected {want}, got {got:?}")),
        }
    }
    println!(
        "clasp codec: {} encodes, {} decodes ({legacy} legacy MessagePack, not ported), {} differ",
        encodes.len(),
        decodes.len(),
        failures.len()
    );
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// A server for the AI Endpoint replay: each request gets the turn's next scripted reply
/// (`ChatReplyScript`), its body in the recorded chunks; what was sent is kept.
#[derive(Default)]
struct Script {
    replies: Vec<J>,
    sent: Vec<Sent>,
}

/// A request as the scripted server got it.
struct Sent {
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body: String,
}

struct Scripted(std::sync::Arc<std::sync::Mutex<Script>>);

struct Chunks(std::collections::VecDeque<Vec<u8>>);

impl latch_net::chat::host::BodyReader for Chunks {
    fn next(&mut self) -> Result<Option<Vec<u8>>, String> {
        Ok(self.0.pop_front())
    }
}

impl latch_net::chat::host::StreamingPost for Scripted {
    fn post(
        &self,
        url: &str,
        method: &str,
        headers: &[(String, String)],
        body: &str,
    ) -> Result<(u16, Box<dyn latch_net::chat::host::BodyReader>), String> {
        let mut s = self.0.lock().unwrap();
        s.sent.push(Sent { url: url.into(), method: method.into(), headers: headers.to_vec(), body: body.into() });
        let n = s.sent.len();
        let Some(r) = s.replies.get(n - 1) else { return Err(format!("no reply scripted for request {n}")) };
        if let Some(why) = r.get("fail") {
            return Err(why.as_str().unwrap().into());
        }
        let chunks = r["chunks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| match c {
                J::String(t) => t.as_bytes().to_vec(),
                bytes => bytes.as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect(),
            })
            .collect();
        Ok((r["status"].as_u64().unwrap() as u16, Box::new(Chunks(chunks))))
    }
}

/// Replay the AI Endpoint (tests/unit/vectors/adapters.test.ts, `ai-endpoint`): each case's
/// replies streamed in turn on one connection, through the app's own chat code in QuickJS
/// (`latch_code::ai_endpoint`). Each request must be the one the adapter handed `fetch`, the text
/// must come in the chunks the adapter yielded, and each reply must end as the adapter's did (or
/// fail with its message). The rest of a reply's result (its think text, tool calls, finish) no
/// node reads; the text is what the nodes see.
#[test]
fn replay_ai_endpoint() {
    use latch_core::net::ChatStep;
    use latch_net::chat::host::ChatHost;
    use std::time::{Duration, Instant};

    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_adapters/ai-endpoint.json");
    let doc: J =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
            .unwrap();
    let cases = doc["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    let mut failures = Vec::new();
    let mut turns = 0;
    let mut reply = 0;
    for c in cases {
        let script = std::sync::Arc::new(std::sync::Mutex::new(Script::default()));
        let mut chat = latch_code::ai_endpoint::QuickJsChat
            .connect(&decode(&c["config"]).unwrap(), std::sync::Arc::new(Scripted(script.clone())));
        for (t, turn) in c["turns"].as_array().unwrap().iter().enumerate() {
            turns += 1;
            reply += 1;
            let label = format!("{} turn {t}", c["name"]);
            {
                let mut s = script.lock().unwrap();
                s.replies = turn["replies"].as_array().unwrap().clone();
                s.sent.clear();
            }
            chat.stream(reply, &decode(&turn["messages"]).unwrap(), &decode(&turn["opts"]).unwrap());
            let mut steps = Vec::new();
            let until = Instant::now() + Duration::from_secs(20);
            while !steps.iter().any(|s| !matches!(s, ChatStep::Text(_))) {
                assert!(Instant::now() < until, "{label}: no end after {steps:?}");
                steps.extend(chat.take(reply));
                std::thread::sleep(Duration::from_millis(1));
            }
            let sent = std::mem::take(&mut script.lock().unwrap().sent);
            let fetches = turn["fetches"].as_array().unwrap();
            if fetches.len() != sent.len() {
                failures.push(format!("{label}: {} requests, the port sent {}", fetches.len(), sent.len()));
            }
            for (k, (f, Sent { url, method, headers, body })) in fetches.iter().zip(&sent).enumerate() {
                let d = |key: &str| decode(&f[key]).unwrap();
                let headers: latch_value::Map =
                    headers.iter().map(|(k, v)| (k.clone(), Value::Str(v.clone()))).collect();
                same(&format!("{label} request {k} url"), &d("url"), &Value::Str(url.clone()), &mut failures);
                same(&format!("{label} request {k} method"), &d("method"), &Value::Str(method.clone()), &mut failures);
                same(
                    &format!("{label} request {k} headers"),
                    &d("headers"),
                    &Value::Object(headers.into()),
                    &mut failures,
                );
                same(&format!("{label} request {k} body"), &d("body"), &Value::Str(body.clone()), &mut failures);
            }
            let texts: Vec<Value> = turn["events"]
                .as_array()
                .unwrap()
                .iter()
                .map(|e| decode(e).unwrap())
                .filter(|e| latch_value::object::get(e, "type").as_ref() == &Value::Str("text".into()))
                .map(|e| latch_value::object::get(&e, "text").into_owned())
                .collect();
            let got: Vec<Value> = steps
                .iter()
                .filter_map(|s| if let ChatStep::Text(t) = s { Some(Value::Str(t.clone())) } else { None })
                .collect();
            if texts != got {
                failures.push(format!("{label}: text {texts:?}, the port streamed {got:?}"));
            }
            let end = steps.last().unwrap();
            match (turn["end"].get("err"), end) {
                (None, ChatStep::End) => {}
                (Some(err), ChatStep::Failed(e)) if err.as_str() == Some(e.as_str()) => {}
                (_, got) => failures.push(format!("{label}: ended {}, the port {got:?}", turn["end"])),
            }
        }
    }
    println!("ai-endpoint adapter: {} cases, {turns} replies, {} differ", cases.len(), failures.len());
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// FNV-1a, 32 bits: how the Stream Deck recording hashes a packet.
fn fnv1a(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0x811c_9dc5u32, |h, &b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
}

/// The recording's JPEG stand-in: width and height (little-endian), then the pixels as given.
fn stand_in_jpeg(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let mut out = [width, height].iter().flat_map(|v| (*v as u16).to_le_bytes()).collect::<Vec<u8>>();
    out.extend_from_slice(rgba);
    out
}

/// A packet as the recording keeps it: feature or not, length, first 20 bytes, hash.
fn deck_write(w: &latch_net::stream_deck::Write) -> J {
    use latch_net::stream_deck::Write;
    let (feature, bytes) = match w {
        Write::Feature(b) => (true, b),
        Write::Report(b) => (false, b),
    };
    serde_json::json!({ "feature": feature, "len": bytes.len(), "head": &bytes[..bytes.len().min(20)], "hash": fnv1a(bytes) })
}

#[test]
fn replay_stream_deck() {
    use latch_net::stream_deck::{Driver, pad_feature};
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_adapters/stream-deck.json");
    let doc: J =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
            .unwrap();
    let steps = doc["steps"].as_array().unwrap();
    let mut jpeg = stand_in_jpeg;
    let mut failures = Vec::new();
    let mut packets = 0;
    for m in doc["models"].as_array().unwrap() {
        let id = m["productId"].as_u64().unwrap() as u16;
        let Some(mut deck) = Driver::for_product(id) else {
            if m["open"]["err"].as_str() != Some("Stream Deck is of unexpected type.") {
                failures.push(format!("{id:#06x}: the library opened it as {}", m["open"]));
            }
            continue;
        };
        let buttons: Vec<J> = deck
            .model
            .buttons
            .iter()
            .map(|b| serde_json::json!({ "index": b.index, "feedback": b.feedback.name() }))
            .collect();
        let panel = deck.panel().map(|(w, h)| vec![w, h]);
        let open = serde_json::json!({ "name": deck.model.name, "buttons": buttons, "panel": panel });
        if m["open"] != open {
            failures.push(format!("{id:#06x}: opened as {}, the port has {open}", m["open"]));
        }
        for (k, (step, want)) in steps.iter().zip(m["steps"].as_array().unwrap()).enumerate() {
            let label = format!("{id:#06x} step {k} {step}");
            let (writes, err, events) = if step.get("clear").is_some() {
                (deck.clear_panel(&mut jpeg), None, None)
            } else if let Some(c) = step.get("color") {
                let c: Vec<f64> = c.as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
                match deck.fill_key_color(c[0] as u32, [c[1], c[2], c[3]], &mut jpeg) {
                    Ok(w) => (w, None, None),
                    Err(e) => (Vec::new(), Some(e), None),
                }
            } else if step.get("panel").is_some() {
                match deck.panel() {
                    Some((w, h)) => {
                        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
                        for y in 0..h {
                            for x in 0..w {
                                rgba.extend(
                                    [(x * 3 + y) & 255, (y * 5 + x * 2) & 255, (x ^ y) & 255, (x + y * 7) & 255]
                                        .map(|v| v as u8),
                                );
                            }
                        }
                        match deck.fill_panel(&rgba, &mut jpeg) {
                            Ok(w) => (w, None, None),
                            Err(e) => (Vec::new(), Some(e), None),
                        }
                    }
                    None => (Vec::new(), None, None),
                }
            } else {
                let bytes: Vec<u8> =
                    step["input"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
                let report = step.get("reportId").map_or(1, |r| r.as_u64().unwrap() as u8);
                let heard = deck.input(report, &bytes);
                let heard: Vec<J> =
                    heard.iter().map(|(key, down)| serde_json::json!({ "key": key, "down": down })).collect();
                (Vec::new(), None, Some(J::Array(heard)))
            };
            packets += writes.len();
            let got: Vec<J> = writes.iter().map(deck_write).collect();
            let expected = want["writes"].as_array().unwrap();
            if let Some(i) = (0..got.len().max(expected.len())).find(|&i| got.get(i) != expected.get(i)) {
                failures.push(format!(
                    "{label}: packet {i} of {}: expected {}, got {}",
                    expected.len(),
                    expected.get(i).map_or("none".into(), J::to_string),
                    got.get(i).map_or("none".into(), J::to_string)
                ));
            }
            if want.get("err").and_then(J::as_str) != err.as_deref() {
                failures.push(format!("{label}: error {:?}, the port {err:?}", want.get("err")));
            }
            if want.get("events") != events.as_ref() {
                failures.push(format!("{label}: heard {:?}, the port {events:?}", want.get("events")));
            }
        }
    }
    // Padded, the colour keeps its blue (the wrapper's copy stops a byte short); the rest matches.
    let padding = &doc["padding"];
    let lengths = std::collections::HashMap::from([(3u8, padding["length"].as_u64().unwrap() as usize)]);
    let mk2 = Driver::for_product(0x0080).unwrap();
    let mut sent: Vec<latch_net::stream_deck::Write> = mk2.fill_key_color(0, [10.0, 20.0, 30.0], &mut jpeg).unwrap();
    sent.extend(mk2.clear_panel(&mut jpeg));
    let padded: Vec<J> = sent
        .into_iter()
        .map(|w| match w {
            latch_net::stream_deck::Write::Feature(b) => {
                latch_net::stream_deck::Write::Feature(pad_feature(b, &lengths))
            }
            r => r,
        })
        .map(|w| deck_write(&w))
        .collect();
    let wrapper = padding["writes"].as_array().unwrap();
    let blue = |w: &J| w["head"][5].as_u64();
    if padded.len() != 2 || padded[1] != wrapper[1] || blue(&padded[0]) != Some(30) || blue(&wrapper[0]) != Some(0) {
        failures.push(format!("padding: the wrapper sent {wrapper:?}, the port {padded:?}"));
    }
    println!(
        "stream deck: {} models, {packets} packets, {} differ",
        doc["models"].as_array().unwrap().len(),
        failures.len()
    );
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
