# N3 devices: serial, MIDI, HID, BLE natively (scope, 2026-12-11)

The last N3 item in `RUST_REWORK_PLAN_2026-12.md`. Everything stays on `rust-rework`. This doc says
what there is, how each family reaches its device in the browser, what replaces that natively,
how it gets recorded and replayed, and the order to build in.

## 1. What there is

| Family | Nodes | How the browser reaches the device | Test fake today |
|---|---|---|---|
| MIDI | `midi-input` (153 lines), `midi-output` (189), `midi-clock` (208), `midi-file-player` (309), `midi-file-recorder` (244) | `services/midi/midi.ts` (285): `requestMIDIAccess`, ports **by name** (`listenMidi(device)`, `midiSender(device)`); `parseMidi`/`encodeMidi` | `tests/helpers/fakeMidi.ts` behind `__setMidiAccessForTest` |
| Serial | `serial` (219) | `navigator.serial.requestPort()` (a picker), `open({ baudRate })`, a read loop splitting lines into an inbox | a `FakePort`/`FakeReader` inside `serial/node.test.ts` |
| CONDUYT | 12 nodes under `registry/conduyt/` (41–143 lines each) + `services/hardware/conduyt.ts` (553) | `conduyt-js` 1.0 over `WebSerialTransport`; the port picked from the node's button, kept per flow + node (`resourceKey`); a command queue, writes only on change | `vi.mock('conduyt-js')` in each test |
| BLE | `ble` (215), `ble-device` (200), `ble-characteristic` (380), `ble-scanner` (212), `muse-eeg` (224), `neosensory-buzz` (223), `thermal-printer` (359) | `requestDevice` (a picker) then `getDevices`/`deviceId` handoff; `BleAdapter` (911), device profiles (`services/ble/`, ~950), Muse/Buzz/ESC-POS adapters | per-test fakes; adapters mocked |
| HID | `stream-deck` (inputs) | `@elgato-stream-deck/webhid`; button images come from textures (`probeTexture`) | `vi.mock` of the library |
| Gamepad | `gamepad`, `gamepad-visual` (inputs) | `navigator.getGamepads()` polled each frame (`executors/gamepad.ts`) | — |

25 MIDI/serial/CONDUYT/BLE nodes, plus stream-deck and the two gamepad nodes.

## 2. Crates (crates.io, checked 2026-12-11)

| Need | Crate | Notes |
|---|---|---|
| Serial | `serialport` 4.10 (23M downloads) | Linux enumeration wants `libudev` (a default feature; can be turned off and ports named by path). `TTYPort::pair()` gives a pty pair on Unix: a **live test without hardware**. |
| MIDI | `midir` 0.11 | CoreMIDI, ALSA, WinMM. Virtual ports on macOS and Linux: a **live test without hardware** (ALSA needs `libasound2-dev` on CI). |
| CONDUYT | `conduyt` 1.0.0 (his, same repo as `conduyt-js` 1.0.0) | No transport dependencies: we give it the serial bytes. Use it as published; don't change it without asking him. |
| BLE | `btleplug` 0.13 | CoreBluetooth, BlueZ (D-Bus: `libdbus-1-dev` on CI), WinRT. No loopback, so BLE is checked on his hardware (Muse, Buzz, the printers). On macOS the binary's terminal gets the Bluetooth permission prompt: his to answer, not ours. |
| HID | `hidapi` 2.6 (C, bundled; the `hid` feature) | Only stream-deck uses HID. Its port is native since 2026-12-16 on the host's deck calls (`Net::deck_*`). The live adapter (`live_hid.rs`, `latch run --stream-deck`) drives decks with @elgato-stream-deck/core ported (`latch_net::stream_deck`, MIT), replayed packet by packet for all 18 Elgato product ids; it waits on his deck to check. On Linux hidapi needs libudev. |
| Gamepad | `gilrs` | An input, not N3 proper; small, after the rest. |

## 3. The host contract

