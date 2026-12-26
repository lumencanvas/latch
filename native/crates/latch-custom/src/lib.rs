//! Custom nodes from a folder, as the desktop app loads them (src/renderer/services/customNodes):
//!
//! ```text
//! custom-nodes/
//! └── my-node/
//!     ├── definition.json    # the node's id, name, ports and controls
//!     └── executor.js        # or executor.ts, or executor.wasm
//! ```
//!
//! - `executor.js` is the app's: `export default function (ctx) { … }` returning a `Map` (or an
//!   object) of outputs, run in QuickJS ([`latch_code::custom`]) as the app runs it.
//! - `executor.ts` is the same with types, stripped first as Node's `stripTypeScriptTypes` strips
//!   them (`typescript` feature).
//! - `executor.wasm` is a WebAssembly module of any language, run by the ABI in [`wasm`]; for Rust,
//!   the `latch-node-sdk` crate writes that ABI.
//!
//! A package is checked as the app checks it (`validateDefinition`: the fields it needs, no
//! duplicate port or control ids) and its executor compiled; one that fails is reported, not
//! loaded. Its definition is added to [`latch_defs`] ([`Package::define`]: before a flow using it
//! is read, so the flow reads its ports), its executor to each [`Registry`] ([`Package::add_to`]).
//! A package can't take a built-in node's id.

use std::path::{Path, PathBuf};

use latch_core::registry::Registry;
use latch_defs::NodeDef;
use serde_json::Value as J;

pub mod wasm;

/// What runs a package's nodes.
#[derive(Clone)]
pub enum Executor {
    /// `executor.js`, or `executor.ts` with its types stripped.
    Js(latch_code::custom::CustomCode),
    /// `executor.wasm`.
    Wasm(wasm::WasmCode),
}

/// A loaded package.
#[derive(Clone)]
pub struct Package {
    /// Its folder's name.
    pub name: String,
    pub definition: NodeDef,
    pub executor: Executor,
}

/// What a folder of packages held.
#[derive(Default, Clone)]
pub struct Loaded {
    pub packages: Vec<Package>,
    /// Each package that didn't load, and why.
    pub errors: Vec<(String, String)>,
}

/// The executor files, in the order they're looked for. A package has one.
pub const EXECUTORS: [&str; 3] = ["executor.js", "executor.ts", "executor.wasm"];

/// Every package in `dir` (each folder in it with a `definition.json`), sorted by name. A package whose id another package
/// or a built-in node has is an error.
pub fn load(dir: &Path) -> Result<Loaded, String> {
    let mut folders: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| format!("{}: {e}", dir.display()))?
        .filter_map(Result::ok)
        .map(|e| e.path())
        // As the app's scan: a folder is a package if it has a definition.json and its name
        // doesn't start with a dot.
        .filter(|p| p.is_dir() && p.join("definition.json").is_file())
        .filter(|p| !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')))
        .collect();
    folders.sort();
    let mut out = Loaded::default();
    for folder in folders {
        let name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        match load_package(&folder) {
            Ok(p) if latch_defs::get(&p.definition.id).is_some() => {
                out.errors.push((name, format!("\"{}\" is a built-in node's id", p.definition.id)));
            }
            Ok(p) if out.packages.iter().any(|q| q.definition.id == p.definition.id) => {
                out.errors.push((name, format!("\"{}\" is another package's id", p.definition.id)));
            }
            Ok(p) => out.packages.push(p),
            Err(e) => out.errors.push((name, e)),
        }
    }
    Ok(out)
}

/// The package in `folder`.
pub fn load_package(folder: &Path) -> Result<Package, String> {
    let name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let text = std::fs::read_to_string(folder.join("definition.json")).map_err(|e| format!("definition.json: {e}"))?;
    let json: J = serde_json::from_str(&text).map_err(|e| format!("definition.json: {e}"))?;
    let definition = validate(&json)?;
    let present: Vec<&str> = EXECUTORS.into_iter().filter(|f| folder.join(f).is_file()).collect();
    let executor = match present.as_slice() {
        [] => return Err(format!("no executor: add one of {}", EXECUTORS.join(", "))),
        [one] => *one,
        more => return Err(format!("more than one executor ({}): keep one", more.join(", "))),
    };
    let path = folder.join(executor);
    let id = definition.id.clone();
    let executor = match executor {
        "executor.wasm" => {
            let bytes = std::fs::read(&path).map_err(|e| format!("{executor}: {e}"))?;
            Executor::Wasm(wasm::WasmCode::new(&bytes, &id).map_err(|e| format!("{executor}: {e}"))?)
        }
        _ => {
            let source = std::fs::read_to_string(&path).map_err(|e| format!("{executor}: {e}"))?;
            let code = if executor == "executor.ts" { strip_types(&source)? } else { source };
            let def = latch_value::tagged::decode(&json).map_err(|e| format!("definition.json: {e}"))?;
            Executor::Js(latch_code::custom::CustomCode::new(code, def).map_err(|e| format!("{executor}: {e}"))?)
        }
    };
    Ok(Package { name, definition, executor })
}

