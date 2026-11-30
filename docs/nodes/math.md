# Math Category

> Mathematical operations on numeric values in LATCH.

**Category Color:** Amber (`#F59E0B`)
**Icon:** `calculator`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Absolute

Get absolute value

### Info

Returns the absolute value of the input, converting negative numbers to positive. Zero and positive values pass through unchanged. Commonly used to get magnitude without regard to sign.

**Tips:**
- Use after subtract to get the distance between two values.
- Combine with compare to check if a value exceeds a threshold in either direction.

**Works well with:** [Subtract](#subtract), [Compare](./logic.md#compare), [Clamp](#clamp), [Smooth](#smooth)

| Property | Value |
|----------|-------|
| **ID** | `abs` |
| **Icon** | `flip-horizontal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

None.

<!-- notes: abs -->
### Implementation
`result = Math.abs(value)`
<!-- /notes -->

---

## Add

Add two numbers

### Info

Adds two numbers together and outputs the sum. This is one of the core arithmetic operations. Use it to combine values, apply offsets, or accumulate totals.

**Tips:**
- Chain with a constant node to add a fixed offset to a signal.
- Pair with multiply to build linear transformations (multiply then add).

**Works well with:** [Subtract](#subtract), [Multiply](#multiply), [Constant](./inputs.md#constant), [Smooth](#smooth)

| Property | Value |
|----------|-------|
| **ID** | `add` |
| **Icon** | `plus` |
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
| `result` | `number` | Result |

### Controls

None.

<!-- notes: add -->
### Implementation
`result = a + b`
<!-- /notes -->

---

## Atan2

Quadrant-aware angle (radians) from Y and X components

### Info

Computes atan2(Y, X) — the angle of the vector (X, Y) measured from the positive X axis, in radians from −π to π. Unlike a plain arctangent it uses the signs of both inputs to return the correct quadrant, so it never loses direction.

**Tips:**
- Feed a delta (target − current) on each axis to get the heading toward a point.
- Pipe the result into sin/cos (Trig), or enable Output Degrees (−180…180) for degree-based rotations such as Transform 2D.

**Works well with:** [Trig](#trig), [Vector Math](#vector-math), [Subtract](#subtract), [Multiply](#multiply)

| Property | Value |
|----------|-------|
| **ID** | `atan2` |
| **Icon** | `triangle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `y` | `number` | Y |
| `x` | `number` | X |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Angle |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `degrees` | `toggle` | `false` |  | Output Degrees |

---

## Clamp

Clamp a value between min and max

### Info

Constrains a value to stay within a minimum and maximum range. Values below the minimum are raised to the minimum, and values above the maximum are lowered to the maximum. Values already within range pass through unchanged.

**Tips:**
- Place after map-range to ensure the output never exceeds the target bounds.
- Use with lerp to keep interpolation parameters in the 0 to 1 range.

**Works well with:** [Map Range](#map-range), [Lerp](#lerp), [Smooth](#smooth), [In Range](./logic.md#in-range), [Wrap](#wrap)

| Property | Value |
|----------|-------|
| **ID** | `clamp` |
| **Icon** | `shrink` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `min` | `number` | `0` |  | Min |
| `max` | `number` | `1` |  | Max |

<!-- notes: clamp -->
### Implementation
`result = Math.max(min, Math.min(max, value))`
<!-- /notes -->

---

## Derivative

Rate of change of the input signal per second (velocity).

### Info

Outputs how fast the input is changing, per second (the discrete time derivative). Positive when rising, negative when falling, zero when steady. Frame-rate independent.

**Tips:**
- Feed a slider or audio level in to detect sudden jumps or motion.
- Pair with Slew Limiter or Smooth first if the input is noisy, since differentiation amplifies noise.

**Works well with:** [Slider](./inputs.md#slider), [Audio Analyzer](./audio.md#audio-analyzer), [Slew Limiter](#slew-limiter), [Integral](#integral)

| Property | Value |
|----------|-------|
| **ID** | `derivative` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | derivative, rate of change, velocity, slope, difference, math |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `derivative` | `number` | d/dt |

### Controls

None.

---

## Divide

Divide two numbers

### Info

Divides the first input by the second and outputs the quotient. Division by zero is guarded: instead of Infinity or NaN, it outputs 0.

**Tips:**
- It outputs 0 when the divisor is 0; for a different fallback, guard the denominator with a compare node upstream.
- Combine with modulo to get both the quotient and remainder of a division.

**Works well with:** [Multiply](#multiply), [Modulo](#modulo), [Compare](./logic.md#compare), [Clamp](#clamp)

| Property | Value |
|----------|-------|
| **ID** | `divide` |
| **Icon** | `divide` |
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
| `result` | `number` | Result |

### Controls

None.

<!-- notes: divide -->
### Implementation
`result = a / b` (returns `Infinity` or `NaN` for division by zero)
<!-- /notes -->

---

## Easing

Shape a 0–1 value through an easing curve (ease in/out, back, elastic, bounce)

### Info

Maps a 0–1 input through a classic easing curve, giving motion character — accelerate in, decelerate out, overshoot (back), spring (elastic), or settle (bounce). Drop it between any 0–1 signal (LFO, Noise, an envelope, a normalized Counter) and whatever it drives. Back/elastic curves intentionally overshoot the 0–1 range; turn off Clamp Input to extrapolate beyond the ends.

**Tips:**
- Feed a linear ramp (Time → Map Range to 0–1) in, and the eased output drives natural-looking motion.
- out-back and out-elastic add a lively overshoot to transitions; out-bounce settles like a dropped ball.
- Chain after an LFO to turn a plain sine into a punchier, shaped pulse.
- It complements Smoothstep (a single fixed curve) with a whole library of shapes.

**Works well with:** [LFO](./timing.md#lfo), [Noise](#noise), [Map Range](#map-range), [Envelope (ADSR)](./audio.md#envelope-adsr), [Transform 2D](./visual.md#transform-2d)

| Property | Value |
|----------|-------|
| **ID** | `easing` |
| **Icon** | `spline` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | easing, ease, curve, tween, interpolation, animation, shaper, smooth, bounce, elastic, back |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `t` | `number` | T |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `curve` | `select` | `in-out-cubic` | `linear`, `in-quad`, `out-quad`, `in-out-quad`, `in-cubic`, `out-cubic`, `in-out-cubic`, `in-sine`, … (20) | Curve |
| `clampInput` | `toggle` | `true` |  | Clamp Input |

---

## Histogram

Counts how often values fall in each range: the shape of a signal, and its most common value.

### Info

Sorts each value into bins and counts them: Even slices splits Min–Max into Count equal ranges; Whole numbers gives one bin per whole number. Counts is the list of tallies, Most common the value of the fullest bin. Window keeps only recent values, so the shape follows what is happening now. Sample on trigger counts only when Sample fires, e.g. once per note.

**Tips:**
- Feed notes in with Sample on trigger, then wire Counts into Random's Weights (Weighted kind): it plays new notes as often as yours occurred.
- Brightness from Analyze Image with a Window of 300 shows how a scene's light has been spread over the last few seconds.

**Works well with:** [Random](#random), [Analyze Image](./visual.md#analyze-image), [Monitor](./debug.md#monitor), [Audio Analyzer](./audio.md#audio-analyzer)

| Property | Value |
|----------|-------|
| **ID** | `histogram` |
| **Icon** | `chart-column` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | histogram, histo, distribution, count, frequency, statistics, bins, mode, analyze chop, learn |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `trigger` | `trigger` | Sample: With Sample on trigger, counts the value only when this fires |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `counts` | `array` | Counts: How many values fell in each bin |
| `mostCommon` | `number` | Most common: The value of the fullest bin (its whole number, or the middle of its range) |
| `total` | `number` | Total: Values counted |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `even` | `even`, `whole` | Bins: Even: Count equal slices from Min to Max. Whole numbers: one bin per whole number from Min to Max. |
| `bins` | `number` | `10` | 1 – 1024, step 1 | Count Shown when `mode` is `even`. |
| `min` | `number` | `0` |  | Min |
| `max` | `number` | `1` |  | Max |
| `window` | `number` | `0` | 0 – 100000, step 1 | Window: Count only the last this-many values (0 = everything since start or Reset) |
| `sample` | `select` | `every-frame` | `every-frame`, `on-trigger` | Sample |

---

## Integral

Time-accumulated sum of the input (with optional clamping).

### Info

Accumulates the input over time (the discrete time integral). A constant input ramps steadily; a velocity input integrates to a position. Frame-rate independent. Set Clamp Max greater than Clamp Min to bound the result; leave them equal (e.g. both 0) for no clamp.

**Tips:**
- Integrate a Derivative (or velocity) to recover position.
- Pulse Reset to zero the accumulator.

**Works well with:** [Derivative](#derivative), [Slider](./inputs.md#slider), [Trigger](./inputs.md#trigger), [Transform 2D](./visual.md#transform-2d)

| Property | Value |
|----------|-------|
| **ID** | `integral` |
| **Icon** | `sigma` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | integral, accumulate, sum, area, running total, math |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `integral` | `number` | Integral |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `min` | `number` | `0` |  | Clamp Min |
| `max` | `number` | `0` |  | Clamp Max |

---

## Lerp

Linear interpolation between two values

### Info

Performs linear interpolation between values A and B using parameter T. When T is 0, the output equals A. When T is 1, the output equals B. Values of T between 0 and 1 produce a proportional blend.

**Tips:**
- Clamp T to the 0-1 range to prevent extrapolation beyond A and B.
- Feed an LFO or time-based signal into T for animated transitions.

**Works well with:** [Clamp](#clamp), [Smooth](#smooth), [Map Range](#map-range), [LFO](./timing.md#lfo), [Time](./timing.md#time)

| Property | Value |
|----------|-------|
| **ID** | `lerp` |
| **Icon** | `git-commit-horizontal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |
| **Tags** | lerp, interpolate, blend, mix |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `number` | A |
| `b` | `number` | B |
| `t` | `number` | T |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

None.

---

## Map Range

Remap a value from one range to another

### Info

Rescales a value from one numeric range to another. For example, an input in the 0-1 range can be mapped to 0-100. The mapping is linear and does not clamp, so values outside the input range will extrapolate.

**Tips:**
- Follow with a clamp node if you need to prevent extrapolation beyond the output range.
- Use remap instead if you need built-in clamping and easing options.

**Works well with:** [Clamp](#clamp), [Remap](#remap), [Lerp](#lerp), [Smooth](#smooth), [In Range](./logic.md#in-range)

| Property | Value |
|----------|-------|
| **ID** | `map-range` |
| **Icon** | `arrow-right-left` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value (required) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `inMin` | `number` | `0` |  | In Min |
| `inMax` | `number` | `1` |  | In Max |
| `outMin` | `number` | `0` |  | Out Min |
| `outMax` | `number` | `100` |  | Out Max |

<!-- notes: map-range -->
### Implementation
```javascript
const normalized = (value - inMin) / (inMax - inMin)
result = outMin + normalized * (outMax - outMin)
```
<!-- /notes -->

---

## Max

Output the larger of two numbers

### Info

Outputs whichever of the two inputs is larger. Both inputs default to 0 when unconnected. Unlike the Max control on Clamp, this compares two live signals against each other every frame.

**Tips:**
- Use as a floor: max(signal, limit) never lets the signal drop below limit.
- max(signal, 0) rectifies a bipolar signal — a cheap half-wave rectifier.

**Works well with:** [Min](#min), [Clamp](#clamp), [Absolute](#absolute), [Add](#add)

| Property | Value |
|----------|-------|
| **ID** | `max` |
| **Icon** | `chevrons-up` |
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
| `result` | `number` | Result |

### Controls

None.

---

## Min

Output the smaller of two numbers

### Info

Outputs whichever of the two inputs is smaller. Both inputs default to 0 when unconnected. Unlike the Min control on Clamp, this compares two live signals against each other every frame.

**Tips:**
- Use as a ceiling: min(signal, limit) never lets the signal exceed limit.
- Pair with max to build a two-node clamp when the bounds are themselves signals.

**Works well with:** [Max](#max), [Clamp](#clamp), [Add](#add), [Subtract](#subtract)

| Property | Value |
|----------|-------|
| **ID** | `min` |
| **Icon** | `chevrons-down` |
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
| `result` | `number` | Result |

### Controls

None.

---

## Modulo

Modulo (remainder) operation

### Info

Computes the remainder after dividing a value by a divisor. Supports Standard (JS %, sign of the value), Positive (Euclidean, always 0…|divisor|) and Floor (Python-style, sign of the divisor) modes. The Quotient output is the matching integer division. Useful for creating repeating patterns and cyclic behavior from increasing values.

**Tips:**
- Use Positive mode to ensure the result is always non-negative.
- Combine with time to create looping counters or repeating animations.

**Works well with:** [Divide](#divide), [Wrap](#wrap), [Time](./timing.md#time), [Quantize](#quantize)

| Property | Value |
|----------|-------|
| **ID** | `modulo` |
| **Icon** | `percent` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `divisor` | `number` | Divisor |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |
| `quotient` | `number` | Quotient |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `divisor` | `number` | `1` |  | Divisor |
| `mode` | `select` | `Standard` | `Standard`, `Positive`, `Floor` | Mode |

<!-- notes: modulo -->
### Implementation
- **Standard**: `value % divisor` (JavaScript default, sign follows dividend)
- **Positive**: `((value % divisor) + divisor) % divisor` (always positive result)
- **Floor**: `value - divisor * Math.floor(value / divisor)` (sign follows divisor)
<!-- /notes -->

---

## Multiply

Multiply two numbers

### Info

Multiplies two numbers together and outputs the product. This is one of the core arithmetic operations. Use it for scaling values, applying gain, or computing areas and rates.

**Tips:**
- Multiply by -1 to negate a signal without using a subtract node.
- Chain with add to build linear equations of the form (a * x + b).

**Works well with:** [Add](#add), [Divide](#divide), [Constant](./inputs.md#constant), [Clamp](#clamp)

| Property | Value |
|----------|-------|
| **ID** | `multiply` |
| **Icon** | `x` |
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
| `result` | `number` | Result |

### Controls

None.

<!-- notes: multiply -->
### Implementation
`result = a * b`
<!-- /notes -->

---

## Noise

Coherent simplex noise — smooth pseudo-random values for organic motion

### Info

Generates coherent (smooth) noise using a 3D simplex field. Unlike Random, nearby inputs give nearby outputs, so driving the X input with Time produces flowing, organic motion rather than jitter. The value output is roughly -1..1 and normalized is 0..1. Wire X/Y/Z to sample a 1D, 2D, or 3D slice of the field.

**Tips:**
- Wire a Time node into X for a continuously evolving 1D signal — the backbone of organic animation.
- Raise Octaves to add finer fractal detail (fBm); Frequency sets the base scale.
- Change Seed to get a completely different field while keeping the same motion settings.
- Feed the output into a Shader uniform or Displacement strength for liquid, smoke-like visuals.

**Works well with:** [Time](./timing.md#time), [LFO](./timing.md#lfo), [Map Range](#map-range), [Shader](./visual.md#shader), [Displacement](./visual.md#displacement)

| Property | Value |
|----------|-------|
| **ID** | `noise` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | noise, simplex, perlin, fbm, fractal, organic, generator, procedural, smooth, gradient noise |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `x` | `number` | X |
| `y` | `number` | Y |
| `z` | `number` | Z |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `normalized` | `number` | Normalized |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `frequency` | `number` | `1` |  | Frequency |
| `octaves` | `number` | `1` | 1 – 8, step 1 | Octaves |
| `seed` | `number` | `0` |  | Seed |

---

## Power/Root

Power, root, and logarithm functions

### Info

Applies power, root, and logarithmic functions to numeric values. Includes power, square root, cube root, natural log, log base 10, and exponential operations. Select the desired operation from the dropdown.

**Tips:**
- Use Sqrt for distance calculations after summing squared components.
- Apply Log or Ln to compress large value ranges into smaller ones.

**Works well with:** [Multiply](#multiply), [Absolute](#absolute), [Map Range](#map-range), [Trig](#trig)

| Property | Value |
|----------|-------|
| **ID** | `power` |
| **Icon** | `superscript` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `base` | `number` | Base |
| `exponent` | `number` | Exponent |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `operation` | `select` | `Power` | `Power`, `Sqrt`, `Cbrt`, `Log`, `Log10`, `Ln`, `Exp` | Operation |
| `exponent` | `number` | `2` |  | Exponent |

<!-- notes: power -->
### Implementation
- **Power**: `Math.pow(base, exponent)`
- **Sqrt**: `Math.sqrt(base)`
- **Cbrt**: `Math.cbrt(base)` (cube root)
- **Log**: `Math.log(base) / Math.log(exponent)` (log with base)
- **Log10**: `Math.log10(base)`
- **Ln**: `Math.log(base)` (natural log)
- **Exp**: `Math.exp(base)` (e^base)
<!-- /notes -->

---

## Quantize

Round value to nearest step

### Info

Rounds a value to the nearest multiple of the specified step size. For example, with a step of 0.25, the value 0.3 becomes 0.25 and 0.4 becomes 0.5. Useful for snapping continuous signals to discrete levels.

**Tips:**
- Set the step to 1 for standard integer rounding.
- Use floor / ceil mode to always snap down / up instead of to the nearest step.
- Use with smooth to get stepped output that still transitions smoothly between levels.

**Works well with:** [Smooth](#smooth), [Map Range](#map-range), [Step](#step), [Select](./logic.md#select), [Clamp](#clamp)

| Property | Value |
|----------|-------|
| **ID** | `quantize` |
| **Icon** | `grid` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |
| **Tags** | quantize, snap, round, grid, step |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `step` | `number` | `1` | 0 – …, step 0.01 | Step |
| `mode` | `select` | `round` | `round`, `floor`, `ceil` | Mode |

---

## Random

Random numbers: any value, a wandering walk, a shuffled deck, or weighted choices.

### Info

Draws random numbers, every frame or on each Trigger. Kind picks how: Uniform gives any value between Min and Max; Walk wanders up and down by at most Step size, bouncing off Min and Max; Shuffle deals every whole number from Min to Max once, in random order, before any repeats; Weighted picks index 0, 1, 2… with the odds in Weights and gives Min + index. A wired Seed makes Uniform a fixed value per seed and the other kinds a repeatable sequence.

**Tips:**
- Walk with a small Step size on a filter cutoff or a colour drifts organically instead of jumping.
- Shuffle on a Metronome plays every clip or note once before repeating any, like a DJ's shuffle.
- Wire a Histogram's counts into Weights: Random then picks values as often as they turned up in the input.

**Works well with:** [Metronome](./timing.md#metronome), [Histogram](#histogram), [Chance](./logic.md#chance), [Quantize](#quantize)

| Property | Value |
|----------|-------|
| **ID** | `random` |
| **Icon** | `shuffle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | random, noise, rng, probabilistic, chance, generator, jitter, dice, drunk, urn, walk, shuffle, weighted, brownian |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `seed` | `number` | Seed |
| `trigger` | `trigger` | Trigger |
| `weights` | `array` | Weights: Weighted: how likely each index is, e.g. a Histogram's counts |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |
| `index` | `number` | Index: Which value was picked: its position from Min (Shuffle, Weighted, whole-number Uniform and Walk) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `kind` | `select` | `uniform` | `uniform`, `walk`, `shuffle`, `weighted` | Kind: Uniform: any value. Walk: wanders from the last value. Shuffle: every whole number from Min to Max once before any repeats. Weighted: picks indexes by weight. |
| `min` | `number` | `0` |  | Min |
| `max` | `number` | `1` |  | Max |
| `step` | `number` | `0.1` | 0 – …, step 0.01 | Step size: Walk: the most it moves per draw Shown when `kind` is `walk`. |
| `weights` | `text` | `1, 1, 1` |  | Weights: Weighted: one weight per index, e.g. "4, 2, 1" makes index 0 four times as likely as index 2. A wired Weights input replaces it. Shown when `kind` is `weighted`. |
| `mode` | `select` | `every-frame` | `every-frame`, `on-trigger` | Mode |
| `integer` | `toggle` | `false` |  | Integers: Whole numbers (Shuffle and Weighted always are) |

<!-- notes: random -->
### Implementation
`result = min + Math.random() * (max - min)`

When seed input changes, a new random value is generated.
<!-- /notes -->

---

## Remap

Remap value with clamping and easing

### Info

Rescales a value from one range to another with optional clamping and easing. Unlike map-range, this node can clamp the output to the target range and apply ease-in, ease-out, or ease-in-out curves. Good for shaping sensor data or animation curves.

**Tips:**
- Enable Clamp to prevent output from exceeding the target range.
- Use ease-in-out for natural-feeling transitions between value ranges.

**Works well with:** [Map Range](#map-range), [Smooth](#smooth), [Lerp](#lerp), [Clamp](#clamp), [Smoothstep](#smoothstep)

| Property | Value |
|----------|-------|
| **ID** | `remap` |
| **Icon** | `sliders-horizontal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |
| **Tags** | remap, map, range, scale, easing |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `inMin` | `number` | `0` |  | In Min |
| `inMax` | `number` | `1` |  | In Max |
| `outMin` | `number` | `0` |  | Out Min |
| `outMax` | `number` | `100` |  | Out Max |
| `clamp` | `toggle` | `true` |  | Clamp |
| `easing` | `select` | `linear` | `linear`, `ease-in`, `ease-out`, `ease-in-out` | Easing |

---

## Slew Limiter

Limit how fast a value can change — separate rise/fall rates (units per second).

### Info

Caps the rate at which the output can move toward the input. Rising and falling can have different speeds, so you get asymmetric glide / portamento. Unlike Smooth or Spring it moves at a constant rate, not an eased curve.

**Tips:**
- Use a fast Rise and slow Fall for envelope-follower-style decay.
- Pulse Reset to jump instantly to the current input.

**Works well with:** [Slider](./inputs.md#slider), [Audio Analyzer](./audio.md#audio-analyzer), [Spring](#spring), [Transform 2D](./visual.md#transform-2d)

| Property | Value |
|----------|-------|
| **ID** | `slew-limiter` |
| **Icon** | `trending-up` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | slew, rate limit, smooth, ramp, portamento, glide, math |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `rise` | `number` | `1` | 0 – 1000, step 0.1 | Rise Rate (/s) |
| `fall` | `number` | `1` | 0 – 1000, step 0.1 | Fall Rate (/s) |

---

## Smooth

Smooth value changes over time

### Info

Applies exponential smoothing to a value, gradually moving the output toward the input over time. Lower factor values produce slower, smoother transitions while higher values track the input more closely. Useful for dampening noisy or jittery signals.

**Tips:**
- Start with a factor around 0.1 and adjust based on how responsive you need the output to be.
- Place after any sensor or rapidly changing input to remove noise.

**Works well with:** [Lerp](#lerp), [Clamp](#clamp), [Map Range](#map-range), [LFO](./timing.md#lfo), [Remap](#remap)

| Property | Value |
|----------|-------|
| **ID** | `smooth` |
| **Icon** | `trending-up` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `factor` | `slider` | `0.1` | 0.01 – 1, step 0.01 | Factor |

<!-- notes: smooth -->
### Implementation
Exponential smoothing (one-pole lowpass):
```javascript
current = current + factor * (target - current)
```

Lower factor = smoother (slower response)
<!-- /notes -->

---

## Smoothstep

Hermite interpolation between 0 and 1

### Info

Applies Hermite interpolation to produce a smooth S-curve between 0 and 1. Values below edge0 output 0, values above edge1 output 1, and values between are smoothly interpolated. This is the classic smoothstep function from shader programming.

**Tips:**
- Use as a softer alternative to step when you want gradual transitions instead of hard cutoffs.
- Set edge0 and edge1 to control where the transition begins and ends.

**Works well with:** [Step](#step), [Lerp](#lerp), [Remap](#remap), [Clamp](#clamp), [Smooth](#smooth)

| Property | Value |
|----------|-------|
| **ID** | `smoothstep` |
| **Icon** | `wave` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |
| **Tags** | smoothstep, ease, hermite, smooth |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `edge0` | `number` | Edge 0 |
| `edge1` | `number` | Edge 1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `edge0` | `number` | `0` |  | Edge 0 |
| `edge1` | `number` | `1` |  | Edge 1 |

---

## Spring

Physics spring toward a target (mass / tension / friction) — natural overshoot and settle

### Info

Drives a value toward its Target with spring physics rather than a fixed curve — so it overshoots and settles like a real object. Lower Friction = bouncier; higher Mass = heavier/slower; Tension is the pull strength. Unlike Easing (fixed-duration curves) it responds continuously to a moving target, making it ideal for follow-the-cursor / follow-the-audio motion. Value is the position, Velocity the current speed, and At Rest fires once it settles.

**Tips:**
- Wire a Slider, XY Pad, or audio level into Target for lively, organic following.
- Drop Friction toward 5–8 for pronounced bounce; raise it past ~25 for a smooth, no-overshoot ease.
- Pulse Reset to snap instantly to the target with no animation.
- Feed Velocity into a blur or shake amount so fast motion adds energy to the visuals.

**Works well with:** [Slider](./inputs.md#slider), [XY Pad](./inputs.md#xy-pad), [Audio Analyzer](./audio.md#audio-analyzer), [Transform 2D](./visual.md#transform-2d), [Easing](#easing)

| Property | Value |
|----------|-------|
| **ID** | `spring` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | spring, physics, damping, bounce, overshoot, smooth, follow, tween, motion, easing |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `target` | `number` | Target |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `velocity` | `number` | Velocity |
| `atRest` | `boolean` | At Rest |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `tension` | `number` | `120` | 1 – 1000, step 1 | Tension |
| `friction` | `number` | `14` | 0 – 100, step 1 | Friction |
| `mass` | `number` | `1` | 0.1 – 20, step 0.1 | Mass |

---

## Step

Returns 0 if value < edge, otherwise 1

### Info

Outputs 0 when the input is below the edge value and 1 when it is at or above the edge. This is a hard threshold function, also known as the Heaviside step. Useful for converting continuous signals into binary on/off states.

**Tips:**
- Use smoothstep instead if you need a gradual transition around the threshold.
- Feed the output into a gate or switch to control flow based on a threshold.

**Works well with:** [Smoothstep](#smoothstep), [Compare](./logic.md#compare), [Gate](./logic.md#gate), [Quantize](#quantize)

| Property | Value |
|----------|-------|
| **ID** | `step` |
| **Icon** | `stairs` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |
| **Tags** | step, threshold, binary, heaviside |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `edge` | `number` | Edge |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `edge` | `number` | `0.5` |  | Edge |

---

## Subtract

Subtract two numbers

### Info

Subtracts the second input from the first and outputs the difference. This is one of the core arithmetic operations. Use it to compute offsets, deltas, or distances between values.

**Tips:**
- Follow with abs to get the unsigned distance between two values.
- Use to compute frame-to-frame deltas by subtracting the previous value from the current.

**Works well with:** [Add](#add), [Absolute](#absolute), [Multiply](#multiply), [Smooth](#smooth)

| Property | Value |
|----------|-------|
| **ID** | `subtract` |
| **Icon** | `minus` |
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
| `result` | `number` | Result |

### Controls

None.

<!-- notes: subtract -->
### Implementation
`result = a - b`
<!-- /notes -->

---

## Trig

Trigonometric functions

### Info

Applies trigonometric functions including sin, cos, tan, and their inverses and hyperbolic variants. The input is treated as radians by default, but a toggle lets you work in degrees instead. Useful for circular motion, oscillation, and angle calculations.

**Tips:**
- Enable Use Degrees if your angle source provides values in degrees rather than radians.
- Feed a time-based ramp into sin or cos to generate smooth oscillations.

**Works well with:** [Multiply](#multiply), [Add](#add), [Time](./timing.md#time), [LFO](./timing.md#lfo), [Power/Root](#powerroot)

| Property | Value |
|----------|-------|
| **ID** | `trig` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `function` | `select` | `sin` | `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, … (9) | Function |
| `degrees` | `toggle` | `false` |  | Use Degrees |

<!-- notes: trig -->
### Implementation
Applies `Math[function]()` to input. If `degrees` is true, converts input to radians first (for sin/cos/tan) or result to degrees (for asin/acos/atan).
<!-- /notes -->

---

## Tween To Target

Smoothly ease toward a moving target value (frame-rate independent).

### Info

Continuously eases its output toward the Target with an exponential approach — fast at first, slowing as it arrives — and stays consistent across frame rates. Unlike the Easing node (fixed-duration curve on a 0–1 input) it tracks a target that keeps moving. Arrived fires once it settles.

**Tips:**
- Higher Speed snaps faster; low Speed gives long, lazy follows.
- Wire a Slider, XY Pad, or audio value into Target for organic following. Use Spring instead if you want overshoot/bounce.

**Works well with:** [Slider](./inputs.md#slider), [XY Pad](./inputs.md#xy-pad), [Spring](#spring), [Easing](#easing)

| Property | Value |
|----------|-------|
| **ID** | `tween-to-target` |
| **Icon** | `move-right` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | tween, ease, lerp, smooth, follow, approach, damp, math |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `target` | `number` | Target |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `arrived` | `boolean` | Arrived |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `target` | `number` | `0` |  | Target |
| `speed` | `number` | `5` | 0 – 50, step 0.1 | Speed |

---

## Vector Math

3D vector operations

### Info

Performs 3D vector operations on two input vectors, including addition, subtraction, cross product, normalization, scaling, interpolation, and dot product. Also outputs the magnitude of the result. Select the operation from the dropdown.

**Tips:**
- Use Normalize to get a unit-length direction vector from any input.
- Use Dot to measure the alignment between two direction vectors (the scalar result appears on X, Y and Z).
- Scale and Lerp use Scalar (wire it to animate the amount).

**Works well with:** [Add](#add), [Multiply](#multiply), [Lerp](#lerp), [Trig](#trig), [Smooth](#smooth)

| Property | Value |
|----------|-------|
| **ID** | `vector-math` |
| **Icon** | `move-3d` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `ax` | `number` | A.x |
| `ay` | `number` | A.y |
| `az` | `number` | A.z |
| `bx` | `number` | B.x |
| `by` | `number` | B.y |
| `bz` | `number` | B.z |
| `scalar` | `number` | Scalar |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `x` | `number` | X |
| `y` | `number` | Y |
| `z` | `number` | Z |
| `magnitude` | `number` | Magnitude |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `operation` | `select` | `Add` | `Add`, `Subtract`, `Cross`, `Normalize`, `Scale`, `Lerp`, `Dot` | Operation |
| `scalar` | `number` | `1` |  | Scalar |

<!-- notes: vector-math -->
### Implementation
- **Add**: `A + B`
- **Subtract**: `A - B`
- **Cross**: `A × B` (cross product)
- **Normalize**: `A / |A|`
- **Scale**: `A * scalar`
- **Lerp**: `A + scalar * (B - A)`
- **Dot**: Returns dot product as magnitude, x/y/z are 0
<!-- /notes -->

---

## Wrap

Wrap value to stay within range

### Info

Wraps a value so it always stays within the specified min/max range, looping around when it exceeds a boundary. Unlike clamp, which stops at the edges, wrap cycles the value back to the other end of the range. Ideal for circular quantities like angles or repeating patterns.

**Tips:**
- Use for angle values that need to stay in the 0-360 or -180 to 180 range.
- Combine with an incrementing counter to create a looping index.

**Works well with:** [Clamp](#clamp), [Modulo](#modulo), [Time](./timing.md#time), [Add](#add), [Map Range](#map-range)

| Property | Value |
|----------|-------|
| **ID** | `wrap` |
| **Icon** | `repeat` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Pure** | yes (skipped when its inputs don't change) |
| **Tags** | wrap, modulo, loop, cycle, circular |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `min` | `number` | `0` |  | Min |
| `max` | `number` | `1` |  | Max |

---
<!-- END GENERATED NODES -->

## Usage Examples

### Frequency Modulation
```
[LFO] --value--> [Multiply/a]
[Constant(100)] --> [Multiply/b]
[Multiply] --result--> [Add/a]
[Constant(440)] --> [Add/b]
[Add] --result--> [Oscillator/frequency]
```

### Normalizing Values
```
[Sensor] --raw--> [Map Range] --result--> [Visual Node]
                  (inMin: 0, inMax: 1023, outMin: 0, outMax: 1)
```

### Smooth Control Changes
```
[Slider] --value--> [Smooth] --result--> [Gain/gain]
                    (factor: 0.1)
```
