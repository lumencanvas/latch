//! A show: a flow and what it plays with, in one folder, for `latch play`.
//!
//! ```text
//! show.json          how it plays (optional, every setting too)
//! flow.latch         the flow
//! connections.json   its connections, if it has any
//! assets/            its asset library, if it has one
//! nodes/             its custom nodes, if it uses any
//! ```
//!
//! Its settings are `latch run`'s options under names a person would write, so each is checked in one
//! place. The desktop app writes a show to play a flow natively, and beside a copy of `latch` to
//! export one that runs by itself.

use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

/// How a setting is written in `show.json`.
enum As {
    /// A path, from the show's folder.
    Path,
    /// Text or a number.
    Text,
    /// true or false.
    Switch,
    /// A list of node ids.
    Ids,
    /// `{ node: path }`, each path from the show's folder.
    PathByNode,
}

/// Each setting, and the option of `latch run` it is.
const SETTINGS: &[(&str, &str, As)] = &[
    ("connections", "--connections", As::Path),
    ("assets", "--assets", As::Path),
    ("nodes", "--nodes", As::Path),
    ("downloads", "--out", As::Path),
    ("data", "--data", As::Path),
    ("camera", "--camera", As::Path),
    ("files", "--pick", As::PathByNode),
    ("windows", "--window", As::Ids),
    ("fullscreen", "--fullscreen", As::Switch),
    ("kiosk", "--kiosk", As::Switch),
    ("display", "--display", As::Text),
    ("fps", "--fps", As::Text),
    ("serial", "--serial", As::Text),
    ("bluetooth", "--ble", As::Text),
    ("streamDeck", "--stream-deck", As::Text),
    ("screen", "--screen", As::Text),
    ("position", "--position", As::Text),
    ("kokoro", "--allow-kokoro", As::Switch),
];

/// What is read when `show.json` doesn't name it and it's there.
const FOUND: &[(&str, &str)] = &[("connections", "connections.json"), ("assets", "assets"), ("nodes", "nodes")];

/// A show to play: its flow, and the rest as `latch run`'s arguments.
#[derive(Debug, PartialEq)]
pub struct Show {
    pub flow: PathBuf,
    pub args: Vec<String>,
}

/// The show at `at`: its folder, or a flow file alone.
pub fn read(at: &Path) -> Result<Show, String> {
    let (folder, settings) = settings(at)?;
    arguments(&folder, settings).map_err(|e| format!("{}: {e}", at.join("show.json").display()))
}

/// A show's folder and its settings, what's found there without being named included. A flow file
/// alone names only itself: what else is in its folder isn't its show.
pub fn settings(at: &Path) -> Result<(PathBuf, Map<String, Value>), String> {
    if at.is_file() {
        let folder = at.parent().unwrap_or(Path::new("")).to_owned();
        let name = at.file_name().unwrap_or_default().to_string_lossy();
        return Ok((folder, Map::from_iter([("flow".to_owned(), Value::from(name))])));
    }
    if !at.is_dir() {
        return Err(format!("{}: no such show", at.display()));
    }
    let file = at.join("show.json");
    let mut settings = match std::fs::read_to_string(&file) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(Value::Object(o)) => o,
            Ok(_) => return Err(format!("{}: not an object", file.display())),
            Err(e) => return Err(format!("{}: {e}", file.display())),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Map::new(),
        Err(e) => return Err(format!("{}: {e}", file.display())),
    };
    settings.entry("flow").or_insert_with(|| "flow.latch".into());
    for (name, file) in FOUND {
        if !settings.contains_key(*name) && at.join(file).exists() {
            settings.insert((*name).into(), Value::from(*file));
        }
    }
    Ok((at.to_owned(), settings))
}

