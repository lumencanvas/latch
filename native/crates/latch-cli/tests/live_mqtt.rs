//! `latch run --connections` against a real broker (rumqttd, in this process), as a user runs it:
//! the binary subscribes and receives what another client publishes, and publishes what its flow
//! sends, over TCP and over WebSocket (the app's default transport).

#[path = "common/tls.rs"]
mod tls;

use rumqttc::{Client, Event, MqttOptions, Packet, QoS, Transport};
use serde_json::{Value as J, json};
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

/// A broker listening for MQTT on `tcp` and MQTT over WebSocket on `ws`.
fn start_broker(tcp: u16, ws: u16) {
    let server = |name: &str, port: u16| {
        json!({
            "name": name, "listen": format!("127.0.0.1:{port}"), "next_connection_delay_ms": 1,
            "connections": {
                "connection_timeout_ms": 60000, "max_payload_size": 20480,
                "max_inflight_count": 100, "dynamic_filters": true,
            },
        })
    };
    let config = json!({
        "id": 0,
        "router": {
            "max_connections": 100, "max_outgoing_packet_count": 200,
            "max_segment_size": 1048576, "max_segment_count": 10,
        },
        "v4": { "1": server("v4", tcp) },
        "ws": { "1": server("ws", ws) },
    });
    let config: rumqttd::Config = serde_json::from_value(config).unwrap();
    std::thread::spawn(move || rumqttd::Broker::new(config).start().unwrap());
}

/// The flow: `in` listens on `sensors/#`; `out` sends `hello` to `out/t` on each `tick`.
const FLOW: &str = r#"{
  "format": "latch-flow", "formatVersion": 2,
  "flow": {
    "id": "live-mqtt", "name": "live mqtt", "kind": "main",
    "nodes": [
      { "id": "in", "type": "mqtt", "version": 1, "controls": { "connectionId": "broker", "topic": "sensors/#" } },
      { "id": "msg", "type": "constant", "version": 1, "controls": { "value": "hello" } },
      { "id": "tick", "type": "interval", "version": 1, "controls": { "interval": 200 } },
      { "id": "out", "type": "mqtt", "version": 1, "controls": { "connectionId": "broker", "topic": "out/t", "qos": 1 } }
    ],
    "edges": [
      { "id": "e1", "from": "msg:value", "to": "out:publish" },
      { "id": "e2", "from": "tick:trigger", "to": "out:trigger" }
    ]
  }
}"#;

/// A temp directory, removed when dropped (a failed assertion included).
struct TempDir(std::path::PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Run the flow on connection `broker` (as the app saves it) and watch the binary's frames.
/// `ca`: the PEM file the binary trusts (`SSL_CERT_FILE`), for the TLS transports.
fn run_against(transport: &str, port: u16, test_client: MqttOptions, ca: Option<&str>) {
    let dir = std::env::temp_dir().join(format!("latch-live-{}-{transport}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let flow = dir.join("flow.latch");
    let conns = dir.join("connections.json");
    std::fs::write(&flow, FLOW).unwrap();
    let broker = json!([{
        "id": "broker", "name": "Test broker", "protocol": "mqtt", "transport": transport,
        "host": "127.0.0.1", "port": port, "path": "/mqtt", "reconnectDelay": 200,
    }]);
    std::fs::write(&conns, broker.to_string()).unwrap();

    // The other side: a client that sees what the binary sends.
    let (client, mut connection) = Client::new(test_client, 16);
    client.subscribe("out/t", QoS::AtLeastOnce).unwrap();
    let (sent_tx, sent_rx) = mpsc::channel();
    std::thread::spawn(move || {
        for event in connection.iter() {
            if let Ok(Event::Incoming(Packet::Publish(p))) = event {
                let _ = sent_tx.send(String::from_utf8_lossy(&p.payload).into_owned());
            }
        }
    });

    let mut command = Command::new(env!("CARGO_BIN_EXE_latch"));
    command
        .args(["run", flow.to_str().unwrap(), "--connections", conns.to_str().unwrap()])
        .args(["--frames", "0", "--fps", "30", "--only", "in,out"])
        .stdout(Stdio::piped());
    if let Some(ca) = ca {
        command.env("SSL_CERT_FILE", ca).env_remove("SSL_CERT_DIR");
    }
    let mut child = Running(command.spawn().unwrap());
    let (frames_tx, frames) = mpsc::channel();
    let stdout = child.0.stdout.take().unwrap();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if frames_tx.send(serde_json::from_str::<J>(&line).unwrap()).is_err() {
                break;
            }
        }
    });

    // Until it hears the door (retrying: its subscription takes a moment) and the other side hears it.
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut connected, mut heard, mut sent) = (false, None, None);
    let mut last_poke = Instant::now() - Duration::from_secs(1);
    while Instant::now() < deadline && !(heard.is_some() && sent.is_some()) {
        if last_poke.elapsed() > Duration::from_millis(300) {
            let _ = client.try_publish("sensors/door", QoS::AtMostOnce, false, r#"{"open":true}"#);
            last_poke = Instant::now();
        }
        if let Ok(payload) = sent_rx.try_recv() {
            sent = Some(payload);
        }
        let Ok(frame) = frames.recv_timeout(Duration::from_millis(100)) else { continue };
        let o = &frame["outputs"];
        connected |= o["in"]["connected"] == json!(true);
        if o["out"]["connected"] == json!(true) {
            assert_eq!(o["out"]["error"], J::Null, "{transport}: a publish was refused: {frame}");
        }
        if o["in"]["received"] == json!(true) {
            heard = Some((o["in"]["message"].clone(), o["in"]["topic"].clone()));
        }
    }
    assert!(connected, "{transport}: never connected");
    assert_eq!(heard, Some((json!({ "open": true }), json!("sensors/door"))), "{transport}: the binary heard");
    assert_eq!(sent.as_deref(), Some("hello"), "{transport}: the other side heard");
}

#[test]
fn latch_run_talks_to_a_real_broker_over_tcp_and_websocket() {
    let (tcp, ws) = (free_port(), free_port());
    start_broker(tcp, ws);

    run_against("mqtt", tcp, MqttOptions::new("test-tcp", "127.0.0.1", tcp), None);

    let mut over_ws = MqttOptions::new("test-ws", format!("ws://127.0.0.1:{ws}/mqtt"), ws);
    over_ws.set_transport(Transport::Ws);
    run_against("ws", ws, over_ws, None);
}

/// Over TLS, as hosted brokers want: `mqtts` and `wss`, the binary trusting a test-only CA. The
/// other side talks to the same broker in the clear.
#[test]
fn latch_run_talks_to_a_broker_over_tls() {
    let (tcp, ws) = (free_port(), free_port());
    start_broker(tcp, ws);
    let ca = tls::TestCa::new();
    let dir = std::env::temp_dir().join(format!("latch-live-tls-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let _cleanup = TempDir(dir.clone());
    let ca_file = dir.join("ca.pem");
    ca.write_ca(&ca_file);
    let ca_file = ca_file.to_str();

    run_against("mqtts", ca.proxy(tcp), MqttOptions::new("test-tls-tcp", "127.0.0.1", tcp), ca_file);

    let mut over_ws = MqttOptions::new("test-tls-ws", format!("ws://127.0.0.1:{ws}/mqtt"), ws);
    over_ws.set_transport(Transport::Ws);
    run_against("wss", ca.proxy(ws), over_ws, ca_file);
}
