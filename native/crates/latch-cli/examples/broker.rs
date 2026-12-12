//! A local MQTT broker for trying flows against: MQTT on 1883 and MQTT over WebSocket on 8083
//! (the app's default MQTT connection), on this machine only.
//!
//! ```text
//! cargo run -p latch-cli --example broker
//! ```

use serde_json::json;

fn main() {
    let server = |name: &str, port: u16| {
        json!({
            "name": name, "listen": format!("127.0.0.1:{port}"), "next_connection_delay_ms": 1,
            "connections": {
                "connection_timeout_ms": 60000, "max_payload_size": 262144,
                "max_inflight_count": 100, "dynamic_filters": true,
            },
        })
    };
    let config = json!({
        "id": 0,
        "router": {
            "max_connections": 1000, "max_outgoing_packet_count": 200,
            "max_segment_size": 10485760, "max_segment_count": 10,
        },
        "v4": { "1": server("tcp", 1883) },
        "ws": { "1": server("ws", 8083) },
    });
    let config: rumqttd::Config = serde_json::from_value(config).expect("a valid broker config");
    eprintln!("MQTT on 127.0.0.1:1883, MQTT over WebSocket on ws://127.0.0.1:8083/mqtt");
    rumqttd::Broker::new(config).start().expect("the broker runs");
}
