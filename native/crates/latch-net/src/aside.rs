//! What a host was given to do beside the frame ([`Net::aside`]), until its answer is taken.

use latch_core::net::Net;
use std::sync::mpsc::{Receiver, TryRecvError, channel};

/// Work under way. Letting go of it lets go of its answer.
pub(crate) struct Aside<T>(Receiver<T>);

/// Work that ended without an answer: it panicked.
pub(crate) struct Lost;

impl<T: Send + 'static> Aside<T> {
    pub(crate) fn start(net: &mut dyn Net, work: impl FnOnce() -> T + Send + 'static) -> Aside<T> {
        let (done, answer) = channel();
        // (Nobody may be listening any more.)
        net.aside(Box::new(move || drop(done.send(work()))));
        Aside(answer)
    }

    /// Its answer, once: at the first look where the host has no threads to spare.
    pub(crate) fn answer(&self) -> Option<Result<T, Lost>> {
        match self.0.try_recv() {
            Ok(answer) => Some(Ok(answer)),
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => Some(Err(Lost)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Aside, channel};
    use latch_core::net::NoNet;

    #[test]
    fn an_answer_is_there_once_its_work_is_done() {
        assert!(matches!(Aside::start(&mut NoNet, || 7).answer(), Some(Ok(7))));
        let (done, answer) = channel();
        let asked = Aside(answer);
        assert!(asked.answer().is_none());
        done.send(7).unwrap();
        assert!(matches!(asked.answer(), Some(Ok(7))));
        // Work that never came to its end.
        drop(done);
        assert!(matches!(asked.answer(), Some(Err(_))));
    }
}
