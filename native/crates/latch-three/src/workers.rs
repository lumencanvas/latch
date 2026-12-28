//! A few threads for what a frame shouldn't wait for: programs being built (`programs`), and the driver compiling them
//! (`webgpu`'s `wgpuDeviceCreateRenderPipelineAsync`).

use std::collections::VecDeque;
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::Duration;

type Job = Box<dyn FnOnce() + Send>;

/// A thread with nothing to do for this long ends, and gives back what it holds (`programs`' parsed three.js).
const IDLE: Duration = Duration::from_secs(30);
/// A program's capture runs in QuickJS, whose own bound on the stack is 1 MB.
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

/// Does `job` on one of the threads, after those asked for before it. Here, when there's no thread to be had.
pub(crate) fn run(job: impl FnOnce() + Send + 'static) {
    let mut p = pool();
    p.queue.push_back(Box::new(job));
    if p.idle < p.queue.len() && p.threads < most() {
        match std::thread::Builder::new().name("latch 3D".into()).stack_size(STACK).spawn(work) {
            Ok(_) => p.threads += 1,
            Err(_) if p.threads == 0 => {
                let jobs = std::mem::take(&mut p.queue);
                drop(p);
                jobs.into_iter().for_each(|job| job());
                return;
            }
            Err(_) => {}
        }
    }
    drop(p);
    MORE.notify_one();
}

fn work() {
    /// Counted out however the thread ends: a job may panic.
    struct Here;
    impl Drop for Here {
        fn drop(&mut self) {
            pool().threads -= 1;
        }
    }
    let _here = Here;
    let mut p = pool();
    loop {
        if let Some(job) = p.queue.pop_front() {
            drop(p);
            job();
            p = pool();
            continue;
        }
        p.idle += 1;
        let (back, waited) = MORE.wait_timeout(p, IDLE).unwrap_or_else(|e| e.into_inner());
        p = back;
        p.idle -= 1;
        if waited.timed_out() && p.queue.is_empty() {
            drop(p);
            return;
        }
    }
}
