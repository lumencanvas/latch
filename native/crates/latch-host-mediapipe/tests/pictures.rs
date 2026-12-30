//! Each task on still pictures (`LATCH_MP_PICTURES=<dir> cargo test -p latch-host-mediapipe --test
//! pictures -- --ignored --nocapture`): what it found, as JSON lines, to compare with the
//! browser's answers for the same pictures (docs/agents/plans/HOSTS_2026-12-23.md §4). Needs the
//! runtime (native/fetch-runtime.sh) and the network for the models, so it's ignored by default.

use latch_core::host::{Frame, Saw};
use latch_host_mediapipe::Tasks;
use serde_json::json;
use std::sync::Arc;

fn round(x: f64) -> f64 {
    (x * 1e4).round() / 1e4
}

#[test]
#[ignore = "needs the MediaPipe runtime and the network"]
fn every_task_on_every_picture() {
    let dir = std::env::var("LATCH_MP_PICTURES").expect("LATCH_MP_PICTURES: a folder of pictures");
    let mut pictures: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(Result::ok).map(|e| e.path()).collect();
    pictures.sort();
    let mut mp = Tasks::default();
    let mut ts = 0.0;
    for path in pictures {
        let Ok(img) = image::open(&path) else { continue };
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        let frame = Frame::new(w, h, Arc::<[u8]>::from(rgba.into_raw())).unwrap();
        // Each task twice: VIDEO mode tracks, so the second look is the one a running flow sees.
        let mut found = json!({});
        for _ in 0..2 {
            ts += 1000.0;
            let Saw::Pose(pose) = mp.look("pose", &frame, ts, 2).unwrap() else { panic!("pose") };
            let pose = Some(pose);
            let Saw::Face(face) = mp.look("face", &frame, ts, 1).unwrap() else { panic!("face") };
            let face = Some(face);
            let Saw::Hands(hands) = mp.look("hand", &frame, ts, 1).unwrap() else { panic!("hand") };
            let hands = Some(hands);
            let Saw::Gestures(gestures) = mp.look("gesture", &frame, ts, 1).unwrap() else { panic!("gesture") };
            let gestures = Some(gestures);
            let Saw::Objects(objects) = mp.look("object", &frame, ts, 1).unwrap() else { panic!("object") };
            let objects = Some(objects);
            found = json!({
                "picture": path.file_name().unwrap().to_string_lossy(),
                "size": [w, h],
                "poses": pose.as_ref().map(|p| p.landmarks.len()),
                "nose": pose.as_ref().and_then(|p| p.landmarks.first()).map(|l| [round(l[0].x), round(l[0].y)]),
                "faces": face.as_ref().map(|f| f.landmarks.len()),
                "faceLandmarks": face.as_ref().and_then(|f| f.landmarks.first()).map(Vec::len),
                "topBlendshape": face.as_ref().and_then(|f| f.blendshapes.first()).and_then(|b| {
                    b.iter().max_by(|a, b| a.score.total_cmp(&b.score)).map(|c| (c.name.clone(), round(c.score)))
                }),
                "hands": hands.as_ref().map(|h| h.landmarks.len()),
                "handedness": hands.as_ref().map(|h| h.handedness.iter().map(|c| c.name.clone()).collect::<Vec<_>>()),
                "gestures": gestures.as_ref().map(|g| g.gestures.iter().filter_map(|l| l.first().map(|(n, s)| (n.clone(), round(*s)))).collect::<Vec<_>>()),
                "objects": objects.as_ref().map(|o| o.iter().map(|d| (d.categories.first().map(|c| c.name.clone()), d.categories.first().map(|c| round(c.score)))).collect::<Vec<_>>()),
            });
        }
        println!("{found}");
    }
}
