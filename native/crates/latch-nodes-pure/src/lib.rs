//! Native executors for LATCH's pure nodes. Each module mirrors one `node.ts` under
//! `src/renderer/registry/<category>/<id>/` line for line; the replay vectors recorded from the
//! TypeScript tests (`tests/vectors.rs`) are what keep the two the same behaviour.
//!
//! Adding a node: write `<category>/<id_with_underscores>.rs`, add it to [`REGISTRY`], add the id
//! to `native/ported.json` (so the TypeScript side records vectors for it), and run the replay.

use latch_core::Node;

pub mod logic;
pub mod math;
pub mod string;
pub mod timing;

/// A ported node: its id, how to make an instance, and how many ulps its numeric outputs may
/// differ from V8's by. Non-zero only where an output passes through `sin`, `cos`, `tan`, `exp`,
/// `log`, `pow` or `atan2`: V8 has its own fdlibm port, Rust uses the platform's libm (§4.2).
pub struct Ported {
    pub id: &'static str,
    pub create: fn() -> Box<dyn Node>,
    pub ulps: u64,
}

fn make<T: Node + Default + 'static>() -> Box<dyn Node> {
    Box::new(T::default())
}

/// Every ported node, sorted by id.
pub static REGISTRY: &[Ported] = &[
    Ported { id: "lfo", create: make::<timing::lfo::Lfo>, ulps: 4 },
    Ported { id: "map-range", create: make::<math::map_range::MapRange>, ulps: 0 },
    Ported { id: "sample-hold", create: make::<logic::sample_hold::SampleHold>, ulps: 0 },
    Ported { id: "smooth", create: make::<math::smooth::Smooth>, ulps: 4 },
    Ported { id: "string-template", create: make::<string::string_template::StringTemplate>, ulps: 0 },
];

pub fn find(id: &str) -> Option<&'static Ported> {
    REGISTRY.iter().find(|p| p.id == id)
}

/// A new instance of a node type's native executor (`latch_core::engine::Factory`).
pub fn create(id: &str) -> Option<Box<dyn Node>> {
    find(id).map(|p| (p.create)())
}
