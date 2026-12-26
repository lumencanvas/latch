//! What the MediaPipe vision nodes share.

use latch_core::net::Net;

/// `detect`'s look at a frame of `at_ms`, or `None` while `task`'s model loads.
pub fn look<T>(
    net: &mut dyn Net,
    task: &str,
    at_ms: f64,
    detect: impl FnOnce(&mut dyn Net, f64) -> Result<T, String>,
) -> Option<Result<T, String>> {
    if net.mp_loading(task) {
        return None;
    }
    match net.mp_ready(task, at_ms, 1) {
        Ok(true) => Some(detect(net, at_ms)),
        Ok(false) => None,
        Err(why) => Some(Err(why)),
    }
}
