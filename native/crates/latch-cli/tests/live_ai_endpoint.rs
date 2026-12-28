//! `latch run` with an AI Endpoint from a connections file, against a small OpenAI-style server
//! in this process that streams its replies over server-sent events, a piece at a time: the LLM
//! node's text grows as the pieces come and ends done, and LLM → JSON gets its schema sent and
//! its object read. The chat is the app's own code, in QuickJS (latch-code's `ai_endpoint`).

use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// What the server was sent: each request's path, auth header and body.
type Seen = Arc<Mutex<Vec<J>>>;

/// Answer one chat request: its reply in pieces, a pause between each, as a model streams. A
/// request with a schema gets a JSON object; one without, words.
fn answer(stream: TcpStream, seen: &Seen) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let (mut length, mut first, mut auth) = (0, String::new(), None);
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
            break;
        }
        if first.is_empty() {
            first = line.trim().to_owned();
        }
        let lower = line.to_ascii_lowercase();
        if let Some(v) = lower.strip_prefix("content-length:") {
            length = v.trim().parse().unwrap_or(0);
        }
        if lower.starts_with("authorization:") {
            auth = Some(line["authorization:".len()..].trim().to_owned());
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    let body: J = serde_json::from_slice(&body).unwrap_or(J::Null);
    let path = first.split(' ').nth(1).unwrap_or("").to_owned();
    seen.lock().unwrap().push(json!({ "path": path, "auth": auth, "body": body }));
    let pieces: Vec<String> = if body.get("response_format").is_some() {
        ["{\"mood\": \"ca", "lm\", \"color\": \"#3366ff\", ", "\"speed\": 0.5}"].map(String::from).to_vec()
    } else {
        let prompt =
            body["messages"].as_array().and_then(|m| m.last()).map_or("", |m| m["content"].as_str().unwrap_or(""));
        vec!["Hel".into(), "lo, ".into(), prompt.to_owned()]
    };
    let mut stream = stream;
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
    for p in pieces {
        std::thread::sleep(Duration::from_millis(150));
        let event = json!({ "choices": [{ "delta": { "content": p } }] });
        if write!(stream, "data: {event}\n\n").and_then(|()| stream.flush()).is_err() {
            return;
        }
    }
    let _ = write!(
        stream,
        "data: {}\n\ndata: [DONE]\n\n",
        json!({ "choices": [{ "delta": {}, "finish_reason": "stop" }] })
    );
}

fn serve(seen: Seen) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let seen = seen.clone();
            std::thread::spawn(move || answer(stream, &seen));
        }
    });
    port
}

/// A temp directory, removed when dropped (a failed assertion included).
struct TempDir(std::path::PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// `flow` and the server's connection in a folder: the folder, and both files.
fn show(name: &str, flow: &J, base: &str) -> (TempDir, String, String) {
    let dir = TempDir(std::env::temp_dir().join(format!("latch-live-{name}-{}", std::process::id())));
    std::fs::create_dir_all(&dir.0).unwrap();
    let write = |file: &str, what: &J| {
        std::fs::write(dir.0.join(file), what.to_string()).unwrap();
        dir.0.join(file).to_string_lossy().into_owned()
    };
    let flow = write("flow.latch", flow);
    let connections = write(
        "connections.json",
        &json!([{
            "id": "ai", "name": "Local model", "protocol": "ai-endpoint", "api": "openai",
            "baseUrl": base, "model": "tiny", "apiKey": "sk-test"
        }]),
    );
    (dir, flow, connections)
}

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn latch_run_streams_replies_from_an_ai_endpoint() {
    let seen = Seen::default();
    let base = format!("http://127.0.0.1:{}/v1", serve(seen.clone()));
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "live-ai", "name": "live ai endpoint", "kind": "main",
        "nodes": [
            { "id": "go", "type": "constant", "version": 1, "controls": { "value": 1 } },
            { "id": "llm", "type": "llm", "version": 1, "controls": {
                "engine": "endpoint", "endpoint": "ai", "prompt": "a haiku", "system": "Be brief", "maxTokens": 64, "temperature": 0.5 } },
            { "id": "json", "type": "llm-json", "version": 1, "controls": {
                "engine": "endpoint", "endpoint": "ai", "prompt": "A mood for rain" } }
        ],
        "edges": [
            { "id": "a", "from": "go:value", "to": "llm:trigger" },
            { "id": "b", "from": "go:value", "to": "json:trigger" }
        ]
    } });
    let (_dir, path, conns) = show("ai", &flow, &base);

    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", &path, "--connections", &conns])
            .args(["--frames", "0", "--fps", "30", "--only", "llm,json"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(30);
    let (mut texts, mut llm_done, mut json_done, mut last) = (Vec::<J>::new(), false, false, J::Null);
    for line in BufReader::new(child.0.stdout.take().unwrap()).lines() {
        let frame: J = serde_json::from_str(&line.unwrap()).unwrap();
        last = frame["outputs"].clone();
        if last["llm"]["generating"] == json!(true) && texts.last() != Some(&last["llm"]["text"]) {
            texts.push(last["llm"]["text"].clone());
        }
        llm_done |= last["llm"]["done"] == json!(true);
        json_done |= last["json"]["done"] == json!(true);
        if (llm_done && json_done) || Instant::now() > deadline {
            break;
        }
    }
    assert!(llm_done && json_done, "both replies end: {last}");
    assert_eq!(last["llm"]["text"], json!("Hello, a haiku"));
    assert!(texts.len() >= 2, "the text grows as the pieces come: {texts:?}");
    assert_eq!(last["json"]["json"], json!({ "mood": "calm", "color": "#3366ff", "speed": 0.5 }));
    assert_eq!(last["json"]["valid"], json!(true));

    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 2, "{seen:?}");
    for s in seen.iter() {
        assert_eq!(s["path"], json!("/v1/chat/completions"));
        assert_eq!(s["auth"], json!("Bearer sk-test"));
        assert_eq!(s["body"]["model"], json!("tiny"));
        assert_eq!(s["body"]["stream"], json!(true));
    }
    let llm = seen.iter().find(|s| s["body"].get("response_format").is_none()).unwrap();
    assert_eq!(
        llm["body"]["messages"],
        json!([{ "role": "system", "content": "Be brief" }, { "role": "user", "content": "a haiku" }])
    );
    assert_eq!((&llm["body"]["max_tokens"], &llm["body"]["temperature"]), (&json!(64), &json!(0.5)));
    let shaped = seen.iter().find(|s| s["body"].get("response_format").is_some()).unwrap();
    assert_eq!(shaped["body"]["response_format"]["type"], json!("json_schema"));
}

