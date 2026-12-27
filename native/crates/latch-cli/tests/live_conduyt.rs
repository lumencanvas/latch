//! `latch run --serial <port>` with a CONDUYT Board, a Digital Out and an Analog In on one end of a
//! pseudo-terminal pair: the test plays a CONDUYT board on the other end (HELLO, pin reads, ACKs)
//! and checks what the nodes asked for and what they show.

#![cfg(unix)]

use latch_net::conduyt::wire::{self, Receiver, cmd, evt};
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

/// `n` bytes of `s`, zero-padded.
fn fixed(s: &str, n: usize) -> Vec<u8> {
    let mut b = s.as_bytes()[..s.len().min(n)].to_vec();
    b.resize(n, 0);
    b
}

/// A HELLO reply: firmware "LiveBoard" 2.0.1, an Uno's 20 pins (14–19 analog), no modules or
/// datastreams.
fn hello() -> Vec<u8> {
    hello_with(&[])
}

/// [`hello`] with these modules (id, name), each on no pins.
fn hello_with(modules: &[(u8, &str)]) -> Vec<u8> {
    let (d, a) = (0b0011u8, 0b1011u8);
    let pins: Vec<u8> = (0..20).map(|i| if i >= 14 { a } else { d }).collect();
    let mut p = fixed("LiveBoard", 16);
    p.extend([2, 0, 1]);
    p.extend([0; 8]); // mcu id
    p.push(0); // OTA
    p.push(pins.len() as u8);
    p.extend(&pins);
    p.extend([1, 1, 1, 0x00, 0x02]); // I2C, SPI, UART; max payload 512
    p.push(modules.len() as u8);
    for (id, name) in modules {
        p.push(*id);
        p.extend(fixed(name, 8));
        p.extend([1, 0, 0]); // version 1.0, no pins
    }
    p.push(0); // datastreams
    p
}

