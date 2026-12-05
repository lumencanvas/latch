# Logic Category

> Boolean and conditional logic operations in LATCH.

**Category Color:** Red (`#EF4444`)
**Icon:** `git-branch`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## And

Logical AND

### Info

Outputs true only when both inputs are true. This is the standard boolean AND operation used to require multiple conditions to be satisfied simultaneously.

**Tips:**
- Chain multiple And nodes together to require more than two conditions.
- Combine with Not to build NAND logic.

**Works well with:** [Or](#or), [Not](#not), [Gate](#gate), [Compare](#compare)

| Property | Value |
|----------|-------|
| **ID** | `and` |
| **Icon** | `circle-dot` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `boolean` | A |
| `b` | `boolean` | B |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `a` | `toggle` | `false` |  | A |
| `b` | `toggle` | `false` |  | B |

<!-- notes: and -->
### Implementation
`result = a && b`
<!-- /notes -->

---

## Catch Errors

Fires when a node in the flow reports an error, with the message and which node.

### Info

Watches the flow for errors and tells you about them: Caught fires when a node's error appears or changes (once, not every frame), with the Message and the Node it came from; Cleared fires when it goes away; Errors now counts how many watched nodes are failing. Leave Watch empty for every node, or list node names, types or IDs.

**Tips:**
- Message into a Text node or a notification shows problems on an installation's screen.
- Caught into an HTTP Request or MQTT reports a failing show to you remotely.
- Watch "Webcam" to switch to a fallback scene when the camera drops out.

**Works well with:** [HTTP Request](./connectivity.md#http-request), [MQTT](./connectivity.md#mqtt), [Switch](#switch), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `catch-errors` |
| **Icon** | `shield-alert` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | error, catch, exception, fail, alert, watchdog, monitor, status, try |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `message` | `string` | Message: The latest error |
| `node` | `string` | Node: The name of the node it came from |
| `nodeId` | `string` | Node ID |
| `trigger` | `trigger` | Caught: Fires when an error appears or changes |
| `cleared` | `trigger` | Cleared: Fires when a watched node's error goes away |
| `active` | `number` | Errors Now: How many watched nodes have an error right now |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `nodes` | `text` | `""` |  | Watch: Node names, types or IDs, separated by commas (empty: every node) |

---

## Chance

On each trigger, roll the dice: fires Yes with the given probability, otherwise No.

### Info

Each time Trigger fires, Chance rolls: with Probability 0.25, about one trigger in four comes out of Yes and the rest out of No. Use it to thin out a rhythm, add surprise to an installation, or split a stream of events two ways.

**Tips:**
- Metronome beat into Chance at 0.3, Yes into a drum: a sparse, ever-changing hi-hat.
- Wire an LFO into Probability so the odds rise and fall over time.

**Works well with:** [Metronome](./timing.md#metronome), [Random](./math.md#random), [Repeat](./timing.md#repeat), [Counter](./code.md#counter)

| Property | Value |
|----------|-------|
| **ID** | `chance` |
| **Icon** | `dice-5` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | chance, probability, random, dice, maybe, decide, prob, coin, gate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger |
| `probability` | `number` | Probability: Overrides the control: 0 never, 1 always |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `yes` | `trigger` | Yes |
| `no` | `trigger` | No |
| `last` | `boolean` | Last Roll: Whether the last roll came up Yes |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `probability` | `slider` | `0.5` | 0 – 1, step 0.01 | Probability |

---

## Changed

Only output when value changes from previous

### Info

Passes the input value through only when it differs from the previous value. Also outputs a boolean indicating whether the value changed. Useful for triggering downstream logic only when data actually updates.

**Tips:**
- Use the Changed boolean output to trigger other nodes selectively.
- Place before expensive operations to avoid redundant processing.
- Set By at least to ignore sensor jitter: a noisy 0–1 reading with 0.05 only passes real moves.

**Works well with:** [Gate](#gate), [Sample & Hold](#sample--hold), [Pass If](#pass-if), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `changed` |
| **Icon** | `diff` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | detect, change, state, difference, deadband, threshold, jitter, hysteresis, change chop |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |
| `changed` | `boolean` | Changed |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `threshold` | `number` | `0` | 0 – …, step 0.01 | By at Least: Numbers only: count a change only once the value has moved this far from the last one passed on (ignores jitter). 0 = any change. |

---

## Coalesce

Return first non-null/undefined value

### Info

Returns the first input that is not null or undefined, checking inputs A through D in order. This works like the nullish coalescing operator and is useful for building fallback chains where you want the first valid value.

**Tips:**
- Put your preferred source in input A and fallbacks in B, C, D.
- Use with default-value when you also need to handle empty strings.

**Works well with:** [Default](#default), [Is Null](#is-null), [Switch](#switch), [Select](#select)

| Property | Value |
|----------|-------|
| **ID** | `coalesce` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | nullish, fallback, default, first |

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

### Controls

None.

---

## Compare

Compare two values

### Info

Compares two numeric values using a selectable operator and outputs a boolean result. Supports equality, inequality, greater-than, and less-than checks. Use this for threshold detection and conditional branching.

**Tips:**
- Feed the boolean result into a gate or switch to route values based on the comparison.
- Use the >= or <= operators for inclusive threshold checks.

**Works well with:** [Gate](#gate), [Switch](#switch), [In Range](#in-range), [Clamp](./math.md#clamp), [Equals](#equals)

| Property | Value |
|----------|-------|
| **ID** | `compare` |
| **Icon** | `git-compare` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `number` | A |
| `b` | `number` | B |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `operator` | `select` | `==` | `==`, `!=`, `>`, `>=`, `<`, `<=` | Op |
| `a` | `number` | `0` |  | A |
| `b` | `number` | `0` |  | B |

<!-- notes: compare -->
### Implementation
- `==`: `a === b` (strict equality)
- `!=`: `a !== b`
- `>`: `a > b`
- `>=`: `a >= b`
- `<`: `a < b`
- `<=`: `a <= b`
<!-- /notes -->

---

## Default

Return input value, or default if null/undefined/empty

### Info

Passes the input value through unchanged unless it is null, undefined, or optionally empty. When the value is missing, it outputs the configured default instead. Helpful for ensuring downstream nodes always receive usable data.

**Tips:**
- Enable Empty=Null to treat empty strings the same as null.
- Use this after external data sources that may return incomplete values.

**Works well with:** [Coalesce](#coalesce), [Is Null](#is-null), [Is Empty](#is-empty), [Pass If](#pass-if)

| Property | Value |
|----------|-------|
| **ID** | `default-value` |
| **Icon** | `shield-check` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fallback, default, null, coalesce |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `default` | `text` | `""` |  | Default |
| `treatEmptyAsNull` | `toggle` | `true` |  | Empty=Null |

---

## Dispatch

Route to outputs based on multiple conditions

### Info

Routes an input value to one or more outputs based on a list of conditions you define. Each condition maps to its own output port. Similar to a switch statement or Node-RED switch node. By default, stops at the first matching condition.

**Tips:**
- Enable "Check All Rules" to send the value to every matching output, not just the first.
- Use the Property Path to check a nested value (e.g. "payload.value") while still passing the full input through.
- Add an "otherwise" condition at the end to catch unmatched values.

**Works well with:** [Compare](#compare), [Gate](#gate), [Switch](#switch), [Equals](#equals), [Match Value](#match-value)

| Property | Value |
|----------|-------|
| **ID** | `dispatch` |
| **Icon** | `git-fork` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | dispatch, route, switch, conditional, branch, filter |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `out-0` | `any` | → 1 |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `conditions` | `data` | *(long text)* |  | Conditions |
| `property` | `text` | `""` |  | Property Path |
| `checkAll` | `toggle` | `false` |  | Check All Rules |

---

## Edge

Fires when a value crosses a threshold: on the way up, on the way down, or both.

### Info

Turns a changing value into triggers: Rising fires as it goes above Threshold, Falling as it comes back below, and Edge on whichever crossings Direction picks. High says which side it is on now. Hysteresis makes it a Schmitt trigger: once high, it must fall below Threshold − Hysteresis to be low again, so a noisy sensor sitting on the line fires once, not every frame.

**Tips:**
- Audio Analyzer level → Edge → a flash or a sample: an onset trigger, with Hysteresis against flicker.
- Ramp → Edge fires once a cycle at the point you set with Threshold.
- A distance or pressure sensor → Edge with Hysteresis gives clean "came close" / "went away" triggers.

**Works well with:** [Ramp](./timing.md#ramp), [Audio Analyzer](./audio.md#audio-analyzer), [Counter](./code.md#counter), [Gate](#gate), [Changed](#changed)

| Property | Value |
|----------|-------|
| **ID** | `edge` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | edge, edge detect, rising edge, falling edge, threshold, crossing, schmitt trigger, hysteresis, onset, zero crossing, edge~, trigger, logic |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value: A number (or a true/false, as 1/0) |
| `threshold` | `number` | Threshold: Overrides the Threshold control |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `edge` | `trigger` | Edge: Fires on the crossings chosen in Direction |
| `rising` | `trigger` | Rising: Fires when it goes above the threshold |
| `falling` | `trigger` | Falling: Fires when it goes back below |
| `high` | `boolean` | High: Above the threshold now |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `direction` | `select` | `rising` | `rising`, `falling`, `both` | Direction: Which crossings Edge fires on |
| `threshold` | `number` | `0.5` |  | Threshold: The level to cross |
| `hysteresis` | `number` | `0` | 0 – …, step 0.01 | Hysteresis: How far back below it must fall before it can fire again (ignores jitter) |

---

## Equals

Type-agnostic equality comparison

### Info

Checks whether two values of any type are equal and outputs a boolean. Supports both strict (===) and loose (==) comparison modes. Unlike Compare, this works with strings, booleans, and other non-numeric types.

**Tips:**
- Use strict mode to avoid unexpected type coercion.
- Pair with switch to branch on exact value matches.

**Works well with:** [Compare](#compare), [Switch](#switch), [Gate](#gate), [Not](#not), [Pass If](#pass-if)

| Property | Value |
|----------|-------|
| **ID** | `equals` |
| **Icon** | `equal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | compare, equal, match, same |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `any` | A |
| `b` | `any` | B |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `strict` | `toggle` | `true` |  | Strict (===) |
| `a` | `text` | `""` |  | A (JSON or text) |
| `b` | `text` | `""` |  | B (JSON or text) |

---

## Gate

Pass or block value

### Info

Passes a value straight through while the gate is open. While closed it either holds the last value that passed (When Closed = hold, a freeze) or outputs nothing (block). The gate state is controlled by the boolean Gate input or the Open toggle. This is the simplest way to conditionally allow or stop data flow.

**Tips:**
- Connect a compare or equals node to the Gate input for dynamic control.
- Use the toggle control to manually override the gate during testing.
- Set When Closed to block when gating triggers, so nothing is emitted while closed.

**Works well with:** [Compare](#compare), [And](#and), [Or](#or), [Pass If](#pass-if), [Latch](#latch)

| Property | Value |
|----------|-------|
| **ID** | `gate` |
| **Icon** | `door-open` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `gate` | `boolean` | Gate |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `open` | `toggle` | `true` |  | Open |
| `value` | `text` | `""` |  | Value |
| `whenClosed` | `select` | `hold` | `hold`, `block` | When Closed |

<!-- notes: gate -->
### Implementation
```javascript
const isOpen = gateInput ?? openControl
result = isOpen ? value : undefined
```

When gate is closed, the output is `undefined` (no value flows).
<!-- /notes -->

---

## In Range

Check if number is within a range

### Info

Tests whether a number falls within a specified minimum and maximum range. Returns true if the value is inside the range and false otherwise. The inclusive toggle controls whether the boundary values themselves count as in-range.

**Tips:**
- Use with gate to only pass values that fall within acceptable bounds.
- Combine two In Range nodes with Or to check for values in multiple zones.

**Works well with:** [Compare](#compare), [Clamp](./math.md#clamp), [Gate](#gate), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `in-range` |
| **Icon** | `arrow-left-right` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | range, between, threshold, bounds |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `value` | `number` | `0` |  | Value |
| `min` | `number` | `0` |  | Min |
| `max` | `number` | `1` |  | Max |
| `inclusive` | `toggle` | `true` |  | Inclusive |

---

## Is Empty

Check if value is null, undefined, empty string, or empty array

### Info

Checks if a value is null, undefined, an empty string, or an empty array. Outputs a boolean result and also reports the detected type of the value. Broader than is-null because it also catches empty collections and strings.

**Tips:**
- Use the Type output to inspect what kind of value arrived.
- Pair with default-value to replace empty inputs with a fallback.

**Works well with:** [Is Null](#is-null), [Default](#default), [Coalesce](#coalesce), [Pass If](#pass-if)

| Property | Value |
|----------|-------|
| **ID** | `is-empty` |
| **Icon** | `box` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | null, undefined, empty, check, array, string |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |
| `type` | `string` | Type |

### Controls

None.

---

## Is Null

Check if value is null or undefined

### Info

Tests whether a value is strictly null or undefined. Outputs true if the value is missing and false for all other values, including empty strings, zero, and false. Use this when you need to distinguish between missing data and legitimate falsy values.

**Tips:**
- Prefer is-empty if you also want to catch empty strings and arrays.
- Feed the result into gate or pass-if to filter out null values.

**Works well with:** [Is Empty](#is-empty), [Default](#default), [Coalesce](#coalesce), [Gate](#gate)

| Property | Value |
|----------|-------|
| **ID** | `is-null` |
| **Icon** | `circle-off` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | null, undefined, check, empty, missing |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

None.

---

## Latch

Flip-flop style latch with set and reset inputs

### Info

A flip-flop that holds a boolean state. The Set trigger turns the output to true, and the Reset trigger turns it back to false. The state persists between evaluations, making it useful for toggle behavior and stateful control.

**Tips:**
- Use the Initial toggle to choose whether the latch starts in the on or off state.
- Connect the output to a gate to create a controllable on/off valve for data flow.

**Works well with:** [Gate](#gate), [Trigger](./inputs.md#trigger), [Sample & Hold](#sample--hold), [Switch](#switch)

| Property | Value |
|----------|-------|
| **ID** | `latch` |
| **Icon** | `toggle-left` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | flip-flop, toggle, state, memory |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `set` | `trigger` | Set |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `initialState` | `toggle` | `false` |  | Initial |

---

## Match Value

Check if input equals a specific value

### Info

Tests whether an input value matches a specific target value you type in. Supports automatic type detection or explicit type coercion. Passes the original value through so you can chain it with gates or other logic.

**Tips:**
- Use "auto" mode to let the node guess the type — it tries number first, then boolean, then string.
- The value output passes the input through unchanged, making it easy to chain with a gate.

**Works well with:** [Gate](#gate), [Switch](#switch), [Compare](#compare), [Equals](#equals), [Pass If](#pass-if)

| Property | Value |
|----------|-------|
| **ID** | `match-value` |
| **Icon** | `check-circle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | match, compare, equal, check, filter |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Match |
| `value` | `any` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `target` | `text` | `""` |  | Target Value |
| `type` | `select` | `auto` | `auto`, `number`, `string`, `boolean` | Compare As |

---

## Not

Logical NOT

### Info

Inverts a boolean value, turning true into false and false into true. This is the standard logical NOT operation. Use it to negate conditions or reverse the behavior of boolean signals.

**Tips:**
- Place after compare or equals to invert a condition without changing the operator.
- Combine with And to build NAND logic gates.

**Works well with:** [And](#and), [Or](#or), [Compare](#compare), [Equals](#equals), [Gate](#gate)

| Property | Value |
|----------|-------|
| **ID** | `not` |
| **Icon** | `circle-off` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `boolean` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

None.

<!-- notes: not -->
### Implementation
`result = !value`
<!-- /notes -->

---

## Or

Logical OR

### Info

Outputs true when at least one of the two inputs is true. This is the standard boolean OR operation. Use it to allow multiple conditions to independently trigger the same behavior.

**Tips:**
- Chain multiple Or nodes to combine more than two conditions.
- Combine with Not to create NOR logic.

**Works well with:** [And](#and), [Not](#not), [Gate](#gate), [Compare](#compare)

| Property | Value |
|----------|-------|
| **ID** | `or` |
| **Icon** | `circle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `boolean` | A |
| `b` | `boolean` | B |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `a` | `toggle` | `false` |  | A |
| `b` | `toggle` | `false` |  | B |

<!-- notes: or -->
### Implementation
`result = a || b`
<!-- /notes -->

---

## Pass If

Pass value through only if condition is met

### Info

Forwards the input value only when a condition is met, blocking it otherwise. Supports multiple modes including when-true, when-false, when-not-null, and when-not-empty. More flexible than a basic gate because it can filter on data presence, not just booleans.

**Tips:**
- Use when-not-null mode to filter out missing values without a separate is-null check.
- Switch to when-false mode to pass values only when a condition fails.

**Works well with:** [Gate](#gate), [Compare](#compare), [Is Null](#is-null), [Is Empty](#is-empty), [Switch](#switch)

| Property | Value |
|----------|-------|
| **ID** | `pass-if` |
| **Icon** | `filter` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | conditional, filter, gate, pass, block |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `condition` | `boolean` | Condition |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `when-true` | `when-true`, `when-false`, `when-not-null`, `when-not-empty` | Mode |

---

## Sample & Hold

Sample value when triggered, hold until next trigger

### Info

Captures the current input value when triggered and holds that value until the next trigger arrives. Between triggers, the output stays constant regardless of input changes. Useful for snapshotting a value at a specific moment.

**Tips:**
- Connect a periodic trigger to sample at regular intervals.
- Use with changed to capture values only when something else in the flow updates.

**Works well with:** [Trigger](./inputs.md#trigger), [Latch](#latch), [Changed](#changed), [Time](./timing.md#time)

| Property | Value |
|----------|-------|
| **ID** | `sample-hold` |
| **Icon** | `pin` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | sample, hold, latch, capture |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |

### Controls

None.

<!-- notes: sample-hold -->
### Implementation
Captures the current input value when triggered and holds it until the next trigger. Useful for freezing values at specific moments.
<!-- /notes -->

---

## Select

Select one of multiple inputs by index

### Info

Picks one of up to four inputs based on a numeric index. Index 0 selects input A, index 1 selects B, and so on. This is useful for cycling through values or building lookup-style selection from a numeric source.

**Tips:**
- Use modulo before the index input to cycle through inputs in a loop.
- Combine with quantize to snap a continuous signal to discrete selection steps.

**Works well with:** [Switch](#switch), [Modulo](./math.md#modulo), [Quantize](./math.md#quantize), [Compare](#compare)

| Property | Value |
|----------|-------|
| **ID** | `select` |
| **Icon** | `list` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `index` | `number` | Index |
| `a` | `any` | A |
| `b` | `any` | B |
| `c` | `any` | C |
| `d` | `any` | D |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `index` | `number` | `0` | 0 – 3, step 1 | Index (if unwired) |

<!-- notes: select -->
### Implementation
```javascript
const inputs = [a, b, c, d]
const idx = Math.floor(Math.max(0, Math.min(3, index)))
result = inputs[idx]
```

Index is clamped to 0-3 and floored to integer.
<!-- /notes -->

---

## Switch

Select between two values

### Info

Outputs one of two values depending on a boolean condition. When the condition is true, the True input is forwarded. When false, the False input is forwarded. This is the basic if/else building block for data flow.

**Tips:**
- Feed the output of compare or equals into the condition input for threshold-based switching.
- Use select instead when you need to choose from more than two options.

**Works well with:** [Compare](#compare), [Equals](#equals), [Select](#select), [Gate](#gate), [Not](#not)

| Property | Value |
|----------|-------|
| **ID** | `switch` |
| **Icon** | `git-branch` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `condition` | `boolean` | Condition |
| `true` | `any` | True |
| `false` | `any` | False |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |

### Controls

None.

<!-- notes: switch -->
### Implementation
`result = condition ? trueInput : falseInput`

A ternary operator in node form.
<!-- /notes -->

---

## Type Of

Get the type of a value

### Info

Reports the JavaScript type of the input value as a string, such as "number", "string", "boolean", or "object". Useful for debugging flows or for branching logic based on the kind of data arriving at a node.

**Tips:**
- Feed the output into an equals node to branch based on specific types.
- Use during development to verify that connections are carrying the expected data types.

**Works well with:** [Equals](#equals), [Switch](#switch), [Is Null](#is-null), [Is Empty](#is-empty)

| Property | Value |
|----------|-------|
| **ID** | `type-of` |
| **Icon** | `tag` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | type, typeof, check, inspect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `type` | `string` | Type |

### Controls

None.

---
<!-- END GENERATED NODES -->

## Usage Examples

### Conditional Routing
```
[Compare] --result--> [Switch/condition]
[Source A] ---------> [Switch/true]
[Source B] ---------> [Switch/false]
[Switch] --result--> [Destination]
```

### Threshold Detection
```
[Audio Analyzer/level] --> [Compare/a]
[Constant(0.5)] --------> [Compare/b]
                          (operator: >)
[Compare] --result--> [Gate/gate]
[Trigger Source] ---> [Gate/value]
[Gate] --result--> [Action]
```

### Multiple Condition Logic
```
[Condition A] --> [And/a]
[Condition B] --> [And/b]
[And] --result--> [Or/a]
[Condition C] --> [Or/b]
[Or] --result--> [Final Gate]
```

### State Machine with Select
```
[Counter/count] --> [Select/index]
[State 0 Value] --> [Select/a]
[State 1 Value] --> [Select/b]
[State 2 Value] --> [Select/c]
[State 3 Value] --> [Select/d]
[Select] --result--> [Output]
```

### Toggle Gate
```
[Toggle/value] --> [Gate/gate]
[Data Source] ---> [Gate/value]
[Gate] --result--> [Destination]
```
