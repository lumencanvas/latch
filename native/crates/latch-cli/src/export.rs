//! `latch export`: a show as a program of its own. It's a copy of `latch` with the show beside it,
//! which `latch` plays when it's opened (`show::beside`), and only what the show uses: the assets
//! its flow names, its custom nodes, and the libraries its nodes run on.
//!
//! What it makes goes by the player it copies, this one or another system's (`--player`):
//!
//! - macOS: `<Name>.app`. From the signed player's app (`native/player-app.sh`, which the desktop app has)
//!   it's a copy of that with the show in it (`packed.rs`); from a bare `latch`, an app signed for the Mac
//!   that made it.
//! - Windows and Linux: a folder `<Name>/`, the program in it.
//!
//! It is made under another name and renamed when whole, and never takes the place of anything.

use crate::{packed, show};
use latch_value::number::to_js_string;
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// Which libraries the nodes need: `native/export/`, which the web app's Export App reads too.
static LIBRARIES: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../export/libraries.json")).expect("export/libraries.json is JSON")
});

/// The run-time libraries (folders of `runtime/`) a node of this type needs. What a Text to Speech
/// needs goes by its `engine`.
fn libraries(node: &str, engine: &str, system: System) -> Vec<&'static str> {
    let l = &*LIBRARIES;
    let family = l["families"].as_object().into_iter().flatten().find(|(start, _)| node.starts_with(start.as_str()));
    let off_mac = (system != System::Mac).then(|| &l["offMac"][node]);
    let needs = [Some(&l["nodes"][node]), Some(&l["engines"][node][engine]), family.map(|(_, v)| v), off_mac];
    needs.into_iter().flatten().filter_map(Value::as_array).flatten().filter_map(Value::as_str).collect()
}

/// What a program is built for, by its first bytes.
#[derive(Debug, Clone, Copy, PartialEq)]
enum System {
    Mac,
    Windows,
    Linux,
}

fn system(program: &[u8]) -> Option<System> {
    match program {
        [0xcf, 0xfa, 0xed, 0xfe, ..] | [0xca, 0xfe, 0xba, 0xbe, ..] => Some(System::Mac),
        [b'M', b'Z', ..] => Some(System::Windows),
        [0x7f, b'E', b'L', b'F', ..] => Some(System::Linux),
        _ => None,
    }
}

/// The program that plays the show, and where its libraries are.
struct Player {
    program: PathBuf,
    runtime: Vec<PathBuf>,
    /// This program: its folders may hold other systems' libraries too, as the checkout's do.
    own: bool,
    /// The signed app it's in, if it is.
    app: Option<PathBuf>,
}

/// The signed player's app, as `native/player-app.sh` makes it.
const PLAYER_APP: &str = "LATCH Player.app";
const PLAYER_ID: &str = "<string>design.latch.player</string>";
/// Its libraries, each in a folder its signature lets be missing.
const APP_RUNTIME: &str = "Contents/Resources/runtime";

impl Player {
    /// The one in `folder` (`latch` and `runtime/`, or a Mac's app, as `native/stage-player.sh` lays them
    /// out), else this program.
    fn at(folder: Option<&Path>) -> Result<Player, String> {
        let Some(folder) = folder else {
            let program = std::env::current_exe().map_err(|e| format!("can't find this program: {e}"))?;
            let app = app_of(&program);
            return Ok(Player { program, runtime: latch_cache::runtime_dirs(), own: true, app });
        };
        let mac = format!("{PLAYER_APP}/Contents/MacOS/latch");
        let program = ["latch", "latch.exe", &mac].iter().map(|n| folder.join(n)).find(|p| p.is_file());
        let program = program.ok_or_else(|| format!("{}: no latch in it", folder.display()))?;
        let app = app_of(&program);
        Ok(Player { program, runtime: vec![folder.join("runtime")], own: false, app })
    }

    /// `library`'s folders for the player's system, each with its place under `runtime/`.
    fn library(&self, library: &str) -> Vec<(PathBuf, PathBuf)> {
        let Some(from) = self.runtime.iter().map(|d| d.join(library)).find(|d| d.is_dir()) else { return Vec::new() };
        let platforms = entries(&from).into_iter().filter(|p| p.is_dir());
        platforms
            .filter(|p| !self.own || p.file_name().is_some_and(|n| n == latch_cache::platform()))
            .map(|p| {
                let to = Path::new(library).join(p.file_name().unwrap_or_default());
                (p, to)
            })
            .collect()
    }
}

