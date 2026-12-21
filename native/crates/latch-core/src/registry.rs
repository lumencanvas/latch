//! Which native executor runs each node type.
//!
//! A node declares itself where it is written, as a `node.ts` ends in `defineNode(...)`: its file
//! ends in a `NODES` list of [`Ported`] entries (its id, its executor, how its outputs compare with
//! the browser's). Each category's `mod.rs` declares its files as plain modules (so tools that walk
//! the module tree, such as cargo-mutants, find them) and lists their entries as its own `NODES`;
//! the compiler rejects an entry without its module, and `latch-nodes`' registry test a module
//! without its entry.
//!
//! Each crate of nodes adds its own to a [`Registry`] (`latch_nodes_pure::register`,
//! `latch_net::register`, later the device and GPU crates); `latch-nodes` gathers them all for a
//! host. A maker is a closure, so a crate whose nodes need a host service (a socket, a serial port,
//! a GPU device) can hand it to each node it makes.

use crate::Node;
use latch_value::Map;
use std::collections::HashMap;

/// Makes a fresh executor for a node type, or `None` if it has none. The engine asks again for a
/// node's type whenever it needs a fresh instance (Stop, a new node, a node given a new type).
/// Any `Fn(&str) -> Option<Box<dyn Node>>` is one; so is a [`Registry`].
pub trait Executors: Send + Sync {
    fn create(&self, ty: &str) -> Option<Box<dyn Node>>;
    /// Node type `ty`'s `migrate(data, from)`, for data saved at an older version than its
    /// definition's; `None` when there isn't one here.
    fn migrate(&self, _ty: &str) -> Option<Migrate> {
        None
    }
}

/// A node's `migrate(data, from)` (node.ts): its saved controls at data version `from`, brought
/// up to its definition's version, as the app's file import runs it (`migrateNode`).
pub type Migrate = fn(&Map, u32) -> Map;

impl<F> Executors for F
where
    F: Fn(&str) -> Option<Box<dyn Node>> + Send + Sync,
{
    fn create(&self, ty: &str) -> Option<Box<dyn Node>> {
        self(ty)
    }
}

/// How a node's recorded outputs are compared with ours.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Parity {
    /// Bit for bit (NaN equals NaN; -0 is not 0).
    Exact,
    /// Numbers may differ by this many ulps. Only where an output passes through `sin`, `cos`,
    /// `tan`, `exp`, `log`, `pow` or `atan2`: V8's results aren't correctly rounded and change
    /// between versions; ours come from the `libm` crate (`latch_value::math`).
    Ulps(u64),
    /// Numbers may differ by this fraction of `max(1, |value|)`: for a node that magnifies a
    /// last-bit difference no implementation can avoid.
    Relative(f64),
}

impl Parity {
    /// The ulp allowance (0 unless [`Parity::Ulps`]).
    pub fn ulps(self) -> u64 {
        if let Parity::Ulps(n) = self { n } else { 0 }
    }
}

/// A node's end of the message bus: a value travels from every Send to every Receive, past the
/// wires (what a tolerance downstream of a node follows).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BusEnd {
    Sends,
    Receives,
}

/// A ported node: its id, how to make an executor, and what the parity tests need to know of it.
#[derive(Debug, Clone, Copy)]
pub struct Ported {
    pub id: &'static str,
    pub create: fn() -> Box<dyn Node>,
    pub parity: Parity,
    pub bus: Option<BusEnd>,
    /// Why it declares no outputs, for a node whose values leave some other way.
    pub no_outputs: Option<&'static str>,
    /// Outputs whose text is a JavaScript engine's error message (a code node's `error`): the
    /// replay compares them for being a message or not, as V8's and QuickJS's wording differ.
    pub messages: &'static [&'static str],
    /// Its `migrate`, if it has one.
    pub migrate: Option<Migrate>,
    /// Why a recorded case can't replay it alone (it reads the flow it runs in, as Scene Morph
    /// reads the flow's scenes and nodes): the whole-flow recordings check it instead.
    pub by_flows: Option<&'static str>,
    /// Why its unit tests (`node.test.ts`, any others beside it, and shared ones such as
    /// tests/unit/registry/mediapipe-nodes.test.ts) can't replay: they fake the library it runs on
    /// (a mocked loader or service, a hand-made avatar). What the recorders record (its grid cases,
    /// stories and flows) replays as usual.
    pub faked_tests: Option<&'static str>,
    /// An input whose object it changes in place (an avatar Alive or Look At turns): the nodes
    /// before it output that same object, so a flow's replay compares them as loosely as it.
    pub changes_input: Option<&'static str>,
}

