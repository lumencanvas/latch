//! Chains of Web Bluetooth calls, as the TypeScript's async functions run them: a node's own
//! executor, polled by the node.
//!
//! A chain is a Rust future. It holds no network: each call it makes goes through its [`Io`],
//! whose call the executor makes with the node's network before polling the chain again, so the
//! chain runs on from the call at once, as a function call would. A GATT operation answered
//! [`Reply::Later`] parks the chain until its answer lands, and a sleep (`setTimeout`) until its
//! time.
//!
//! The node chooses, call by call, what its TypeScript does:
//!
//! - [`Tasks::spawn`]: an async function the executor called and didn't await (or chained with
//!   `.then`). It runs at once up to its first wait, and on from there at the start of later
//!   frames ([`Tasks::run`]), before the frame's events, as the browser runs promise reactions
//!   before the next event.
//! - [`Tasks::hold`], then [`Tasks::settle`]: one the executor awaited. The frame waits for it, as
//!   the engine's frame loop awaits each executor; the node's other chains go on as their answers
//!   land meanwhile. On a host that can't hold a frame (a page: [`Net::can_hold_frame`]) the node
//!   keeps the [`Held`] chain and returns; its next run asks again, and goes on from there.
//!
//! Timers are stepped per frame, as the story runner steps them: a sleep resumes at the first
//! frame at or after its time, and a chain resumed at a frame's start reads that frame's time.

use latch_core::net::{BleValue, DomError, FromBle, Net, Reply, Ticket};
use std::any::Any;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll, Waker};

type Call = Box<dyn FnOnce(&mut dyn Net) -> Box<dyn Any + Send> + Send>;

/// What passes between a chain and the executor polling it.
#[derive(Default)]
struct Slot {
    /// A call the chain asks to be made, and what it returned.
    call: Option<Call>,
    returned: Option<Box<dyn Any + Send>>,
    /// The later answer the chain waits for, and the answer once it landed.
    waiting: Option<Ticket>,
    answer: Option<Result<BleValue, DomError>>,
    /// How long the chain asked to sleep, then when it wakes; `woke` once it has.
    sleep: Option<f64>,
    until: Option<f64>,
    woke: bool,
    /// The frame's time (ms) as the chain was last polled.
    now: f64,
}

/// A chain's way to its node's network and clock.
#[derive(Clone, Default)]
pub struct Io(Arc<Mutex<Slot>>);

impl Io {
    fn slot(&self) -> MutexGuard<'_, Slot> {
        lock(&self.0)
    }

    /// The frame's time (ms) the chain runs in.
    pub fn now(&self) -> f64 {
        self.slot().now
    }

    /// `f` with the node's network: a call made at this point of the chain.
    pub async fn net<R: Send + 'static>(&self, f: impl FnOnce(&mut dyn Net) -> R + Send + 'static) -> R {
        self.slot().call = Some(Box::new(move |net| Box::new(f(net)) as Box<dyn Any + Send>));
        let returned = Until(self, |s: &mut Slot| s.returned.take()).await;
        *returned.downcast::<R>().expect("a call returns what it made")
    }

    /// A GATT operation: how its promise settles, now or when its answer lands.
    pub async fn gatt<T: FromBle + Send + 'static>(
        &self,
        f: impl FnOnce(&mut dyn Net) -> Reply<T> + Send + 'static,
    ) -> Result<T, DomError> {
        match self.net(f).await {
            Reply::Now(r) => r,
            Reply::Later(ticket) => {
                self.slot().waiting = Some(ticket);
                Until(self, |s: &mut Slot| s.answer.take()).await.map(T::from_ble)
            }
        }
    }

    /// `await new Promise((r) => setTimeout(r, ms))`.
    pub async fn sleep(&self, ms: f64) {
        self.slot().sleep = Some(ms);
        Until(self, |s: &mut Slot| std::mem::take(&mut s.woke).then_some(())).await
    }
}

/// Ready once the executor has put what `take` takes into the slot.
struct Until<'a, T, F: FnMut(&mut Slot) -> Option<T>>(&'a Io, F);

impl<T, F: FnMut(&mut Slot) -> Option<T> + Unpin> Future for Until<'_, T, F> {
    type Output = T;

    fn poll(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<T> {
        let this = self.get_mut();
        let mut slot = this.0.slot();
        match (this.1)(&mut slot) {
            Some(v) => Poll::Ready(v),
            None => Poll::Pending,
        }
    }
}

struct Task {
    io: Io,
    future: Option<Pin<Box<dyn Future<Output = ()> + Send>>>,
}

/// A chain its executor awaits.
pub struct Held<R> {
    io: Io,
    out: Arc<Mutex<Option<R>>>,
}