fn arguments(folder: &Path, mut settings: Map<String, Value>) -> Result<Show, String> {
    let path = |v: &Value, name: &str| match v {
        Value::String(s) if !s.is_empty() => Ok(folder.join(s).to_string_lossy().into_owned()),
        _ => Err(format!("{name} takes a path")),
    };
    let flow = path(&settings.shift_remove("flow").unwrap_or_default(), "flow")?;
    let mut args = Vec::new();
    for (name, value) in &settings {
        let Some((_, option, how)) = SETTINGS.iter().find(|(n, ..)| n == name) else {
            return Err(format!("no setting is called {name}"));
        };
        let mut give = |v: String| args.extend([(*option).to_owned(), v]);
        match (how, value) {
            (As::Path, v) => give(path(v, name)?),
            (As::Text, Value::String(s)) if !s.is_empty() => give(s.clone()),
            (As::Text, Value::Number(n)) => give(n.to_string()),
            (As::Text, _) => return Err(format!("{name} takes text or a number")),
            (As::Switch, Value::Bool(true)) => args.push((*option).to_owned()),
            (As::Switch, Value::Bool(false)) => {}
            (As::Switch, _) => return Err(format!("{name} is true or false")),
            (As::Ids, Value::Array(ids)) if ids.iter().all(Value::is_string) => {
                give(ids.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(","));
            }
            (As::Ids, _) => return Err(format!("{name} takes a list of node ids")),
            (As::PathByNode, Value::Object(files)) => {
                for (node, file) in files {
                    give(format!("{node}={}", path(file, name)?));
                }
            }
            (As::PathByNode, _) => return Err(format!("{name} takes a path for each node")),
        }
    }
    Ok(Show { flow: PathBuf::from(flow), args })
}

/// The show this copy of `latch` came with: `show/` beside it, or in an app bundle's Resources.
pub fn beside() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let folder = exe.parent()?;
    [folder.join("show"), folder.join("../Resources/show")].into_iter().find(|p| p.is_dir())
}

/// Where a show's files go when it doesn't say: the person's Downloads, as a browser puts them.
pub fn downloads() -> Option<PathBuf> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    Some(Path::new(&home).join("Downloads")).filter(|p| p.is_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(settings: &str) -> Result<Vec<String>, String> {
        let Value::Object(mut o) = serde_json::from_str(settings).unwrap() else { panic!() };
        o.insert("flow".into(), "flow.latch".into());
        arguments(Path::new("/shows/a"), o).map(|s| s.args)
    }

    #[test]
    fn settings_are_run_s_options() {
        assert_eq!(
            of(r#"{"fullscreen": true, "fps": 30, "serial": "COM3", "windows": ["a", "b"],
                   "assets": "../library", "downloads": "/tmp/out", "files": {"open": "in.txt"}}"#)
            .unwrap(),
            [
                "--fullscreen",
                "--fps",
                "30",
                "--serial",
                "COM3",
                "--window",
                "a,b",
                "--assets",
                "/shows/a/../library",
                "--out",
                "/tmp/out",
                "--pick",
                "open=/shows/a/in.txt",
            ]
        );
        assert_eq!(of(r#"{"fullscreen": false}"#).unwrap(), [""; 0]);
    }

    #[test]
    fn a_setting_that_isn_t_one_is_said() {
        assert_eq!(of(r#"{"fullscren": true}"#).unwrap_err(), "no setting is called fullscren");
        assert_eq!(of(r#"{"fullscreen": "yes"}"#).unwrap_err(), "fullscreen is true or false");
        assert_eq!(of(r#"{"windows": "a"}"#).unwrap_err(), "windows takes a list of node ids");
        assert_eq!(of(r#"{"assets": 5}"#).unwrap_err(), "assets takes a path");
        assert_eq!(of(r#"{"fps": null}"#).unwrap_err(), "fps takes text or a number");
    }

    #[test]
    fn a_show_is_its_folder_and_a_flow_file_is_itself_alone() {
        let at = std::env::temp_dir().join(format!("latch-show-read-{}", std::process::id()));
        std::fs::create_dir_all(at.join("assets")).unwrap();
        std::fs::write(at.join("night.latch"), "{}").unwrap();
        let assets = ["--assets".to_owned(), at.join("assets").to_string_lossy().into_owned()];
        assert_eq!(read(&at), Ok(Show { flow: at.join("flow.latch"), args: assets.to_vec() }));
        std::fs::write(at.join("show.json"), r#"{"flow": "night.latch"}"#).unwrap();
        assert_eq!(read(&at), Ok(Show { flow: at.join("night.latch"), args: assets.to_vec() }));
        assert_eq!(read(&at.join("night.latch")), Ok(Show { flow: at.join("night.latch"), args: vec![] }));
        std::fs::remove_dir_all(&at).unwrap();
    }
}