fn make<T: Node + Default + 'static>() -> Box<dyn Node> {
    Box::new(T::default())
}

impl Ported {
    /// Node type `id`, run by a fresh `T` each time one is needed, compared exactly.
    pub const fn new<T: Node + Default + 'static>(id: &'static str) -> Ported {
        Ported {
            id,
            create: make::<T>,
            parity: Parity::Exact,
            bus: None,
            no_outputs: None,
            messages: &[],
            migrate: None,
            by_flows: None,
            faked_tests: None,
            changes_input: None,
        }
    }

    /// Compared other than exactly (see [`Parity`]).
    pub const fn parity(mut self, parity: Parity) -> Ported {
        self.parity = parity;
        self
    }

    /// One end of the message bus.
    pub const fn bus(mut self, end: BusEnd) -> Ported {
        self.bus = Some(end);
        self
    }

    /// Outputs that carry an engine's error message (see [`Ported::messages`]).
    pub const fn messages(mut self, ports: &'static [&'static str]) -> Ported {
        self.messages = ports;
        self
    }

    /// Migrates data saved at an older version with `migrate`.
    pub const fn migrate(mut self, migrate: Migrate) -> Ported {
        self.migrate = Some(migrate);
        self
    }

    /// It changes the object on `port` in place (see [`Ported::changes_input`]).
    pub const fn changes_input(mut self, port: &'static str) -> Ported {
        self.changes_input = Some(port);
        self
    }

    /// Its own unit tests left out of the replay, for the reason given (see [`Ported::faked_tests`]).
    pub const fn faked_tests(mut self, why: &'static str) -> Ported {
        self.faked_tests = Some(why);
        self
    }

    /// Checked by the whole-flow recordings only, for the reason given (see [`Ported::by_flows`]).
    pub const fn by_flows(mut self, why: &'static str) -> Ported {
        self.by_flows = Some(why);
        self
    }

    /// Declares no outputs in its definition, its values leaving as `why` says.
    pub const fn no_outputs(mut self, why: &'static str) -> Ported {
        self.no_outputs = Some(why);
        self
    }
}

type Maker = Box<dyn Fn() -> Box<dyn Node> + Send + Sync>;

/// Node types and how to make each one's executor.
#[derive(Default)]
pub struct Registry {
    makers: HashMap<String, Maker>,
    migrations: HashMap<String, Migrate>,
}

impl Registry {
    pub fn new() -> Self {
        Self::default()
    }

    /// Add a node type. Adding one already there replaces it: a host can put its own executor in
    /// place of a crate's.
    pub fn add(
        &mut self,
        ty: impl Into<String>,
        make: impl Fn() -> Box<dyn Node> + Send + Sync + 'static,
    ) -> &mut Self {
        self.makers.insert(ty.into(), Box::new(make));
        self
    }

    pub fn contains(&self, ty: &str) -> bool {
        self.makers.contains_key(ty)
    }

    /// Every node type with an executor, sorted.
    pub fn types(&self) -> Vec<&str> {
        let mut t: Vec<&str> = self.makers.keys().map(String::as_str).collect();
        t.sort_unstable();
        t
    }
}

impl Registry {
    /// Add ported nodes, each made by its `create`.
    pub fn add_ported<'p>(&mut self, nodes: impl IntoIterator<Item = &'p Ported>) -> &mut Self {
        for p in nodes {
            self.add(p.id, p.create);
            match p.migrate {
                Some(m) => self.migrations.insert(p.id.to_owned(), m),
                None => self.migrations.remove(p.id),
            };
        }
        self
    }
}

impl Executors for Registry {
    fn create(&self, ty: &str) -> Option<Box<dyn Node>> {
        self.makers.get(ty).map(|make| make())
    }

    fn migrate(&self, ty: &str) -> Option<Migrate> {
        self.migrations.get(ty).copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Ctx, NodeError, Outputs};

    struct Named(&'static str);
    impl Node for Named {
        fn run(&mut self, _: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
            Ok(crate::outputs([("name", latch_value::Value::from(self.0))]))
        }
    }

    #[test]
    fn crates_add_types_and_a_later_add_replaces() {
        let mut r = Registry::new();
        r.add("b", || Box::new(Named("first"))).add("a", || Box::new(Named("a")));
        r.add("b", || Box::new(Named("second")));
        assert_eq!(r.types(), ["a", "b"]);
        assert!(r.contains("a") && !r.contains("c"));
        assert!(r.create("c").is_none());
        // A maker can carry what its nodes need (a host service, here a name).
        let service = "from the host";
        r.add("c", move || Box::new(Named(service)));
        assert!(r.create("c").is_some());
    }
}
