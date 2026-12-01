# Connectivity Category

> Network and device communication protocols in LATCH.

**Category Color:** Teal (`#2AAB8A`)
**Icon:** `plug`

---

## Platform Requirements & Limitations

Some connectivity nodes have browser-specific requirements:

| Feature | Browser Support | Workaround |
|---------|-----------------|------------|
| **OSC (UDP)** | WebSocket only (browsers cannot use UDP) | Use an OSC/WebSocket bridge like CLASP Bridge |
| **Serial Port** | Chrome, Edge, Opera (Web Serial API) | Use Electron build for full support |
| **Bluetooth LE** | Chrome, Edge, Opera (Web Bluetooth API) | Use Electron build for full support |
| **MIDI** | Chrome, Edge, Opera, Safari (partial) | Firefox not supported; use Chrome or Electron |
| **HTTP Requests** | All browsers | CORS may block cross-origin requests |

**Electron Build:** Running LATCH as a desktop app via Electron removes most browser restrictions and enables full Serial, BLE, and native UDP support.

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Bluetooth LE

Bluetooth Low Energy communication (Web Bluetooth API)

### Info

A simplified all-in-one Bluetooth LE node that handles scanning, connecting, and reading a single characteristic. Good for quick prototyping when you only need one value from one device. For more complex setups with multiple characteristics, use the dedicated BLE Scanner, Device, and Characteristic nodes instead.

**Tips:**
- Enter both the service UUID and characteristic UUID before toggling Connect.
- Use the dedicated BLE Scanner and BLE Characteristic nodes for multi-characteristic workflows.

