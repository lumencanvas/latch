//! Replay the connection adapters (tests/unit/vectors/adapters.test.ts): each recorded call into
//! the app's HTTP adapter, run through `latch_net::http_conn`. The request it builds must be the
//! one the adapter handed `fetch` (or the same error before it), and the reply must come back as
//! the adapter gave it.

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
        return Fetched::Response { status: 200.0, content_type: String::new(), text: String::new() };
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
        text: r["body"].as_str().unwrap().into(),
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
