//! The `latch` binary end to end, on the flows in native/flows.

use std::path::PathBuf;
use std::process::Command;

fn latch(args: &[&str]) -> (i32, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_latch")).args(args).output().expect("runs");
    (out.status.code().unwrap_or(-1), String::from_utf8(out.stdout).unwrap(), String::from_utf8(out.stderr).unwrap())
}

fn flow(name: &str) -> String {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../flows").join(name).to_string_lossy().into_owned()
}

/// A temp file, removed when dropped (a failed assertion included).
struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// A flow using one ported node and one `latch` has no Rust for (a newer app's), written to a temp file.
fn mixed_flow() -> TempFile {
    let doc = r#"{"format":"latch-flow","formatVersion":2,"flow":{"id":"m","name":"mixed","nodes":[
        {"id":"cam","type":"from-a-newer-app","version":1,"controls":{}},
        {"id":"osc","type":"lfo","version":1,"controls":{"frequency":2}}],"edges":[]}}"#;
    let path = std::env::temp_dir().join(format!("latch-cli-mixed-{}.latch", std::process::id()));
    std::fs::write(&path, doc).unwrap();
    TempFile(path)
}

#[test]
fn check_reports_loops_and_dropped_wires() {
    let (code, out, _) = latch(&["check", &flow("loops-and-oddities.latch")]);
    assert_eq!(code, 0, "{out}");
    assert!(out.contains("never run (on a wiring loop, or after one): m1, s1, after"), "{out}");
    let (code, out, _) = latch(&["check", &flow("oscillators.latch")]);
    assert_eq!(code, 0);
    assert!(out.contains("dropped wires (an end names no node): e10"), "{out}");
}

#[test]
fn run_prints_one_json_line_per_frame() {
    let (code, out, err) = latch(&["run", &flow("loops-and-oddities.latch"), "--frames", "5", "--fps", "30"]);
    assert_eq!(code, 0, "{err}");
    let lines: Vec<serde_json::Value> = out.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(lines.len(), 5);
    assert_eq!(lines[4]["frame"], 5);
    assert_eq!(lines[1]["t"].as_f64(), Some(2.0 / 30.0));
    assert_eq!(lines[0]["errors"]["throws"], "template.replace is not a function");
    assert!(lines[0]["outputs"].get("m1").is_none(), "a node on a loop has no outputs");
}

#[test]
fn unported_nodes_need_allow_missing() {
    let file = mixed_flow();
    let path = file.0.to_string_lossy().into_owned();
    let (code, out, _) = latch(&["check", &path]);
    assert_eq!(code, 1);
    assert!(out.contains("not ported yet: from-a-newer-app"), "{out}");
    let (code, _, err) = latch(&["run", &path, "--frames", "1"]);
    assert_eq!(code, 2);
    assert!(err.contains("aren't ported yet: from-a-newer-app"), "{err}");
    let (code, out, _) = latch(&["run", &path, "--frames", "1", "--allow-missing"]);
    assert_eq!(code, 0);
    let line: serde_json::Value = serde_json::from_str(out.trim()).unwrap();
    assert!(line["outputs"].get("cam").is_none());
    assert!(line["outputs"]["osc"]["value"].is_number());
}

#[test]
fn bad_arguments_exit_2() {
    assert_eq!(latch(&[]).0, 2);
    assert_eq!(latch(&["run", &flow("oscillators.latch"), "--fps", "0"]).0, 2);
    assert_eq!(latch(&["run", &flow("oscillators.latch"), "--only", "ghost"]).0, 2);
    assert_eq!(latch(&["run", "/no/such/file.latch"]).0, 2);
}

#[test]
fn ble_needs_a_latch_built_with_bluetooth() {
    let (code, _, err) = latch(&["run", &flow("oscillators.latch"), "--ble", "Buzz", "--frames", "1"]);
    if cfg!(feature = "ble") {
        return; // built with it: the radio's part is checked by hand (docs/agents/plans/BLE_ASYNC_GATT.md)
    }
    assert_eq!(code, 2);
    assert!(err.contains("--ble needs a latch built with Bluetooth"), "{err}");
}