/// What came of waiting for a [`Held`] chain.
#[derive(Debug, PartialEq)]
pub enum Wait<R> {
    Done(R),
    /// The host can't hold the frame: ask again at the node's next run.
    NotYet,
    /// It waits for an answer that never comes (the browser's frame would hold for good).
    Never,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A node's chains.
#[derive(Default)]
pub struct Tasks {
    list: Vec<Task>,
}

impl Tasks {
    /// Start a chain the executor doesn't await: it runs now up to its first wait.
    pub fn spawn<F>(&mut self, net: &mut dyn Net, now: f64, chain: impl FnOnce(Io) -> F)
    where
        F: Future<Output = ()> + Send + 'static,
    {
        let io = Io::default();
        let future = Box::pin(chain(io.clone()));
        self.list.push(Task { io, future: Some(future) });
        let i = self.list.len() - 1;
        self.step(i, net, now);
        self.list.retain(|t| t.future.is_some());
    }

    /// Start a chain the executor awaits: [`Tasks::settle`] says what it gave.
    pub fn hold<R, F>(&mut self, net: &mut dyn Net, now: f64, chain: impl FnOnce(Io) -> F) -> Held<R>
    where
        R: Send + 'static,
        F: Future<Output = R> + Send + 'static,
    {
        let held = Held { io: Io::default(), out: Arc::default() };
        let (future, out) = (chain(held.io.clone()), held.out.clone());
        let future = Box::pin(async move {
            let r = future.await;
            *lock(&out) = Some(r);
        });
        self.list.push(Task { io: held.io.clone(), future: Some(future) });
        self.step(self.list.len() - 1, net, now);
        self.list.retain(|t| t.future.is_some());
        held
    }

    /// What an awaited chain gave. The frame is held for it where it can be: answers land as they
    /// come, each going on to the chain waiting for it.
    pub fn settle<R>(&mut self, net: &mut dyn Net, now: f64, held: &Held<R>) -> Wait<R> {
        let mut clock = now;
        loop {
            if let Some(r) = lock(&held.out).take() {
                return Wait::Done(r);
            }
            let Some(mine) = self.list.iter().position(|t| Arc::ptr_eq(&t.io.0, &held.io.0)) else {
                return Wait::Never;
            };
            if !net.can_hold_frame() {
                return Wait::NotYet;
            }
            let waiting = self.waiting();
            let asleep = held.io.slot().until;
            let went_on = match asleep {
                // A timer in a held frame: the clock runs on to it.
                Some(until) if waiting.is_empty() => {
                    clock = clock.max(until);
                    self.wake(mine);
                    Some(mine)
                }
                _ => net.ble_wait(&waiting).and_then(|(ticket, answer)| {
                    let i = self.list.iter().position(|t| t.io.slot().waiting == Some(ticket))?;
                    self.answer(i, answer);
                    Some(i)
                }),
            };
            match went_on {
                Some(i) => self.step(i, net, clock),
                // Left parked for good: it never finishes, and nothing hears of it again.
                None => self.list[mine].future = None,
            }
            self.list.retain(|t| t.future.is_some());
        }
    }

    /// At a frame's start: the chains whose answers landed since, in the order they were asked,
    /// then those whose timers are due, in time order, until none can go on.
    pub fn run(&mut self, net: &mut dyn Net, now: f64) {
        loop {
            let mut moved = false;
            let mut asked: Vec<(Ticket, usize)> =
                self.list.iter().enumerate().filter_map(|(i, t)| t.io.slot().waiting.map(|n| (n, i))).collect();
            asked.sort_unstable();
            for (ticket, i) in asked {
                if let Some(answer) = net.ble_answer(ticket) {
                    self.answer(i, answer);
                    self.step(i, net, now);
                    moved = true;
                }
            }
            let mut due: Vec<(f64, usize)> = self
                .list
                .iter()
                .enumerate()
                .filter_map(|(i, t)| t.io.slot().until.filter(|&at| at <= now + 1e-6).map(|at| (at, i)))
                .collect();
            due.sort_by(|a, b| a.0.total_cmp(&b.0));
            for (_, i) in due {
                self.wake(i);
                self.step(i, net, now);
                moved = true;
            }
            if !moved {
                break;
            }
        }
        self.list.retain(|t| t.future.is_some());
    }

    /// Whether any chain is still going.
    pub fn busy(&self) -> bool {
        !self.list.is_empty()
    }