/// The signed player's app `program` is in, if it's in one: any other app was made for one show.
fn app_of(program: &Path) -> Option<PathBuf> {
    let app = program.ancestors().find(|p| p.extension().is_some_and(|e| e == "app"))?;
    let plist = fs::read_to_string(app.join("Contents/Info.plist")).ok()?;
    plist.contains(PLAYER_ID).then(|| app.to_owned())
}

/// `latch export`'s options.
struct Options<'a> {
    show: &'a Path,
    to: &'a Path,
    name: Option<&'a str>,
    player: Option<&'a Path>,
}

fn options(args: &[String]) -> Result<Options<'_>, String> {
    let (mut show, mut to, mut name, mut player) = (None, None, None, None);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let slot = match a.as_str() {
            "--to" => &mut to,
            "--name" => &mut name,
            "--player" => &mut player,
            _ if a.starts_with("--") || show.is_some() => return Err(format!("latch export doesn't take {a}")),
            _ => {
                show = Some(a.as_str());
                continue;
            }
        };
        *slot = Some(it.next().ok_or_else(|| format!("{a} needs a value"))?.as_str());
    }
    Ok(Options {
        show: Path::new(show.ok_or("export what? Give a show's folder or a flow file")?),
        to: Path::new(to.ok_or("export where? Give a folder with --to")?),
        name,
        player: player.map(Path::new),
    })
}

/// `latch export <show> --to <folder> [--name <name>] [--player <folder>]`: what it made.
pub fn export(args: &[String]) -> Result<PathBuf, String> {
    let o = options(args)?;
    let player = Player::at(o.player)?;
    let system =
        system(&head(&player.program)?).ok_or_else(|| format!("{}: not a program", player.program.display()))?;
    if system == System::Mac && player.app.is_none() && !cfg!(target_os = "macos") {
        return Err("only a Mac can sign a Mac's program: export this one on a Mac".into());
    }
    let (folder, settings) = show::settings(o.show)?;
    if let Some(Value::String(nodes)) = settings.get("nodes") {
        crate::load_custom_nodes(&["--nodes".to_owned(), folder.join(nodes).to_string_lossy().into_owned()])?;
    }
    let file = folder.join(settings.get("flow").and_then(Value::as_str).ok_or("flow takes a path")?);
    let text = fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    let (flow, subflows) = crate::load(&file.to_string_lossy())?;
    let nodes = || std::iter::once(&flow).chain(&subflows).flat_map(|f| &f.nodes);
    let types: BTreeSet<&str> = nodes().map(|n| n.ty.as_str()).collect();

    let name = file_name(o.name.unwrap_or(&flow.name));
    fs::create_dir_all(o.to).map_err(|e| format!("{}: {e}", o.to.display()))?;
    let made = free(o.to, &name, if system == System::Mac { ".app" } else { "" });
    let part = Unfinished(o.to.join(format!(".{name}.{}.part", std::process::id())));
    let show = Unfinished(part.0.with_extension("show"));
    let (programs, resources) = match system {
        System::Mac => (part.0.join("Contents/MacOS"), part.0.join("Contents/Resources")),
        _ => (part.0.clone(), part.0.clone()),
    };
    let program = programs.join(match system {
        System::Mac => "latch".to_owned(),
        System::Windows => format!("{name}.exe"),
        System::Linux => name.clone(),
    });
    gather(&folder, settings, &text, &types, &show.0)?;
    let mut needs: BTreeSet<&str> =
        nodes().flat_map(|n| libraries(&n.ty, &to_js_string(n.control("engine")), system)).collect();
    if fs::read_to_string(show.0.join("show.json")).is_ok_and(|s| s.contains("\"camera\"")) {
        needs.insert("ffmpeg");
    }
    let missing = |library: &str| eprintln!("latch: this player has no {library}: the nodes that need it won't run");
    if let Some(app) = &player.app {
        needs.iter().filter(|l| !app.join(APP_RUNTIME).join(format!("{l}.lproj")).is_dir()).for_each(|l| missing(l));
        copy_app(app, &part.0, &needs)?;
        packed::pack(&show.0, &part.0)?;
        fs::rename(&part.0, &made).map_err(|e| format!("{}: {e}", made.display()))?;
        return Ok(made);
    }
    copy(&player.program, &program)?;
    for library in needs {
        let found = player.library(library);
        if found.is_empty() {
            missing(library);
        }
        for (from, to) in found {
            copy(&from, &resources.join("runtime").join(to))?;
        }
    }
    fs::create_dir_all(&resources).map_err(|e| format!("{}: {e}", resources.display()))?;
    fs::rename(&show.0, resources.join("show")).map_err(|e| format!("{}: {e}", resources.display()))?;
    match system {
        System::Mac => bundle(&part.0, &name)?,
        System::Windows => no_console(&program)?,
        System::Linux => {}
    }
    fs::rename(&part.0, &made).map_err(|e| format!("{}: {e}", made.display()))?;
    Ok(made)
}

