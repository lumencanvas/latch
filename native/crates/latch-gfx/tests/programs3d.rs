//! A material three.c has no program for, met while a show plays: it's built on another thread, the picture stays the
//! last whole one until it's there, and what is drawn then is what a run that waits draws. Needs a GPU, a software one
//! will do; skipped (said so) without.

#![cfg(feature = "gpu")]

use latch_core::gfx::{Gfx, ThreeDraw};
use latch_core::three::Three;
use latch_core::three::describe::Ids;
use latch_gfx::gpu::{Programs, Renderer};
use latch_value::Value;
use serde_json::json;
use std::time::{Duration, Instant};

const RED: [u8; 4] = [255, 0, 0, 255];
const GREEN: [u8; 4] = [0, 255, 0, 255];

/// A scene of one flat red square filling the left of the view, and, when asked, one big green point on the right:
/// sized points are LATCH's own extension, so three.c's tables never have their program.
fn scene(point: bool) -> (Three, u32, u32) {
    let mut children = vec![json!({
        "id": 2, "kind": "Mesh", "position": [-1, 0, 0], "quaternion": [0, 0, 0, 1], "scale": [1, 1, 1], "visible": true,
        "geometry": { "id": 3, "kind": "PlaneGeometry", "parameters": { "width": 2, "height": 2 } },
        "material": { "id": 4, "kind": "MeshBasicMaterial", "color": [1, 0, 0] },
    })];
    if point {
        children.push(json!({
            "id": 5, "kind": "Points", "position": [1, 0, 0], "quaternion": [0, 0, 0, 1], "scale": [1, 1, 1], "visible": true,
            "geometry": { "id": 6, "kind": "BufferGeometry", "attributes": {
                "position": { "itemSize": 3, "count": 1, "normalized": false, "array": [0, 0, 0] },
            } },
            "material": { "id": 7, "kind": "PointsMaterial", "color": [0, 1, 0], "size": 40, "sizeAttenuation": false },
        }));
    }
    let scene = json!({ "id": 1, "kind": "Scene", "children": children });
    let camera = json!({
        "id": if point { 8 } else { 5 }, "kind": "OrthographicCamera", "position": [0, 0, 2], "quaternion": [0, 0, 0, 1], "scale": [1, 1, 1],
        "left": -2, "right": 2, "top": 1, "bottom": -1, "near": 0.1, "far": 10, "zoom": 1,
    });
    let mut three = Three::default();
    let mut ids = Ids::default();
    let mut load = |j: &serde_json::Value| {
        three.load(&latch_value::tagged::decode(j).expect("a tagged value"), &mut ids).expect("an object")
    };
    let (scene, camera) = (load(&scene), load(&camera));
    (three, scene, camera)
}

/// The colours at the middles of the view's left and right halves; `None` without a GPU.
fn drawn(r: &mut Renderer, owner: &str, (three, scene, camera): &(Three, u32, u32)) -> Option<[[u8; 4]; 2]> {
    let size = [Value::Num(128.0), Value::Num(64.0)];
    let draw = ThreeDraw {
        three,
        scene: *scene,
        camera: *camera,
        asked: size.clone(),
        size,
        tone_mapping: 0.0,
        exposure: 1.0,
        effects: None,
        depth: None,
        owner,
    };
    let (picture, _) = r.three_render(&draw)?;
    let (w, _, px) = r.read(&picture).expect("the draw's pixels");
    let at = |x: usize| <[u8; 4]>::try_from(&px[(32 * w as usize + x) * 4..][..4]).unwrap();
    Some([at(32), at(96)])
}

/// Draws `s` until it comes out as `want`: the driver compiles on another thread too.
fn until(r: &mut Renderer, owner: &str, s: &(Three, u32, u32), want: [[u8; 4]; 2]) {
    let began = Instant::now();
    while drawn(r, owner, s) != Some(want) {
        assert!(began.elapsed() < Duration::from_secs(60), "{want:?} never came");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn the_last_whole_picture_stays_until_a_new_material_is_ready() {
    let mut waits = Renderer::default();
    let Some(whole) = drawn(&mut waits, "a", &scene(true)) else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    assert_eq!(whole, [RED, GREEN], "a run that waits has it in its first picture");

    let mut r = Renderer::default();
    r.three_programs(Programs { keep: None, background: true });
    let nothing = [0; 4];
    until(&mut r, "a", &scene(false), [RED, nothing]);
    // The square moves away as the point comes: neither shows until both can.
    let (mut three, s, c) = scene(true);
    let square = three.get(s).unwrap().children[0];
    three.get_mut(square).unwrap().set_nums("position", &[-9.0, 0.0, 0.0]);
    let next = (three, s, c);
    assert_eq!(
        drawn(&mut r, "a", &next),
        Some([RED, nothing]),
        "the last whole picture: the draw that asks for a program never has it"
    );
    until(&mut r, "a", &next, [nothing, GREEN]);
    until(&mut r, "b", &scene(true), whole);
}