`latch_core::net` is the model: a node pulls what happened at the start of its frame and asks the
host to act; a replay plays recorded events, a live host does it for real.

- **Built for MIDI (2026-12-11):** not a new trait but `Net`'s `midi_*` methods (defaulted off),
  so MIDI rides the network's per-frame recording and replay. Each listener and sender subscribes
  to the host's MIDI events (ports plugged and unplugged, messages, how the access request
  ended) and plays them at the start of its node's frame; the page's access (asked once,
  refusals retried after 5 s) is shared state. A port is `(id, serial)`: replugged, it's a new
  `MIDIPort`. The live host is `latch-net/src/live_midi.rs` on `midir`.
- **Serial (2026-12-11)** followed MIDI onto `Net`: `serial_open(baud)` (chooser and open),
  `serial_read` (what the read loop got), `serial_write`, `serial_close`; live on `serialport`,
  the port given by `latch run --serial <path>` until the devices file is decided.
- **Still planned, for BLE** (likely onto `Net` too):
  `serial_read` (bytes since last frame), `serial_write`, `serial_close`; BLE later. Off-thread
  readers (midir callbacks, a serial read thread) queue into the host; the node drains at frame
  start, as the browser's read loop fills the inbox between frames.
- **Choosing a device without a picker.** The browser asks with a picker and remembers the choice
  per flow + node. Natively the choice comes from a **devices file** beside the connections
  file (`latch run --devices <file>`): per node id (or per node type), a serial path or a
  name/VID:PID match, a MIDI port name, a BLE name or address. MIDI needs nothing: its nodes
  already save a port name. Nothing in the flow file changes, so no node version bumps and
  nothing for `main`.
- `latch devices` lists what's attached (serial ports, MIDI in/out, BLE in range), to fill the
  file in.

## 4. Recording and replay

As for the network: a scripted fake per family that logs both sides (what the node asked, what
the device said, and when), with stories in each node's `node.vectors.ts` (a `devices` key, run
by a `devices.test.ts` beside `net.test.ts`), and the replay checks the node's calls frame by
frame.

- MIDI (done): `fakeNet.ts` drives `fakeMidi.ts`'s access and ports from the stories' `net`
  events (`midiPlug`, `midiUnplug`, `midiIn`, `midiRefuse`) and logs `midiAccess` and
  `midiSend` calls and how each request ended.
- Serial (done): `tests/helpers/fakeSerial.ts`, driven by the stories' `serialPick`,
  `serialOpenFail`, `serialWriteFail`, `serialData` and `serialEnd`; it logs the chooser, opens,
  writes and closes.
