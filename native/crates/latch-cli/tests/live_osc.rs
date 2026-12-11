//! `latch run --realtime` with an OSC node against an OSC-over-WebSocket bridge (a server in this
//! process): the node dials it itself, decodes the binary OSC it sends, and sends its own value,
//! which the server echoes back.

use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tungstenite::Message;

/// `/tick ,i n`, padded as OSC pads.
fn tick(n: i32) -> Vec<u8> {
    let mut b = b"/tick\0\0\0,i\0\0".to_vec();
    b.extend_from_slice(&n.to_be_bytes());
    b
}

/// A bridge that sends a tick every 100 ms and echoes each binary message it gets.
fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let Ok(mut ws) = tungstenite::accept(stream.try_clone().unwrap()) else { return };
                stream.set_read_timeout(Some(Duration::from_millis(100))).unwrap();
                for n in 0.. {
                    if ws.send(Message::binary(tick(n))).is_err() {
                        return;
                    }
                    match ws.read() {
                        Ok(Message::Binary(b)) => {
                            if ws.send(Message::binary(b)).is_err() {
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
fn latch_run_talks_osc_over_a_websocket_bridge() {
    let port = serve();
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "live-osc", "name": "live osc", "kind": "main",
        "nodes": [
            { "id": "v", "type": "constant", "version": 1, "controls": { "value": 42 } },
            { "id": "osc", "type": "osc", "version": 1,
              "controls": { "host": "127.0.0.1", "port": port, "address": "/mine", "deliver": "latest" } }
        ],
        "edges": [{ "id": "a", "from": "v:value", "to": "osc:send" }]
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-osc-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let path = dir.join("flow.latch");
    std::fs::write(&path, flow.to_string()).unwrap();

    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", path.to_str().unwrap(), "--realtime", "--frames", "0", "--fps", "30", "--only", "osc"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut connected, mut ticked, mut echoed) = (false, false, false);
    for line in BufReader::new(child.0.stdout.take().unwrap()).lines() {
        let frame: J = serde_json::from_str(&line.unwrap()).unwrap();
        let o = &frame["outputs"]["osc"];
        connected |= o["connected"] == json!(true);
        for m in o["messages"].as_array().into_iter().flatten() {
            ticked |= m["address"] == json!("/tick") && m["args"][0].is_number();
            echoed |= *m == json!({ "address": "/mine", "args": [42] });
        }
        if (ticked && echoed) || Instant::now() > deadline {
            break;
        }
    }
    assert!(connected, "never connected");
    assert!(ticked, "the bridge's messages arrive decoded");
    assert!(echoed, "the bridge got the node's value (sent once, on change) and echoed it");
}