impl Package {
    /// Its definition added to [`latch_defs`] (before a flow using it is read).
    pub fn define(&self) -> Result<(), String> {
        latch_defs::add(self.definition.clone())
    }

    /// Its executor added to `registry`.
    pub fn add_to(&self, registry: &mut Registry) {
        match &self.executor {
            Executor::Js(code) => {
                let code = code.clone();
                registry.add(self.definition.id.clone(), move || Box::new(code.node()));
            }
            Executor::Wasm(code) => {
                let code = code.clone();
                registry.add(self.definition.id.clone(), move || Box::new(code.node()));
            }
        }
    }
}

impl Loaded {
    /// Every package's definition added to [`latch_defs`] and its executor to `registry`.
    pub fn register(&self, registry: &mut Registry) -> Result<(), String> {
        for p in &self.packages {
            p.define()?;
            p.add_to(registry);
        }
        Ok(())
    }
}

/// `validateDefinition`'s checks of what a definition needs: `id`, `name`, `version`, `icon` and
/// `category` as text, `description` as text (empty or not), `platforms` a list of at least one, the
/// ports and controls as lists, and no two ports (or controls) of one id. Its messages, too.
/// (The category's and platforms' values, and each control's widget props, are the app's to
/// check: they change only how the node is shown.)
pub fn validate(json: &J) -> Result<NodeDef, String> {
    if !json.is_object() {
        return Err("Definition must be an object".into());
    }
    let text = |field: &str, min: usize| -> Result<(), String> {
        match json.get(field) {
            Some(J::String(s)) if s.encode_utf16().count() >= min => Ok(()),
            Some(J::String(_)) => Err(format!("{field} must be at least {min} character(s)")),
            _ => Err(format!("{field} must be a string")),
        }
    };
    for field in ["id", "name", "version"] {
        text(field, 1)?;
    }
    text("description", 0)?;
    text("icon", 1)?;
    text("category", 1)?;
    let list = |field: &str| -> Result<&Vec<J>, String> {
        json.get(field).and_then(J::as_array).ok_or_else(|| format!("{field} must be an array"))
    };
    if list("platforms")?.is_empty() {
        return Err("platforms must contain at least one platform".into());
    }
    for (field, duplicate) in [
        ("inputs", "Duplicate input port IDs found"),
        ("outputs", "Duplicate output port IDs found"),
        ("controls", "Duplicate control IDs found"),
    ] {
        let ids: Vec<Option<&str>> = list(field)?.iter().map(|p| p.get("id").and_then(J::as_str)).collect();
        if let Some(i) = ids.iter().position(Option::is_none) {
            return Err(format!("{field}[{i}].id must be a string"));
        }
        let mut seen = std::collections::HashSet::new();
        if !ids.iter().all(|id| seen.insert(*id)) {
            return Err(duplicate.into());
        }
    }
    latch_defs::from_app(json)
}

/// An `executor.ts` as JavaScript: its types removed as Node's `module.stripTypeScriptTypes` (the
/// app's, in Electron) removes them by default: each replaced by spaces, so lines and columns stay.
/// What only a transform could write (an `enum`, a `namespace` with code, parameter properties) is
/// an error, as there.
#[cfg(feature = "typescript")]
pub fn strip_types(ts: &str) -> Result<String, String> {
    use swc_common::errors::Handler;
    use swc_common::sync::Lrc;
    let cm: Lrc<swc_common::SourceMap> = Lrc::default();
    let said = Said::default();
    let handler = Handler::with_emitter_writer(Box::new(said.clone()), Some(cm.clone()));
    let options = swc_ts_fast_strip::Options { filename: Some("executor.ts".into()), ..Default::default() };
    match swc_ts_fast_strip::operate(&cm, &handler, ts.to_owned(), options) {
        Ok(out) => Ok(out.code),
        Err(e) => {
            let detail = said.text();
            Err(format!("executor.ts: {}", if detail.trim().is_empty() { e.message } else { detail.trim().to_owned() }))
        }
    }
}

/// Without the `typescript` feature an `executor.ts` isn't loaded.
#[cfg(not(feature = "typescript"))]
pub fn strip_types(_ts: &str) -> Result<String, String> {
    Err("executor.ts needs a latch built with TypeScript (the `typescript` feature)".into())
}

/// What swc's handler wrote: the diagnostics, as text.
#[cfg(feature = "typescript")]
#[derive(Clone, Default)]
struct Said(std::sync::Arc<std::sync::Mutex<Vec<u8>>>);

#[cfg(feature = "typescript")]
impl Said {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.0.lock().unwrap_or_else(|e| e.into_inner())).into_owned()
    }
}

#[cfg(feature = "typescript")]
impl std::io::Write for Said {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::{Ctx, EdgeState};
    use latch_value::{Map, Value};