**Works well with:** [BLE Scanner](./devices.md#ble-scanner), [BLE Device](./devices.md#ble-device), [BLE Characteristic](./devices.md#ble-characteristic), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `ble` |
| **Icon** | `bluetooth` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `bluetooth` |
| **Tags** | ble, bluetooth, wireless, low energy, device |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `send` | `data` | Send |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `text` | `string` | Text |
| `rawValue` | `data` | Raw Value |
| `deviceName` | `string` | Device Name |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `serviceUUID` | `text` | `""` |  | Service UUID |
| `characteristicUUID` | `text` | `""` |  | Characteristic UUID |
| `connect` | `toggle` | `false` |  | Connect |

<!-- notes: ble -->
### Implementation
Uses Web Bluetooth API. User must interact to pair device. Supports notifications for continuous data.
<!-- /notes -->

---

## HTTP Request

Make HTTP/REST API requests with optional template support

### Info

Makes HTTP and REST API requests with support for all standard methods and optional request templates. You can use a shared connection for base URL and authentication, or specify a full URL directly. Responses are output as parsed data along with the status code.

**Tips:**
- Use a connection with templates for APIs you call repeatedly to avoid duplicating URL and header configuration.
- Connect a trigger node to control when the request fires rather than letting it run on every input change.
- Check the Loading output to show a spinner or disable controls while a request is in flight.

**Works well with:** [JSON Parse](./data.md#json-parse), [JSON Stringify](./data.md#json-stringify), [Trigger](./inputs.md#trigger), [Function](./code.md#function), [Console](./debug.md#console)

| Property | Value |
|----------|-------|
| **ID** | `http-request` |
| **Icon** | `globe` |
| **Version** | 2.0.0 |
| **Platforms** | web, electron |
| **Tags** | http, request, rest, api, fetch, get, post, webhook, url |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection |
| `templateId` | `string` | Template |
| `params` | `data` | Params |
| `url` | `string` | URL |
| `headers` | `data` | Headers |
| `body` | `data` | Body |
| `trigger` | `trigger` | Fetch |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `response` | `data` | Response |
| `status` | `number` | Status |
| `error` | `string` | Error |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `templateId` | `template-select` | `""` |  | Template |
| `url` | `text` | `""` |  | URL Shown when `templateId` is ``. |
| `method` | `select` | `GET` | `GET`, `POST`, `PUT`, `DELETE`, `PATCH` | Method Shown when `templateId` is ``. |
| `timeout` | `number` | `30000` | 1000 – 120000, step 1000 | Timeout (ms) |

<!-- notes: http-request -->
### Implementation
Uses `fetch()` API with AbortController for timeout support. Automatically parses JSON responses. Headers and body can be provided as objects.
<!-- /notes -->

---

## MIDI Output

Plays notes and sends knobs, pitch bend and program changes to MIDI synths and software.

### Info

Sends MIDI to synths, drum machines, lighting desks and other software. Notes play from Send (for Length) or are held while Gate is on; CC, pitch bend and aftertouch go out whenever their value changes; program changes when the number changes or on Send. Pick a Device, or send to the first one.

**Tips:**
- A Step Sequencer or Euclidean into Send and a Scale Quantize into Note plays a hardware synth.
- An LFO into Value with Send set to CC sweeps a synth's filter (CC 74 on many synths).
- Channel is zero-based: 0 here is "Channel 1" on most hardware.
- Web MIDI is unavailable in Safari: use Chrome, Edge, Firefox or the desktop app.

**Works well with:** [MIDI Input](./inputs.md#midi-input), [Step Sequencer](./timing.md#step-sequencer), [Scale Quantize](./timing.md#scale-quantize), [LFO](./timing.md#lfo), [Euclidean Rhythm](./timing.md#euclidean-rhythm)

| Property | Value |
|----------|-------|
| **ID** | `midi-output` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [outputs](./outputs.md) |
| **Requires** | `midi` |
| **Tags** | midi, output, send, synth, cc, notes, pitch bend, program change, aftertouch, midiout, noteout, ctlout, midi out chop, music, hardware |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note: MIDI note, 0–127 (60 = middle C) Shown when `messages` is `note`. |
| `velocity` | `number` | Velocity: 0–1 (0.8 when not wired) Shown when `messages` is `note`. |
| `trigger` | `trigger` | Send: Plays the note for Length; for Program, sends it now Shown when `messages` is `note` or `program`. |
| `gate` | `boolean` | Gate: Holds the note down while on Shown when `messages` is `note`. |
| `value` | `number` | Value: 0–1, sent when it changes Shown when `messages` is `cc` or `pressure`. |
| `bend` | `number` | Pitch bend: −1…1, sent when it changes Shown when `messages` is `bend`. |
| `program` | `number` | Program: 0–127, sent when it changes Shown when `messages` is `program`. |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `connected` | `boolean` | Connected: A matching device is plugged in |
| `device` | `string` | Sending to: The device's name |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `device` | `select` | `""` |  | Device: Which synth or app to send to; First MIDI output takes the first one |
| `channel` | `number` | `0` | 0 – 15, step 1 | Channel (0–15) |
| `messages` | `select` | `note` | `note`, `cc`, `bend`, `program`, `pressure` | Send: What to send |
| `length` | `number` | `100` | 1 – 60000, step 1 | Length (ms): How long Send holds a note Shown when `messages` is `note`. |
| `controller` | `number` | `1` | 0 – 127, step 1 | CC number: 0–127 (1 = mod wheel, 7 = volume, 74 = brightness) Shown when `messages` is `cc`. |

<!-- notes: midi-output -->
### Implementation
Sends MIDI note on/off messages via Web MIDI API.
<!-- /notes -->

---

## MQTT

MQTT pub/sub messaging using ConnectionManager

### Info

Publishes and subscribes to MQTT topics using a shared connection. Incoming messages appear on the Message output along with the topic they arrived on. Supports QoS levels 0, 1, and 2 for different delivery guarantees.

**Tips:**
- Use QoS 0 for high-throughput sensor data where occasional lost messages are acceptable.
- Use QoS 2 when every message must be delivered exactly once.
- Connect the Topic output to a monitor node to debug which topics are active.

**Works well with:** [JSON Parse](./data.md#json-parse), [JSON Stringify](./data.md#json-stringify), [Monitor](./debug.md#monitor), [Console](./debug.md#console), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `mqtt` |
| **Icon** | `radio` |
| **Version** | 2.0.0 |
| **Platforms** | web, electron |
| **Tags** | mqtt, pub, sub, broker, iot, messaging, topic |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection |
| `topic` | `string` | Topic |
| `publish` | `data` | Publish |
| `trigger` | `trigger` | Publish Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `message` | `data` | Message |
| `topic` | `string` | Topic |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `topic` | `text` | `clasp/data` |  | Topic |
| `qos` | `select` | `0` | `0`, `1`, `2` | QoS |

<!-- notes: mqtt -->
### Implementation
Uses MQTT.js library over WebSocket. Supports topic wildcards (+ and #).
<!-- /notes -->

---

## OSC

Open Sound Control over WebSocket

### Info

Sends and receives Open Sound Control messages over a WebSocket bridge. You specify a host, port, and OSC address pattern. Incoming messages are split into their address and argument components for easy downstream processing.

**Tips:**
- Make sure an OSC-to-WebSocket bridge is running on the target host and port.
- Use address patterns like /mixer/fader1 to target specific parameters.
- Connect the Value output to a gain or expression node for real-time parameter control.

**Works well with:** [MIDI Input](./inputs.md#midi-input), [Expression](./code.md#expression), [Gain](./audio.md#gain), [Monitor](./debug.md#monitor), [Console](./debug.md#console)

| Property | Value |
|----------|-------|
| **ID** | `osc` |
| **Icon** | `radio-tower` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | osc, open sound control, udp, touchosc, network, control |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `host` | `string` | Host |
| `port` | `number` | Port |
| `address` | `string` | Address |
| `send` | `data` | Send |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `address` | `string` | Address |
| `args` | `data` | Arguments |
| `value` | `number` | Value |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `host` | `text` | `localhost` |  | Host |
| `port` | `number` | `8080` | 1 – 65535 | Port |
| `address` | `text` | `/clasp` |  | Address |
| `connect` | `toggle` | `true` |  | Connect |

<!-- notes: osc -->
### Implementation
OSC over WebSocket using osc.js library. Address patterns support wildcards.
<!-- /notes -->

---

## Serial Port

Serial port communication (Web Serial API)

### Info

Communicates with hardware over a serial port using the Web Serial API. Received data is available as raw bytes, parsed lines, or a numeric value. Common uses include reading from Arduino boards, microcontrollers, and other serial peripherals.

**Tips:**
- Select 115200 baud when working with modern Arduino boards that default to that speed.
- Use the Last Line output for line-delimited protocols like those from many sensor boards.
- Send text commands through the Send input to control serial devices interactively.

**Works well with:** [JSON Parse](./data.md#json-parse), [Expression](./code.md#expression), [Monitor](./debug.md#monitor), [Console](./debug.md#console), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `serial` |
| **Icon** | `usb` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | serial, usb, uart, arduino, port, hardware |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `send` | `string` | Send |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `data` | `string` | Raw Data |
| `line` | `string` | Last Line |
| `value` | `number` | Value |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `baudRate` | `select` | `9600` | `9600`, `19200`, `38400`, `57600`, `115200` | Baud Rate |
| `connect` | `toggle` | `false` |  | Connect |

<!-- notes: serial -->
### Implementation
Uses Web Serial API. User must interact to select port. Buffers incoming data and parses lines on newline.
<!-- /notes -->

---

## WebSocket

Real-time WebSocket connection using ConnectionManager

### Info

Opens a persistent WebSocket connection for real-time bidirectional messaging. Uses a shared connection from the ConnectionManager so multiple nodes can share the same socket. Incoming messages appear on the Message output and you can send data through the Send input.

**Tips:**
- Use a shared connection ID to let multiple WebSocket nodes share a single socket.
- Connect a trigger to the Send Trigger input to control when outgoing messages are dispatched.
- Pair with json-parse to decode structured messages arriving as JSON strings.

**Works well with:** [JSON Parse](./data.md#json-parse), [JSON Stringify](./data.md#json-stringify), [MQTT](#mqtt), [Trigger](./inputs.md#trigger), [Console](./debug.md#console)

| Property | Value |
|----------|-------|
| **ID** | `websocket` |
| **Icon** | `radio` |
| **Version** | 2.0.0 |
| **Platforms** | web, electron |
| **Tags** | websocket, ws, socket, realtime, network, stream |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection |
| `send` | `data` | Send |
| `trigger` | `trigger` | Send Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `message` | `data` | Message |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |

<!-- notes: websocket -->
### Implementation
Manages WebSocket lifecycle. Messages are parsed as JSON if possible, otherwise returned as strings.
<!-- /notes -->

---
<!-- END GENERATED NODES -->
