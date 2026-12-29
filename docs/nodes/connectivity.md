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
- Send takes text (sent as UTF-8), bytes, a number (one byte, 0–255), a list of numbers (one byte each) or true/false (1/0). It sends when the value changes.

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

Makes HTTP and REST API requests with support for all standard methods and optional request templates. You can use a shared connection for base URL and authentication, or specify a full URL directly. Responses are output as parsed data along with the status code. A request runs in the background, so the flow keeps running while it waits: Loading is on until the response arrives, the last response stays on the outputs meanwhile, and a Fetch while a request is in flight is ignored. Stop cancels a request in flight.

**Tips:**
- Use a connection with templates for APIs you call repeatedly to avoid duplicating URL and header configuration.
- Put an API key in the connection's Headers: it is hidden once saved, and sent only to that connection's own address.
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

## MIDI File Player

Plays a MIDI file (.mid): its notes and controllers drive LATCH, and can play a synth over MIDI.

### Info

Plays a Standard MIDI File (.mid): every note and controller in it comes out as the same outputs MIDI In gives (Note, Velocity, Note hit, Held notes, CC), in time, so a song can drive an instrument, a visual or anything else in LATCH. It can also send the file to a MIDI device to play a hardware or software synth. Choose the file's tempo or your own BPM, loop it, and pick one track or channel.

**Tips:**
- Note and Note hit into a Bellows Instrument or SoundFont play the file with LATCH's own sounds; Held notes into Notes plays chords.
- Track and Channel pick one part: a drum track to drive visuals, the melody to an instrument.
- MIDI File Recorder makes files this can play (turn on Add to assets there).
- Progress into a timeline or a colour ramp shows where in the song you are.