/// What a character remembers, and a Store's value, outlive the run that kept them.
#[test]
fn a_run_goes_on_from_what_the_last_one_kept() {
    let seen = Seen::default();
    let base = format!("http://127.0.0.1:{}/v1", serve(seen.clone()));
    let flow = |message: &str, store: bool| {
        let mut edges = json!([
            { "id": "a", "from": "time:time", "to": "then:a" },
            { "id": "b", "from": "then:result", "to": "boxy:send" }
        ]);
        if store {
            let more = json!([
                { "id": "c", "from": "n:value", "to": "store:value" },
                { "id": "d", "from": "then:result", "to": "store:set" }
            ]);
            edges.as_array_mut().unwrap().extend(more.as_array().unwrap().clone());
        }
        json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
            "id": "V1StGXR8_Z5jdHi6B-myT", "name": "remembers", "kind": "main",
            "nodes": [
                // The card has come by then.
                { "id": "time", "type": "time", "version": 1, "controls": {} },
                { "id": "then", "type": "compare", "version": 1, "controls": { "operator": ">", "b": 0.5 } },
                { "id": "n", "type": "constant", "version": 1, "controls": { "value": 42 } },
                { "id": "store", "type": "store", "version": 1, "controls": { "key": "visitors", "scope": "flow" } },
                { "id": "boxy", "type": "character-chat", "version": 1, "controls": {
                    "engine": "endpoint", "endpoint": "ai", "remember": true, "message": message,
                    "url": "data:application/json,{\"name\":\"Boxy\",\"description\":\"a box\",\"first_mes\":\"Hi!\"}" } }
            ],
            "edges": edges
        } })
    };
    let run = |dir: &TempDir, flow: &str, conns: &str, frames: u32| {
        let data = dir.0.join("data");
        let mut child = Running(
            Command::new(env!("CARGO_BIN_EXE_latch"))
                .args(["run", flow, "--connections", conns, "--data", data.to_str().unwrap()])
                .args(["--frames", &frames.to_string(), "--fps", "60"])
                .stdout(Stdio::piped())
                .spawn()
                .unwrap(),
        );
        let frames: Vec<J> = BufReader::new(child.0.stdout.take().unwrap())
            .lines()
            .map(|l| serde_json::from_str(&l.unwrap()).unwrap())
            .collect();
        assert!(child.0.wait().unwrap().success());
        frames.last().expect("frames")["outputs"].clone()
    };
    // A busy machine can take longer over the reply than the run lasts: then a longer one, from nothing.
    let mut frames = 150;
    let (dir, path, conns, first) = loop {
        let (dir, path, conns) = show("remember", &flow("I play cello in an orchestra", true), &base);
        let first = run(&dir, &path, &conns, frames);
        if first["boxy"]["generating"] != json!(true) || frames >= 2400 {
            break (dir, path, conns, first);
        }
        frames *= 4;
    };
    assert_eq!(first["boxy"]["reply"], json!("Hello, I play cello in an orchestra"), "{first}");
    assert_eq!((&first["boxy"]["_error"], &first["boxy"]["recalled"]), (&J::Null, &json!([])));

    std::fs::write(&path, flow("what do I play in the orchestra", false).to_string()).unwrap();
    let second = run(&dir, &path, &conns, frames);
    let note = "They said: \"I play cello in an orchestra\" I answered: \"Hello, I play cello in an orchestra\"";
    assert_eq!(second["boxy"]["recalled"], json!([note]), "{second}");
    assert_eq!((&second["store"]["value"], &second["store"]["exists"]), (&json!(42), &json!(true)));
    let asked = seen.lock().unwrap().last().unwrap()["body"]["messages"].clone();
    let sent = asked.as_array().unwrap().last().unwrap()["content"].as_str().unwrap();
    assert_eq!(sent, format!("what do I play in the orchestra\n[memory] {note}"));
}
