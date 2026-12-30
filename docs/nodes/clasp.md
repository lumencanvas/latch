# CLASP Category

> Realtime messaging over CLASP, LumenCanvas's open protocol: share values, events, streams and video between flows, devices and apps through a relay.

**Category Color:** Indigo (`#6366F1`)
**Icon:** `radio`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## CLASP Bundle

Send atomic bundles of operations

### Info

Sends multiple CLASP messages as a single atomic bundle so they are applied together on the server. You can optionally schedule the bundle to execute at a specific timestamp for sample-accurate coordination. This is useful when several parameters must change in lockstep.

**Tips:**
- Use the Schedule At input to synchronize bundle execution with other timed events.
- Build the messages array using upstream nodes before connecting it to the Messages input.
- Pair with a CLASP Connection node to supply the Connection ID.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Set](#clasp-set), [CLASP Emit](#clasp-emit), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `clasp-bundle` |
| **Icon** | `package` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, bundle, atomic, batch |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `messages` | `data` | Messages |
| `at` | `number` | Schedule At (us) |
| `trigger` | `trigger` | Send |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `sent` | `boolean` | Sent |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |

---

## CLASP Connection

Manage a named CLASP connection (can be shared across nodes)

### Info

Establishes and manages a named CLASP WebSocket connection that other CLASP nodes can share. Each connection has a unique ID so multiple nodes can reference the same session. Supports token-based authentication and automatic reconnection.

**Tips:**
- Give each connection a meaningful ID so other CLASP nodes can find it easily.
- Enable Auto Reconnect for long-running installations that need to survive network interruptions.
- Use the Token field when connecting to a server that requires authentication.
- If the relay refuses the token (CLASP error 300, or 302 when it has expired), the connection stops trying and shows the error: change the token, or press Connect to try again.

**Works well with:** [CLASP Subscribe](#clasp-subscribe), [CLASP Set](#clasp-set), [CLASP Emit](#clasp-emit), [CLASP Get](#clasp-get), [CLASP Stream](#clasp-stream)

| Property | Value |
|----------|-------|
| **ID** | `clasp-connection` |
| **Icon** | `network` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, protocol, connection, websocket |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL |
| `connect` | `trigger` | Connect |
| `disconnect` | `trigger` | Disconnect |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `connected` | `boolean` | Connected |
| `status` | `string` | Status |
| `error` | `string` | Error |
| `session` | `string` | Session ID |
| `connectionId` | `string` | Connection ID |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `text` | `default` |  | Connection ID |
| `url` | `text` | `ws://localhost:7330` |  | URL |
| `name` | `text` | `latch` |  | Client Name |
| `token` | `text` | `""` |  | Token |
| `autoConnect` | `toggle` | `true` |  | Auto Connect |
| `autoReconnect` | `toggle` | `true` |  | Auto Reconnect |
| `reconnectDelay` | `number` | `5000` | 1000 – 60000 | Reconnect Delay (ms) |

<!-- notes: clasp-connection -->
### Implementation
Manages CLASP WebSocket connection. Connection ID allows sharing across multiple CLASP nodes.
<!-- /notes -->

---

## CLASP Emit

Emit a CLASP event (one-time trigger)

### Info

Sends a one-shot CLASP event to a specified address. Events are fire-and-forget signals that do not persist state on the server. Use this for cues, triggers, and other momentary actions.

**Tips:**
- Connect a trigger input to control exactly when the event fires.
- Use address patterns like /cue/fire to organize events by category.
- Attach a payload for events that need to carry data along with the trigger.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Subscribe](#clasp-subscribe), [Trigger](./inputs.md#trigger), [Function](./code.md#function)

| Property | Value |
|----------|-------|
| **ID** | `clasp-emit` |
| **Icon** | `zap` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, emit, event, trigger |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `address` | `string` | Address |
| `payload` | `any` | Payload |
| `trigger` | `trigger` | Emit |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `sent` | `boolean` | Sent |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `address` | `text` | `/event` |  | Event Address |

---

## CLASP Gesture

Receive gesture signals (touch/pen/motion) from CLASP

### Info

Receives gesture input signals such as touch, pen, and motion events from a CLASP server. Outputs include X/Y coordinates, pressure, pointer phase, and pointer type. Use it to build interactive control surfaces or visualizations driven by remote input.

**Tips:**
- Use the pattern field to filter for specific gesture paths like /gesture/pen/**.
- Check the Phase output to distinguish between start, move, and end events.
- Combine pressure output with a gain node to create pressure-sensitive controls.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Subscribe](#clasp-subscribe), [Expression](./code.md#expression), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `clasp-gesture` |
| **Icon** | `hand` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, gesture, touch, pen, motion, input |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `x` | `number` | X |
| `y` | `number` | Y |
| `pressure` | `number` | Pressure |
| `phase` | `string` | Phase |
| `pointerType` | `string` | Pointer Type |
| `updated` | `boolean` | Updated |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `pattern` | `text` | `/gesture/**` |  | Pattern |

---

## CLASP Get

Get current value of a CLASP parameter

### Info

Fetches the current value of a single CLASP parameter on demand. Unlike Subscribe, this performs a one-time read each time it is triggered. Use it when you need a snapshot of a parameter rather than continuous updates.

**Tips:**
- Connect a trigger node to poll the value at specific intervals or on user action.
- Use CLASP Subscribe instead if you need real-time continuous updates.
- Check the Error output to handle cases where the address does not exist.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Set](#clasp-set), [CLASP Subscribe](#clasp-subscribe), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `clasp-get` |
| **Icon** | `download` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, get, read, fetch |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `address` | `string` | Address |
| `trigger` | `trigger` | Get |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `address` | `text` | `/param` |  | Address |

---

## CLASP Set

Set a CLASP parameter value (persistent state)

### Info

Writes a value to a CLASP parameter address. The value persists on the server until changed again, making this the right choice for durable state like brightness levels or configuration values. Pair with CLASP Subscribe on other clients to observe the change.

**Tips:**
- Use the trigger input to control exactly when the value is written.
- Combine with an expression node to transform values before sending.
- Use CLASP Emit instead when you need a fire-and-forget event that does not persist.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Get](#clasp-get), [CLASP Subscribe](#clasp-subscribe), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `clasp-set` |
| **Icon** | `edit-3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, set, parameter, send |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `address` | `string` | Address |
| `value` | `any` | Value |
| `trigger` | `trigger` | Send |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `sent` | `boolean` | Sent |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `address` | `text` | `/param` |  | Address |

---

## CLASP Stream

Stream high-rate data (continuous updates)

### Info

Sends high-rate continuous data to a CLASP address. Unlike Set, stream messages are optimized for throughput and do not guarantee persistence. Use this for sensor feeds, animation data, or any value that updates many times per second.

**Tips:**
- Disable the Enabled toggle to pause streaming without disconnecting.
- Use CLASP Set instead when the value needs to persist on the server.
- Keep the address consistent so subscribers can reliably receive the stream.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Subscribe](#clasp-subscribe), [Oscillator](./audio.md#oscillator), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `clasp-stream` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, stream, continuous, high-rate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `address` | `string` | Address |
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `sent` | `boolean` | Sent |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `address` | `text` | `/stream` |  | Address |
| `enabled` | `toggle` | `true` |  | Enabled |

---

## CLASP Subscribe

Subscribe to CLASP address patterns and receive values

### Info

Subscribes to one or more CLASP addresses using glob-style patterns and outputs values as they change. You can filter by signal type and throttle the update rate. The node stays subscribed for as long as the connection is active.

**Tips:**
- Use wildcard patterns like /lights/** to subscribe to everything under /lights (but not /lights itself). * stands for one segment: /param/* matches /param/a but not /param/a/b.
- Set a Max Rate to throttle high-frequency updates and reduce CPU load.
- Use the Change Threshold (epsilon) to ignore updates smaller than a given delta.
- With a wildcard pattern, several addresses can change in one frame: Changes lists them all, and Deliver: Every message gives them one at a time on Value and Address.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Set](#clasp-set), [CLASP Emit](#clasp-emit), [Monitor](./debug.md#monitor), [JSON Parse](./data.md#json-parse)

| Property | Value |
|----------|-------|
| **ID** | `clasp-subscribe` |
| **Icon** | `bell` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, subscribe, listen, receive |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `pattern` | `string` | Pattern |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `address` | `string` | Address |
| `type` | `string` | Signal Type |
| `revision` | `number` | Revision |
| `subscribed` | `boolean` | Subscribed |
| `updated` | `boolean` | Updated: True on a frame a change is delivered (in Every message, once per change) |
| `messages` | `array` | Changes: Every change since the last frame, oldest first, as { address, value } |
| `dropped` | `number` | Dropped: Changes lost because the queue was full (Every message) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `pattern` | `text` | `/**` |  | Pattern |
| `types` | `select` | `all` | `all`, `param`, `event`, `stream`, `gesture` | Signal Types |
| `maxRate` | `number` | `0` | 0 – 120, step 1 | Max Rate (Hz) |
| `epsilon` | `number` | `0` | 0 – 1, step 0.01 | Change Threshold |
| `deliver` | `select` | `latest` | `latest`, `every` | Deliver: Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses). |

---

## CLASP Video Receive

Receive video stream from a CLASP relay room or direct address

### Info

Receives a video stream from a CLASP relay room or direct address and outputs it as a texture. In Room mode, the node discovers peers and connects to the first broadcaster unless a specific Peer ID is set. In Direct Address mode, it subscribes directly to any CLASP stream address.

**Tips:**
- Leave Peer ID blank to auto-select the first available broadcaster.
- Use Direct Address mode to subscribe to any CLASP stream address without room discovery.
- Use the Peers output to list all participants in the room.
- Disable the Enabled toggle to stop receiving without leaving the room.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Video Send](#clasp-video-send), [Monitor](./debug.md#monitor), [Console](./debug.md#console)

| Property | Value |
|----------|-------|
| **ID** | `clasp-video-receive` |
| **Icon** | `monitor` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, video, receive, stream, relay |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `room` | `string` | Room |
| `peerId` | `string` | Peer ID |
| `address` | `string` | Address |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `video` | `video` | Video |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `fps` | `number` | FPS |
| `receiving` | `boolean` | Receiving |
| `peers` | `array` | Peers |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `videoMode` | `select` | `room` | `room`, `direct` | Mode |
| `room` | `text` | `default` |  | Room Shown when `videoMode` is `room`. |
| `peerId` | `text` | `""` |  | Peer ID Shown when `videoMode` is `room`. |
| `address` | `text` | `""` |  | Address Shown when `videoMode` is `direct`. |
| `enabled` | `toggle` | `true` |  | Enabled |

---

## CLASP Video Send

Send video stream to a CLASP relay room

### Info

Broadcasts a video or texture source to a CLASP relay room so other clients can receive it. Supports configurable quality presets from 480p to 1080p. You can feed in a texture or a video element as the source.

**Tips:**
- Choose a lower quality preset on constrained networks to maintain a stable frame rate.
- Enable Auto Start to begin broadcasting as soon as the connection is established.
- Use the FPS and Bitrate outputs to monitor stream health in real time.
- Leave Stream Address empty for a new one each time it starts, given at Address. Type one for a receiver in Direct Address mode to keep, such as /video/relay/my-room/stream/stage.

**Works well with:** [CLASP Connection](#clasp-connection), [CLASP Video Receive](#clasp-video-receive), [Monitor](./debug.md#monitor), [Console](./debug.md#console)

| Property | Value |
|----------|-------|
| **ID** | `clasp-video-send` |
| **Icon** | `cast` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clasp, video, send, stream, relay, broadcast |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `connectionId` | `string` | Connection ID |
| `texture` | `texture` | Texture |
| `video` | `video` | Video |
| `room` | `string` | Room |
| `start` | `trigger` | Start |
| `stop` | `trigger` | Stop |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `broadcasting` | `boolean` | Broadcasting |
| `fps` | `number` | FPS |
| `bitrate` | `number` | Bitrate |
| `address` | `string` | Address |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `connectionId` | `connection` | `""` |  | Connection |
| `room` | `text` | `default` |  | Room |
| `streamAddress` | `text` | `""` |  | Stream Address |
| `quality` | `select` | `medium` | `low`, `medium`, `high` | Quality |
| `enabled` | `toggle` | `true` |  | Enabled |
| `autoStart` | `toggle` | `false` |  | Auto Start |

---
<!-- END GENERATED NODES -->