#[test]
fn seed_picks_the_random_numbers() {
    let dice = flow("dice.latch");
    let run = |seed: &str| latch(&["run", &dice, "--frames", "20", "--only", "any,walk", "--seed", seed]).1;
    assert_eq!(run("0"), latch(&["run", &dice, "--frames", "20", "--only", "any,walk"]).1, "0 is the default");
    assert_eq!(run("42"), run("42"), "a seed repeats");
    assert_ne!(run("42"), run("43"), "another seed draws differently");
    assert_eq!(latch(&["run", &dice, "--seed", "-1"]).0, 2);
}

#[test]
fn run_shows_a_subflow_instance_as_the_canvas_does() {
    let (code, out, err) = latch(&["run", &flow("subflows.latch"), "--frames", "1", "--only", "i1"]);
    assert_eq!(code, 0, "{err}");
    let line: serde_json::Value = serde_json::from_str(out.lines().next().unwrap()).unwrap();
    assert!(line["outputs"]["i1"].is_object(), "{out}");
}

/// Noise drawn at 64×32 and glowed, both written out (a `latch` built with `--features gpu`).
#[cfg(feature = "gpu")]
#[test]
fn png_writes_every_texture_the_last_frame_drew() {
    let doc = r#"{"format":"latch-flow","formatVersion":2,"flow":{"id":"v","name":"visual","nodes":[
        {"id":"n","type":"noise-texture","version":1,"controls":{"width":64,"height":32}},
        {"id":"g","type":"image-fx-glow","version":1,"controls":{}}],
        "edges":[{"id":"e1","from":"n:texture","to":"g:source"}]}}"#;
    let file = TempFile(std::env::temp_dir().join(format!("latch-cli-visual-{}.latch", std::process::id())));
    std::fs::write(&file.0, doc).unwrap();
    let dir = std::env::temp_dir().join(format!("latch-cli-png-{}", std::process::id()));
    let (code, out, err) = latch(&["run", file.0.to_str().unwrap(), "--frames", "3", "--png", dir.to_str().unwrap()]);
    let pngs: Vec<_> = ["n.texture.png", "g.texture.png"].iter().map(|f| std::fs::read(dir.join(f))).collect();
    let _ = std::fs::remove_dir_all(&dir);
    if err.contains("no GPU adapter") {
        eprintln!("no GPU adapter: skipped");
        return;
    }
    assert_eq!(code, 0, "{err}");
    assert_eq!(out.lines().count(), 3);
    assert!(!out.contains("errors"), "{out}");
    for png in pngs {
        let png = png.expect("written");
        assert_eq!(&png[12..24], b"IHDR\0\0\0\x40\0\0\0\x20", "64×32");
    }
}

