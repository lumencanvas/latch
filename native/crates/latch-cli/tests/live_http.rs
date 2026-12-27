//! `latch run --realtime` fetching from a real HTTP server (a small one in this process), as the
//! app's HTTP Request does: with a direct URL (JSON parsed, text kept, a status outside 2xx an
//! error, a body sent with POST, the node's timeout), and through an HTTP connection from a
//! connections file (base URL, its auth header, a template).

#[path = "common/tls.rs"]
mod tls;

use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// Answer one request: `/items` JSON, `/page` a 404 page, `/echo` the method and body it got,
/// `/v1/...` the path, method, auth and body it got, HEAD an empty 200, `/slow` after two seconds.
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
    let auth = head
        .lines()
        .find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("authorization")))
        .map(|(_, v)| v.trim().to_owned());
    let (status, kind, text) = match path {
        _ if method == "HEAD" => ("200 OK", "text/plain", String::new()),
        p if p.starts_with("/v1/") => {
            let got = json!({ "path": p, "method": method, "auth": auth, "body": String::from_utf8_lossy(&body) });
            ("200 OK", "application/json", got.to_string())
        }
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

#[test]
fn latch_run_requests_through_an_http_connection() {
    let base = format!("http://127.0.0.1:{}", serve());
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "live-http-conn", "name": "live http connection", "kind": "main",
        "nodes": [
            { "id": "tick", "type": "interval", "version": 1, "controls": { "interval": 200 } },
            { "id": "inline", "type": "http-request", "version": 1, "controls": { "connectionId": "api", "url": "/inline" } },
            { "id": "tpl", "type": "http-request", "version": 1, "controls": { "connectionId": "api", "templateId": "make" } }
        ],
        "edges": [
            { "id": "a", "from": "tick:trigger", "to": "inline:trigger" },
            { "id": "b", "from": "tick:trigger", "to": "tpl:trigger" }
        ]
    } });
    let connections = json!([{
        "id": "api", "name": "Test API", "protocol": "http", "baseUrl": format!("{base}/v1/"),
        "headers": { "Authorization": "Bearer t" },
        "templates": [{ "id": "make", "name": "Make", "method": "POST", "path": "/things", "bodyTemplate": "{\"n\": 4}" }]
    }]);
    let dir = std::env::temp_dir().join(format!("latch-live-http-conn-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let (path, conns) = (dir.join("flow.latch"), dir.join("connections.json"));
    std::fs::write(&path, flow.to_string()).unwrap();
    std::fs::write(&conns, connections.to_string()).unwrap();

    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", path.to_str().unwrap(), "--connections", conns.to_str().unwrap()])
            .args(["--frames", "0", "--fps", "30", "--only", "inline,tpl"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut failed, mut inline, mut tpl) = (J::Null, J::Null, J::Null);
    for line in BufReader::new(child.0.stdout.take().unwrap()).lines() {
        let frame: J = serde_json::from_str(&line.unwrap()).unwrap();
        let o = &frame["outputs"];
        if failed.is_null() {
            failed = o["inline"]["error"].clone();
        }
        if o["inline"]["status"] == json!(200) {
            inline = o["inline"]["response"].clone();
        }
        if o["tpl"]["status"] == json!(200) {
            tpl = o["tpl"]["response"].clone();
        }
        if (!inline.is_null() && !tpl.is_null()) || Instant::now() > deadline {
            break;
        }
    }
    assert_eq!(failed, J::Null, "the first press goes out, though nothing had connected yet");
    assert_eq!(inline, json!({ "path": "/v1/inline", "method": "GET", "auth": "Bearer t", "body": "" }));
    assert_eq!(tpl, json!({ "path": "/v1/things", "method": "POST", "auth": "Bearer t", "body": "{\"n\":4}" }));
}

/// `https://`, through a TLS proxy in front of the same server: fetches trust what MQTT and
/// WebSocket do (the system's certificates, or `SSL_CERT_FILE`), here a test-only CA.
#[test]
fn latch_run_fetches_over_https() {
    let ca = tls::TestCa::new();
    let url = format!("https://localhost:{}/items", ca.proxy(serve()));
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "live-https", "name": "live https", "kind": "main",
        "nodes": [
            { "id": "go", "type": "constant", "version": 1, "controls": { "value": 1 } },
            { "id": "items", "type": "http-request", "version": 1, "controls": { "url": url, "method": "GET", "timeout": 30000 } }
        ],
        "edges": [{ "id": "t", "from": "go:value", "to": "items:trigger" }]
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-https-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let (path, ca_file) = (dir.join("flow.latch"), dir.join("ca.pem"));
    std::fs::write(&path, flow.to_string()).unwrap();
    ca.write_ca(&ca_file);

    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", path.to_str().unwrap(), "--realtime", "--frames", "0", "--fps", "30", "--only", "items"])
            .env("SSL_CERT_FILE", &ca_file)
            .env_remove("SSL_CERT_DIR")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut last = J::Null;
    for line in BufReader::new(child.0.stdout.take().unwrap()).lines() {
        let frame: J = serde_json::from_str(&line.unwrap()).unwrap();
        last = frame["outputs"]["items"].clone();
        if last["status"] != json!(0) || Instant::now() > deadline {
            break;
        }
    }
    assert_eq!(last, json!({ "response": { "items": [1, 2, 3] }, "status": 200, "error": null, "loading": false }));
}
