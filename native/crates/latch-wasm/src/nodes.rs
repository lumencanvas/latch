//! Which nodes run in Rust in the browser: every ported one. The page answers all they ask of their
//! host ([`crate::page_net`]); any other type (a custom node, or one the app was told to run itself) is
//! the page's own, a foreign node here.
//!
//! What shows that a type is ready for the page: its stories, run on its Rust executor behind the
//! page's host, record what the TypeScript one's did (`tests/helpers/coreNode.ts`), and the whole-flow
//! recordings that hold it replay (docs/agents/plans/RUST_CORE_EVERYWHERE_2026-12-25.md §5).

use latch_core::registry::{Ported, Registry};

/// Every ported node in this build.
pub fn native() -> impl Iterator<Item = &'static Ported> {
    latch_nodes_pure::ported()
        .chain(latch_net::ported())
        .chain(latch_gfx::ported())
        .chain(latch_physics::ported())
        .chain(latch_code::ported())
        .chain(latch_html::ported())
        .chain(latch_intl::ported())
}

pub fn registry() -> Registry {
    let mut r = Registry::new();
    r.add_ported(native());
    r
}

#[cfg(test)]
mod tests {
    use latch_core::registry::Parity;
    use std::path::Path;

    /// `file` in `native/` holds `text`, or is written with it (`LATCH_WRITE_BROWSER_TYPES=1`).
    fn holds(file: &str, text: &str) {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(file);
        if std::env::var_os("LATCH_WRITE_BROWSER_TYPES").is_some() {
            std::fs::write(&path, text).unwrap();
            return;
        }
        let kept = std::fs::read_to_string(&path).unwrap_or_default();
        assert!(kept == text, "native/{file} is out of date: LATCH_WRITE_BROWSER_TYPES=1 cargo test -p latch-wasm");
    }

    /// `native/browser-types.json` lists what runs in Rust in the browser, so a node moving in or
    /// out of the wasm build shows in review (and in the docs' "runs in Rust" badges).
    #[test]
    fn browser_types_json_lists_what_the_core_runs() {
        let mut ids: Vec<&str> = super::native().map(|p| p.id).collect();
        ids.sort_unstable();
        let lines: Vec<String> = ids.iter().map(|id| format!("  \"{id}\"")).collect();
        holds("browser-types.json", &format!("[\n{}\n]\n", lines.join(",\n")));
    }

    /// `native/parity.json` is each inexact node's tolerance, for `scripts/compare-vectors.mjs`.
    #[test]
    fn parity_json_holds_the_inexact_nodes_tolerances() {
        let mut lines: Vec<String> = super::native()
            .filter_map(|p| match p.parity {
                Parity::Exact => None,
                Parity::Ulps(n) => Some(format!("  \"{}\": {{ \"ulps\": {n} }}", p.id)),
                Parity::Relative(r) => Some(format!("  \"{}\": {{ \"relative\": {r:e} }}", p.id)),
            })
            .collect();
        lines.sort_unstable();
        holds("parity.json", &format!("{{\n{}\n}}\n", lines.join(",\n")));
    }
}