/// The flow run at `fps` against the played board until the knob reads 700: its last line and
/// the commands the board heard.
fn run_board(fps: &str) -> (J, Vec<(u8, Vec<u8>)>) {
    let (mut board, end) = TTYPort::pair().expect("a pseudo-terminal pair");
    let path = end.name().expect("the pair's port has a name");
    drop(end);
    board.set_timeout(Duration::from_millis(10)).unwrap();

    let tag = format!("{}-{fps}", std::process::id());
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "conduyt", "name": "conduyt", "kind": "main",
        "nodes": [
            { "id": "board", "type": "conduyt-board", "version": 1, "controls": { "baudRate": 115200 } },
            { "id": "led", "type": "conduyt-digital-out", "version": 1, "controls": { "pin": 13, "value": true } },
            { "id": "knob", "type": "conduyt-analog-in", "version": 1, "controls": { "pin": "A0", "smoothing": 0 } }
        ],
        "edges": [
            { "id": "a", "from": "board:device", "to": "led:board" },
            { "id": "b", "from": "board:device", "to": "knob:board" }
        ]
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-conduyt-{tag}"));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("flow.latch");
    std::fs::write(&file, flow.to_string()).unwrap();
    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", file.to_str().unwrap(), "--serial", &path, "--frames", "0", "--fps", fps])
            .args(["--only", "board,led,knob"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    // The board: answers every command as it comes.
    let (heard_tx, heard_rx) = std::sync::mpsc::channel::<(u8, Vec<u8>)>();
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stopped = stop.clone();
    let player = std::thread::spawn(move || {
        let mut rx = Receiver::default();
        let mut buf = [0u8; 256];
        while !stopped.load(std::sync::atomic::Ordering::Relaxed) {
            let Ok(n) = board.read(&mut buf) else { continue };
            for p in rx.feed(&buf[..n]) {
                let reply = match p.ty {
                    cmd::HELLO => wire::frame(evt::HELLO_RESP, p.seq, &hello()),
                    cmd::PIN_READ => wire::frame(evt::PIN_READ_RESP, p.seq, &[p.payload[0], 0xbc, 0x02]),
                    _ => wire::frame(evt::ACK, p.seq, &[]),
                };
                board.write_all(&reply).unwrap();
                let _ = heard_tx.send((p.ty, p.payload));
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(20);
    let (tx, rx) = std::sync::mpsc::channel();
    let stdout = child.0.stdout.take().unwrap();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    // 700 (0x02bc) for every pin read.
    let mut last = J::Null;
    while let Ok(line) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        last = serde_json::from_str(&line).unwrap();
        if last["outputs"]["knob"]["raw"] == json!(700) || Instant::now() > deadline {
            break;
        }
    }
    // The LED's write may come after the first reading does.
    let mut heard = Vec::new();
    while let Ok(h) = heard_rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        let written = h.0 == cmd::PIN_WRITE;
        heard.push(h);
        if written {
            break;
        }
    }
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    player.join().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    heard.extend(heard_rx.try_iter());
    (last, heard)
}

#[test]
fn latch_run_drives_a_conduyt_board_on_a_serial_port() {
    let (last, heard) = run_board("60");
    let o = &last["outputs"];
    assert_eq!(o["board"]["connected"], json!(true), "{last}");
    assert_eq!(o["board"]["board"], json!("LiveBoard 2.0.1"), "{last}");
    assert_eq!(o["knob"]["raw"], json!(700), "{last}");
    assert_eq!(o["knob"]["value"], json!(700.0 / 1023.0), "{last}");
    assert_eq!(o["led"]["error"], json!(""), "{last}");
    assert_eq!(heard.first().map(|h| h.0), Some(cmd::HELLO), "{heard:?}");
    // The LED's pin set up as an output and switched on, once each.
    let led: Vec<&(u8, Vec<u8>)> =
        heard.iter().filter(|(t, p)| *t != cmd::PIN_READ && p.first() == Some(&13)).collect();
    assert_eq!(led, vec![&(cmd::PIN_MODE, vec![13, 0x01]), &(cmd::PIN_WRITE, vec![13, 1])], "{heard:?}");
    // A0 (channel 0) set to analog, then read.
    assert!(heard.contains(&(cmd::PIN_MODE, vec![0, 0x03])), "{heard:?}");
    assert!(heard.contains(&(cmd::PIN_READ, vec![0, 0x03])), "{heard:?}");
}

/// Replies are taken as they arrive, between frames, as the browser's read loop takes them: the
/// next command goes out at once. At 2 fps, a reply left for the next frame would cost 500 ms each,
/// and the five commands before the knob's first value would take until frame 6 or later.
#[test]
fn replies_are_handled_between_frames() {
    let (last, _) = run_board("2");
    assert_eq!(last["outputs"]["knob"]["raw"], json!(700), "{last}");
    assert!(last["frame"].as_f64().unwrap() <= 3.0, "the knob read only at {last}");
}

/// The run ends (Stop): the Servo's cleanup, a detach, reaches the board before the port closes,
/// as the editor's Stop sends it.
#[test]
fn stop_sends_the_cleanup_before_the_port_closes() {
    let (mut board, end) = TTYPort::pair().expect("a pseudo-terminal pair");
    let path = end.name().expect("the pair's port has a name");
    drop(end);
    board.set_timeout(Duration::from_millis(10)).unwrap();
    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "conduyt", "name": "conduyt", "kind": "main",
        "nodes": [
            { "id": "board", "type": "conduyt-board", "version": 2, "controls": { "baudRate": 115200 } },
            { "id": "arm", "type": "conduyt-servo", "version": 1, "controls": { "pin": 9, "angle": 45 } }
        ],
        "edges": [{ "id": "a", "from": "board:device", "to": "arm:board" }]
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-conduyt-stop-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("flow.latch");
    std::fs::write(&file, flow.to_string()).unwrap();
    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", file.to_str().unwrap(), "--serial", &path, "--frames", "30", "--fps", "60"])
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stopped = stop.clone();
    let player = std::thread::spawn(move || {
        let mut rx = Receiver::default();
        let mut buf = [0u8; 256];
        let mut heard = Vec::new();
        while !stopped.load(std::sync::atomic::Ordering::Relaxed) {
            let Ok(n) = board.read(&mut buf) else { continue };
            for p in rx.feed(&buf[..n]) {
                let reply = match p.ty {
                    cmd::HELLO => wire::frame(evt::HELLO_RESP, p.seq, &hello_with(&[(0, "servo")])),
                    _ => wire::frame(evt::ACK, p.seq, &[]),
                };
                let _ = board.write_all(&reply);
                heard.push((p.ty, p.payload));
            }
        }
        heard
    });
    let deadline = Instant::now() + Duration::from_secs(20);
    let status = loop {
        if let Some(s) = child.0.try_wait().unwrap() {
            break s;
        }
        assert!(Instant::now() < deadline, "the run didn't end");
        std::thread::sleep(Duration::from_millis(10));
    };
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    let heard = player.join().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(status.success());
    let mods: Vec<&Vec<u8>> = heard.iter().filter(|(t, _)| *t == cmd::MOD_CMD).map(|(_, p)| p).collect();
    // Attached, turned to 45°, and detached last.
    assert_eq!(mods.first().map(|p| p[1]), Some(0x01), "{heard:?}");
    assert!(mods.iter().any(|p| p[..2] == [0, 0x02]), "{heard:?}");
    assert_eq!(mods.last(), Some(&&vec![0, 0x04]), "{heard:?}");
}