/// The signed player's app at `from`, less the libraries that aren't in `needs`.
fn copy_app(from: &Path, to: &Path, needs: &BTreeSet<&str>) -> Result<(), String> {
    let needed = |library: &Path| library.file_stem().and_then(|n| n.to_str()).is_some_and(|n| needs.contains(n));
    // Folder by folder down to the libraries; the rest whole.
    for (folder, inner) in [("Contents", "Resources"), ("Contents/Resources", "runtime"), (APP_RUNTIME, "")] {
        for path in entries(&from.join(folder)) {
            let name = path.file_name().unwrap_or_default();
            let goes = if folder == APP_RUNTIME { needed(&path) } else { name != inner };
            if goes {
                copy(&path, &to.join(folder).join(name))?;
            }
        }
    }
    Ok(())
}

/// A folder being made, removed unless it was renamed.
struct Unfinished(PathBuf);

impl Drop for Unfinished {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The show at `folder`, copied to `to` with only what its flow uses. What was this computer's own
/// (where downloads go, which screen) is left out: the show finds the new one's.
fn gather(
    folder: &Path,
    settings: Map<String, Value>,
    flow: &str,
    types: &BTreeSet<&str>,
    to: &Path,
) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| format!("{}: {e}", to.display()))?;
    let write = |name: &str, text: &str| fs::write(to.join(name), text).map_err(|e| format!("{name}: {e}"));
    write("flow.latch", flow)?;
    let mut kept = Map::new();
    let path = |v: &Value, name: &str| v.as_str().map(|p| folder.join(p)).ok_or(format!("{name} takes a path"));
    for (name, value) in settings {
        match name.as_str() {
            // Where things are on this computer.
            "flow" | "downloads" | "display" | "data" => {}
            // Under the names `latch play` finds them by.
            "connections" => copy(&path(&value, &name)?, &to.join("connections.json"))?,
            "assets" => {
                for file in entries(&path(&value, &name)?).iter().filter(|f| names_asset(flow, f)) {
                    copy(file, &to.join("assets").join(file.file_name().unwrap_or_default()))?;
                }
            }
            "nodes" => {
                for package in entries(&path(&value, &name)?) {
                    if latch_custom::load_package(&package).is_ok_and(|p| types.contains(p.definition.id.as_str())) {
                        copy(&package, &to.join("nodes").join(package.file_name().unwrap_or_default()))?;
                    }
                }
            }
            "camera" => {
                kept.insert(name.clone(), bring(&path(&value, &name)?, "camera", to)?.into());
            }
            "files" => {
                let files = value.as_object().ok_or("files takes a path for each node")?;
                let brought =
                    files.iter().map(|(node, v)| Ok((node.clone(), bring(&path(v, node)?, node, to)?.into())));
                kept.insert(name, Value::Object(brought.collect::<Result<_, String>>()?));
            }
            _ => {
                kept.insert(name, value);
            }
        }
    }
    write("show.json", &format!("{:#}\n", Value::Object(kept)))
}

/// A file from elsewhere, copied to the show's `files/<under>/`: its path in the show.
fn bring(file: &Path, under: &str, show: &Path) -> Result<String, String> {
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let at = format!("files/{}/{name}", file_name(under));
    copy(file, &show.join(&at))?;
    Ok(at)
}

