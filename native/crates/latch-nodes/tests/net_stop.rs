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
    assert_eq!(net.mismatch(&json!({ "net": {} })), None, "a second dispose has nothing left to let go of");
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
    assert!(net.mismatch(&json!({ "net": {} })).is_some(), "it fired again");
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
    assert_eq!(net.mismatch(&json!({ "net": {} })), None, "a second dispose has nothing left to let go of");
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
    assert_eq!(net.mismatch(&json!({ "net": {} })), None, "a second dispose has nothing left to close");
    // A fresh start dials at once (the two-second throttle went with the rest).
    frame(node.as_mut(), &mut net, json!({}), json!({ "host": "localhost", "port": 8080 }));
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["socket", "ws://localhost:8080", 1]] } })), None);
}

/// A frame of DMX Out node `id` at `t` s (`performance.now()` t·1000), its Choose interface…
/// pressed when `choose`, on `net` with `shared` (the engine's: it outlives the node).
fn dmx_frame(
    id: &str,
    net: &mut RecordedNet,
    shared: &mut SharedState,
    t: f64,
    choose: bool,
    controls: serde_json::Value,
) -> latch_core::Outputs {
    let (inputs, controls) = (decode_map(&json!({ "channels": [9] })).unwrap(), decode_map(&controls).unwrap());
    let readings = json!({ "perfNow": [t * 1000.0] });
    let (mut draws, mut clock, mut edges) =
        (RecordedDraws::new(&json!(null)), RecordedClock::new(&readings), EdgeState::default());
    if choose {
        edges.press("choose");
    }
    let errors = ErrorEvents::new();
    let env = Env {
        delta_time: 0.1,
        total_time: t,
        frame_count: 1.0,
        random: &mut draws,
        clock: &mut clock,
        errors: &errors,
        shared,
        net,
    };
    let out = create("dmx-out").unwrap().run(&mut Ctx::running(id, &inputs, &controls, None, &mut edges, env)).unwrap();
    assert_eq!(clock.mismatch(), None);
    out
}

/// A Pro widget's frame of `levels` from channel 1, as written.
fn pro_frame(levels: &[u8]) -> serde_json::Value {
    let mut bytes = vec![0x7e, 6, 1, 2, 0];
    bytes.extend((0..512).map(|i| levels.get(i).copied().unwrap_or(0)));
    bytes.push(0xe7);
    json!(bytes)
}

#[test]
fn dmx_out_blacks_out_and_lets_go_when_deleted_and_its_port_stays_taken_until_a_choose() {
    let mut net = RecordedNet::default();
    let mut shared = SharedState::new();
    let usb = json!({ "usb": "0403:6001" });
    let options = json!({ "baudRate": 250000, "dataBits": 8, "stopBits": 2, "parity": "none" });
    net.apply(&json!({ "net": { "before": [
        { "serialOn": true }, { "serialPorts": [{ "usb": "0403:6001" }] }, { "serialPick": 1 }, { "kiosk": true },
    ] } }));

    dmx_frame("a", &mut net, &mut shared, 1.0, true, json!({}));
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["serialRequest"], ["serialPortOpen", 1, options]] } })), None);
    let out = dmx_frame("a", &mut net, &mut shared, 1.1, false, json!({}));
    assert_eq!(out["connected"], latch_value::Value::Bool(true));
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["serialPortWrite", 1, pro_frame(&[9])]] } })), None);

    // Deleted (the engine's gc): Stop's blackout, flushed, the port closed.
    shared.gc(&|id| id != "a", &mut net);
    let gone = json!({ "net": { "calls": [
        ["serialPortWrite", 1, pro_frame(&[])], ["serialPortFlush", 1], ["serialPortClose", 1],
    ] } });
    assert_eq!(net.mismatch(&gone), None);

    // Its port is still taken (the app prunes `chosen` only when choosing): another node in kiosk
    // mode looks, and leaves it.
    let out = dmx_frame("b", &mut net, &mut shared, 1.2, false, usb.clone());
    assert_eq!(out["error"], latch_value::Value::from("Choose the interface (Choose interface…)"));
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["serialPorts", [[1, "0403:6001", false]]]] } })), None);
    dmx_frame("b", &mut net, &mut shared, 1.3, false, usb.clone());
    assert_eq!(net.mismatch(&json!({ "net": {} })), None, "not looking again for three seconds");
    // Any choose lets it go, even one cancelled: kiosk mode then finds the port.
    net.apply(&json!({ "net": { "before": [{ "serialPick": false }] } }));
    dmx_frame("c", &mut net, &mut shared, 1.4, true, json!({}));
    // (c, chosen nothing, looks in kiosk mode too: for no ids, so it takes nothing.)
    let calls = json!({ "net": { "calls": [["serialRequest"], ["serialPorts", [[1, "0403:6001", false]]]] } });
    assert_eq!(net.mismatch(&calls), None);
    dmx_frame("b", &mut net, &mut shared, 4.2, false, usb.clone());
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["serialPorts", [[1, "0403:6001", false]]]] } })), None);
    dmx_frame("b", &mut net, &mut shared, 4.3, false, usb);
    assert_eq!(net.mismatch(&json!({ "net": { "calls": [["serialPortOpen", 1, options]] } })), None);
}
