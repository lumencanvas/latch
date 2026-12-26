//! `latch run --serial <port>` with a DMX Out node on one end of a pseudo-terminal pair: the test
//! plays the interface (an ENTTEC Pro widget) on the other end, reading the frames the node sends,
//! then Stop's blackout as the run ends.

#![cfg(unix)]

use serde_json::{Value as J, json};
use serialport::{SerialPort, TTYPort};
use std::io::{BufRead, BufReader, Read};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The Pro widget messages in `bytes`, in order: `7E label len_lo len_hi data… E7`.
fn messages(bytes: &[u8]) -> Vec<(u8, Vec<u8>)> {
    let mut out = Vec::new();
    let mut at = 0;
    while at + 4 <= bytes.len() {
        assert_eq!(bytes[at], 0x7e, "a message starts at byte {at}");
        let len = usize::from(bytes[at + 2]) | usize::from(bytes[at + 3]) << 8;
        let end = at + 4 + len;
        if end >= bytes.len() {
            break;
        }
        assert_eq!(bytes[end], 0xe7, "the message from byte {at} ends");
        out.push((bytes[at + 1], bytes[at + 4..end].to_vec()));
        at = end + 1;
    }
    out
}

#[test]
fn latch_run_sends_dmx_frames_and_stops_with_a_blackout() {
    let (mut widget, end) = TTYPort::pair().expect("a pseudo-terminal pair");
    let path = end.name().expect("the pair's port has a name");
    // Linux hangs the pair up when the run closes the last handle on this end, and what the run
    // wrote last (Stop's blackout) can go unread with it: the test's own plain handle keeps it
    // open. It takes no lock, so the node still opens the port exclusively. (Keeping `end` open
    // broke that lock on macOS, which doesn't lose the bytes anyway.)
    #[cfg(target_os = "linux")]
    let _held = {
        use std::os::unix::fs::OpenOptionsExt;
        // O_NOCTTY on x86_64 and arm64 Linux: the pair isn't made the test's terminal.
        std::fs::OpenOptions::new().read(true).write(true).custom_flags(0o400).open(&path).expect("the pair's end")
    };
    // The node opens it by name (exclusively), so let go of this handle.
    drop(end);
    widget.set_timeout(Duration::from_millis(20)).unwrap();

    let tag = std::process::id();
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "dmx", "name": "dmx", "kind": "main",
        "nodes": [
            { "id": "levels", "type": "constant", "version": 1, "controls": { "value": [255, 128, 7] } },
            { "id": "dmx", "type": "dmx-out", "version": 1,
              "controls": { "interface": "enttec-pro", "address": 2, "range": "255", "rate": 40, "blackoutOnStop": true } }
        ],
        "edges": [{ "id": "a", "from": "levels:value", "to": "dmx:channels" }]
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-dmx-{tag}"));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("flow.latch");
    std::fs::write(&file, flow.to_string()).unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_latch"))
        .args(["run", file.to_str().unwrap(), "--serial", &path, "--frames", "20", "--fps", "30", "--only", "dmx"])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let stdout = child.stdout.take().unwrap();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });

    // Read what the node writes until the run has ended and the port is quiet.
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut sent, mut lines, mut quiet) = (Vec::new(), Vec::<J>::new(), 0);
    loop {
        while let Ok(line) = rx.try_recv() {
            lines.push(serde_json::from_str(&line).unwrap());
        }
        let mut buf = [0u8; 4096];
        match widget.read(&mut buf) {
            Ok(n) if n > 0 => {
                sent.extend_from_slice(&buf[..n]);
                quiet = 0;
            }
            _ => quiet += 1,
        }
        let done = child.try_wait().unwrap().is_some();
        if (done && quiet > 10) || Instant::now() > deadline {
            break;
        }
    }
    let _ = child.kill();
    let _ = child.wait();

    let last = &lines.last().expect("frames printed")["outputs"]["dmx"];
    assert_eq!(last["connected"], json!(true), "{last}");
    assert_eq!(last["error"], J::Null);
    let frames = messages(&sent);
    assert!(frames.len() >= 5, "a frame every 25 ms or so, got {}", frames.len());
    let (lit, blackout) = frames.split_at(frames.len() - 1);
    for (label, data) in lit {
        assert_eq!(*label, 6, "Send DMX");
        assert_eq!(data.len(), 513, "the start code and 512 channels");
        assert_eq!(&data[..5], &[0, 0, 255, 128, 7], "levels from address 2");
        assert!(data[5..].iter().all(|&b| b == 0));
    }
    assert_eq!(blackout[0].0, 6);
    assert!(blackout[0].1.iter().all(|&b| b == 0), "Stop sends a blackout last");
}