- MIDI files: midi-file-player and midi-file-recorder wait for an asset contract (shared with
  N4's images, audio and video).
- CONDUYT: record at the transport (bytes over the fake serial port), not the mocked SDK, so
  the Rust SDK is checked against the JS one byte for byte. That needs the real `conduyt-js`
  running on the fake port in the recorder, not `vi.mock`.
- BLE: at the adapter's GATT calls (connect, read, write, notify).

### CONDUYT design (2026-12-11, before building)

- **Recording:** the real `conduyt-js` runs in the recorder on `FakeSerialPort` (its
  `WebSerialTransport` takes any port-shaped object). A small scripted board in the fake (a
  `fakeConduyt.ts` that decodes the host's packets and answers HELLO, pin and module commands as
  the story says) answers **between frames**, as `serialData` before the next frame, so every
  byte both ways is in the recording and a reply lands where the browser's would: in the next
  frame's microtasks.
- **Native:** `conduyt` 1.0.0's `Device` blocks on each reply, which doesn't fit frames; its codec
  (`wire`, `cobs`, `crc8`, `constants`) is public and transport-free. The native board is
  `services/hardware/conduyt.ts`'s queue ported on that codec over `Net`'s serial: a command
  written, its reply parsed from what the port said at a later frame, one in flight, newest per
  channel. The replay then checks the written bytes against the JS SDK's, byte for byte.
- **As built (2026-12-12, `b474f17c`):** the codec is ported from `conduyt-js` itself
  (`latch-net/src/conduyt/wire.rs`: COBS, CRC-8 0x31, packets, HELLO parsing with V8's error
  wording), not taken from the `conduyt` crate, because the replay compares the browser's bytes and
  messages; the crate is not a dependency. The port is asked for at the Board's first frame
  (`Net::serial_request`, standing in for Choose board… / `--serial`). Stop drops the transport
  without the close's 1.5 s drain. Recording: the Board's `node.test.ts` mocks `conduyt-js` and
  skips recording; its `node.vectors.ts` stories run the real SDK on the scripted board. Pin and
  module nodes record with a `board` companion step, the Board run first in each frame.
- Board sharing (one Board node, many module nodes) is shared state keyed by the Board node, as
  `openBoard` keys it; `--serial` gives its port until the devices file is decided.

### BLE design (2026-12-12, before building)

- **What the browser does:** the BLE nodes `await` Web Bluetooth inside their executors
  (`requestDevice`, `gatt.connect`, service discovery, `writeValue`), so the frame waits for each
  call, as HTTP Request did before PR #34. Notifications and `gattserverdisconnected` arrive
  between frames. `BleAdapter` (911 lines) on `BaseAdapter` (548) and `ConnectionStateMachine`
  (266) adds reconnect timers, GATT reference counts and the `deviceId` handoff
  (`getDeviceById`, the Add Bluetooth Device panel's grants).
- **Host contract:** `Net`'s `ble_*` methods, defaulted off, as MIDI and serial. Devices are host
  handles. The awaited calls are synchronous host calls returning what the promise settled to
  (a value or the `DOMException`'s name and message), so the frame waits natively too.
  Notifications and disconnects queue in the host and are pulled at the node's frame start.
- **Recording:** a fake `navigator.bluetooth` in `fakeNet` (`fakeBluetooth.ts`): scripted devices
  (id, name, GATT tree with properties, read values), the chooser picking or cancelling, failing
  connects, reads and writes, notifications and drops as `before` events. Every call is logged,
  so the replay checks what was asked of the device, byte for byte. The nodes' own `node.test.ts`
  mock the adapter and skip recording.
- **Native:** `BaseAdapter`'s state machine and reconnect timers (on the frame clock, as CONDUYT's
  timers), `BleAdapter`, then the nodes in order: `ble`, `ble-scanner`, `ble-device`,
  `ble-characteristic` (with `BleProfileRegistry`), then `muse-eeg` and `neosensory-buzz`.
  `thermal-printer` waits for N4: it rasterizes text and textures through a canvas.
- **Live:** `btleplug` behind a `ble` feature; `latch run --ble <name or address>` answers the
  chooser and `getDevices` until the devices file is decided. No loopback exists, so live BLE is
  checked on his hardware (Muse, Buzz) and stays out of CI unless he wants `libdbus-1-dev` there.

## 5. Order

1. **MIDI**: three device nodes plus the two file nodes, a fake already there, ports by name, and a
   live loopback through virtual ports. First, and the template for the rest.
2. **Serial**: one node, the line inbox, a live test over a pty pair.
3. **CONDUYT** on serial: twelve nodes, the board's command queue, the codec ported from `conduyt-js`; the N3
   exit test ("sensor → logic → MQTT → CLASP on a Pi") needs it.
4. **BLE**: the adapter and profiles; generic `ble`/`ble-characteristic` first, then Muse, Buzz
   and the printer, each checked on his hardware.
5. Gamepad (`gilrs`). stream-deck went to N4 with textures (native 2026-12-16; its live HID adapter the same evening, to be checked on his deck).

## 6. His calls

- The devices file, as above, or a native-only control saved in the flow.
- Whether CI installs `libasound2-dev`/`libudev-dev`/`libdbus-1-dev` for the live tests, or the
  live device features stay off in CI and their tests run locally.
- BLE checks on his hardware, when it gets there.