/// Whether the flow names the asset kept in `file` (`<id>.<ext>`, a sample's `sample:` as `sample_`).
/// Ids are long and random, so its text anywhere is its name, a scene saved inside a text included.
fn names_asset(flow: &str, file: &Path) -> bool {
    let id = file.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    !id.is_empty() && !id.starts_with('.') && flow.contains(&id.replacen("sample_", "sample:", 1))
}

/// A folder's entries, in order; none when it isn't there.
fn entries(folder: &Path) -> Vec<PathBuf> {
    let mut all: Vec<_> = fs::read_dir(folder).into_iter().flatten().filter_map(|e| Some(e.ok()?.path())).collect();
    all.sort();
    all
}

/// A file or a folder and what's in it, its folders made.
fn copy(from: &Path, to: &Path) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("can't copy {} to {}: {e}", from.display(), to.display());
    if from.is_dir() {
        fs::create_dir_all(to).map_err(failed)?;
        return entries(from).iter().try_for_each(|f| copy(f, &to.join(f.file_name().unwrap_or_default())));
    }
    fs::create_dir_all(to.parent().unwrap_or(Path::new(""))).and_then(|()| fs::copy(from, to)).map_err(failed)?;
    Ok(())
}

fn head(file: &Path) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    let read = fs::File::open(file).and_then(|f| f.take(16).read_to_end(&mut bytes));
    read.map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(bytes)
}

/// `name` as every system takes a file's name.
fn file_name(name: &str) -> String {
    let safe: String =
        name.chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { '-' } else { c }).take(80).collect();
    let safe = safe.trim_matches([' ', '.']);
    if safe.is_empty() { "LATCH show".into() } else { safe.into() }
}

/// `<name><ext>` in `folder`, numbered when that's taken.
fn free(folder: &Path, name: &str, ext: &str) -> PathBuf {
    let numbered = (2..).map(|n| folder.join(format!("{name} {n}{ext}")));
    std::iter::once(folder.join(format!("{name}{ext}"))).chain(numbered).find(|p| !p.exists()).unwrap_or_default()
}

/// LATCH's own, until a flow can have one.
const ICON: &[u8] = include_bytes!("../../../../public/icon.icns");

/// What makes the folder a Mac's app: its icon, its Info.plist, with what it says when it first asks
/// for a device, and its signature (this Mac's own; another asks before opening it).
fn bundle(app: &Path, name: &str) -> Result<(), String> {
    let text = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let slug: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let plist = include_str!("../../../export/Info.plist")
        .replace("@ID@", &format!("design.latch.show.{slug}"))
        .replace("@NAME@", &text(name));
    let write = |name: &str, bytes: &[u8]| {
        fs::write(app.join("Contents").join(name), bytes).map_err(|e| format!("{name}: {e}"))
    };
    write("Info.plist", plist.as_bytes())?;
    write("Resources/icon.icns", ICON)?;
    let signed = std::process::Command::new("/usr/bin/codesign").args(["--force", "--sign", "-"]).arg(app).output();
    match signed {
        Ok(out) if out.status.success() => Ok(()),
        Ok(out) => Err(format!("couldn't sign it: {}", String::from_utf8_lossy(&out.stderr).trim())),
        Err(e) => Err(format!("couldn't sign it: {e}")),
    }
}

