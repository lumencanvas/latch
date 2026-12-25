//! Which nodes run in Rust in the browser: those whose executor needs no host service (a browser
//! has its services on the TypeScript side: WebGL, Web Audio, MediaPipe, devices). The app runs
//! every other type itself, as a foreign node.
//!
//! Whole categories of `latch-nodes-pure` whose nodes compute from their inputs, controls, clock
//! and trigger edges alone, less the few that reach a host. Send and Receive are the message
//! bus's only users, so they move together. The whole-flow recordings run through the browser's
//! engine check the list (docs/agents/plans/BROWSER_CORE_2026-12-24.md §3).

use latch_core::registry::{Ported, Registry};
use latch_nodes_pure as pure;

const CATEGORIES: &[&[&[Ported]]] = &[
    pure::math::NODES,
    pure::logic::NODES,
    pure::string::NODES,
    pure::timing::NODES,
    pure::messaging::NODES,
    pure::subflows::NODES,
    pure::code::NODES,
    pure::data::NODES,
    pure::inputs::NODES,
];

/// In those categories but on the host: Store (the browser's IndexedDB), and the inputs that read
/// the page (pointer, keys, motion, position, files, XR).
const ON_THE_HOST: &[&str] = &["store", "pointer", "key-input", "device-motion", "location", "file-open", "xr-input"];

pub fn native() -> impl Iterator<Item = &'static Ported> {
    CATEGORIES.iter().flat_map(|c| c.iter()).flat_map(|f| f.iter()).filter(|p| !ON_THE_HOST.contains(&p.id))
}

pub fn registry() -> Registry {
    let mut r = Registry::new();
    r.add_ported(native());
    r
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    /// `native/browser-types.json` lists what runs in Rust in the browser, so a node moving in or
    /// out of the wasm build shows in review (and in the docs' "runs in Rust" badges).
    #[test]
    fn browser_types_json_lists_what_the_core_runs() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../browser-types.json");
        let mut ids: Vec<&str> = super::native().map(|p| p.id).collect();
        ids.sort_unstable();
        if std::env::var_os("LATCH_WRITE_BROWSER_TYPES").is_some() {
            let lines: Vec<String> = ids.iter().map(|id| format!("  \"{id}\"")).collect();
            std::fs::write(&path, format!("[\n{}\n]\n", lines.join(",\n"))).unwrap();
            return;
        }
        let listed: Vec<String> =
            serde_json::from_str(&std::fs::read_to_string(&path).expect("native/browser-types.json")).unwrap();
        assert_eq!(
            listed, ids,
            "native/browser-types.json must list exactly what the browser's core runs, sorted: \
             LATCH_WRITE_BROWSER_TYPES=1 cargo test -p latch-wasm writes it"
        );
    }
}
