# Bluetooth GATT off the frame (native, branch `rust-rework`)

2026-12-12. Written after the Bluetooth audit, before the live btleplug work.

**Status 2026-12-13:** steps 1–3 are done (see HANDOFF). As built, step 3 differs from what
follows in two ways. An awaited call holds the frame (`Tasks::block_on`, `Net::ble_wait`),
because the browser's frame loop awaits each executor. And chains are Rust futures on a
per-node executor, not hand-written steps. Step 4 is built (353b7302) and waits on a hardware
check (HANDOFF 2026-12-13).

## Why

The native BLE nodes (`native/crates/latch-net/src/ble/`) treat each Web Bluetooth promise as a
`Net` call that answers at once. The replay is happy with that, because the test fake
(`tests/helpers/fakeBluetooth.ts`) settles every GATT operation immediately, so each chain
(connect → service → characteristics → subscribe → writes) finishes within the frame that
started it.

Real hardware doesn't work like that:

- A GATT connect takes 1–10 s.
- Discovery takes hundreds of milliseconds.
- Each read, response-write or notify-start is a round trip of one or more connection intervals
  (roughly 15–50 ms).

A live `Net` answering those calls synchronously would stall every frame, and with it every MIDI,
OSC and MQTT output the flow drives. The Muse's connect alone is about ten round trips. The
browser never stalls: those are promises, and the node shows `connecting` until they settle.

So the live host needs the browser's shape: an operation is issued in one frame and answered in
a later one, and the node carries on from there. HTTP already works this way (`fetch` returns a
ticket; the answer arrives as a scripted event). BLE should too.

## What changes

1. **Harness.** A story event `{ bleLatency: ms | null }`: from then on, each GATT operation
   settles `ms` later on the fake clock instead of at once.
   - The call is logged when issued, as `[...call, { later: n }]`.
   - Its outcome is logged in the frame it lands in, as `['bleAnswer', n, { ok | error }]`.
   - Bluetooth stories already settle a timer's promise reactions before the frame's events, so
     an answer reaches the node exactly where the browser would deliver it.
   - Stories with latency show what the TypeScript does when answers are slow: operations
     overlapping, `connecting` held across frames, writes in flight during a drop. Anything it
     gets wrong goes to the main-side bug list.
2. **Contract.** BLE operations return `Reply<T>`: `Now(Result<T, DomError>)` or
   `Later(Ticket)`, plus `ble_answer(ticket)`.
   - `RecordedNet` answers `Now` or `Later` as the recording says, and settles a ticket in the
     frame whose calls hold its `bleAnswer`.
   - A live host answers `Later` for every round trip.
3. **Native chains.** The adapter and each node become resumable, the way the Buzz's init
   already is (`buzz.rs` `resume`): at each awaited operation, a `Later` parks the chain and the
   node's next frame resumes it once the answer is in. Explicit steps rather than Rust futures:
   - Each chain is short.
   - The TypeScript's interleavings are already pinned by the recordings.
   - Nodes stay `Send` without an executor.
   Order: the adapter's connect/discover → `ble-device` → `ble-characteristic` → generic `ble`
   → `neosensory-buzz` → `muse-eeg` → `ble-scanner` (`requestDevice`, `getDevices`).
4. **Live.** `btleplug` behind a `ble` feature (off by default; Linux needs libdbus, and adding
   it to CI is his call):
   - A runtime thread runs the operations and files answers and notifications for the node's
     next frame, as `live.rs` does for MQTT.
   - `latch run --ble <name|address>` grants a device in place of the chooser (as `--serial`
     does) until the devices file is decided.

Each step lands green: with no latency in a story, every reply is `Now` and today's recordings
replay unchanged.
