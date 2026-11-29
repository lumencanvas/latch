# Messaging Category

> Internal message passing between nodes via named channels in LATCH.

**Category Color:** Purple (`#8B5CF6`)
**Icon:** `send`

Messaging nodes enable wireless connections between nodes using named channels. This allows decoupled communication without visible connections on the canvas.

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Receive

Receive values from a named channel

### Info

Listens on a named channel and outputs whatever value a Send node publishes to that channel. This lets you pass data between distant parts of a flow without drawing long connections. The "Changed" trigger fires each time a new value arrives.

**Tips:**
- The channel name is case-sensitive, so "Volume" and "volume" are different channels.
- Use descriptive channel names to keep large flows readable.
- Multiple Receive nodes can listen on the same channel to fan out a value.

**Works well with:** [Send](#send), [Gate](./logic.md#gate), [Monitor](./debug.md#monitor), [Latch](./logic.md#latch)

| Property | Value |
|----------|-------|
| **ID** | `receive` |
| **Icon** | `inbox` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `changed` | `trigger` | Changed |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `channel` | `text` | `default` |  | Channel |

<!-- notes: receive -->
### Implementation
Subscribes to an internal message bus channel. Outputs the most recent value sent to that channel. The `changed` trigger fires each time a new value is received.

### Usage Example
```
[Receive: channel="volume"] → [Gain]
```
<!-- /notes -->

---

## Send

Send values to a named channel

### Info

Publishes a value to a named channel that any Receive node can pick up. Use it to avoid tangled connections across a large flow. With "Send on Change" enabled, it fires automatically whenever the input value updates.

**Tips:**
- Disable "Send on Change" and use the trigger input when you need precise control over timing.
- Pair with multiple Receive nodes to broadcast one value to many places at once.

**Works well with:** [Receive](#receive), [Trigger](./inputs.md#trigger), [Changed](./logic.md#changed), [Throttle](./data.md#throttle)

| Property | Value |
|----------|-------|
| **ID** | `send` |
| **Icon** | `send` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `trigger` | `trigger` | Send |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `channel` | `text` | `default` |  | Channel |
| `sendOnChange` | `toggle` | `true` |  | Send on Change |

<!-- notes: send -->
### Implementation
Publishes values to an internal message bus. Multiple Send nodes can publish to the same channel. With `sendOnChange` enabled, automatically sends whenever the input value differs from the previous value.

### Usage Example
```
[Slider] → [Send: channel="volume"]
```
<!-- /notes -->

---
<!-- END GENERATED NODES -->

## Common Patterns

### Wireless Parameter Control
Send nodes can control multiple receive nodes across the canvas without cluttering connections:

```
[UI Control] → [Send: "param1"]

...elsewhere in the flow...

[Receive: "param1"] → [Effect A]
[Receive: "param1"] → [Effect B]
```

### Event Broadcasting
Use triggers to broadcast events:

```
[Button] → [Send: "reset"]

[Receive: "reset"] → [Counter reset]
[Receive: "reset"] → [Timer reset]
```

### Organizing Complex Flows
Named channels help organize flows by topic:
- `audio/*` - Audio parameters
- `visual/*` - Visual parameters
- `ui/*` - User interface events
- `sync/*` - Synchronization signals
