//! `latch run` with MIDI nodes against virtual ports this test opens: a note played into one is
//! heard by MIDI In, and MIDI Out's note (on, then off after its Length) comes out of the other.
//!
//! Needs the system's MIDI (CoreMIDI; ALSA's sequencer on Linux). Where there is none, as on a CI
//! runner without `snd-seq`, it says so and passes.

#![cfg(unix)]

use midir::os::unix::{VirtualInput, VirtualOutput};
use midir::{MidiInput, MidiOutput};
use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// What came out of the sink, and when.
type Played = Arc<Mutex<Vec<(Instant, Vec<u8>)>>>;

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn latch_run_hears_and_plays_midi_through_virtual_ports() {
    let tag = std::process::id();
    let (source, sink) = (format!("LATCH test source {tag}"), format!("LATCH test sink {tag}"));
    let Ok(out) = MidiOutput::new("latch-test") else {
        eprintln!("no system MIDI here: skipped");
        return;
    };
    let Ok(mut source_port) = out.create_virtual(&source) else {
        eprintln!("no virtual MIDI ports here: skipped");
        return;
    };
    let played: Played = Arc::default();
    let p = Arc::clone(&played);
    let _sink_port = MidiInput::new("latch-test")
        .unwrap()
        .create_virtual(&sink, move |_, bytes, _| p.lock().unwrap().push((Instant::now(), bytes.to_vec())), ())
        .unwrap();

    let flow = json!({ "format": "latch-flow", "formatVersion": 2, "flow": {
        "id": "midi", "name": "midi", "kind": "main",
        "nodes": [
            { "id": "in", "type": "midi-input", "version": 1, "controls": { "device": source } },
            { "id": "note", "type": "constant", "version": 1, "controls": { "value": 64 } },
            { "id": "tick", "type": "interval", "version": 1, "controls": { "interval": 300 } },
            { "id": "out", "type": "midi-output", "version": 1,
              "controls": { "device": sink, "channel": 2, "length": 120 } }
        ],
        "edges": [
            { "id": "a", "from": "note:value", "to": "out:note" },
            { "id": "b", "from": "tick:trigger", "to": "out:trigger" }
        ]
    } });
    let dir = std::env::temp_dir().join(format!("latch-live-midi-{tag}"));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("flow.latch");
    std::fs::write(&path, flow.to_string()).unwrap();
    let mut child = Running(
        Command::new(env!("CARGO_BIN_EXE_latch"))
            .args(["run", path.to_str().unwrap(), "--frames", "0", "--realtime", "--fps", "30", "--only", "in,out"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut heard, mut last) = (false, J::Null);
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
        let o = &frame["outputs"];
        // Play into the source until MIDI In has it (it attaches once access is granted).
        if o["in"]["connected"] == json!(true) && !heard {
            source_port.send(&[0x95, 61, 100]).unwrap();
        }
        heard |= o["in"]["note"] == json!(61) && o["in"]["channel"] == json!(5);
        let sent = played.lock().unwrap().len() >= 2;
        last = frame.clone();
        if (heard && sent) || Instant::now() > deadline {
            break;
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
    assert!(heard, "MIDI In never heard the note: {last}");
    assert_eq!(last["outputs"]["out"]["device"], json!(sink), "{last}");
    let played = played.lock().unwrap();
    assert!(played.len() >= 2, "MIDI Out sent {played:?}");
    assert_eq!(played[0].1, vec![0x92, 64, 102], "note on, channel 3, velocity 0.8 (101.6, rounded)");
    assert_eq!(played[1].1, vec![0x82, 64, 0], "its note off");
    let held = played[1].0 - played[0].0;
    assert!(held >= Duration::from_millis(100) && held < Duration::from_millis(400), "held {held:?}");
}
