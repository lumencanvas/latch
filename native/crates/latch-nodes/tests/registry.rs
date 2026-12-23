//! The registry is what the replay replays and what TypeScript records (`native/ported.json`), so
//! a node missing from it is never checked, and nothing else would notice.

use latch_nodes::ported;
use std::fs;
use std::path::{Path, PathBuf};

/// Whether `parent` (a `mod.rs` or `lib.rs`) gathers module `name`'s nodes (`name::NODES`).
fn gathers(parent: &str, name: &str) -> bool {
    parent.split(|c: char| !c.is_alphanumeric() && c != '_' && c != ':').any(|word| word == format!("{name}::NODES"))
}

/// Every `.rs` file under `dir`, with its text.
fn rust_files(dir: &Path) -> Vec<(PathBuf, String)> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for entry in fs::read_dir(&d).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|x| x == "rs") {
                let text = fs::read_to_string(&path).unwrap();
                out.push((path, text));
            }
        }
    }
    out
}

/// Executors a package makes when a flow runs (custom nodes: `--nodes`), not the app's nodes:
/// nothing registers them ahead, by design. The crate, or the type and its file.
const MADE_AT_RUN_TIME: &[&str] = &["latch-node-sdk", "latch-custom", "CustomNode in latch-code/src/custom.rs"];

/// A node is registered where it is written: its file's `NODES` lists its executor, the module
/// above gathers the file, the crate's `ported()` gathers its modules, and this crate's
/// `ported()` gathers the crates.
#[test]
fn every_executor_is_registered() {
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let facade = fs::read_to_string(here.join("src/lib.rs")).unwrap();
    let mut missing = Vec::new();
    let mut crates = 0;
    for krate in fs::read_dir(here.join("..")).unwrap().flatten() {
        let name = krate.file_name().to_string_lossy().into_owned();
        // latch-core's executors are its tests' stand-ins.
        if name == "latch-core" || MADE_AT_RUN_TIME.contains(&name.as_str()) {
            continue;
        }
        let src = krate.path().join("src");
        if !src.is_dir() {
            continue;
        }
        let files = rust_files(&src);
        if !files.iter().any(|(_, text)| text.contains("impl Node for ")) {
            continue;
        }
        crates += 1;
        if !facade.contains(&format!("{}::ported()", name.replace('-', "_"))) {
            missing.push(format!("crate {name}: not in latch-nodes' ported()"));
        }
        for (path, text) in &files {
            let where_ = format!("{name}/src/{}", path.strip_prefix(&src).unwrap().display());
            for line in text.lines() {
                let Some(rest) = line.strip_prefix("impl Node for ") else { continue };
                let ty = rest.split(|c: char| !c.is_alphanumeric() && c != '_').next().unwrap_or("");
                if MADE_AT_RUN_TIME.contains(&format!("{ty} in {where_}").as_str()) {
                    continue;
                }
                if !text.contains(&format!("Ported::new::<{ty}>(")) {
                    missing.push(format!("{ty}: not in {where_}'s NODES"));
                }
            }
            let declares = text.contains("pub const NODES");
            let dir = path.parent().unwrap();
            let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
            if !declares || (stem == "lib" && dir == src) {
                continue;
            }
            // A category (`<dir>/mod.rs`) is gathered by the module above its directory; a node
            // file, by its own directory's module. At the top, that's lib.rs.
            let (module, above) = if stem == "mod" {
                (dir.file_name().unwrap().to_string_lossy().into_owned(), dir.parent().unwrap())
            } else {
                (stem, dir)
            };
            let parent = if above == src { src.join("lib.rs") } else { above.join("mod.rs") };
            if !gathers(&fs::read_to_string(&parent).unwrap_or_default(), &module) {
                missing.push(format!("{where_}: not gathered by {}", parent.strip_prefix(&src).unwrap().display()));
            }
        }
    }
    assert!(crates >= 2, "found {crates} node crates: is the scan looking in native/crates?");
    assert!(missing.is_empty(), "registered nowhere: {missing:?}");
}

#[test]
fn node_ids_are_unique() {
    let mut seen = std::collections::HashSet::new();
    for p in ported() {
        assert!(seen.insert(p.id), "{} is registered twice", p.id);
    }
}

