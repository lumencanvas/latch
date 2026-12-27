//! `latch play` end to end: a show's folder, what it says, and how it ends.

use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

/// A show's folder, removed when dropped.
struct Show(PathBuf);

impl Show {
    fn new(name: &str, settings: Option<&str>) -> Show {
        let at = std::env::temp_dir().join(format!("latch-show-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&at).unwrap();
        let flow = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../flows/loops-and-oddities.latch");
        std::fs::copy(flow, at.join("flow.latch")).unwrap();
        if let Some(s) = settings {
            std::fs::write(at.join("show.json"), s).unwrap();
        }
        Show(at)
    }
}

impl Drop for Show {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn start(show: &Path, more: &[&str]) -> Child {
    Command::new(env!("CARGO_BIN_EXE_latch"))
        .arg("play")
        .arg(show)
        .args(more)
        // Not where this person's own shows keep things.
        .env("LATCH_DATA", show.join("kept"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap()
}

fn events(text: &str) -> Vec<Value> {
    text.lines().map(|l| serde_json::from_str(l).unwrap()).collect()
}

/// Its events up to the first beat, then `end`; the exit code.
fn until_a_beat(mut playing: Child, end: impl FnOnce(&mut Child)) -> (Vec<Value>, Option<i32>) {
    let mut lines = BufReader::new(playing.stdout.take().unwrap()).lines();
    let mut said = Vec::new();
    while said.last().is_none_or(|e: &Value| e["event"] != "beat") {
        said.push(serde_json::from_str(&lines.next().expect("a beat within a second").unwrap()).unwrap());
    }
    end(&mut playing);
    // Read on, so its next beat finds a reader and only `end` ends it.
    for _ in lines {}
    (said, playing.wait().unwrap().code())
}

#[test]
fn a_show_says_what_happens_and_stops_when_told() {
    let show = Show::new("told", None);
    let (said, code) = until_a_beat(start(&show.0, &[]), |p| {
        p.stdin.as_mut().unwrap().write_all(b"stop\n").unwrap();
    });
    assert_eq!(code, Some(0));
    assert_eq!(
        (&said[0]["event"], &said[0]["flow"]),
        (&Value::from("playing"), &Value::from("Native: loops and oddities"))
    );
    let error = said.iter().find(|e| e["node"] == "throws").expect("the node's error");
    assert_eq!(error["message"], "template.replace is not a function");
    // Once, though it throws every frame.
    assert_eq!(said.iter().filter(|e| e["node"] == "throws").count(), 1);
    let beat = said.last().unwrap();
    assert!(beat["fps"].as_f64().unwrap() > 1.0, "{beat}");
}

#[cfg(unix)]
#[test]
fn a_service_manager_s_stop_is_a_stop() {
    let show = Show::new("term", None);
    let (_, code) = until_a_beat(start(&show.0, &[]), |p| {
        let killed = Command::new("kill").args(["-TERM", &p.id().to_string()]).status().unwrap();
        assert!(killed.success());
    });
    assert_eq!(code, Some(0), "stopped, not killed");
}

#[test]
fn its_settings_hold_and_options_win() {
    let show = Show::new("settings", Some(r#"{ "fps": 5 }"#));
    let run = |more: &[&str]| {
        let out = start(&show.0, more).wait_with_output().unwrap();
        (out.status.code(), String::from_utf8(out.stdout).unwrap(), String::from_utf8(out.stderr).unwrap())
    };
    let (code, out, err) = run(&["--frames", "6"]);
    assert_eq!(code, Some(0), "{err}");
    // Five frames a second: its first beat comes at the fifth or sixth.
    let events_said = events(&out);
    let beat = events_said.iter().find(|e| e["event"] == "beat").expect("a beat");
    assert!(beat["frame"].as_u64().unwrap() <= 6, "{beat}");
    // At 50, six frames are over before a beat.
    let (_, out, _) = run(&["--frames", "6", "--fps", "50"]);
    assert!(events(&out).iter().all(|e| e["event"] != "beat"), "{out}");
}

#[test]
fn a_show_that_can_t_play_says_why() {
    let show = Show::new("typo", Some(r#"{ "fullscren": true }"#));
    let out = start(&show.0, &[]).wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(2));
    let err = String::from_utf8(out.stderr).unwrap();
    assert!(err.contains("show.json: no setting is called fullscren"), "{err}");

    let out = Command::new(env!("CARGO_BIN_EXE_latch")).arg("play").output().unwrap();
    assert_eq!(out.status.code(), Some(2), "no show given, and none beside this latch");
    assert!(String::from_utf8(out.stderr).unwrap().contains("play what?"));
}

/// A show exported is a program that plays it: opened from anywhere, with nothing given.
#[cfg(unix)]
#[test]
fn an_exported_show_plays_by_itself_with_only_what_it_uses() {
    let show =
        Show::new("export", Some(r#"{"fps":120,"downloads":"/somewhere/here","display":"9,9","assets":"library"}"#));
    let flow = std::fs::read_to_string(show.0.join("flow.latch")).unwrap();
    let used = flow.replacen("\"Native: loops and oddities\"", "\"Lobby / wall\"", 1).replacen(
        '{',
        "{\"kept\":\"asset-used-1\",",
        1,
    );
    std::fs::write(show.0.join("flow.latch"), used).unwrap();
    std::fs::create_dir_all(show.0.join("library")).unwrap();
    for asset in ["asset-used-1.png", "asset-unused-2.png"] {
        std::fs::write(show.0.join("library").join(asset), "x").unwrap();
    }
    let to = show.0.join("made");
    let export = || {
        let out =
            Command::new(env!("CARGO_BIN_EXE_latch")).arg("export").arg(&show.0).arg("--to").arg(&to).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        PathBuf::from(String::from_utf8(out.stdout).unwrap().trim_end())
    };
    let made = export();
    let (program, resources) = if cfg!(target_os = "macos") {
        assert_eq!(made, to.join("Lobby - wall.app"));
        (made.join("Contents/MacOS/latch"), made.join("Contents/Resources"))
    } else {
        assert_eq!(made, to.join("Lobby - wall"));
        (made.join("Lobby - wall"), made.clone())
    };
    assert!(resources.join("show/assets/asset-used-1.png").is_file());
    assert!(!resources.join("show/assets/asset-unused-2.png").exists());
    assert!(!resources.join("runtime").exists(), "the flow needs no library");
    let settings: Value = serde_json::from_slice(&std::fs::read(resources.join("show/show.json")).unwrap()).unwrap();
    assert_eq!(settings, serde_json::json!({ "fps": 120 }));

    let mut opened = Command::new(program);
    opened.current_dir("/").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let (said, code) = until_a_beat(opened.spawn().unwrap(), |p| {
        p.stdin.as_mut().unwrap().write_all(b"stop\n").unwrap();
    });
    assert_eq!((&said[0]["flow"], code), (&Value::from("Lobby / wall"), Some(0)));

    // Again: beside it, never over it.
    let again = export();
    assert_eq!(again.file_stem().unwrap().to_str(), Some("Lobby - wall 2"));
    assert_eq!(std::fs::read_dir(&to).unwrap().count(), 2, "nothing half made is left");
}
