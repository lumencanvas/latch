//! How long a script may run: processor time of the thread it runs on. A first frame's wait for
//! fonts, a disk or a busy machine isn't the script's, and a loop that never ends uses the
//! processor all the while. What the host spends drawing the script's canvases ([`hosts`]) is
//! allowed apart, as a browser draws them beside the script: [`HOSTS`] times the limit.

use std::cell::Cell;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

/// The processor time this thread has used.
#[cfg(unix)]
pub fn thread_time() -> Duration {
    let t = rustix::time::clock_gettime(rustix::time::ClockId::ThreadCPUTime);
    Duration::new(t.tv_sec as u64, t.tv_nsec as u32)
}

/// The processor time this thread has used.
#[cfg(windows)]
pub fn thread_time() -> Duration {
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::{GetCurrentThread, GetThreadTimes};
    let none = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut made, mut ended, mut kernel, mut user) = (none, none, none, none);
    // SAFETY: the current thread's own handle, and four places to write.
    unsafe { GetThreadTimes(GetCurrentThread(), &mut made, &mut ended, &mut kernel, &mut user) };
    // In units of 100 ns.
    let read = |t: FILETIME| u64::from(t.dwHighDateTime) << 32 | u64::from(t.dwLowDateTime);
    Duration::from_nanos((read(kernel) + read(user)) * 100)
}

/// How many times a script's own limit it may run with what it had the host do.
const HOSTS: u32 = 10;

thread_local! {
    /// The processor time [`hosts`] has used on this thread.
    static HOSTED: Cell<Duration> = const { Cell::new(Duration::ZERO) };
}

/// `f`, the host's work and not the script's.
pub(crate) fn hosts<R>(f: impl FnOnce() -> R) -> R {
    let before = thread_time();
    let r = f();
    HOSTED.set(HOSTED.get() + (thread_time() - before));
    r
}

/// When a script is out of time: by the thread's clock less [`hosts`]'s, and by the whole of it.
#[derive(Clone, Copy)]
struct Due {
    own: Duration,
    all: Duration,
}

/// A runtime's limit: what its code runs under while one is set.
pub struct Limit(Arc<Mutex<Option<Due>>>);

impl Limit {
    /// No limit yet, for `runtime` to be stopped at once it has one.
    pub fn of(runtime: &rquickjs::Runtime) -> Limit {
        let limit = Limit(Arc::default());
        let watch = Limit(Arc::clone(&limit.0));
        runtime.set_interrupt_handler(Some(Box::new(move || watch.passed())));
        limit
    }

    fn set(&self, at: Option<Due>) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = at;
    }

    /// The limit set is behind.
    pub fn passed(&self) -> bool {
        let due = *self.0.lock().unwrap_or_else(PoisonError::into_inner);
        due.is_some_and(|due| {
            let now = thread_time();
            now - HOSTED.get() >= due.own || now >= due.all
        })
    }

    /// `f` with `time` from now to run in.
    pub fn within<R>(&self, time: Duration, f: impl FnOnce() -> R) -> R {
        let now = thread_time();
        self.set(Some(Due { own: now - HOSTED.get() + time, all: now + time * HOSTS }));
        let r = f();
        self.set(None);
        r
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn busy(time: Duration) {
        let from = thread_time();
        while thread_time() - from < time {
            std::hint::spin_loop();
        }
    }

    #[test]
    fn the_host_s_work_is_allowed_apart() {
        let limit = Limit(Arc::default());
        let ms = Duration::from_millis;
        limit.within(ms(10), || {
            hosts(|| busy(ms(30)));
            assert!(!limit.passed());
            busy(ms(11));
            assert!(limit.passed());
        });
        limit.within(ms(5), || {
            hosts(|| busy(ms(51)));
            assert!(limit.passed(), "with no end, it stops too");
        });
        assert!(!limit.passed());
    }

    #[test]
    fn waiting_isn_t_running() {
        let before = thread_time();
        std::thread::sleep(Duration::from_millis(60));
        assert!(thread_time() - before < Duration::from_millis(40));
        busy(Duration::from_millis(5));
        assert!(thread_time() - before >= Duration::from_millis(5));
    }
}