/// Image Loader's pictures, from the asset folder and a `data:` URL, drawn as they were: the
/// textures written back are the pictures' own PNGs, pixel for pixel.
#[cfg(feature = "gpu")]
#[test]
fn assets_load_pictures_from_the_library_folder() {
    // 3 × 2: opaque colours on top, half-transparent and clear below.
    let rgba: Vec<u8> = vec![
        255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, //
        255, 255, 0, 128, 0, 255, 255, 64, 0, 0, 0, 0,
    ];
    let png = latch_canvas::png::encode(3, 2, &rgba);
    let assets = std::env::temp_dir().join(format!("latch-cli-assets-{}", std::process::id()));
    std::fs::create_dir_all(&assets).unwrap();
    std::fs::write(assets.join("asset_pic.png"), &png).unwrap();
    let url = latch_canvas::png::data_url(3, 2, &rgba);
    let doc = format!(
        r#"{{"format":"latch-flow","formatVersion":2,"flow":{{"id":"a","name":"assets","nodes":[
        {{"id":"lib","type":"image-loader","version":1,"controls":{{"assetId":"asset_pic"}}}},
        {{"id":"url","type":"image-loader","version":1,"controls":{{"url":"{url}"}}}},
        {{"id":"gone","type":"image-loader","version":1,"controls":{{"assetId":"asset_gone"}}}}],"edges":[]}}}}"#
    );
    let file = TempFile(std::env::temp_dir().join(format!("latch-cli-assets-{}.latch", std::process::id())));
    std::fs::write(&file.0, doc).unwrap();
    let out_dir = std::env::temp_dir().join(format!("latch-cli-assets-png-{}", std::process::id()));
    let (code, out, err) = latch(&[
        "run",
        file.0.to_str().unwrap(),
        "--frames",
        "3",
        "--fps",
        "60",
        "--assets",
        assets.to_str().unwrap(),
        "--png",
        out_dir.to_str().unwrap(),
    ]);
    let written: Vec<_> =
        ["lib.texture.png", "url.texture.png"].iter().map(|f| std::fs::read(out_dir.join(f))).collect();
    let _ = std::fs::remove_dir_all(&out_dir);
    let _ = std::fs::remove_dir_all(&assets);
    if err.contains("no GPU adapter") {
        eprintln!("no GPU adapter: skipped");
        return;
    }
    assert_eq!(code, 0, "{err}");
    let last: serde_json::Value = serde_json::from_str(out.lines().last().unwrap()).unwrap();
    for id in ["lib", "url"] {
        assert_eq!((&last["outputs"][id]["width"], &last["outputs"][id]["height"]), (&3.into(), &2.into()), "{out}");
        assert_eq!(last["outputs"][id]["loading"], false, "{out}");
    }
    assert_eq!(last["errors"]["gone"], "Asset not found", "{out}");
    for w in written {
        assert!(w.expect("written") == png, "the picture, drawn as it was");
    }
}

/// MIDI File Player on the wall clock, its file a `data:` URL: C4 at once, E4 half a second in,
/// then Ended.
#[test]
fn midi_file_player_plays_a_file_in_time() {
    // Format 0, 96 ticks a beat, 120 BPM: C4 0–250 ms, E4 500–750 ms.
    let mut mid = b"MThd\0\0\0\x06\0\0\0\x01\0\x60MTrk\0\0\0\x1b".to_vec();
    mid.extend([0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0x90, 60, 100, 0x30, 0x80, 60, 0]);
    mid.extend([0x30, 0x90, 64, 100, 0x30, 0x80, 64, 0, 0, 0xff, 0x2f, 0]);
    let url: String =
        std::iter::once("data:audio/midi,".to_owned()).chain(mid.iter().map(|b| format!("%{b:02X}"))).collect();
    let doc = format!(
        r#"{{"format":"latch-flow","formatVersion":2,"flow":{{"id":"m","name":"midi","nodes":[
        {{"id":"song","type":"midi-file-player","version":1,"controls":{{"url":"{url}","loop":false}}}}],"edges":[]}}}}"#
    );
    let file = TempFile(std::env::temp_dir().join(format!("latch-cli-midi-{}.latch", std::process::id())));
    std::fs::write(&file.0, doc).unwrap();
    let (code, out, err) = latch(&["run", file.0.to_str().unwrap(), "--realtime", "--frames", "75", "--fps", "60"]);
    assert_eq!(code, 0, "{err}");
    let frames: Vec<serde_json::Value> = out.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    let song = |f: &serde_json::Value| f["outputs"]["song"].clone();
    let hits: Vec<(f64, i64)> = frames
        .iter()
        .filter(|f| song(f)["hit"] == 1)
        .map(|f| (f["t"].as_f64().unwrap(), song(f)["note"].as_i64().unwrap()))
        .collect();
    assert_eq!(hits.iter().map(|h| h.1).collect::<Vec<_>>(), vec![60, 64], "{out}");
    // On the wall clock: a frame may come late on a busy machine.
    let gap = hits[1].0 - hits[0].0;
    assert!((0.45..0.75).contains(&gap), "E4 half a second after C4: {gap}");
    assert!(frames.iter().any(|f| song(f)["ended"] == 1), "{out}");
    assert_eq!(song(frames.last().unwrap())["bpm"], 120, "{out}");
    assert!(frames.iter().all(|f| f["errors"].get("song").is_none()), "{out}");
}