    /// The node is going (Stop, deleted): its chains still parked run on with the host, as the
    /// browser's do after their node is gone (see [`Net::linger`]).
    pub fn linger(&mut self, net: &mut dyn Net) {
        if !self.busy() {
            return;
        }
        let mut tasks = std::mem::take(self);
        net.linger(Box::new(move |net, now| {
            tasks.run(net, now);
            tasks.busy()
        }));
    }

    /// The answers chains wait for.
    fn waiting(&self) -> Vec<Ticket> {
        self.list.iter().filter_map(|t| t.io.slot().waiting).collect()
    }

    fn answer(&mut self, i: usize, answer: Result<BleValue, DomError>) {
        let mut slot = self.list[i].io.slot();
        slot.waiting = None;
        slot.answer = Some(answer);
    }

    /// The time chain `i` slept until has come.
    fn wake(&mut self, i: usize) {
        let mut slot = self.list[i].io.slot();
        slot.until = None;
        slot.woke = true;
    }

    /// Poll chain `i` on until it waits (making each call it asks for) or is done.
    fn step(&mut self, i: usize, net: &mut dyn Net, now: f64) {
        let task = &mut self.list[i];
        let Some(future) = task.future.as_mut() else { return };
        let mut cx = Context::from_waker(Waker::noop());
        loop {
            task.io.slot().now = now;
            if future.as_mut().poll(&mut cx).is_ready() {
                task.future = None;
                return;
            }
            let mut slot = task.io.slot();
            if let Some(call) = slot.call.take() {
                drop(slot);
                let returned = call(net);
                task.io.slot().returned = Some(returned);
                continue;
            }
            if let Some(ms) = slot.sleep.take() {
                slot.until = Some(now + ms);
            }
            assert!(slot.until.is_some() || slot.waiting.is_some(), "a chain parked on nothing");
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A network whose GATT writes answer later, each landing when the test says.
    #[derive(Default)]
    struct Slow {
        asked: Vec<String>,
        landed: Vec<(Ticket, Result<BleValue, DomError>)>,
        next: Ticket,
        lingering: Vec<latch_core::net::Lingering>,
        /// Can't hold a frame.
        page: bool,
    }

    impl Net for Slow {
        fn can_hold_frame(&mut self) -> bool {
            !self.page
        }
        fn connection(&mut self, _: &str) -> Option<&mut dyn latch_core::net::Connection> {
            None
        }
        fn listener_connection(&mut self, _: Ticket) -> Option<&mut dyn latch_core::net::Connection> {
            None
        }
        fn take(&mut self, l: Ticket) -> Vec<latch_core::net::Message> {
            latch_core::net::NoNet.take(l)
        }
        fn unlisten(&mut self, _: Ticket) {}
        fn settled(&mut self, _: Ticket) -> Option<latch_core::net::Settled> {
            None
        }
        fn fetch(&mut self, r: latch_core::net::Request) -> Ticket {
            latch_core::net::NoNet.fetch(r)
        }
        fn fetched(&mut self, _: Ticket) -> Option<latch_core::net::Fetched> {
            None
        }
        fn cancel(&mut self, _: Ticket) {}
        fn answered(&mut self, _: Ticket) -> Option<Result<latch_value::Value, String>> {
            None
        }
        fn socket_open(&mut self, _: &str, _: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _: Ticket) -> Vec<latch_core::net::SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _: Ticket, _: &[u8]) {}
        fn socket_close(&mut self, _: Ticket) {}

        fn ble_write(&mut self, _: &str, _: &str, c: &str, _: &[u8], _: latch_core::net::BleWrite) -> Reply<()> {
            self.asked.push(c.to_owned());
            self.next += 1;
            Reply::Later(self.next)
        }

        fn ble_answer(&mut self, ticket: Ticket) -> Option<Result<BleValue, DomError>> {
            let i = self.landed.iter().position(|(t, _)| *t == ticket)?;
            Some(self.landed.remove(i).1)
        }

        fn ble_wait(&mut self, tickets: &[Ticket]) -> Option<(Ticket, Result<BleValue, DomError>)> {
            let i = self.landed.iter().position(|(t, _)| tickets.contains(t))?;
            Some(self.landed.remove(i))
        }

        fn linger(&mut self, work: latch_core::net::Lingering) {
            self.lingering.push(work);
        }
    }

    fn write(io: &Io, c: &'static str) -> impl Future<Output = Result<(), DomError>> + Send + 'static {
        let io = io.clone();
        async move { io.gatt(move |net| net.ble_write("d", "s", c, &[], latch_core::net::BleWrite::Default)).await }
    }

    #[test]
    fn a_chain_goes_on_when_its_answer_lands() {
        let mut net = Slow::default();
        let mut tasks = Tasks::default();
        let log = Arc::new(Mutex::new(Vec::new()));
        let l = log.clone();
        tasks.spawn(&mut net, 0.0, |io| async move {
            let a = write(&io, "a").await;
            l.lock().unwrap().push(format!("a {}", a.is_ok()));
            io.sleep(30.0).await;
            let b = write(&io, "b").await;
            l.lock().unwrap().push(format!("b {} at {}", b.is_ok(), io.now()));
        });
        assert_eq!(net.asked, ["a"]);
        tasks.run(&mut net, 16.0);
        assert_eq!(net.asked, ["a"], "nothing landed yet");
        net.landed.push((1, Ok(BleValue::Done)));
        tasks.run(&mut net, 32.0);
        assert_eq!(*log.lock().unwrap(), ["a true"]);
        tasks.run(&mut net, 48.0);
        assert_eq!(net.asked, ["a"], "asleep until 62");
        tasks.run(&mut net, 64.0);
        assert_eq!(net.asked, ["a", "b"]);
        net.landed.push((2, Err(DomError::new("NetworkError", "gone"))));
        tasks.run(&mut net, 80.0);
        assert_eq!(*log.lock().unwrap(), ["a true", "b false at 80"]);
        assert!(!tasks.busy());
    }

    #[test]
    fn a_held_frame_waits_and_the_others_go_on_meanwhile() {
        let mut net = Slow::default();
        let mut tasks = Tasks::default();
        let log = Arc::new(Mutex::new(Vec::new()));
        let l = log.clone();
        tasks.spawn(&mut net, 0.0, |io| async move {
            let _ = write(&io, "off").await;
            l.lock().unwrap().push("off done");
        });
        let l = log.clone();
        let held = tasks.hold(&mut net, 0.0, |io| async move {
            let r = write(&io, "held").await;
            l.lock().unwrap().push("held done");
            r.is_ok()
        });
        let got = tasks.settle(&mut net, 0.0, &held);
        assert_eq!(got, Wait::Never, "nothing will land: the frame would hold for good");
        net.landed.push((1, Ok(BleValue::Done)));
        let l = log.clone();
        net.landed.push((3, Ok(BleValue::Done)));
        let held = tasks.hold(&mut net, 0.0, |io| async move {
            let r = write(&io, "held again").await;
            l.lock().unwrap().push("held again done");
            r.is_ok()
        });
        assert_eq!(tasks.settle(&mut net, 0.0, &held), Wait::Done(true));
        assert_eq!(*log.lock().unwrap(), ["off done", "held again done"]);
        assert!(!tasks.busy());
    }

    #[test]
    fn a_host_that_cant_hold_a_frame_is_asked_again() {
        let mut net = Slow { page: true, ..Slow::default() };
        let mut tasks = Tasks::default();
        let held = tasks.hold(&mut net, 0.0, |io| async move {
            let _ = write(&io, "one").await;
            write(&io, "two").await.is_ok()
        });
        assert_eq!(tasks.settle(&mut net, 0.0, &held), Wait::NotYet);
        net.landed.push((1, Ok(BleValue::Done)));
        tasks.run(&mut net, 16.0);
        assert_eq!(net.asked, ["one", "two"]);
        assert_eq!(tasks.settle(&mut net, 16.0, &held), Wait::NotYet);
        net.landed.push((2, Ok(BleValue::Done)));
        tasks.run(&mut net, 32.0);
        assert_eq!(tasks.settle(&mut net, 32.0, &held), Wait::Done(true));
        assert!(!tasks.busy());
    }

    #[test]
    fn a_gone_nodes_chains_run_on_with_the_host() {
        let mut net = Slow::default();
        let mut tasks = Tasks::default();
        tasks.linger(&mut net);
        assert!(net.lingering.is_empty(), "nothing in flight: nothing to hand on");
        let log = Arc::new(Mutex::new(Vec::new()));
        let l = log.clone();
        tasks.spawn(&mut net, 0.0, |io| async move {
            let a = write(&io, "late").await;
            io.sleep(30.0).await;
            l.lock().unwrap().push(format!("late {} at {}", a.is_ok(), io.now()));
        });
        tasks.linger(&mut net);
        assert!(!tasks.busy(), "handed on, not kept");
        let mut work = std::mem::take(&mut net.lingering);
        assert_eq!(work.len(), 1);
        assert!(work[0](&mut net, 16.0), "its answer hasn't landed");
        net.landed.push((1, Ok(BleValue::Done)));
        assert!(work[0](&mut net, 32.0), "asleep until 62");
        assert!(!work[0](&mut net, 64.0));
        assert_eq!(*log.lock().unwrap(), ["late true at 64"]);
    }
}
