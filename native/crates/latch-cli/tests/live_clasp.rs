//! `latch run` with CLASP nodes against a real router (`clasp-router`, in this process): a flow sets
//! a param on an interval, subscribes to its namespace and asks for the param back, once through a
//! CLASP Connection node dialling the router itself and once through a connection from the
//! connections file.

use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// A router on a free local port.
fn serve() -> u16 {
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let router = clasp_router::Router::new(clasp_router::RouterConfig::default());
            router.serve_websocket(&format!("127.0.0.1:{port}")).await.unwrap();
        });
    });
    // Until it accepts.
    let deadline = Instant::now() + Duration::from_secs(10);
    while std::net::TcpStream::connect(("127.0.0.1", port)).is_err() {
        assert!(Instant::now() < deadline, "the router never listened");
        std::thread::sleep(Duration::from_millis(20));
    }
    port
}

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

/// The nodes that use the connection `id`, wired to `from` (a CLASP Connection's port) or not.
fn users(id: &str, wired: bool) -> (J, J) {
    let control = if wired { json!({}) } else { json!({ "connectionId": id }) };
    let with = |extra: J| {
        let mut c = control.clone();
        c.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        c
    };
    let nodes = json!([
        { "id": "v", "type": "constant", "version": 1, "controls": { "value": 0.75 } },
        { "id": "tick", "type": "interval", "version": 1, "controls": { "interval": 200 } },
        { "id": "set", "type": "clasp-set", "version": 1, "controls": with(json!({ "address": "/live/v" })) },
        { "id": "sub", "type": "clasp-subscribe", "version": 1, "controls": with(json!({ "pattern": "/live/**", "deliver": "latest" })) },
        { "id": "get", "type": "clasp-get", "version": 1, "controls": with(json!({ "address": "/live/v" })) }
    ]);
    let mut edges = vec![
        json!({ "id": "a", "from": "v:value", "to": "set:value" }),
        json!({ "id": "b", "from": "tick:trigger", "to": "set:trigger" }),
        json!({ "id": "c", "from": "tick:trigger", "to": "get:trigger" }),
    ];
    if wired {
        for (n, to) in ["set", "sub", "get"].iter().enumerate() {
            edges.push(
                json!({ "id": format!("w{n}"), "from": "conn:connectionId", "to": format!("{to}:connectionId") }),
            );
        }
    }
    (nodes, J::Array(edges))
}

fn run(name: &str, mut nodes: J, edges: J, connections: J, only: &str) -> Vec<J> {
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": name, "name": name, "kind": "main", "nodes": nodes.take(), "edges": edges
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let (path, conns) = (dir.join("flow.latch"), dir.join("connections.json"));
    std::fs::write(&path, flow.to_string()).unwrap();
    std::fs::write(&conns, connections.to_string()).unwrap();
    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", path.to_str().unwrap(), "--connections", conns.to_str().unwrap()])
            .args(["--frames", "0", "--fps", "30", "--only", only])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut frames = Vec::new();
    let (mut heard, mut got) = (false, false);
    for line in BufReader::new(child.0.stdout.take().unwrap()).lines() {
        let frame: J = serde_json::from_str(&line.unwrap()).unwrap();
        let o = &frame["outputs"];
        heard |= o["sub"]["messages"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|m| m == &json!({ "address": "/live/v", "value": 0.75 }));
        got |= o["get"]["value"] == json!(0.75);
        frames.push(frame);
        if (heard && got) || Instant::now() > deadline {
            break;
        }
    }
    let last = frames.last().cloned().unwrap_or(J::Null);
    assert!(heard, "the subscription never heard the param: {last}");
    assert!(got, "get never answered: {last}");
    frames
}

#[test]
fn latch_run_dials_a_clasp_router_from_a_connection_node() {
    let url = format!("ws://127.0.0.1:{}", serve());
    let (mut nodes, edges) = users("", true);
    nodes.as_array_mut().unwrap().push(json!({
        "id": "conn", "type": "clasp-connection", "version": 1,
        "controls": { "connectionId": "stage", "url": url, "name": "latch-live" }
    }));
    let frames = run("clasp-node", nodes, edges, json!([]), "conn,sub,get");
    let last = &frames.last().unwrap()["outputs"]["conn"];
    assert_eq!(last["status"], json!("connected"), "{last}");
    assert!(last["session"].as_str().is_some_and(|s| !s.is_empty()), "a session from the router: {last}");
}

#[test]
fn latch_run_uses_a_clasp_connection_from_the_connections_file() {
    let url = format!("ws://127.0.0.1:{}", serve());
    let (nodes, edges) = users("relay", false);
    let connections = json!([{ "id": "relay", "protocol": "clasp", "url": url, "name": "latch-live" }]);
    run("clasp-managed", nodes, edges, connections, "sub,get");
}
