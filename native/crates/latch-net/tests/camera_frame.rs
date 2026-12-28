//! A camera's frame as a service sees it (`LATCH_CAMERA_PNG=<file> cargo test -p latch-net
//! --features camera --test camera_frame -- --ignored --nocapture`): the frame `video_frame` gives
//! for the Webcam's `<video>`, written as a PNG, and its mean level. Opens the camera (the first
//! time, macOS asks), so it's ignored by default.
#![cfg(feature = "camera")]

use latch_core::net::{CameraAsk, Net};
use latch_value::Value;

#[test]
#[ignore = "opens the camera"]
fn the_frame_a_service_sees() {
    let mut net = latch_net::live::LiveNet::new(Vec::new());
    let ask = CameraAsk { width: Value::Num(640.0), height: Value::Num(480.0), device: Value::Null, exact: false };
    let ticket = net.camera_open(&ask);
    let camera = loop {
        match net.camera_opened(ticket) {
            Some(answer) => break answer.expect("a camera"),
            None => std::thread::sleep(std::time::Duration::from_millis(10)),
        }
    };
    // A camera's first frames are often dark while it adjusts.
    std::thread::sleep(std::time::Duration::from_secs(2));
    let frame = net.video_frame(&camera.video()).expect("a frame for the camera's <video>");
    let mean =
        frame.rgba.chunks(4).map(|p| (u32::from(p[0]) + u32::from(p[1]) + u32::from(p[2])) as f64 / 3.0).sum::<f64>()
            / f64::from(frame.width * frame.height);
    let alpha = frame.rgba.chunks(4).map(|p| f64::from(p[3])).sum::<f64>() / f64::from(frame.width * frame.height);
    println!("{}×{}, mean level {mean:.1}, mean alpha {alpha:.1}", frame.width, frame.height);
    if let Ok(path) = std::env::var("LATCH_CAMERA_PNG") {
        image::save_buffer(&path, &frame.rgba, frame.width, frame.height, image::ExtendedColorType::Rgba8).unwrap();
        println!("wrote {path}");
    }
}
