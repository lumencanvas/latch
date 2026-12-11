//! Which native executor runs each node type. Each crate of nodes adds its own to a [`Registry`]
//! (`latch_nodes_pure::register`, and later the net, device and GPU crates), so a host links the
//! crates it wants and builds one registry from them. A maker is a closure, so a crate whose nodes
//! need a host service (a socket, a serial port, a GPU device) can hand it to each node it makes.

use crate::Node;
use std::collections::HashMap;

/// Makes a fresh executor for a node type, or `None` if it has none. The engine asks again for a
/// node's type whenever it needs a fresh instance (Stop, a new node, a node given a new type).
/// Any `Fn(&str) -> Option<Box<dyn Node>>` is one; so is a [`Registry`].
pub trait Executors: Send + Sync {
    fn create(&self, ty: &str) -> Option<Box<dyn Node>>;
}

impl<F> Executors for F
where
    F: Fn(&str) -> Option<Box<dyn Node>> + Send + Sync,
{
    fn create(&self, ty: &str) -> Option<Box<dyn Node>> {
        self(ty)
    }
}

type Maker = Box<dyn Fn() -> Box<dyn Node> + Send + Sync>;

/// Node types and how to make each one's executor.
#[derive(Default)]
pub struct Registry {
    makers: HashMap<String, Maker>,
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

impl Executors for Registry {
    fn create(&self, ty: &str) -> Option<Box<dyn Node>> {
        self.makers.get(ty).map(|make| make())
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
