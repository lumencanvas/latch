//! State that every node of a flow shares, as a TypeScript module-level singleton is (the
//! message bus, `services/messaging/MessageBus.ts`). An engine holds one of each type, made on
//! first use, and calls its hooks where the TypeScript engine runs `defineLifecycle`'s
//! (`engine/nodeState.ts`, called from `ExecutionEngine`).
//!
//! Per-node state stays in the node itself; this is only for what nodes share.

use crate::net::Net;
use std::any::{Any, TypeId};

/// One kind of shared state, with `defineLifecycle`'s hooks. Each does nothing unless overridden.
///
/// A value is made the first time a node asks for it, while TypeScript's exists from module load,
/// so hooks that ran before then never reach it. Its `Default` must be the state those hooks would
/// have left: true of anything whose hooks only clear (the message bus).
pub trait Shared: Any + Send {
    /// Before the first node of a frame (`beginFrame`).
    fn begin_frame(&mut self) {}
    /// After the last node of a frame, before subflow instances fold (`endFrame`).
    fn end_frame(&mut self) {}
    /// Play (`onStart`).
    fn on_start(&mut self) {}
    /// An edit removed nodes (`gc`); `valid` says whether an id is still in the flow. `net`: the
    /// host's connections, for state that holds sockets (CLASP's).
    fn gc(&mut self, _valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {}
    /// An edit removed nodes: what is kept for a place, a flow's id and a node's id there
    /// (`resourceKey`, services/flowOfNode.ts), goes if `alive` says that flow no longer holds that
    /// node (`resourceAlive`). The app asks of every flow it has; an engine, of the flows it runs.
    fn gc_places(&mut self, _alive: &dyn Fn(&str, &str) -> bool, _net: &mut dyn Net) {}
    /// Stop (`disposeAll`).
    fn dispose_all(&mut self, _net: &mut dyn Net) {}
    /// While a live host waits for the next frame: what the browser handles as it arrives, between
    /// frames (a port's replies, its timers). `now_ms` is on the clock nodes see as total time.
    /// Replays call it only before a Stop between frames (the timers due by then fire first);
    /// otherwise what happened between frames is played at the next one.
    fn between_frames(&mut self, _net: &mut dyn Net, _now_ms: f64) {}
    /// At the start of each frame, before any node: what the browser's timers did since the last
    /// frame (bellows' clock timer, which schedules notes ahead). `now_ms` as in
    /// [`Shared::between_frames`]. A replay calls it once a frame, after the audio clock moves.
    fn frame_start(&mut self, _net: &mut dyn Net, _now_ms: f64) {}
    /// After the frame's nodes' [`crate::Node::after_frame`]: what the app's promises finish for
    /// a module's loads once the frame is over (a decoded file). A single node's runner calls it
    /// right after the node's, as the stories settle it.
    fn after_frame(&mut self, _net: &mut dyn Net) {}
    /// Work Stop set going is still running (a board's cleanup draining before its port
    /// closes): a live host keeps calling [`Shared::between_frames`] until it isn't.
    fn busy(&self) -> bool {
        false
    }
}

/// An engine's shared state: one value per type, in the order first used (the order hooks run).
#[derive(Default)]
pub struct SharedState {
    items: Vec<(TypeId, Box<dyn Shared>)>,
}

impl SharedState {
    pub fn new() -> Self {
        SharedState::default()
    }

    /// The `T`, made with `T::default()` the first time.
    pub fn get<T: Shared + Default>(&mut self) -> &mut T {
        let id = TypeId::of::<T>();
        let i = match self.items.iter().position(|(t, _)| *t == id) {
            Some(i) => i,
            None => {
                self.items.push((id, Box::new(T::default())));
                self.items.len() - 1
            }
        };
        let any: &mut dyn Any = self.items[i].1.as_mut();
        any.downcast_mut::<T>().expect("each item is stored under its own type's id")
    }

    /// The `T` if a node has made it.
    pub fn peek<T: Shared>(&self) -> Option<&T> {
        let id = TypeId::of::<T>();
        let (_, s) = self.items.iter().find(|(t, _)| *t == id)?;
        let any: &dyn Any = s.as_ref();
        any.downcast_ref::<T>()
    }

    pub fn begin_frame(&mut self) {
        self.items.iter_mut().for_each(|(_, s)| s.begin_frame());
    }

    pub fn end_frame(&mut self) {
        self.items.iter_mut().for_each(|(_, s)| s.end_frame());
    }

    pub fn on_start(&mut self) {
        self.items.iter_mut().for_each(|(_, s)| s.on_start());
    }

    pub fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        self.items.iter_mut().for_each(|(_, s)| s.gc(valid, net));
    }

    pub fn gc_places(&mut self, alive: &dyn Fn(&str, &str) -> bool, net: &mut dyn Net) {
        self.items.iter_mut().for_each(|(_, s)| s.gc_places(alive, net));
    }

    pub fn dispose_all(&mut self, net: &mut dyn Net) {
        self.items.iter_mut().for_each(|(_, s)| s.dispose_all(net));
    }

    pub fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.items.iter_mut().for_each(|(_, s)| s.between_frames(net, now_ms));
    }

    pub fn frame_start(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.items.iter_mut().for_each(|(_, s)| s.frame_start(net, now_ms));
    }

    pub fn after_frame(&mut self, net: &mut dyn Net) {
        self.items.iter_mut().for_each(|(_, s)| s.after_frame(net));
    }

    pub fn busy(&self) -> bool {
        self.items.iter().any(|(_, s)| s.busy())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Log(Vec<String>);

    impl Shared for Log {
        fn begin_frame(&mut self) {
            self.0.push("begin".into());
        }
        fn end_frame(&mut self) {
            self.0.push("end".into());
        }
        fn on_start(&mut self) {
            self.0.push("start".into());
        }
        fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
            self.0.retain(|s| valid(s));
        }
        fn dispose_all(&mut self, _net: &mut dyn Net) {
            self.0.clear();
        }
    }

    #[derive(Default)]
    struct Count(u32);

    impl Shared for Count {
        fn end_frame(&mut self) {
            self.0 += 1;
        }
    }

    #[test]
    fn one_of_each_type_made_on_first_use_with_every_hook_reaching_it() {
        let mut s = SharedState::new();
        s.end_frame(); // nothing made yet: nothing to call
        s.get::<Log>().0.push("x".into());
        s.get::<Count>();
        s.on_start();
        s.begin_frame();
        s.end_frame();
        assert_eq!(s.get::<Log>().0, ["x", "start", "begin", "end"]);
        assert_eq!(s.get::<Count>().0, 1, "the same Count, not a fresh one");
        s.gc(&|id| id != "start", &mut crate::net::NoNet);
        assert_eq!(s.get::<Log>().0, ["x", "begin", "end"]);
        s.dispose_all(&mut crate::net::NoNet);
        assert!(s.get::<Log>().0.is_empty());
    }
}
