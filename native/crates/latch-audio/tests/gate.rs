//! One kernel lives at a time (the module keeps its name tables in globals): kernels made on
//! several threads take turns, and each plays what it would alone.

use latch_audio::{Event, Kernel, Message};
use latch_value::{Map, Value};
use std::thread;

fn render(engine: &str, cutoff_name: &str) -> Vec<u32> {
    let mut k = Kernel::new(48000.0, 128).expect("kernel");
    let msgs = [
        Message::InternParam { name: cutoff_name.into(), index: 0.0 },
        Message::CreateChannel {
            id: 1.0,
            engine_id: engine.into(),
            params: Map::new(),
            seed: Value::Str("gate".into()),
            polyphony: None,
        },
        Message::Events(vec![
            Event { time: 0.0, kind: 0.0, target: 1.0, a: 1.0, b: 220.0, c: 1.0 },
            Event { time: 0.01, kind: 2.0, target: 1.0, a: 0.0, b: 300.0, c: 0.0 },
        ]),
    ];
    for m in &msgs {
        k.apply(m).expect("message");
    }
    let (mut l, mut r) = (vec![0f32; 128], vec![0f32; 128]);
    let mut out = Vec::new();
    for b in 0..40 {
        k.set_frame(f64::from(b * 128));
        k.process(&mut l, &mut r, None);
        out.extend(l.iter().chain(&r).map(|x| x.to_bits()));
        // Hold the kernel a while, so the others are waiting on it.
        thread::yield_now();
    }
    out
}

#[test]
fn kernels_on_several_threads_take_turns() {
    // Alone, one after another: a name bound by one kernel must not reach the next.
    let alone: Vec<_> = (0..6)
        .map(|i| render(if i % 2 == 0 { "va" } else { "fm" }, if i % 3 == 0 { "cutoff" } else { "brightness" }))
        .collect();
    let together: Vec<_> = (0..6)
        .map(|i| {
            thread::spawn(move || {
                render(if i % 2 == 0 { "va" } else { "fm" }, if i % 3 == 0 { "cutoff" } else { "brightness" })
            })
        })
        .collect::<Vec<_>>()
        .into_iter()
        .map(|h| h.join().expect("thread"))
        .collect();
    assert!(alone.iter().any(|s| s.iter().any(|&x| x != 0)), "silent");
    assert_eq!(alone, together);
}

#[test]
fn a_rate_past_the_modules_is_refused_and_frees_the_gate() {
    let e = Kernel::new(384_000.0, 128).err().expect("refused");
    assert!(e.contains("192000"), "{e}");
    // The refusal let go of the gate: another kernel can start.
    assert!(Kernel::new(44100.0, 128).is_ok());
}

#[test]
fn the_units_are_the_modules() {
    let units = latch_audio::units();
    assert_eq!(units.len(), 44);
    assert_eq!(units.iter().filter(|u| u.kind == "engine").count(), 19);
    // A call takes the index past the spec's params, as the module numbers it.
    let string = units.iter().find(|u| u.id == "string").expect("string");
    assert_eq!(string.names.get("freq").copied(), Some(string.params.len() as i32));
}