#[test]
fn ported_json_matches_the_registry() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ported.json");
    let mut registered: Vec<&str> = ported().map(|p| p.id).collect();
    registered.sort_unstable();
    if std::env::var_os("LATCH_WRITE_PORTED").is_some() {
        let lines: Vec<String> = registered.iter().map(|id| format!("  \"{id}\"")).collect();
        fs::write(&path, format!("[\n{}\n]\n", lines.join(",\n"))).unwrap();
        return;
    }
    let listed: Vec<String> = serde_json::from_str(&fs::read_to_string(&path).expect("native/ported.json")).unwrap();
    assert_eq!(
        listed, registered,
        "native/ported.json (what TypeScript records) must list exactly the registry, sorted: LATCH_WRITE_PORTED=1 writes it"
    );
}

#[test]
fn every_ported_node_has_a_definition() {
    for p in ported() {
        let def = latch_defs::get(p.id).unwrap_or_else(|| panic!("{} is not in native/defs/nodes.json", p.id));
        // A node may declare no outputs only if its entry says where its values go instead; and
        // one that says so must not declare any.
        match p.no_outputs {
            None => assert!(!def.outputs.is_empty(), "{} has no outputs (Ported::no_outputs, if meant)", p.id),
            Some(why) => assert!(def.outputs.is_empty(), "{} has outputs, yet {why}", p.id),
        }
    }
}

/// Each migration against the app's own (`native/defs/migrations.json`, written by
/// tests/unit/docs/nativeDefs.test.ts): the data it makes, keys in order; and every versioned
/// node that's ported has one, as each has in the app.
#[test]
fn migrations_match_the_apps() {
    use latch_value::Value;
    use latch_value::tagged::decode;
    let text = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../defs/migrations.json")).unwrap();
    let cases: serde_json::Value = serde_json::from_str(&text).unwrap();
    let mut seen = 0;
    for c in cases.as_array().unwrap() {
        let ty = c["type"].as_str().unwrap();
        let p = ported().find(|p| p.id == ty).unwrap_or_else(|| panic!("{ty} isn't ported"));
        let migrate = p.migrate.unwrap_or_else(|| panic!("{ty} has no migrate"));
        let Value::Object(data) = decode(&c["data"]).unwrap() else { panic!("data isn't an object") };
        let out = migrate(&data, c["from"].as_u64().unwrap() as u32);
        let want = decode(&c["out"]).unwrap();
        assert_eq!(Value::object(out.clone()), want, "{ty} from {}: {}", c["from"], c["data"]);
        let keys: Vec<&str> = c["keys"].as_array().unwrap().iter().map(|k| k.as_str().unwrap()).collect();
        assert_eq!(out.keys().map(String::as_str).collect::<Vec<_>>(), keys, "{ty}: key order");
        seen += 1;
    }
    assert!(seen >= 18);
    for p in ported() {
        let versioned = latch_defs::get(p.id).is_some_and(|d| d.data_version > 1);
        // CONDUYT Board's version 2 is `fixLegacyNodeData`, which the loader runs (flow.rs).
        if versioned && p.id != "conduyt-board" {
            assert!(p.migrate.is_some(), "{} is versioned and has no migrate", p.id);
        }
    }
}

/// A file with an older Shader loads through its migration: its edited preset code is kept (no
/// preset load on Play), where the same node at the current version, never loaded, loads it.
#[test]
fn an_older_node_loads_through_its_migration() {
    use latch_core::engine::Engine;
    use latch_core::flow::Flow;
    use latch_core::registry::Registry;
    let load = |version: u32| {
        let doc = serde_json::json!({"format": "latch-flow", "formatVersion": 2, "flow": {"id": "f", "name": "f",
            "nodes": [{"id": "s", "type": "shader", "version": version,
                "controls": {"preset": "plasma", "code": "void mainImage(out vec4 c, in vec2 f) { c = vec4(1.0); }"}}],
            "edges": []}});
        let mut r = Registry::new();
        r.add_ported(ported());
        let mut e = Engine::new(&Flow::from_doc(&doc).unwrap(), r).unwrap();
        e.start(0.0);
        e.frame(16.0);
        e.outputs("s").is_some_and(|o| o.contains_key("_preset_code"))
    };
    assert!(!load(1), "migrated: marked as loaded");
    assert!(load(2), "current and never loaded: loads its preset");
}
