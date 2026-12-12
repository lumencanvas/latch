//! `latch run --serial <port>` with a Serial Port node on one end of a pseudo-terminal pair: the
//! test plays the board on the other end, printing lines and reading what the node sends.

#![cfg(unix)]

use serde_json::{Value as J, json};
use serialport::{SerialPort, TTYPort};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn latch_run_reads_lines_from_and_writes_to_a_serial_port() {
    let (mut board, end) = TTYPort::pair().expect("a pseudo-terminal pair");
    let path = end.name().expect("the pair's port has a name");
    // The node opens it by name (exclusively), so let go of this handle.
    drop(end);
    board.set_timeout(Duration::from_millis(20)).unwrap();

    let tag = std::process::id();
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "serial", "name": "serial", "kind": "main",
        "nodes": [
            { "id": "cmd", "type": "constant", "version": 1, "controls": { "value": "ping\n" } },
            { "id": "port", "type": "serial", "version": 1,
              "controls": { "connect": true, "baudRate": 115200, "deliver": "latest" } }
        ],
        "edges": [{ "id": "a", "from": "cmd:value", "to": "port:send" }]
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-serial-{tag}"));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("flow.latch");
    std::fs::write(&file, flow.to_string()).unwrap();
    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", file.to_str().unwrap(), "--serial", &path, "--frames", "0", "--fps", "30", "--only", "port"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut sent, mut lines, mut printed, mut last) = (Vec::new(), Vec::<J>::new(), false, J::Null);
    // Lines through a channel, so a stalled run fails the test instead of hanging it.
    let (tx, rx) = std::sync::mpsc::channel();
    let stdout = child.0.stdout.take().unwrap();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    while let Ok(line) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        let frame: J = serde_json::from_str(&line).unwrap();
        let o = frame["outputs"]["port"].clone();
        if o["connected"] == json!(true) && !printed {
            // A line split over two writes, and a second line in the same write.
            board.write_all(b"21.").unwrap();
            std::thread::sleep(Duration::from_millis(30));
            board.write_all(b"5\r\nhello\n").unwrap();
            printed = true;
        }
        let mut buf = [0u8; 64];
        if let Ok(n) = board.read(&mut buf) {
            sent.extend_from_slice(&buf[..n]);
        }
        // Every line, whichever frames they came in (Latest shows only a frame's newest as Line).
        lines.extend(o["lines"].as_array().cloned().unwrap_or_default());
        last = o;
        if (lines.len() >= 2 && sent.ends_with(b"ping\n")) || Instant::now() > deadline {
            break;
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(lines, vec![json!("21.5"), json!("hello")], "the lines, split across reads as they were: {last}");
    assert_eq!(last["line"], json!("hello"), "{last}");
    assert_eq!(String::from_utf8_lossy(&sent), "ping\n", "what the node wrote, once");
    assert_eq!(last["error"], J::Null, "{last}");
}
