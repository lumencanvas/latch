//! What a network node lets go of on Stop or delete (`dispose`): node vectors never stop a node,
//! so this is checked here, on the replay's recorded host.

mod common;

use common::net::RecordedNet;
use common::{RecordedClock, RecordedDraws};
use latch_core::errors::ErrorEvents;
use latch_core::shared::SharedState;
use latch_core::{Ctx, EdgeState, Env};
use latch_nodes::create;
use latch_value::tagged::decode_map;
use serde_json::json;

#[test]
fn mqtt_lets_go_of_its_listener_and_topic_when_disposed() {
    let mut net = RecordedNet::default();
    let mut node = create("mqtt").unwrap();
    let frame = json!({
        "net": {
            "before": [{ "conn": "broker", "status": "connected" }],
            "calls": [["subscribe", "broker", "a/#", 0], ["listen", "broker", 0]],
        },
    });
    net.apply(&frame);
    let controls = decode_map(&json!({ "connectionId": "broker", "topic": "a/#" })).unwrap();
    let inputs = decode_map(&json!({})).unwrap();
    let (mut draws, mut clock, mut shared, mut edges) =
        (RecordedDraws::new(&json!(null)), RecordedClock::new(&frame), SharedState::new(), EdgeState::default());
    let errors = ErrorEvents::new();
    let env = Env {
        delta_time: 1.0 / 60.0,
        total_time: 0.0,
        frame_count: 1.0,
        random: &mut draws,
        clock: &mut clock,
        errors: &errors,
        shared: &mut shared,
        net: &mut net,
    };
    let mut ctx = Ctx::running("m", &inputs, &controls, None, &mut edges, env);
    node.run(&mut ctx).unwrap();
    assert_eq!(net.mismatch(&frame), None);

    node.dispose(&mut net);
    let stopped = json!({ "net": { "calls": [["unlisten", "broker", 0], ["unsubscribe", "broker", "a/#"]] } });
    assert_eq!(net.mismatch(&stopped), None);
    node.dispose(&mut net);
    assert_eq!(net.mismatch(&json!({})), None, "a second dispose has nothing left to let go of");
}
