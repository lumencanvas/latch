//! `latch run --realtime` fetching from a real HTTP server (a small one in this process), as the
//! app's HTTP Request does with a direct URL: JSON parsed, text kept, a status outside 2xx an
//! error, a body sent with POST, and the node's timeout.

use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// Answer one request: `/items` JSON, `/page` a 404 page, `/echo` the method and body it got,
/// `/slow` after two seconds.
fn answer(stream: TcpStream) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut head = String::new();
    let (mut length, mut first) = (0, String::new());
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
            break;
        }
        if first.is_empty() {
            first = line.trim().to_owned();
        }
        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = v.trim().parse().unwrap_or(0);
        }
        head.push_str(&line);
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    let mut parts = first.split(' ');
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let (status, kind, text) = match path {
        "/items" => ("200 OK", "application/json", r#"{"items":[1,2,3]}"#.to_owned()),
        "/page" => ("404 Not Found", "text/html", "<h1>gone</h1>".to_owned()),
        "/echo" => {
            let json_header = head.to_ascii_lowercase().contains("content-type: application/json");
            let got = json!({ "method": method, "body": String::from_utf8_lossy(&body), "json": json_header });
            ("200 OK", "application/json", got.to_string())
        }
        _ => {
            std::thread::sleep(Duration::from_secs(2));
            ("200 OK", "text/plain", "late".to_owned())
        }
    };
    let mut stream = stream;
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
        text.len()
    );
}

fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || answer(stream));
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

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn latch_run_fetches_from_a_real_server() {
    let base = format!("http://127.0.0.1:{}", serve());
    let node = |id: &str, path: &str, method: &str, timeout: u32| {
        json!({ "id": id, "type": "http-request", "version": 1,
                "controls": { "url": format!("{base}{path}"), "method": method, "timeout": timeout } })
    };
    let nodes = vec![
        json!({ "id": "go", "type": "constant", "version": 1, "controls": { "value": 1 } }),
        json!({ "id": "msg", "type": "constant", "version": 1, "controls": { "value": "ping" } }),
        node("items", "/items", "GET", 30000),
        node("page", "/page", "GET", 30000),
        node("echo", "/echo", "POST", 30000),
        node("slow", "/slow", "GET", 300),
    ];
    let mut edges: Vec<J> = ["items", "page", "echo", "slow"]
        .iter()
        .map(|id| json!({ "id": format!("t-{id}"), "from": "go:value", "to": format!("{id}:trigger") }))
        .collect();
    edges.push(json!({ "id": "b", "from": "msg:value", "to": "echo:body" }));
    let flow = json!({ "format": "latch-flow", "formatVersion": 2,
        "flow": { "id": "live-http", "name": "live http", "kind": "main", "nodes": nodes, "edges": edges } });
    let dir = std::env::temp_dir().join(format!("latch-live-http-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let path = dir.join("flow.latch");
    std::fs::write(&path, flow.to_string()).unwrap();

    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", path.to_str().unwrap(), "--realtime", "--frames", "0", "--fps", "30"])
            .args(["--only", "items,page,echo,slow"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let lines = BufReader::new(child.0.stdout.take().unwrap()).lines();
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut last = J::Null;
    let mut first_loading = None;
    for line in lines {
        let frame: J = serde_json::from_str(&line.unwrap()).unwrap();
        let o = frame["outputs"].clone();
        first_loading.get_or_insert(o["items"]["loading"].clone());
        last = o;
        let done = ["items", "page", "echo", "slow"].iter().all(|id| last[id]["loading"] == json!(false));
        if (done && first_loading.is_some()) || Instant::now() > deadline {
            break;
        }
    }
    assert_eq!(first_loading, Some(json!(true)), "the request runs in the background");
    assert_eq!(
        last["items"],
        json!({ "response": { "items": [1, 2, 3] }, "status": 200, "error": null, "loading": false })
    );
    assert_eq!(
        last["page"],
        json!({ "response": "<h1>gone</h1>", "status": 404, "error": "HTTP 404", "loading": false })
    );
    assert_eq!(
        last["echo"],
        json!({ "response": { "method": "POST", "body": "ping", "json": true }, "status": 200, "error": null, "loading": false })
    );
    assert_eq!(
        last["slow"],
        json!({ "response": null, "status": 0, "error": "Request timeout after 300ms", "loading": false })
    );
}