/// MIDI File Recorder on the wall clock: a take of the notes Gate plays (LFOs for Record, Stop
/// and Gate), downloaded into `--out` and added to the `--assets` library.
#[test]
fn midi_file_recorder_writes_its_take() {
    let base = std::env::temp_dir().join(format!("latch-cli-rec-{}", std::process::id()));
    let (out_dir, lib) = (base.join("out"), base.join("lib"));
    std::fs::create_dir_all(&out_dir).unwrap();
    std::fs::create_dir_all(&lib).unwrap();
    std::fs::write(out_dir.join("cli-take.mid"), b"there before").unwrap();
    let doc = r#"{"format":"latch-flow","formatVersion":2,"flow":{"id":"r","name":"rec","nodes":[
        {"id":"rec","type":"lfo","version":1,"controls":{"waveform":"square"}},
        {"id":"stop","type":"lfo","version":1,"controls":{"waveform":"square","phase":0.5}},
        {"id":"gate","type":"lfo","version":1,"controls":{"waveform":"square","frequency":8}},
        {"id":"take","type":"midi-file-recorder","version":1,"controls":{"source":"wired","filename":"cli-take","toAssets":true}}],
        "edges":[{"id":"e1","from":"rec:value","to":"take:record"},{"id":"e2","from":"stop:value","to":"take:stop"},
        {"id":"e3","from":"gate:value","to":"take:gate"}]}}"#;
    let file = TempFile(base.join("rec.latch"));
    std::fs::write(&file.0, doc).unwrap();
    let args = ["run", file.0.to_str().unwrap(), "--frames", "50", "--fps", "60", "--out", out_dir.to_str().unwrap()];
    let (code, out, err) = latch(&[&args[..], &["--assets", lib.to_str().unwrap()]].concat());
    let saved = std::fs::read(out_dir.join("cli-take (1).mid"));
    let added: Vec<_> = std::fs::read_dir(&lib)
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .map(|p| (p.extension().and_then(|e| e.to_str()).map(str::to_owned), std::fs::read(&p).unwrap()))
        .collect();
    let before = std::fs::read(out_dir.join("cli-take.mid"));
    let _ = std::fs::remove_dir_all(&base);
    assert_eq!(code, 0, "{err}");
    let last: serde_json::Value = serde_json::from_str(out.lines().last().unwrap()).unwrap();
    assert_eq!(last["outputs"]["take"]["status"], "cli-take.mid: saved, added to assets", "{out}");
    assert_eq!(last["outputs"]["take"]["file"], "cli-take.mid");
    assert_eq!(before.unwrap(), b"there before", "a download never writes over a file");
    let saved = saved.expect("downloaded");
    assert!(saved.starts_with(b"MThd\0\0\0\x06\0\0\0\x01\x01\xe0"), "one track at 480 ticks a beat");
    assert!(saved.windows(3).any(|w| w == [0x90, 60, 102]), "Gate's notes, at velocity 0.8");
    assert_eq!(added.len(), 1);
    assert_eq!(added[0].0.as_deref(), Some("mid"));
    assert_eq!(added[0].1, saved, "the library's file is the download's");
}

