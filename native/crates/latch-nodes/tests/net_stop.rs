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

/// One frame of `node` on `net`, with these inputs and controls (`Date.now()` reads 1.8e12).
fn frame(
    node: &mut dyn latch_core::Node,
    net: &mut RecordedNet,
    inputs: serde_json::Value,
    controls: serde_json::Value,
) -> latch_core::Outputs {
    let (inputs, controls) = (decode_map(&inputs).unwrap(), decode_map(&controls).unwrap());
    let (mut draws, mut clock, mut shared, mut edges) = (
        RecordedDraws::new(&json!(null)),
        RecordedClock::new(&json!({ "dateNow": [1.8e12] })),
        SharedState::new(),
        EdgeState::default(),
    );
    let errors = ErrorEvents::new();
    let env = Env {
        delta_time: 1.0 / 60.0,
        total_time: 0.0,
        frame_count: 1.0,
        random: &mut draws,
        clock: &mut clock,
        errors: &errors,
        shared: &mut shared,
        net,
    };
    node.run(&mut Ctx::running("h", &inputs, &controls, None, &mut edges, env)).unwrap()
}

#[test]
fn http_request_cancels_its_request_and_forgets_its_result_when_disposed() {
    let mut net = RecordedNet::default();
    let mut node = create("http-request").unwrap();
    let controls = json!({ "url": "https://api.test/x" });
    let out = frame(node.as_mut(), &mut net, json!({ "trigger": 1 }), controls.clone());
    assert_eq!(out["loading"], latch_value::Value::Bool(true));
    node.dispose(&mut net);
    assert_eq!(net.cancelled, vec![0], "Stop aborts the request in flight");
    // A fresh start: not loading, so the next press fires at once.
    let out = frame(node.as_mut(), &mut net, json!({ "trigger": 0 }), controls.clone());
    assert_eq!(out["loading"], latch_value::Value::Bool(false));
    frame(node.as_mut(), &mut net, json!({ "trigger": 1 }), controls);
    assert!(net.mismatch(&json!({})).is_some(), "it fired again");
}

#[test]
fn websocket_lets_go_of_its_listener_when_disposed() {
    let mut net = RecordedNet::default();
    let mut node = create("websocket").unwrap();
    let first = json!({
        "net": {
            "before": [{ "conn": "sock", "protocol": "websocket", "status": "connected" }],
            "calls": [["listen", "sock", 0]],
        },
    });
    net.apply(&first);
    frame(node.as_mut(), &mut net, json!({}), json!({ "connectionId": "sock" }));
    assert_eq!(net.mismatch(&first), None);

    node.dispose(&mut net);
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["unlisten", "sock", 0]] } })), None);
    node.dispose(&mut net);
    assert_eq!(net.mismatch(&json!({})), None, "a second dispose has nothing left to let go of");
    // A fresh start: it listens again.
    frame(node.as_mut(), &mut net, json!({}), json!({ "connectionId": "sock" }));
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["listen", "sock", 1]] } })), None);
}

#[test]
fn osc_closes_its_own_socket_when_disposed() {
    let mut net = RecordedNet::default();
    let mut node = create("osc").unwrap();
    frame(node.as_mut(), &mut net, json!({}), json!({ "host": "localhost", "port": 8080 }));
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["socket", "ws://localhost:8080", 0]] } })), None);

    node.dispose(&mut net);
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["socketClose", 0]] } })), None);
    node.dispose(&mut net);
    assert_eq!(net.mismatch(&json!({})), None, "a second dispose has nothing left to close");
    // A fresh start dials at once (the two-second throttle went with the rest).
    frame(node.as_mut(), &mut net, json!({}), json!({ "host": "localhost", "port": 8080 }));
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["socket", "ws://localhost:8080", 1]] } })), None);
}