/// Windows opens a console beside a program that says it's one, as `latch` does. The copy says it's
/// a windowed one: the subsystem in its header, 3 to 2.
fn no_console(program: &Path) -> Result<(), String> {
    let mut bytes = fs::read(program).map_err(|e| format!("{}: {e}", program.display()))?;
    let subsystem = bytes
        .get(0x3c..0x40)
        .and_then(|b| Some(u32::from_le_bytes(b.try_into().ok()?) as usize))
        .filter(|at| bytes.get(*at..at + 4) == Some(b"PE\0\0"))
        .and_then(|at| bytes.get_mut(at + 24 + 68))
        .ok_or_else(|| format!("{}: not a Windows program", program.display()))?;
    *subsystem = 2;
    fs::write(program, bytes).map_err(|e| format!("{}: {e}", program.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_node_named_here_exists_and_every_model_node_is_named() {
        for group in ["nodes", "engines", "offMac"] {
            for id in LIBRARIES[group].as_object().unwrap().keys() {
                assert!(latch_defs::get(id).is_some(), "no node is called {id}");
            }
        }
        // Each file of nodes that asks the AI host for something, and the ids it registers.
        let nodes = Path::new(env!("CARGO_MANIFEST_DIR")).join("../latch-nodes-pure/src");
        let sources = ["ai", "audio"].iter().flat_map(|d| entries(&nodes.join(d))).filter(|p| p.is_file());
        let mut found = 0;
        for source in sources.map(|p| fs::read_to_string(p).unwrap()) {
            if !["infer::", ".ai_", "worker_job::"].iter().any(|u| source.contains(u)) {
                continue;
            }
            for registered in source.split("Ported::new::<").skip(1) {
                let id = registered.split('"').nth(1).unwrap();
                assert!(!libraries(id, "", System::Mac).is_empty(), "{id} runs a model: name its library");
                found += usize::from(libraries(id, "", System::Mac) == ["onnxruntime"]);
            }
        }
        let onnx = |v: &&Value| **v == serde_json::json!(["onnxruntime"]);
        assert_eq!(found, LIBRARIES["nodes"].as_object().unwrap().values().filter(onnx).count());
    }

    #[test]
    fn a_flow_brings_the_libraries_its_nodes_run_on() {
        for plain in ["lfo", "main-output", "tracking-overlay"] {
            assert!(libraries(plain, "", System::Mac).is_empty());
        }
        assert_eq!(libraries("mediapipe-hand", "", System::Mac), ["libmediapipe"]);
        assert_eq!(libraries("video-player", "", System::Mac), ["ffmpeg"]);
        assert_eq!(libraries("ffmpeg-trim", "", System::Mac), ["ffmpeg"]);
        assert_eq!(libraries("emulator", "", System::Mac), ["retro"]);
        assert_eq!(libraries("vla", "", System::Mac), ["onnxruntime"]);
        assert_eq!(libraries("clone-voice", "", System::Mac), ["zonos3", "ffmpeg"]);
        // Off a Mac, FFmpeg films with the camera.
        assert!(libraries("webcam", "", System::Mac).is_empty());
        assert_eq!(libraries("webcam", "", System::Windows), ["ffmpeg"]);
        assert_eq!(libraries("webcam-snapshot", "", System::Linux), ["ffmpeg"]);
    }

    #[test]
    fn a_voice_brings_the_engine_it_speaks_with() {
        assert!(libraries("text-to-speech", "", System::Mac).is_empty());
        assert!(libraries("text-to-speech", "system", System::Mac).is_empty());
        assert_eq!(libraries("text-to-speech", "kokoro", System::Mac), ["onnxruntime"]);
        assert_eq!(libraries("text-to-speech", "zonos", System::Mac), ["zonos3"]);
    }

    #[test]
    fn names_are_ones_every_system_takes() {
        assert_eq!(file_name("Lobby: \"wall\" 1/2"), "Lobby- -wall- 1-2");
        assert_eq!(file_name(" ../.. "), "-");
        assert_eq!(file_name("..."), "LATCH show");
    }

    #[test]
    fn an_asset_goes_when_the_flow_names_it() {
        let flow = r#"{"controls":{"file":"V1StGXR8_Z5jdHi6B-myT","scene":"{\"map\":\"sample:tree-lot\"}"}}"#;
        assert!(names_asset(flow, Path::new("/a/V1StGXR8_Z5jdHi6B-myT.png")));
        assert!(names_asset(flow, Path::new("/a/sample_tree-lot.glb")));
        assert!(!names_asset(flow, Path::new("/a/another-one.png")));
        assert!(!names_asset(flow, Path::new("/a/.DS_Store")));
    }

    #[test]
    fn a_windows_program_stops_being_a_console_one() {
        let at = std::env::temp_dir().join(format!("latch-pe-{}", std::process::id()));
        let mut exe = vec![0_u8; 0x80 + 24 + 100];
        exe[..2].copy_from_slice(b"MZ");
        exe[0x3c] = 0x80;
        exe[0x80..0x84].copy_from_slice(b"PE\0\0");
        exe[0x80 + 24 + 68] = 3;
        fs::write(&at, &exe).unwrap();
        assert_eq!(system(&exe), Some(System::Windows));
        no_console(&at).unwrap();
        assert_eq!(fs::read(&at).unwrap()[0x80 + 24 + 68], 2);
        fs::remove_file(&at).unwrap();
    }
}