#[test]
fn picked_files_are_read_and_written_in_place() {
    let base = std::env::temp_dir().join(format!("latch-cli-pick-{}", std::process::id()));
    let (out_dir, data) = (base.join("out"), base.join("data"));
    std::fs::create_dir_all(&out_dir).unwrap();
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("in.json"), "\u{feff}{\"a\": [1, 2]}").unwrap();
    // File Open's text saved in place to a new file; its JSON downloaded by a Save File with no pick.
    let doc = r#"{"format":"latch-flow","formatVersion":2,"flow":{"id":"p","name":"pick","nodes":[
        {"id":"open","type":"file-open","version":1,"controls":{"accept":".json"}},
        {"id":"save","type":"file-save","version":1,"controls":{"fileName":"ignored.txt","format":"text"}},
        {"id":"dl","type":"file-save","version":1,"controls":{"fileName":"dl.json"}}],
        "edges":[{"id":"e1","from":"open:text","to":"save:data"},{"id":"e2","from":"open:loaded","to":"save:save"},
        {"id":"e3","from":"open:json","to":"dl:data"},{"id":"e4","from":"open:loaded","to":"dl:save"}]}}"#;
    let file = TempFile(base.join("pick.latch"));
    std::fs::write(&file.0, doc).unwrap();
    let (open, copy) =
        (format!("open={}", data.join("in.json").display()), format!("save={}", data.join("copy.txt").display()));
    let args = ["run", file.0.to_str().unwrap(), "--frames", "4", "--fps", "60", "--out", out_dir.to_str().unwrap()];
    let (code, out, err) = latch(&[&args[..], &["--pick", &open, "--pick", &copy]].concat());
    let copied = std::fs::read_to_string(data.join("copy.txt"));
    let downloaded = std::fs::read_to_string(out_dir.join("dl.json"));
    let swaps = std::fs::read_dir(&data)
        .unwrap()
        .filter(|e| e.as_ref().unwrap().path().to_string_lossy().ends_with(".crswap"))
        .count();
    let _ = std::fs::remove_dir_all(&base);
    assert_eq!(code, 0, "{err}");
    let frames: Vec<serde_json::Value> = out.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    let first = &frames[0]["outputs"]["open"];
    assert_eq!(first["name"], "in.json");
    assert_eq!(first["text"], "{\"a\": [1, 2]}", "the BOM dropped, as Chrome reads a file");
    assert_eq!(first["json"], serde_json::json!({"a": [1, 2]}));
    assert_eq!(first["loaded"], 1);
    assert_eq!(first["url"], "blob:latch-files/1");
    assert_eq!(frames[1]["outputs"]["open"]["loaded"], 0);
    assert_eq!(frames[1]["outputs"]["save"]["done"], 1, "{out}");
    let last = &frames.last().unwrap()["outputs"];
    assert_eq!(last["save"]["file"], "copy.txt");
    assert_eq!(last["save"]["error"], "");
    assert_eq!(last["dl"]["file"], "dl.json (downloads)");
    assert_eq!(copied.unwrap(), "{\"a\": [1, 2]}");
    assert_eq!(downloaded.unwrap(), "{\n  \"a\": [\n    1,\n    2\n  ]\n}");
    assert_eq!(swaps, 0, "the swap file is moved over the file");
}

#[test]
fn pick_names_a_node_and_a_file() {
    for (pick, says) in [
        ("open", "<node>=<path>"),
        ("=x.json", "<node>=<path>"),
        ("open=/no/such/folder/x.json", "not a folder"),
        ("open=/", "a folder"),
    ] {
        let (code, _, err) = latch(&["run", &flow("oscillators.latch"), "--pick", pick]);
        assert_eq!(code, 2, "{pick}");
        assert!(err.contains(says), "{pick}: {err}");
    }
    let (code, _, err) =
        latch(&["run", &flow("oscillators.latch"), "--pick", "a=x.json", "--pick", "a=y.json", "--frames", "1"]);
    assert_eq!(code, 2);
    assert!(err.contains("already has a file"), "{err}");
}

#[test]
fn out_must_be_a_folder() {
    let (code, _, err) = latch(&["run", &flow("oscillators.latch"), "--out", "/no/such/folder"]);
    assert_eq!(code, 2);
    assert!(err.contains("not a folder"), "{err}");
}

#[test]
fn assets_must_be_a_folder() {
    let (code, _, err) = latch(&["run", &flow("oscillators.latch"), "--assets", "/no/such/folder"]);
    assert_eq!(code, 2);
    assert!(err.contains("not a folder"), "{err}");
}

#[cfg(not(feature = "gpu"))]
#[test]
fn png_needs_a_latch_that_draws() {
    let (code, _, err) = latch(&["run", &flow("oscillators.latch"), "--png", "x"]);
    assert_eq!(code, 2);
    assert!(err.contains("--features gpu"), "{err}");
}