**Works well with:** [Bellows Instrument](./audio.md#bellows-instrument), [Bellows SoundFont](./audio.md#bellows-soundfont), [MIDI Output](#midi-output), [MIDI File Recorder](#midi-file-recorder), [MIDI Clock](./timing.md#midi-clock)

| Property | Value |
|----------|-------|
| **ID** | `midi-file-player` |
| **Icon** | `file-music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [audio](./audio.md), [timing](./timing.md) |
| **Tags** | midi, midi file, .mid, smf, sequencer, song, playback, player, score, piano roll, midi player, ableton, daw, karaoke |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `play` | `trigger` | Play: From the top |
| `stop` | `trigger` | Stop |
| `bpm` | `number` | BPM: Overrides the BPM control (with Tempo set to BPM) |
| `file` | `string` | File: A MIDI file asset or URL, used instead of the controls (from Audio to MIDI) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note: The last note played (60 = middle C) |
| `velocity` | `number` | Velocity: 0–1; 0 once the note is released |
| `hit` | `trigger` | Note Hit: Fires for every note played |
| `noteOn` | `boolean` | Note On: On while any note is held (into an instrument's Gate) |
| `held` | `array` | Held Notes: Every note sounding now, lowest first |
| `cc` | `number` | CC Number: The last controller moved |
| `ccValue` | `number` | CC Value: 0–1 |
| `beat` | `number` | Beat: Position in quarter notes |
| `progress` | `number` | Progress: 0–1 through the file |
| `playing` | `boolean` | Playing |
| `ended` | `trigger` | Ended: Fires when the file ends (not when looping) |
| `bpm` | `number` | BPM: The tempo it plays at |
| `tracks` | `array` | Tracks: The file's track names |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | MIDI File: A .mid file from your assets, or a sample |
| `url` | `text` | `""` |  | or URL: A .mid file on the web (used instead of the asset) |
| `tempo` | `select` | `file` | `file`, `bpm` | Tempo: The file's own tempo, or a BPM (tempo changes in the file keep their proportions) |
| `bpm` | `number` | `120` | 20 – 300, step 0.1 | BPM: Tempo when Tempo is BPM Shown when `tempo` is `bpm`. |
| `loop` | `toggle` | `true` |  | Loop: Start again at the end |
| `autoPlay` | `toggle` | `true` |  | Play on Start: Start as soon as the flow plays and the file is loaded |
| `track` | `number` | `0` | 0 – 64, step 1 | Track: 0 = every track; 1, 2… = only that track |
| `channel` | `number` | `0` | 0 – 16, step 1 | Channel: 0 = every channel; 1–16 = only that one |
| `output` | `select` | `none` | `none`, `midi` | Send: Also play the file on a MIDI device (a synth, a DAW) |
| `outDevice` | `select` | `""` |  | To: Which device plays it Shown when `output` is `midi`. |

---

## MIDI File Recorder

Records what you play on a MIDI controller, or notes from the flow, to a MIDI file (.mid).

### Info

Records a performance to a Standard MIDI File (.mid): what you play on a MIDI controller (notes, knobs, pitch bend, aftertouch), and notes from the flow through Note and Gate (a generative melody, a sequencer). Record and Stop with the buttons or triggers; the take is written when it ends (also on Stop of the flow, or deleting the node) and downloaded, kept for Save, or added to your assets. Open it in any DAW, or play it back with MIDI File Player.

**Tips:**
- Wire a Melody Walk or Arpeggiator's Note and Gate in to keep a generative take you liked.
- Set BPM to the tempo you played at so the notes land on the DAW's grid.
- Add to assets, then pick the file in a MIDI File Player to loop what you just played.

**Works well with:** [MIDI Input](./inputs.md#midi-input), [MIDI File Player](#midi-file-player), [Melody Walk](./timing.md#melody-walk), [Arpeggiator](./timing.md#arpeggiator), [Step Sequencer](./timing.md#step-sequencer)

| Property | Value |
|----------|-------|
| **ID** | `midi-file-recorder` |
| **Icon** | `disc` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [outputs](./outputs.md) |
| **Tags** | midi, midi file, .mid, smf, record, recording, capture, export, sequencer, midi recorder, daw, performance |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note: A note from the flow, recorded while Gate is on (0–127) |
| `velocity` | `number` | Velocity: 0–1 (or 1–127); 0.8 when not wired |
| `gate` | `boolean` | Gate: Holds Note: on starts it, off ends it |
| `record` | `trigger` | Record |
| `stop` | `trigger` | Stop |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `recording` | `boolean` | Recording |
| `seconds` | `number` | Seconds |
| `events` | `number` | Events: Notes and controller moves recorded so far |
| `file` | `string` | File: The last file's name |
| `done` | `trigger` | Done: Fires when a take has been written |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `source` | `select` | `midi` | `midi`, `wired` | Record: A MIDI controller, or only the notes wired in |
| `inDevice` | `select` | `""` |  | From: Which MIDI device to record Shown when `source` is `midi`. |
| `bpm` | `number` | `120` | 20 – 300, step 0.1 | BPM: The tempo written in the file, so beats line up in a DAW |
| `filename` | `text` | `latch-midi-{date}-{time}` |  | File Name: {date} and {time} are filled in; .mid is added |
| `autoDownload` | `toggle` | `true` |  | Auto-download: Save each take when it ends; off keeps it until you press Save |
| `toAssets` | `toggle` | `false` |  | Add to Assets: Also keep each take in the asset library (a MIDI File Player can then play it) |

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
| `bend` | `number` | Pitch Bend: −1…1, sent when it changes Shown when `messages` is `bend`. |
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
| `controller` | `number` | `1` | 0 – 127, step 1 | CC Number: 0–127 (1 = mod wheel, 7 = volume, 74 = brightness) Shown when `messages` is `cc`. |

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
| `received` | `trigger` | Received: Pulses for each message delivered (in Latest, when any arrived; never two frames running, so each pulse counts) |
| `messages` | `array` | Messages: Everything that arrived since the last frame, oldest first |
| `dropped` | `number` | Dropped: Messages lost because the queue was full (Every message) |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `topic` | `text` | `clasp/data` |  | Topic |
| `qos` | `select` | `0` | `0`, `1`, `2` | QoS |
| `deliver` | `select` | `latest` | `latest`, `every` | Deliver: Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses). |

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
| `received` | `trigger` | Received: Pulses for each message delivered (in Latest, when any arrived; never two frames running, so each pulse counts) |
| `messages` | `array` | Messages: Everything that arrived since the last frame, oldest first |
| `dropped` | `number` | Dropped: Messages lost because the queue was full (Every message) |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `host` | `text` | `localhost` |  | Host |
| `port` | `number` | `8080` | 1 – 65535 | Port |
| `address` | `text` | `/clasp` |  | Address |
| `deliver` | `select` | `latest` | `latest`, `every` | Deliver: Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses). |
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
- Use the Line output for line-delimited protocols like those from many sensor boards; Lines has every line that arrived since the last frame.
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
| `line` | `string` | Line: The line delivered this frame (Deliver: the latest, or every line in turn) |
| `value` | `number` | Value |
| `received` | `trigger` | Received: Pulses for each line delivered (in Latest, once a frame when any arrived) |
| `lines` | `array` | Lines: Every complete line since the last frame, oldest first |
| `dropped` | `number` | Dropped: Lines lost because the queue was full (Every message) |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `baudRate` | `select` | `9600` | `9600`, `19200`, `38400`, `57600`, `115200` | Baud Rate |
| `connect` | `toggle` | `false` |  | Connect |
| `deliver` | `select` | `latest` | `latest`, `every` | Deliver: Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses). |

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
| `received` | `trigger` | Received: Pulses for each message delivered (in Latest, when any arrived; never two frames running, so each pulse counts) |
| `messages` | `array` | Messages: Everything that arrived since the last frame, oldest first |
| `dropped` | `number` | Dropped: Messages lost because the queue was full (Every message) |
| `connected` | `boolean` | Connected |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `deliver` | `select` | `latest` | `latest`, `every` | Deliver: Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses). |

<!-- notes: websocket -->
### Implementation
Manages WebSocket lifecycle. Messages are parsed as JSON if possible, otherwise returned as strings.
<!-- /notes -->

---
<!-- END GENERATED NODES -->
