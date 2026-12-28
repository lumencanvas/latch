//! A few threads for what a frame shouldn't wait for, one set a program: 3D materials' programs built and compiled
//! (`latch-three`), and the pictures, meshes and motions of files being opened (`latch-net`).

use std::collections::VecDeque;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::Duration;

type Job = Box<dyn FnOnce() + Send>;

/// A thread with nothing to do for this long ends, and gives back what it holds (`latch-three`'s parsed three.js).
const IDLE: Duration = Duration::from_secs(30);
/// A material's program is captured in QuickJS, whose own bound on the stack is 1 MB.
const STACK: usize = 8 << 20;

struct Pool {
    queue: VecDeque<Job>,
    threads: usize,
    idle: usize,
}

static POOL: Mutex<Pool> = Mutex::new(Pool { queue: VecDeque::new(), threads: 0, idle: 0 });
static MORE: Condvar = Condvar::new();

fn pool() -> MutexGuard<'static, Pool> {
    POOL.lock().unwrap_or_else(|e| e.into_inner())
}

/// Half the computer's cores, and three at most: a frame needs the others.
fn most() -> usize {
    std::thread::available_parallelism().map_or(1, |n| (n.get() / 2).clamp(1, 3))
}

/// Does `job` on one of the threads, after those asked for before it. Here, when there's no thread to be had. One that
/// panics ends alone, and drops what it held: a channel to whoever waits, say.
pub fn run(job: impl FnOnce() + Send + 'static) {
    let mut p = pool();
    p.queue.push_back(Box::new(job));
    if p.idle < p.queue.len() && p.threads < most() {
        match std::thread::Builder::new().name("latch-work".into()).stack_size(STACK).spawn(work) {
            Ok(_) => p.threads += 1,
            Err(_) if p.threads == 0 => {
                let jobs = std::mem::take(&mut p.queue);
                drop(p);
                jobs.into_iter().for_each(attempt);
                return;
            }
            Err(_) => {}
        }
    }
    drop(p);
    MORE.notify_one();
}

fn attempt(job: Job) {
    // (The panic is printed where it happens.)
    let _ = catch_unwind(AssertUnwindSafe(job));
}

fn work() {
    let mut p = pool();
    loop {
        if let Some(job) = p.queue.pop_front() {
            drop(p);
            attempt(job);
            p = pool();
            continue;
        }
        p.idle += 1;
        let (back, waited) = MORE.wait_timeout(p, IDLE).unwrap_or_else(|e| e.into_inner());
        p = back;
        p.idle -= 1;
        if waited.timed_out() && p.queue.is_empty() {
            p.threads -= 1;
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::run;
    use std::sync::mpsc::channel;

    #[test]
    fn everything_asked_for_is_done_and_a_panic_ends_alone() {
        let (done, all) = channel();
        for i in 0..40 {
            let done = done.clone();
            run(move || {
                assert!(i % 10 != 3, "a job that panics");
                done.send(i).unwrap();
            });
        }
        drop(done);
        // (It ends when the last job has let go of its end, the panicked ones' too.)
        let mut heard: Vec<i32> = all.iter().collect();
        heard.sort_unstable();
        assert_eq!(heard, (0..40).filter(|i| i % 10 != 3).collect::<Vec<_>>());
    }
}
