# Code Category

> Custom logic, scripting, and state management nodes in LATCH.

**Category Color:** Amber (`#F59E0B`)
**Icon:** `terminal`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Counter

Increment/decrement counter with min/max

### Info

Maintains a count that responds to increment, decrement, and reset triggers (rising edges), stepping by Step within Min…Max. Set Value jumps the count whenever the wired value changes (clamped to the range), so increments keep working afterwards. The normalized output gives a 0-1 value based on the min/max range. Wrap mode makes the counter loop back to the opposite bound when it exceeds a limit.

**Tips:**
- Connect a trigger node to increment for a manual step sequencer.
- Enable wrap mode and use normalized output to drive cyclic animations.
- Wire atMin and atMax to toggle or gate nodes to build conditional logic around boundaries.
- Wire a value into Step and a trigger into Increment to add up amounts (an accumulator); widen Min and Max to fit.
- Increment, Decrement and Reset take several wires: a key, a button and a beat can all step the same count.

**Works well with:** [Trigger](./inputs.md#trigger), [Gate](./logic.md#gate), [Switch](./logic.md#switch), [Interval](./timing.md#interval)

| Property | Value |
|----------|-------|
| **ID** | `counter` |
| **Icon** | `list-ordered` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | counter, count, increment, decrement, accum, accumulate, sum, total |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `increment` | `trigger` | Increment: Takes several wires: any of them steps it (accepts several wires) |
| `decrement` | `trigger` | Decrement: Takes several wires: any of them steps it (accepts several wires) |
| `reset` | `trigger` | Reset: Takes several wires: any of them resets it (accepts several wires) |
| `set` | `number` | Set Value |
| `step` | `number` | Step: Overrides the Step control: wire a changing value to add it on each Increment (an accumulator) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `count` | `number` | Count |
| `normalized` | `number` | Normalized |
| `atMin` | `boolean` | At Min |
| `atMax` | `boolean` | At Max |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `min` | `number` | `0` |  | Min |
| `max` | `number` | `100` |  | Max |
| `step` | `number` | `1` |  | Step |
| `wrap` | `toggle` | `false` |  | Wrap Around |

<!-- notes: counter -->
### Implementation
Maintains an integer or floating point count with configurable bounds. Optional wrap-around behavior allows cycling through values.
<!-- /notes -->

---

## Expression

Inline math expression evaluator

### Info

Evaluates a single-line math expression using up to four numeric inputs. Standard JavaScript Math functions like sin, cos, abs, and floor are available without the Math prefix. The built-in variable t provides elapsed time in seconds.

**Tips:**
- Use t for time-based expressions without needing an external oscillator.
- Chain multiple expression nodes for staged calculations rather than writing one complicated expression.
- The error output tells you about syntax problems at runtime, so connect it to a console during setup.

**Works well with:** [Constant](./inputs.md#constant), [Slider](./inputs.md#slider), [Oscillator](./audio.md#oscillator), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `expression` |
| **Icon** | `calculator` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `number` | A |
| `b` | `number` | B |
| `c` | `number` | C |
| `d` | `number` | D |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `expression` | `text` | `a + b` |  | Expression |

<!-- notes: expression -->
### Implementation
Parses and evaluates mathematical expressions with variables. Supports standard math functions (`sin`, `cos`, `tan`, `sqrt`, `pow`, etc.) and time variable `t`.
<!-- /notes -->

---

## Function

Run custom JavaScript (restricted — no DOM/network/storage globals)

### Info

Runs custom JavaScript with up to four generic inputs. The host globals (window, document, fetch, localStorage, the Electron bridge, …) are shadowed so node code stays focused on data — it is restricted, not a hardened sandbox, so only run flows you trust. You can maintain state across frames and return values to downstream nodes. The error output fires when your code throws.

**Tips:**
- Use getState/setState to persist values between frames instead of relying on closures.
- To give an object, wrap it: return { result: { x: 1 } }. An object returned on its own goes out by its keys, and Result stays empty.
- Connect the error output to a console node during development to surface runtime issues quickly.

**Works well with:** [Console](./debug.md#console), [Expression](#expression), [Trigger](./inputs.md#trigger), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `function` |
| **Icon** | `code-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `any` | A |
| `b` | `any` | B |
| `c` | `any` | C |
| `d` | `any` | D |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `code` | `code` | *(code, 6 lines)* |  | Code |

<!-- notes: function -->
### Implementation
Executes JavaScript with the browser's own objects (`window`, `document`, `fetch`…) out of reach. That's a restriction, not a sandbox: only run code from people you trust. Provides access to inputs, timing variables, and persistent state APIs. Returns value becomes the `result` output.
<!-- /notes -->

---

## Template

String template with variable interpolation

### Info

Builds a string by replacing placeholders with live input values. Placeholders use double-brace syntax like {{a}} through {{d}}. Any input type is automatically converted to its string representation before insertion.

**Tips:**
- Use template output to drive a textbox or console node for formatted debug displays.
- Combine with json-parse to build structured string payloads from multiple data sources.
- Placeholders for disconnected inputs resolve to an empty string, so unused slots are safe to leave in the template.

**Works well with:** [Textbox](./inputs.md#textbox), [Console](./debug.md#console), [String Concat](./string.md#string-concat), [JSON Parse](./data.md#json-parse)

| Property | Value |
|----------|-------|
| **ID** | `template` |
| **Icon** | `text-cursor-input` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `any` | A |
| `b` | `any` | B |
| `c` | `any` | C |
| `d` | `any` | D |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `output` | `string` | Output |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `template` | `text` | `Value: {{a}}` |  | Template |

<!-- notes: template -->
### Implementation
Replaces `{{varname}}` placeholders with corresponding input values. Useful for formatting output strings or constructing messages.
<!-- /notes -->

---

## Toggle

Flip-flop toggle with set/reset

### Info

A flip-flop that alternates between true and false each time its trigger fires. Separate set and reset inputs allow forcing the state directly. The number output emits 1 or 0, which is convenient for math operations downstream.

**Tips:**
- Use the inverted output to drive two mutually exclusive signal paths without an extra node.
- Wire a beat-detect trigger into the toggle input for rhythm-synced on/off effects.
- Combine with a gate node to let signals through only while the toggle is active.

**Works well with:** [Trigger](./inputs.md#trigger), [Gate](./logic.md#gate), [Beat Detect](./audio.md#beat-detect), [Switch](./logic.md#switch)

| Property | Value |
|----------|-------|
| **ID** | `toggle` |
| **Icon** | `toggle-left` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Toggle |
| `set` | `trigger` | Set |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `boolean` | Value |
| `inverted` | `boolean` | Inverted |
| `number` | `number` | Number |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `initial` | `toggle` | `false` |  | Initial Value |

<!-- notes: toggle -->
### Implementation
Classic flip-flop logic. Toggle input flips state, set/reset force specific states. Useful for on/off control flow.
<!-- /notes -->

---

## Value Delay

Delay value by N frames

### Info

Delays the pass-through of any value by a configurable number of frames (up to 3600). The node buffers incoming values and releases them after the specified frame count; until the buffer has filled it outputs nothing. This is useful for creating time-offset effects or comparing a signal with its past self.

**Tips:**
- Set frames to 1 to get the previous frame value, which is useful for computing velocity or change detection.
- Chain several value-delay nodes at different frame counts to build a visual trail or echo effect.
- Higher frame counts consume more memory, so keep the delay under 60 frames for complex flows.

**Works well with:** [Subtract](./math.md#subtract), [Smooth](./math.md#smooth), [Compare](./logic.md#compare), [Expression](#expression)

| Property | Value |
|----------|-------|
| **ID** | `value-delay` |
| **Icon** | `timer` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `any` | Input |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `output` | `any` | Output |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `frames` | `number` | `1` | 1 – 300 | Frames |

<!-- notes: value-delay -->
### Implementation
Maintains a circular buffer of past values. Output is the value from N frames ago. Useful for creating motion trails or comparing current vs past values.
<!-- /notes -->

---
<!-- END GENERATED NODES -->
