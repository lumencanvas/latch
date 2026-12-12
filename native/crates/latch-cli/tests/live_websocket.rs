//! `latch run --connections` with a WebSocket connection, against a server in this process: the
//! binary hears what the server sends (JSON parsed, text kept) and the server hears what the flow
//! sends on its trigger.

#[path = "common/tls.rs"]
mod tls;

use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tungstenite::Message;

/// A server that sends `{"tick":n}` and `"plain"` every 100 ms to each client, and answers each
/// text it gets with `echo:<text>`.
fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let Ok(mut ws) = tungstenite::accept(stream.try_clone().unwrap()) else { return };
                stream.set_read_timeout(Some(Duration::from_millis(100))).unwrap();
                for n in 0.. {
                    if ws.send(Message::text(json!({ "tick": n }).to_string())).is_err()
                        || ws.send(Message::text("plain")).is_err()
                    {
                        return;
                    }
                    match ws.read() {
                        Ok(Message::Text(t)) => {
                            if ws.send(Message::text(format!("echo:{t}"))).is_err() {
                                return;
                            }
                        }
                        Ok(Message::Close(_)) => return,
                        Ok(_) => {}
                        Err(tungstenite::Error::Io(e))
                            if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
                        Err(_) => return,
                    }
                }
            });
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
fn latch_run_talks_to_a_websocket_server() {
    talk(&format!("ws://127.0.0.1:{}", serve()), None);
}

/// `wss://`, through a TLS proxy in front of the same kind of server, the binary trusting a
/// test-only CA; by name (`localhost`), where the MQTT test dials an address.
#[test]
fn latch_run_talks_to_a_websocket_server_over_tls() {
    let ca = tls::TestCa::new();
    let dir = std::env::temp_dir().join(format!("latch-live-wss-ca-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let ca_file = dir.join("ca.pem");
    ca.write_ca(&ca_file);
    talk(&format!("wss://localhost:{}", ca.proxy(serve())), ca_file.to_str());
}

/// The flow against a server at `url`; `ca`: the PEM file the binary trusts (`SSL_CERT_FILE`).
fn talk(url: &str, ca: Option<&str>) {
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "live-ws", "name": "live websocket", "kind": "main",
        "nodes": [
            { "id": "msg", "type": "constant", "version": 1, "controls": { "value": "ping" } },
            { "id": "tick", "type": "interval", "version": 1, "controls": { "interval": 300 } },
            { "id": "sock", "type": "websocket", "version": 1, "controls": { "connectionId": "server", "deliver": "latest" } }
        ],
        "edges": [
            { "id": "a", "from": "msg:value", "to": "sock:send" },
            { "id": "b", "from": "tick:trigger", "to": "sock:trigger" }
        ]
    } });
    let connections = json!([{
        "id": "server", "name": "Test server", "protocol": "websocket", "url": url,
        "protocols": [], "reconnectDelay": 200
    }]);
    let tag = if ca.is_some() { "wss" } else { "ws" };
    let dir = std::env::temp_dir().join(format!("latch-live-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let (path, conns) = (dir.join("flow.latch"), dir.join("connections.json"));
    std::fs::write(&path, flow.to_string()).unwrap();
    std::fs::write(&conns, connections.to_string()).unwrap();

    let mut command = Command::new(env!("CARGO_BIN_EXE_latch"));
    command
        .args(["run", path.to_str().unwrap(), "--connections", conns.to_str().unwrap()])
        .args(["--frames", "0", "--fps", "30", "--only", "sock"])
        .stdout(Stdio::piped());
    if let Some(ca) = ca {
        command.env("SSL_CERT_FILE", ca).env_remove("SSL_CERT_DIR");
    }
    let mut child = Running(command.spawn().unwrap());
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut connected, mut json_tick, mut plain, mut echo) = (false, false, false, false);
    for line in BufReader::new(child.0.stdout.take().unwrap()).lines() {
        let frame: J = serde_json::from_str(&line.unwrap()).unwrap();
        let o = &frame["outputs"]["sock"];
        if o["connected"] == json!(true) {
            connected = true;
            assert_eq!(o["error"], J::Null, "{frame}");
        }
        for m in o["messages"].as_array().into_iter().flatten() {
            json_tick |= m.get("tick").is_some_and(J::is_number);
            plain |= m == &json!("plain");
            echo |= m == &json!("echo:ping");
        }
        if (json_tick && plain && echo) || Instant::now() > deadline {
            break;
        }
    }
    assert!(connected, "{url}: never connected");
    assert!(json_tick, "JSON arrives parsed");
    assert!(plain, "text that isn't JSON arrives as text");
    assert!(echo, "the server heard the flow's send");
}
