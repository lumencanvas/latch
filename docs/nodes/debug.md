# Debug Category

> Visualization and debugging tools for inspecting data flow in LATCH.

**Category Color:** Purple (`#8B5CF6`)
**Icon:** `bug`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Console

Log value to console

### Info

Prints the incoming value to the browser developer console. Useful for quick debugging when you need to inspect raw data flowing through a connection. Set a label to distinguish logs from different Console nodes.

**Tips:**
- Disable "On Change" to stop continuous logging of high-frequency signals like audio or LFOs.
- Open the browser DevTools console to see the output since it does not display inside the node itself.

**Works well with:** [Monitor](#monitor), [JSON Parse](./data.md#json-parse), [JSON Stringify](./data.md#json-stringify), [Type Of](./logic.md#type-of)

| Property | Value |
|----------|-------|
| **ID** | `console` |
| **Icon** | `terminal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `label` | `text` | `Log` |  | Label |
| `logOnChange` | `toggle` | `true` |  | On Change |

<!-- notes: console -->
### Implementation
Logs values using `console.log()` with the configured label prefix. When `logOnChange` is enabled, uses deep equality comparison to avoid flooding the console.
<!-- /notes -->

---

## Equalizer

Visualize audio frequency spectrum as bars

### Info

Shows the frequency spectrum of an audio signal as animated bars. Connect any audio source to see a real-time breakdown of low, mid, and high frequencies. Helpful for verifying filter or EQ behavior at a glance.

**Tips:**
- Lower the smoothing value to make the bars react faster to transients.
- Use "spectrum" color mode to map bar color to frequency, making it easier to spot dominant bands.

**Works well with:** [Audio Analyzer](./audio.md#audio-analyzer), [Filter](./audio.md#filter), [Parametric EQ](./audio.md#parametric-eq), [Audio Input](./inputs.md#audio-input), [Oscilloscope](#oscilloscope)

| Property | Value |
|----------|-------|
| **ID** | `equalizer` |
| **Icon** | `bar-chart-3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | equalizer, spectrum, fft, frequency, analyzer, bands, audio reactive, visualizer |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `barCount` | `slider` | `16` | 8 – 32, step 4 | Bars |
| `colorMode` | `select` | `gradient` | `gradient`, `spectrum`, `solid` | Color |
| `smoothing` | `slider` | `0.8` | 0 – 0.95, step 0.05 | Smooth |

<!-- notes: equalizer -->
### Implementation
Custom Vue component using Web Audio API:

1. Creates an `AnalyserNode` connected to the audio input
2. Calls `getByteFrequencyData()` on each animation frame
3. Bins the frequency data into the configured number of bars
4. Renders bars with fall-off animation using Canvas 2D

Color modes:
- `gradient`: Green to red based on amplitude
- `spectrum`: Rainbow colors across frequency range
- `solid`: Single color for all bars
<!-- /notes -->

---

## Graph

Plot X/Y values with dynamic point inputs

### Info

Plots one or more X/Y data points on a 2D chart. Supports line and scatter modes. Use it to visualize the relationship between two signals or to trace a path over time.

**Tips:**
- Increase the point count control to add more input pairs for comparing multiple data series.
- Disable auto scale and set manual axis ranges when you need a fixed reference frame.
- Feed an LFO into X and another into Y to visualize Lissajous figures.

**Works well with:** [Oscillator](./audio.md#oscillator), [LFO](./timing.md#lfo), [Smooth](./math.md#smooth), [Map Range](./math.md#map-range), [XY Pad](./inputs.md#xy-pad)

| Property | Value |
|----------|-------|
| **ID** | `graph` |
| **Icon** | `line-chart` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `x0` | `number` | X |
| `y0` | `number` | Y |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pointCount` | `number` | `1` | 1 – 8 | Points |
| `displayMode` | `select` | `line` | `line`, `scatter` | Mode |
| `showGrid` | `toggle` | `true` |  | Grid |
| `autoScale` | `toggle` | `true` |  | Auto Scale |

<!-- notes: graph -->
### Implementation
Custom Vue component that dynamically generates input ports based on `pointCount`. Uses Canvas 2D to render:
- Line mode: Connects points with lines (history over time)
- Scatter mode: Plots individual X/Y points

Features:
- Configurable grid
- Auto-scaling axes
- Multiple series with different colors
<!-- /notes -->

---

## Monitor

Display input values

### Info

Displays the current value of any input directly on the node. It also passes the value through to its output, so you can insert it inline without breaking a connection. The simplest way to see what a signal is doing.

**Tips:**
- Insert a Monitor between two connected nodes to inspect values without rewiring anything.
- Works with any data type including numbers, strings, booleans, and objects.

**Works well with:** [Console](#console), [Graph](#graph), [Oscilloscope](#oscilloscope), [Changed](./logic.md#changed), [Type Of](./logic.md#type-of)

| Property | Value |
|----------|-------|
| **ID** | `monitor` |
| **Icon** | `eye` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Pass |

### Controls

None.

<!-- notes: monitor -->
### Implementation
Custom Vue component that renders the incoming value inline. Handles different types:
- Numbers: Formatted with precision
- Strings: Displayed as-is (truncated if long)
- Booleans: Shows true/false with color
- Objects/Arrays: JSON formatted
- null/undefined: Shows placeholder

Acts as a pass-through, outputting the same value it receives.
<!-- /notes -->

---

## Oscilloscope

Visualize signal waveform over time

### Info

Draws a scrolling waveform of a numeric signal or audio input over time. Use it to inspect the shape and timing of any continuous signal. Accepts both plain number values and audio connections.

**Tips:**
- Increase the time scale to see more of the waveform history in the display.
- Lower the amplitude if the signal clips beyond the visible area.
- Connect the audio input for Web Audio signals and the signal input for regular numeric streams.

**Works well with:** [LFO](./timing.md#lfo), [Oscillator](./audio.md#oscillator), [Audio Analyzer](./audio.md#audio-analyzer), [Equalizer](#equalizer), [Envelope (ADSR)](./audio.md#envelope-adsr)

| Property | Value |
|----------|-------|
| **ID** | `oscilloscope` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | oscilloscope, scope, waveform, signal, wave, monitor, debug |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `signal` | `number` | Signal |
| `audio` | `audio` | Audio |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `timeScale` | `slider` | `1` | 0.25 – 4, step 0.25 | Time Scale |
| `amplitude` | `slider` | `1` | 0.1 – 2, step 0.1 | Amplitude |

<!-- notes: oscilloscope -->
### Implementation
Custom Vue component with Canvas 2D rendering:
- For numeric signals: Records samples in a ring buffer, renders as line graph
- For audio: Uses Web Audio `AnalyserNode.getTimeDomainData()` to get waveform

Renders a retro-style oscilloscope with:
- Grid lines
- Center line
- Green phosphor-like trace
- Auto-scaling based on amplitude control
<!-- /notes -->

---
<!-- END GENERATED NODES -->

## Usage Examples

### Debugging Numeric Values
```
[LFO] --value--> [Monitor]
      --value--> [Next Node]
```

### Audio Visualization
```
[Audio Input] --audio--> [Oscilloscope]
              --audio--> [Equalizer]
```

### Watching Expressions
```
[Expression] --result--> [Console]
             --result--> [Graph]
```

### Multi-Channel Plotting
```
[LFO (sin)] --value--> [Graph/y0]
[LFO (cos)] --value--> [Graph/y1]
[Time] --time--> [Graph/x0, x1]
```