    fn package(dir: &Path, name: &str, definition: &str, files: &[(&str, &str)]) -> PathBuf {
        let folder = dir.join(name);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("definition.json"), definition).unwrap();
        for (f, text) in files {
            std::fs::write(folder.join(f), text).unwrap();
        }
        folder
    }

    fn definition(id: &str) -> String {
        format!(
            r#"{{"id":"{id}","name":"Double","version":"1.0.0","description":"","icon":"x","category":"math",
                "platforms":["electron"],"inputs":[{{"id":"in","type":"number"}}],"outputs":[{{"id":"out","type":"number"}}],
                "controls":[{{"id":"factor","type":"number","default":2}}]}}"#
        )
    }

    #[test]
    fn a_folder_of_packages_loads_each_kind_and_reports_the_rest() {
        let dir = std::env::temp_dir().join(format!("latch-custom-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let js =
            "export default function (ctx) { return new Map([['out', ctx.inputs.get('in') * ctx.num('factor', 1)]]) }";
        package(&dir, "a-js", &definition("test-double-js"), &[("executor.js", js)]);
        let ts = "export default function (ctx: { inputs: Map<string, number> }): Map<string, number> { return new Map([['out', (ctx.inputs.get('in') as number) + 1]]) }";
        package(&dir, "b-ts", &definition("test-plus-one-ts"), &[("executor.ts", ts)]);
        package(&dir, "c-two", &definition("test-two"), &[("executor.js", js), ("executor.ts", ts)]);
        package(&dir, "d-none", &definition("test-none"), &[]);
        package(&dir, "e-builtin", &definition("lfo"), &[("executor.js", js)]);
        package(&dir, "f-bad", r#"{"id":"x","name":"X"}"#, &[("executor.js", js)]);
        package(&dir, "g-dup", &definition("test-double-js"), &[("executor.js", js)]);
        std::fs::create_dir_all(dir.join("h-not-a-package")).unwrap();
        package(&dir, ".hidden", &definition("test-hidden"), &[("executor.js", js)]);
        let loaded = load(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let names: Vec<&str> = loaded.packages.iter().map(|p| p.name.as_str()).collect();
        let errors: Vec<String> = loaded.errors.iter().map(|(n, e)| format!("{n}: {e}")).collect();
        assert_eq!(names, ["a-js", "b-ts"], "{errors:?}");
        assert_eq!(
            errors,
            [
                "c-two: more than one executor (executor.js, executor.ts): keep one",
                "d-none: no executor: add one of executor.js, executor.ts, executor.wasm",
                "e-builtin: \"lfo\" is a built-in node's id",
                "f-bad: version must be a string",
                "g-dup: \"test-double-js\" is another package's id",
            ]
        );
        let mut registry = Registry::new();
        loaded.register(&mut registry).unwrap();
        assert_eq!(latch_defs::get("test-double-js").map(|d| d.name.as_str()), Some("Double"));
        let run = |ty: &str, input: f64| {
            use latch_core::registry::Executors;
            let mut node = registry.create(ty).expect("registered");
            let inputs: Map = [("in".to_owned(), Value::Num(input))].into_iter().collect();
            let controls: Map = [("factor".to_owned(), Value::Num(3.0))].into_iter().collect();
            let mut edges = EdgeState::default();
            node.run(&mut Ctx::new(&inputs, &controls, &mut edges)).unwrap()["out"].clone()
        };
        assert_eq!(run("test-double-js", 2.0), Value::Num(6.0));
        assert_eq!(run("test-plus-one-ts", 2.0), Value::Num(3.0));
    }

    #[test]
    fn the_definition_is_checked_as_the_app_checks_it() {
        let mut def: J = serde_json::from_str(&definition("x")).unwrap();
        assert!(validate(&def).is_ok());
        def["description"] = J::Null;
        assert_eq!(validate(&def).unwrap_err(), "description must be a string");
        def["description"] = J::from("");
        def["platforms"] = serde_json::json!([]);
        assert_eq!(validate(&def).unwrap_err(), "platforms must contain at least one platform");
        def["platforms"] = serde_json::json!(["web"]);
        def["outputs"] = serde_json::json!([{"id": "a", "type": "number"}, {"id": "a", "type": "number"}]);
        assert_eq!(validate(&def).unwrap_err(), "Duplicate output port IDs found");
    }

    #[test]
    fn typescript_loses_only_its_types() {
        let ts = "type N = number\nexport default (ctx: any): Map<string, N> => new Map([['out', 1 as N]])\n";
        let js = strip_types(ts).unwrap();
        assert_eq!(js.lines().count(), ts.lines().count());
        assert!(!js.contains(": any") && !js.contains("as N") && js.contains("export default (ctx"));
        let e = strip_types("enum E { A }\nexport default () => ({})").unwrap_err();
        assert!(e.contains("enum"), "{e}");
    }
}
