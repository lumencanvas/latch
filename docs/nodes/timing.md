# Timing Category

> Time-based nodes, oscillators, and clock sources in LATCH.

**Category Color:** Orange (`#F97316`)
**Icon:** `clock`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Arpeggiator

Clock-driven arpeggiator — emits a note stream over a chord/scale (bellowsjs)

### Info

Advances through a note pool on every clock trigger and emits one note at a time — the classic arpeggiator note stream. Wire a metronome or step-sequencer into Clock, then Note/Trigger/Velocity into the Bellows Instrument or any synth. Feed a chord array into Notes to arpeggiate it; leave it unconnected to arpeggiate the root triad of the chosen key. Random mode is deterministic per Seed, so a flow replays identically.

**Tips:**
- Clock it from a metronome beat; up/down/updown/random set the pattern shape.
- Wire a Chord node into Notes to arpeggiate real harmony; otherwise it uses the root triad.
- Reset returns to the start of the cycle (and re-seeds random mode) for tight loops.

**Works well with:** [Metronome](#metronome), [Step Sequencer](#step-sequencer), [Chord](#chord), [Bellows Instrument](./audio.md#bellows-instrument), [Synth](./audio.md#synth)

| Property | Value |
|----------|-------|
| **ID** | `arpeggiator` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | arpeggiator, arp, sequencer, generative, note, stream, melody |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `clock` | `trigger` | Clock |
| `reset` | `trigger` | Reset |
| `notes` | `data` | Notes |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `trigger` | `trigger` | Trigger |
| `velocity` | `number` | Velocity |
| `notes` | `data` | Pool |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `up` | `up`, `down`, `updown`, `downup`, `random`, `order` | Mode |
| `octaves` | `number` | `1` | 1 – 4, step 1 | Octaves |
| `velocity` | `number` | `100` | 0 – 127, step 1 | Velocity |
| `root` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Root |
| `scaleName` | `select` | `major` | `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, … (14) | Scale |
| `seed` | `number` | `0` | 0 – 9999, step 1 | Seed |

---

## Cellular Rhythm

Rhythms that evolve by themselves: an elementary cellular automaton (Rule 30, 90, 110…) read as a step sequence (bellowsjs)

### Info

A one-dimensional cellular automaton is a row of cells that are on or off; a Rule number (0–255) decides each cell’s next state from itself and its two neighbours. Read as a drum pattern, the row plays across one bar per clock steps, then evolves into the next generation, so the rhythm keeps changing in a structured way. Rule 110 and Rule 30 give complex, never-quite-repeating grooves; Rule 90 draws fractal Sierpinski patterns.

**Tips:**
- Clock it at sixteenths from a Metronome and wire Hit into a Bellows Instrument on a drum preset or engine.
- Use two of these with different rules (or seeds) for kick and hat lines that interlock.
- Row outputs the whole current pattern, ready for a Step Sequencer or visuals.

**Works well with:** [Metronome](#metronome), [Bellows Instrument](./audio.md#bellows-instrument), [Step Sequencer](#step-sequencer), [Euclidean Rhythm](#euclidean-rhythm)

| Property | Value |
|----------|-------|
| **ID** | `cellular-rhythm` |
| **Icon** | `grid` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | cellular automaton, rule 110, rule 30, generative, rhythm, drums, sequencer, bellows |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `clock` | `trigger` | Clock |
| `reset` | `trigger` | Reset |
| `rule` | `number` | Rule |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Hit |
| `gate` | `boolean` | Cell On |
| `step` | `number` | Step |
| `generation` | `number` | Generation |
| `row` | `array` | Row (0/1) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `rule` | `number` | `110` | 0 – 255, step 1 | Rule (0–255) |
| `width` | `number` | `16` | 4 – 64, step 1 | Steps |
| `start` | `select` | `single` | `single`, `random` | Start From |
| `seed` | `number` | `0` | 0 – 9999, step 1 | Seed |

---

## Chord

Harmony source — emits a chord as a MIDI note array (bellowsjs theory)

### Info

A harmony source: pick a root and chord quality and it emits the chord as a MIDI note ARRAY (plus its root, bass note, and symbol like "Cmaj7"). Stateless — it recomputes every frame and passes any incoming trigger edge straight through, so it changes WHICH notes, never WHEN. Because Notes is an array, wire it into an Arpeggiator (or a poly voice) rather than straight into a mono instrument, which plays a single note per trigger. Feed a MIDI number into Root to transpose the chord live from a sequencer or LFO.

**Tips:**
- Notes is an ARRAY — route it into an Arpeggiator to play the chord one note at a time.
- Inversion rotates the voicing up (+) or down (−) without changing the chord.
- Connect a MIDI number to Root to drive chord changes from a sequencer or random source.

**Works well with:** [Arpeggiator](#arpeggiator), [Scale Quantize](#scale-quantize), [Step Sequencer](#step-sequencer), [Bellows Instrument](./audio.md#bellows-instrument), [Random](./math.md#random)

| Property | Value |
|----------|-------|
| **ID** | `chord` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | chord, harmony, theory, notes, generative, midi, voicing |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `root` | `number` | Root |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `notes` | `data` | Notes |
| `root` | `number` | Root |
| `bass` | `number` | Bass |
| `name` | `string` | Symbol |
| `trigger` | `trigger` | Trigger |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `rootPc` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Root |
| `type` | `select` | `maj` | `maj`, `min`, `maj7`, `m7`, `7`, `dim`, `aug`, `sus2`, … (17) | Type |
| `octave` | `number` | `4` | 1 – 7, step 1 | Octave |
| `inversion` | `number` | `0` | -3 – 3, step 1 | Inversion |

---

## Chord Detect

Names the chord in a set of notes (C, Dm7, F#m7b5…) and its Roman numeral in a key (bellowsjs theory)

### Info

Listens to a set of notes (MIDI numbers, e.g. the held keys of a MIDI keyboard or a Chord node’s output) and names the chord: C, Am, G7, Dm7, F#m7b5, Csus4 and so on, with inversions and slash bass. It also gives the chord’s Roman numeral in the key you choose (ii7, V, IVmaj7…), handy for teaching, visuals that react to harmony, or routing logic by chord.

**Tips:**
- The lowest note counts as the bass, so an inversion reads as e.g. C/E.
- Wire the Chord output into a Monitor or Text node to display what is being played.

**Works well with:** [MIDI Input](./inputs.md#midi-input), [Chord](#chord), [Progression](#progression), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `chord-detect` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | chord, detect, harmony, theory, roman numeral, analysis, bellows |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `notes` | `array` | Notes |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `chord` | `string` | Chord |
| `roman` | `string` | Roman Numeral |
| `root` | `string` | Root |
| `found` | `boolean` | Recognized |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `key` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Key |
| `scaleName` | `select` | `major` | `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, … (9) | Scale |
| `flats` | `toggle` | `false` |  | Spell with Flats |

---

## Cue List

A timed list of cues for a show: each line gives a time, a name and a value.

### Info

Runs a show from a written list. Each line is a time, a name and a value, e.g. "0:08.0  drop  1"; when the playhead passes a cue, Value, Cue and Index switch to it and Cue fired fires. Play starts or resumes, Stop pauses, Go to jumps to a cue by number or name. Loop starts over at Length, or at the last cue.

**Tips:**
- Value into a Map Range or a crossfade to script the intensity of a piece.
- Cue into a Switch or a Compare to change scenes by name.
- Turn on Play on start for an installation that runs its script by itself.

**Works well with:** [Switch](./logic.md#switch), [Compare](./logic.md#compare), [Map Range](./math.md#map-range), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `cue-list` |
| **Icon** | `list-video` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | cue, cues, qlist, timeline, show, sequence, script, score, schedule, automation, setlist |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `play` | `trigger` | Play: Starts from the beginning, or resumes after Stop |
| `stop` | `trigger` | Stop: Pauses where it is |
| `goto` | `any` | Go to: Jumps to a cue by its number (0 = first) or its name |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value: The current cue's value: a number, or text |
| `cue` | `string` | Cue: The current cue's name |
| `index` | `number` | Index: The current cue's number, 0 for the first (-1 before it) |
| `fired` | `trigger` | Cue Fired: Fires as each cue starts |
| `time` | `number` | Time: Seconds since the start |
| `playing` | `boolean` | Playing |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `cues` | `text` | *(text, 5 lines)* |  | Cues: One cue per line: time (0:04.5 or 4.5), name, value. # starts a comment. |
| `loop` | `toggle` | `false` |  | Loop |
| `length` | `number` | `0` | 0 – …, step 0.1 | Length (s): Loop: start over after this many seconds (0 = at the last cue) Shown when `loop` is `true`. |
| `autoplay` | `toggle` | `false` |  | Play on Start: Start playing when the flow does |

---

## Delay

Delays a value by specified time

### Info

Replays its input after a configurable delay in milliseconds — exactly as it arrived, including gaps, so a delayed trigger is still a single pulse and a continuous value stays continuous. Useful for staggering events, creating echo-like timing patterns, or offsetting signals in a chain.

**Tips:**
- Chain multiple delay nodes with different times to create a spread of staggered triggers from a single source.
- Set delay to 0 to use it as a simple pass-through for debugging signal flow.
- Feeding a trigger through delay and back into the same chain can create repeating loops, but watch for runaway feedback.

**Works well with:** [Trigger](./inputs.md#trigger), [Interval](#interval), [LFO](#lfo), [Smooth](./math.md#smooth), [Counter](./code.md#counter)

| Property | Value |
|----------|-------|
| **ID** | `delay` |
| **Icon** | `clock` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `delay` | `number` | Delay (ms) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Delayed |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `delay` | `number` | `500` | 0 – 10000 | Delay (ms) |

<!-- notes: delay -->
### Implementation
Maintains a queue of timestamped values. On each frame, outputs values whose delay time has elapsed.
<!-- /notes -->

---

## Euclidean Rhythm

Distribute N pulses evenly across M steps (Euclidean / Bjorklund pattern)

### Info

Generates a Euclidean rhythm — `pulses` onsets spread as evenly as possible across `steps` positions, the pattern behind countless world rhythms (E(3,8) is the tresillo, E(5,8) the cinquillo). Feed the Step input from a Counter (or Metronome → Counter) to walk the pattern; Gate/Value report whether the current step is a pulse, and Pattern outputs the full 0/1 array.

**Tips:**
- Drive Step with a Counter clocked by a Metronome to play the rhythm in time.
- Try E(3,8), E(5,8), E(7,16) — small pulse counts over larger step counts give classic grooves.
- Use Rotation to shift where the pattern starts without changing its shape.
- Wire Onset into a trigger-driven node (sampler, flash, envelope) to sound or light each onset — it pulses once per step that lands on a pulse, even when pulses are adjacent (Gate stays high across them).

**Works well with:** [Metronome](#metronome), [Counter](./code.md#counter), [Trigger](./inputs.md#trigger), [Envelope (ADSR)](./audio.md#envelope-adsr), [Step Sequencer](#step-sequencer)

| Property | Value |
|----------|-------|
| **ID** | `euclidean` |
| **Icon** | `circle-dot` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | euclidean, rhythm, bjorklund, sequencer, pattern, pulses, beat, polyrhythm, gate, trigger |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `step` | `number` | Step |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `gate` | `boolean` | Gate |
| `trigger` | `trigger` | Onset |
| `value` | `number` | Value |
| `pattern` | `array` | Pattern |
| `pulses` | `number` | Pulses |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `steps` | `number` | `8` | 1 – 64, step 1 | Steps |
| `pulses` | `number` | `3` | 0 – 64, step 1 | Pulses |
| `rotation` | `number` | `0` | -64 – 64, step 1 | Rotation |

---

## Interval

Fires at regular intervals

### Info

Emits a trigger output repeatedly at a fixed time interval (first tick one interval after it is enabled). The interval is adjustable in milliseconds (wire it to modulate) and can be toggled on and off; re-enabling restarts the period. Ticks stay on schedule without drifting. This is the go-to node for polling, periodic updates, or any repeating action.

**Tips:**
- Very short intervals (under 50ms) can cause performance issues if the downstream chain is expensive.
- Use the enabled input to gate the interval from another node rather than removing connections.
- Pair with counter to build a simple clock that tracks how many ticks have elapsed.

**Works well with:** [Counter](./code.md#counter), [Delay](#delay), [Trigger](./inputs.md#trigger), [Toggle](./code.md#toggle), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `interval` |
| **Icon** | `timer` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `enabled` | `boolean` | Enabled |
| `interval` | `number` | Interval (ms) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `interval` | `number` | `1000` | 10 – 60000 | Interval (ms) |
| `enabled` | `toggle` | `true` |  | Enabled |

<!-- notes: interval -->
### Implementation
Uses `setInterval()` internally or frame-based timing to fire triggers at the specified interval when enabled.
<!-- /notes -->

---

## L-System Melody

Grows a melody from rewriting rules (a Lindenmayer system), the way plants grow: self-similar phrases in key (bellowsjs)

### Info

An L-system starts from a short string (the axiom) and rewrites every letter with its rule each generation, growing a long, self-similar string, the same mathematics used to model plants and fractals. Here each letter maps to a scale degree, and the grown string plays one symbol per clock step, so you get melodies whose phrases echo and nest inside each other while staying in key.

**Tips:**
- Small changes to a rule change the whole piece; more Generations make longer, more nested melodies.
- Map a letter to rest (e.g. -=rest) to put breathing space in the line; Gate drops on rests.
- The Grown String output shows the full sequence it is playing.

**Works well with:** [Metronome](#metronome), [Bellows Instrument](./audio.md#bellows-instrument), [Bellows SoundFont](./audio.md#bellows-soundfont), [Melody Walk](#melody-walk)

| Property | Value |
|----------|-------|
| **ID** | `lsystem-melody` |
| **Icon** | `git-branch` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | l-system, lindenmayer, fractal, generative, melody, sequencer, bellows |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `clock` | `trigger` | Clock |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `trigger` | `trigger` | Trigger |
| `gate` | `boolean` | Note On (off on rests) |
| `symbol` | `string` | Symbol |
| `step` | `number` | Step |
| `length` | `number` | Sequence Length |
| `sequence` | `string` | Grown String |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `axiom` | `text` | `A` |  | Start (axiom) |
| `rules` | `text` | `A=AB, B=CA, C=B-` |  | Rules: Each letter is replaced by its right-hand side every generation. Separate rules with commas. |
| `generations` | `number` | `4` | 0 – 8, step 1 | Generations |
| `mapping` | `text` | `A=0, B=2, C=4, -=rest` |  | Letter → Scale Degree: Scale degree per letter (0 = root, 7 = an octave up); rest for silence. Letters with no mapping are skipped. |
| `root` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Root |
| `scaleName` | `select` | `minor pentatonic` | `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, … (14) | Scale |
| `octave` | `number` | `4` | 1 – 7, step 1 | Octave |

---

## LFO

Low frequency oscillator

### Info

Generates a continuous oscillating value (offset ± amplitude) at a given frequency in Hz. Supports sine, square, triangle, and sawtooth waveforms. Frequency, amplitude and offset can be wired for modulation; the phase accumulates smoothly, so changing the frequency never makes the output jump. Reset restarts the cycle (plus the Phase offset). Commonly used to animate parameters like color, position, or shader uniforms over time.

**Tips:**
- Use the offset control to shift the output range so it stays positive when feeding into parameters that do not accept negative values.
- Square waveform at low frequency works well as an on/off toggle signal.
- Connect the output to a map-range node to rescale the LFO to any arbitrary range.

**Works well with:** [Map Range](./math.md#map-range), [Shader](./visual.md#shader), [Smooth](./math.md#smooth), [Blend](./visual.md#blend), [Color Correction](./visual.md#color-correction)

| Property | Value |
|----------|-------|
| **ID** | `lfo` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | lfo, oscillator, modulation, wobble, wave, sine, automation, cycle, low frequency |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `frequency` | `number` | Frequency |
| `amplitude` | `number` | Amplitude |
| `offset` | `number` | Offset |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |
| `phase` | `number` | Phase: 0–1 through the cycle (Phase offset included): drive other things in step |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `frequency` | `number` | `1` |  | Frequency (Hz) |
| `amplitude` | `number` | `1` |  | Amplitude |
| `offset` | `number` | `0` |  | Offset |
| `phase` | `slider` | `0` | 0 – 1, step 0.01 | Phase |
| `waveform` | `select` | `sine` | `sine`, `square`, `triangle`, `sawtooth` | Waveform |

<!-- notes: lfo -->
### Implementation
```javascript
const phase = (time * frequency) % 1
let value
switch (waveform) {
  case 'sine':     value = Math.sin(phase * Math.PI * 2); break
  case 'square':   value = phase < 0.5 ? 1 : -1; break
  case 'triangle': value = 1 - Math.abs(phase - 0.5) * 4; break
  case 'sawtooth': value = phase * 2 - 1; break
}
result = value * amplitude + offset
```

Output range: `[-amplitude + offset, amplitude + offset]`
<!-- /notes -->

---

## Melody Walk

Clock-driven random walk over scale degrees — a tonal, stepwise melody generator (bellowsjs)

### Info

Generates a melody by taking one stepwise step per clock trigger — a random walk that stays in key and favours small moves, so the line sounds musical rather than jittery. Unlike a plain Random node, motion is tonal and gravitational: Gravity pulls the walk toward the chord tones (root/3rd/5th) so phrases keep resolving home, while Leap Chance lets it occasionally jump. Wire a metronome or step-sequencer into Clock, then Note/Trigger/Velocity into the Bellows Instrument or any synth. The walk is deterministic per Seed, so a flow replays the same melody every time.

**Tips:**
- Clock it from a metronome; each edge takes one step of the walk.
- Raise Gravity for melodies that keep resolving to chord tones; lower it for wandering lines.
- Leap Chance adds occasional jumps; Repeat Penalty discourages sitting on one note.
- Reset restarts the exact same walk (per Seed) — great for looped phrases.

**Works well with:** [Metronome](#metronome), [Step Sequencer](#step-sequencer), [Scale Quantize](#scale-quantize), [Bellows Instrument](./audio.md#bellows-instrument), [Synth](./audio.md#synth)

| Property | Value |
|----------|-------|
| **ID** | `melody-walk` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | melody, walk, random walk, generative, sequencer, note, stream, tonal, markov |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `clock` | `trigger` | Clock |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `trigger` | `trigger` | Trigger |
| `velocity` | `number` | Velocity |
| `degree` | `number` | Degree |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `root` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Root |
| `scaleName` | `select` | `major` | `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, … (14) | Scale |
| `octaveRange` | `number` | `2` | 1 – 3, step 1 | Octave Range |
| `leapChance` | `number` | `0.25` | 0 – 1, step 0.01 | Leap Chance |
| `repeatPenalty` | `number` | `0.5` | 0 – 1, step 0.01 | Repeat Penalty |
| `gravity` | `number` | `0.3` | 0 – 1, step 0.01 | Gravity |
| `velocity` | `number` | `100` | 0 – 127, step 1 | Velocity |
| `seed` | `number` | `0` | 0 – 9999, step 1 | Seed |

---

## Metronome

Musical tempo source with beats and bars

### Info

A musical clock that emits beat and bar triggers at a given BPM. Beat fires on every tick of the chosen Subdivision (1/4 = four ticks per beat), while Beat # counts musical beats within the bar (1…Beats/Bar) and Bar # counts bars. Phase runs 0→1 between ticks. Tempo changes are smooth (no jumps), and Swing delays every second tick.

**Tips:**
- Use the phase output with a map-range node to create smooth animations that lock to the beat.
- Swing delays every second tick (the off-beat); with subdivision 1/2 or 1/4 that gives classic swung eighths / sixteenths.
- Feed the bar trigger into a step-sequencer reset input to keep patterns aligned across changes.

**Works well with:** [Step Sequencer](#step-sequencer), [Beat Detect](./audio.md#beat-detect), [Envelope (ADSR)](./audio.md#envelope-adsr), [Counter](./code.md#counter), [LFO](#lfo)

| Property | Value |
|----------|-------|
| **ID** | `metronome` |
| **Icon** | `timer` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | metronome, tempo, bpm, clock, beat, pulse, timing |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `start` | `trigger` | Start |
| `stop` | `trigger` | Stop |
| `bpm` | `number` | BPM |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `beat` | `trigger` | Beat |
| `bar` | `trigger` | Bar |
| `beatNum` | `number` | Beat # |
| `barNum` | `number` | Bar # |
| `phase` | `number` | Phase (0–1) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `bpm` | `number` | `120` | 20 – 300, step 1 | BPM |
| `beatsPerBar` | `number` | `4` | 1 – 16, step 1 | Beats/Bar |
| `subdivision` | `select` | `1` | `1`, `1/2`, `1/4`, `1/8`, `1/16` | Subdivision |
| `swing` | `slider` | `0` | 0 – 100, step 1 | Swing |
| `running` | `toggle` | `true` |  | Running |

<!-- notes: metronome -->
### Implementation
High-precision timing using Web Audio API's clock or `performance.now()`:
- Calculates beat duration from BPM
- Applies subdivision for faster triggers
- Swing affects alternate beats' timing
- Phase output enables smooth inter-beat animation
<!-- /notes -->

---

## MIDI Clock

Follows the tempo and transport of a DAW or drum machine over MIDI, or sends them.

### Info

Keeps LATCH in time with other music gear and software. Follow incoming clock gives the tempo (BPM), whether it is playing, and a Beat trigger on every quarter note, from a DAW, drum machine or DJ software sending MIDI clock. Send clock makes LATCH the clock: it sends 24 ticks per beat at its BPM, plus Start and Stop, scheduled ahead so the timing stays steady.

**Tips:**
- Following: BPM, Started and Stopped into a Metronome's BPM, Start and Stop keep every LATCH pattern in time with the DAW.
- Beat and Phase drive visuals on the beat; Beat # counts bars with a Modulo of 4.
- Sending keeps running with the window hidden, so an installation can clock hardware.
- In most DAWs, turn on "Send MIDI clock" (or Sync) for the port LATCH listens to.

**Works well with:** [Metronome](#metronome), [MIDI Input](./inputs.md#midi-input), [MIDI Output](./connectivity.md#midi-output), [Step Sequencer](#step-sequencer), [Modulo](./math.md#modulo)

| Property | Value |
|----------|-------|
| **ID** | `midi-clock` |
| **Icon** | `metronome` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [connectivity](./connectivity.md) |
| **Requires** | `midi` |
| **Tags** | midi, clock, sync, tempo, bpm, transport, start, stop, beat clock, midi sync, ableton, daw, drum machine, sequencer |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `bpm` | `number` | BPM: Overrides the BPM control Shown when `mode` is `send`. |
| `start` | `trigger` | Start: Starts the clock from the top Shown when `mode` is `send`. |
| `stop` | `trigger` | Stop Shown when `mode` is `send`. |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `bpm` | `number` | BPM: Following: measured from the clock; sending: what it sends |
| `playing` | `boolean` | Playing |
| `beat` | `trigger` | Beat: Every quarter note |
| `beatNum` | `number` | Beat #: Quarter notes since Start |
| `phase` | `number` | Phase: How far through the beat, 0–1 (following) |
| `started` | `trigger` | Started: Fires on Start or Continue |
| `stopped` | `trigger` | Stopped |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `follow` | `follow`, `send` | Clock: Follow another device, or be the clock |
| `inDevice` | `select` | `""` |  | From: Which device sends the clock Shown when `mode` is `follow`. |
| `outDevice` | `select` | `""` |  | To: Which device receives the clock Shown when `mode` is `send`. |
| `bpm` | `number` | `120` | 20 – 300, step 0.1 | BPM Shown when `mode` is `send`. |
| `autoStart` | `toggle` | `true` |  | Start on Play: Send Start as soon as the flow plays Shown when `mode` is `send`. |

---

## Progression

Clock-driven, voice-led diatonic chord progression (bellowsjs)

### Info

Generates a full harmonic progression and walks it one bar per clock trigger, emitting a smoothly voice-led chord each step. The bellowsjs planner builds a diatonic degree sequence (starting and, with Cadence on, ending on the tonic) for the chosen key; each bar is realized as a triad and voice-led from the previous chord so voices move by the smallest interval. Wire a metronome or bar clock into Advance, then Voicing into the Bellows Instrument (or fan Root/Bass into a synth). Everything is deterministic per Seed, so a flow replays note-for-note.

**Tips:**
- Clock Advance from a bar-length metronome pulse; each edge moves to the next chord.
- Voicing is a polyphonic MIDI array — feed it straight into a poly synth or the Bellows Instrument; Bass gives you the lowest voice for a separate bassline.
- The first Advance after Play or Reset sounds the tonic (bar 0); each later edge moves one bar.
- Reset returns to the tonic (bar 0) without regenerating; change Seed to compose a new progression.
- With 2 bars and Cadence on, the plan is a half cadence (tonic → dominant-function chord).

**Works well with:** [Metronome](#metronome), [Step Sequencer](#step-sequencer), [Bellows Instrument](./audio.md#bellows-instrument), [Scale Quantize](#scale-quantize), [Arpeggiator](#arpeggiator)

| Property | Value |
|----------|-------|
| **ID** | `progression` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | progression, chords, harmony, voice-leading, generative, theory, roman |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `clock` | `trigger` | Advance |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `notes` | `data` | Voicing |
| `root` | `number` | Root |
| `bass` | `number` | Bass |
| `roman` | `string` | Roman |
| `degree` | `number` | Degree |
| `trigger` | `trigger` | Trigger |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `root` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Root |
| `scaleName` | `select` | `major` | `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, … (9) | Scale |
| `bars` | `number` | `4` | 2 – 16, step 1 | Bars |
| `cadence` | `toggle` | `true` |  | End on a Cadence |
| `octave` | `number` | `4` | 2 – 6, step 1 | Octave |
| `voiceLow` | `number` | `48` | 36 – 72, step 1 | Voice Low |
| `voiceHigh` | `number` | `84` | 60 – 96, step 1 | Voice High |
| `seed` | `number` | `0` | 0 – 9999, step 1 | Seed |

---

## Ramp

A value that climbs from From to To: over and over at a rate (a phasor), or once over a duration when started.

### Info

Gives a value that climbs steadily from From to To. In Loop it starts over at the top, at Rate cycles a second: a phasor, the clock behind sequencers, scanning and rotation. In Once it climbs one time, over Duration seconds, when Start fires, then holds at To and fires Done: fades, wipes and transitions. Phase is always 0–1, ready for an Easing node to shape the motion.

**Tips:**
- Ramp → Easing → anything gives smooth starts and stops; Phase into a Map Range reaches any range.
- Wrap fires once a cycle: a steady pulse at any rate, in step with the ramp.
- Once with a long Duration and Done into the next Ramp's Start chains steps of a show.
- Edge on Value fires when the ramp passes a point of your choosing.

**Works well with:** [Easing](./math.md#easing), [Map Range](./math.md#map-range), [Edge](./logic.md#edge), [LFO](#lfo), [Interval](#interval)

| Property | Value |
|----------|-------|
| **ID** | `ramp` |
| **Icon** | `trending-up` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | ramp, phasor, phasor~, sawtooth, saw, line, line~, timer, progress, fade, tween, animation, timer chop, linear, one shot |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `start` | `trigger` | Start: From the beginning (Once: runs it; Loop: restarts the cycle) |
| `reset` | `trigger` | Reset: Back to From (Once: and stops) |
| `rate` | `number` | Rate: Overrides the Rate control (cycles a second) Shown when `mode` is `loop`. |
| `duration` | `number` | Duration: Overrides the Duration control (seconds) Shown when `mode` is `once`. |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value: From → To |
| `phase` | `number` | Phase: 0–1 through the cycle |
| `wrap` | `trigger` | Wrap / Done: Loop: fires as each cycle starts again. Once: fires when it reaches To |
| `running` | `boolean` | Running |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `loop` | `loop`, `once` | Mode: Loop climbs again and again; Once climbs one time when started |
| `rate` | `number` | `1` | -50 – 50, step 0.01 | Rate (Hz): Cycles a second; negative runs it backwards Shown when `mode` is `loop`. |
| `duration` | `number` | `1` | 0 – 3600, step 0.01 | Duration (s): How long one climb takes Shown when `mode` is `once`. |
| `from` | `number` | `0` |  | From: Where it starts |
| `to` | `number` | `1` |  | To: Where it ends |
| `autoStart` | `toggle` | `false` |  | Start on Play: Once: run as soon as the flow plays Shown when `mode` is `once`. |

---

## Repeat

Turns one trigger into a burst: fires Count times, Spacing apart, with the index of each.

### Info

Each Trigger starts a burst: Repeat fires Count times, Spacing apart, sending 0, 1, 2… out of Index with each, then fires Done. A new Trigger mid-burst starts over; Stop ends it. Fires are at least two frames apart so each registers as its own trigger.

**Tips:**
- A drum hit through Repeat (Count 3, Spacing 60 ms) makes a ratchet or a flam.
- Index into a Map Range or an array lookup steps through values during the burst.
- Done into another node chains an action after the burst.

**Works well with:** [Metronome](#metronome), [Chance](./logic.md#chance), [Counter](./code.md#counter), [Envelope (ADSR)](./audio.md#envelope-adsr)

| Property | Value |
|----------|-------|
| **ID** | `repeat` |
| **Icon** | `repeat` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | repeat, burst, uzi, ratchet, roll, times, loop, stutter, flam |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger: Starts a burst (restarts one in progress) |
| `stop` | `trigger` | Stop: Ends a burst early |
| `count` | `number` | Count |
| `spacing` | `number` | Spacing |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger: Fires Count times per burst |
| `index` | `number` | Index: 0, 1, 2… for each fire in the burst |
| `done` | `trigger` | Done: Fires once after the last |
| `active` | `boolean` | Active: A burst is running |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `count` | `number` | `4` | 1 – 10000, step 1 | Count |
| `spacing` | `number` | `100` | 0 – …, step 1 | Spacing: Time between fires, in the unit below |
| `unit` | `select` | `ms` | `ms`, `frames` | Unit: Milliseconds, or frames. Fires are always at least 2 frames apart, so each one registers as its own trigger. |

---

## Scale Quantize

Snap a MIDI note to the nearest tone of a musical scale (bellowsjs theory)

### Info

Forces incoming MIDI notes into a musical key. Pick a root and scale; every note fed in is snapped to the nearest scale tone (ties resolve down), transposed, and clamped to the 0–127 MIDI range. It only changes WHICH note plays, never WHEN — the trigger passes straight through, so wire a random/LFO/sequencer into Note and a clock into Trigger, then out to any synth or the Bellows Instrument.

**Tips:**
- Feed a Random or LFO node into Note to get melodic, always-in-key results.
- The Trigger input is passed through unchanged — drive it from a metronome or step sequencer.
- Degree reports the scale-degree index of the output; In Scale is true when the raw input already fit the key.

**Works well with:** [Random](./math.md#random), [LFO](#lfo), [Metronome](#metronome), [Step Sequencer](#step-sequencer), [Bellows Instrument](./audio.md#bellows-instrument), [Synth](./audio.md#synth)

| Property | Value |
|----------|-------|
| **ID** | `scale-quantize` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `trigger` | `trigger` | Trigger |
| `degree` | `number` | Degree |
| `inScale` | `boolean` | In Scale |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `root` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Root |
| `scaleName` | `select` | `major` | `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, … (14) | Scale |
| `transpose` | `number` | `0` | -24 – 24, step 1 | Transpose |

---

## Schedule

Fires at set times: every day at a time, at sunrise or sunset, or on a cron pattern.

### Info

Fires its Trigger at set times while the flow plays: every day at one or more times, at sunrise or sunset (shifted by minutes, for your latitude and longitude), or on a cron pattern for anything else. Days narrows it to weekdays or weekends. Next shows when it fires next, and Fire now tries it straight away. It keeps firing while the window is hidden. Times passed while the flow was stopped are not made up.

**Tips:**
- Two Schedules (09:00 and 18:00) into a Toggle's set and reset inputs switch an installation on and off each day.
- At sunrise or sunset with an Offset of −30 starts the evening look half an hour before dark; wire a Location node into Latitude and Longitude to follow the device.
- Cron covers the rest: */15 * * * * is every quarter hour, 0 9 * * 1 is Mondays at 09:00, and a sixth field in front adds seconds.
- For a fixed number of seconds or milliseconds between ticks, use Interval.

**Works well with:** [Toggle](./code.md#toggle), [Cue List](#cue-list), [Interval](#interval), [Clock](./inputs.md#clock), [Location](./inputs.md#location)

| Property | Value |
|----------|-------|
| **ID** | `schedule` |
| **Icon** | `calendar-clock` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | schedule, cron, timer, alarm, time of day, daily, sunset, sunrise, opening hours, inject, node-red inject, at time, calendar |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `enabled` | `boolean` | Enabled: Overrides the Enabled control |
| `latitude` | `number` | Latitude: Overrides the Latitude control |
| `longitude` | `number` | Longitude: Overrides the Longitude control |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger: Fires at each scheduled time |
| `next` | `string` | Next: When it fires next, like "today 18:42" |
| `nextIn` | `number` | Next in (s): Seconds until it fires next; −1 when it won't |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `time` | `time`, `sun`, `cron` | Fire: When to fire |
| `times` | `text` | `09:00` |  | Times: One or more, like 09:00, 18:30 (or 6:30 pm) Shown when `mode` is `time`. |
| `event` | `select` | `sunset` | `sunrise`, `sunset` | Sun Shown when `mode` is `sun`. |
| `offset` | `number` | `0` | -720 – 720, step 1 | Offset (min): Minutes before (−) or after (+) the sun event Shown when `mode` is `sun`. |
| `latitude` | `number` | `0` | -90 – 90, step 0.0001 | Latitude (°): North positive Shown when `mode` is `sun`. |
| `longitude` | `number` | `0` | -180 – 180, step 0.0001 | Longitude (°): East positive Shown when `mode` is `sun`. |
| `days` | `select` | `every` | `every`, `weekdays`, `weekends` | Days: Which days it fires on Shown when `mode` is `time` or `sun`. |
| `cron` | `text` | `0 * * * *` |  | Cron Pattern: minute hour day month weekday (an optional seconds field first); 0 * * * * = every hour Shown when `mode` is `cron`. |
| `enabled` | `toggle` | `true` |  | Enabled |

---

## Start

Fires once when flow starts running

### Info

Fires a single trigger when the flow begins running. This is useful for initialization tasks like loading assets, setting default values, or kicking off a sequence that should begin automatically.

**Tips:**
- Connect to a delay node if you need initialization to happen slightly after startup rather than immediately.
- Use it to trigger an image-loader or video-player so media is ready as soon as the flow starts.
- Only fires once per flow start; stopping and restarting the flow will fire it again.

**Works well with:** [Delay](#delay), [Image Loader](./visual.md#image-loader), [Video Player](./visual.md#video-player), [Toggle](./code.md#toggle), [Counter](./code.md#counter)

| Property | Value |
|----------|-------|
| **ID** | `start` |
| **Icon** | `play` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger |

### Controls

None.

<!-- notes: start -->
### Implementation
On the first execution frame, outputs a trigger signal. Subsequent frames output nothing.
<!-- /notes -->

---

## Step Sequencer

Step-based pattern sequencer for rhythm and automation

### Info

A pattern sequencer that advances through a configurable number of steps on each incoming clock trigger; the first clock after start or Reset plays step 1. Each step holds a value (above 0.5 opens the gate). Supports forward, backward, ping-pong, and random playback modes.

**Tips:**
- Feed the clock input from a metronome beat output to keep the sequence locked to tempo.
- Use the value output to drive shader uniforms or color parameters for rhythmic visual changes.
- Ping-pong mode doubles the effective pattern length without needing twice as many steps.

**Works well with:** [Metronome](#metronome), [Shader](./visual.md#shader), [Envelope (ADSR)](./audio.md#envelope-adsr), [Counter](./code.md#counter), [LFO](#lfo)

| Property | Value |
|----------|-------|
| **ID** | `step-sequencer` |
| **Icon** | `grid-3x3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | sequencer, step sequencer, pattern, steps, gate, rhythm, trigger |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `clock` | `trigger` | Clock |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `gate` | `trigger` | Gate |
| `value` | `number` | Value |
| `step` | `number` | Step # |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `steps` | `number` | `8` | 1 – 64, step 1 | Steps |
| `mode` | `select` | `Forward` | `Forward`, `Backward`, `Ping-Pong`, `Random` | Mode |
| `stepValues` | `data` | `[]` |  | Step Values |

<!-- notes: step-sequencer -->
### Implementation
Custom UI component with:
- Visual grid of steps
- Click to toggle step on/off
- Drag to set step value (0-1)
- Current step highlight

Playback modes:
- **Forward**: 0, 1, 2, 3, ... n, 0, 1, ...
- **Backward**: n, n-1, ... 1, 0, n, ...
- **Ping-Pong**: 0, 1, ... n, n-1, ... 1, 0, ...
- **Random**: Random step each trigger
<!-- /notes -->

---

## Tap Tempo

Derive BPM by tapping a trigger in time with the beat.

### Info

Pulse the Tap input in time with a beat and it reports the tempo in BPM (and the beat period in seconds), averaged over your last few taps. Pause for more than ~2 seconds and the next tap starts a fresh count.

**Tips:**
- Wire a Trigger button, MIDI note, or keyboard key into Tap to set tempo by hand.
- Feed BPM into a Metronome or LFO so the rest of the patch follows your tapped tempo.
- Pulse Reset to clear and start over.

**Works well with:** [Trigger](./inputs.md#trigger), [Metronome](#metronome), [LFO](#lfo), [Beat Detect](./audio.md#beat-detect)

| Property | Value |
|----------|-------|
| **ID** | `tap-tempo` |
| **Icon** | `hand` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | tap tempo, bpm, tempo, beat, timing, sync, metronome |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `tap` | `trigger` | Tap |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `bpm` | `number` | BPM |
| `period` | `number` | Period (s) |
| `taps` | `number` | Taps |

### Controls

None.

---

## Time

Current time and frame info

### Info

Outputs the current elapsed time in seconds, the delta time between frames, and the current frame number. These values update every frame and are the primary way to drive continuous animations.

**Tips:**
- Use the delta output to make animations frame-rate independent by multiplying movement values by it.
- The time output grows without bound, so use modulo via an expression node if you need a repeating cycle.
- Feed the frame output into a modulo expression to trigger something every Nth frame.

**Works well with:** [Expression](./code.md#expression), [Shader](./visual.md#shader), [LFO](#lfo), [Smooth](./math.md#smooth), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `time` |
| **Icon** | `clock` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `time` | `number` | Time |
| `delta` | `number` | Delta |
| `frame` | `number` | Frame |

### Controls

None.

<!-- notes: time -->
### Implementation
Uses the execution engine's timing system:
- `time`: `performance.now() / 1000` relative to flow start
- `delta`: Difference between current and previous frame time
- `frame`: Incrementing frame counter
<!-- /notes -->

---

## Timeline

Tracks of values drawn over time, played start to end: fades, camera moves, cues, builds.

### Info

Draws values over time and plays them back: each track is a curve from the start of the timeline to its end, and its output follows the curve as the playhead moves, scaled from the track's Min to its Max. Use it for anything timed: a fade over eight seconds, a camera sweep, lights that build through a song, a scene that changes on cue. Loop plays it round again; Play, Stop and Restart drive it from triggers, and a number wired into Time scrubs it by hand.

**Tips:**
- Click empty space on a curve to add a point, drag to move it, double-click to remove it.
- End fires when it reaches the end: chain timelines, or step a Cue List.
- Wire a Slider into Time to scrub through it while you design.
- Speed -1 plays it backwards; with Loop on it goes round the other way.

**Works well with:** [Cue List](#cue-list), [Camera 3D](./3d.md#camera-3d), [Transform 2D](./visual.md#transform-2d), [Metronome](#metronome), [Slider](./inputs.md#slider)

| Property | Value |
|----------|-------|
| **ID** | `timeline` |
| **Icon** | `gantt-chart` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | timeline, keyframes, automation, curve, envelope, sequence, cue, fade, animation, tween, score, show control |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `play` | `trigger` | Play: Plays from where it is (from the start if it had ended) |
| `stop` | `trigger` | Stop: Pauses where it is |
| `restart` | `trigger` | Restart: Back to the start, playing |
| `time` | `number` | Time: Seconds: wired, it sets the playhead instead of the clock (scrub) |
| `speed` | `number` | Speed: Overrides the Speed control |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `track1` | `number` | Track 1 |
| `track2` | `number` | Track 2 Shown when `tracks` is `2` or `3` or `4`. |
| `track3` | `number` | Track 3 Shown when `tracks` is `3` or `4`. |
| `track4` | `number` | Track 4 Shown when `tracks` is `4`. |
| `time` | `number` | Time: Seconds from the start |
| `progress` | `number` | Progress: 0 at the start, 1 at the end |
| `playing` | `boolean` | Playing |
| `end` | `trigger` | End: Fires each time it reaches the end |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `duration` | `number` | `8` | 0.1 – 3600, step 0.1 | Length (s) |
| `loop` | `toggle` | `true` |  | Loop |
| `autoPlay` | `toggle` | `true` |  | Play on Start |
| `speed` | `number` | `1` | -10 – 10, step 0.05 | Speed: 2 plays twice as fast, -1 backwards |
| `tracks` | `select` | `2` | `1`, `2`, `3`, `4` | Tracks |
| `curve1` | `curve` | `[[0,0],[1,1]]` |  | Track 1: Across is time, start to end; up is the value, Min to Max Shown when `tracks` is `1` or `2` or `3` or `4`. |
| `min1` | `number` | `0` |  | Track 1 Min Shown when `tracks` is `1` or `2` or `3` or `4`. |
| `max1` | `number` | `1` |  | Track 1 Max Shown when `tracks` is `1` or `2` or `3` or `4`. |
| `curve2` | `curve` | `[[0,0],[0.5,1],[1,0]]` |  | Track 2: Across is time, start to end; up is the value, Min to Max Shown when `tracks` is `2` or `3` or `4`. |
| `min2` | `number` | `0` |  | Track 2 Min Shown when `tracks` is `2` or `3` or `4`. |
| `max2` | `number` | `1` |  | Track 2 Max Shown when `tracks` is `2` or `3` or `4`. |
| `curve3` | `curve` | `[[0,1],[1,0]]` |  | Track 3: Across is time, start to end; up is the value, Min to Max Shown when `tracks` is `3` or `4`. |
| `min3` | `number` | `0` |  | Track 3 Min Shown when `tracks` is `3` or `4`. |
| `max3` | `number` | `1` |  | Track 3 Max Shown when `tracks` is `3` or `4`. |
| `curve4` | `curve` | `[[0,0],[0.25,1],[0.75,1],[1,0]]` |  | Track 4: Across is time, start to end; up is the value, Min to Max Shown when `tracks` is `4`. |
| `min4` | `number` | `0` |  | Track 4 Min Shown when `tracks` is `4`. |
| `max4` | `number` | `1` |  | Track 4 Max Shown when `tracks` is `4`. |

---

## Timer

Stopwatch timer with start/stop/reset

### Info

A stopwatch-style timer that counts elapsed seconds when running. It is started, stopped (paused) and reset by the rising edge of each trigger input; reset also stops it. The running output indicates whether the timer is currently active.

**Tips:**
- Use the elapsed output with a clamp node to create a one-shot animation that plays for a fixed duration.
- Send a reset trigger followed by a start trigger to cleanly restart the timer from zero.
- Combine with an expression node to convert elapsed seconds into a countdown by subtracting from a target duration.

**Works well with:** [Clamp](./math.md#clamp), [Expression](./code.md#expression), [Start](#start), [Trigger](./inputs.md#trigger), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `timer` |
| **Icon** | `timer` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `start` | `trigger` | Start |
| `stop` | `trigger` | Stop |
| `reset` | `trigger` | Reset |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `elapsed` | `number` | Elapsed (s) |
| `running` | `boolean` | Running |

### Controls

None.

<!-- notes: timer -->
### Implementation
Maintains internal state for:
- Start timestamp
- Accumulated time (for pause/resume)
- Running state

Responds to input triggers to control state.
<!-- /notes -->

---
<!-- END GENERATED NODES -->

## Usage Examples

### Basic Animation
```
[Time] --time--> [Multiply/a]
[Constant(0.5)] -> [Multiply/b]
[Multiply] --result--> [Trig/sin] --result--> [Transform 2D/translateX]
```

### Rhythmic Triggers
```
[Metronome] --beat--> [Envelope/trigger]
            --bar---> [Counter/increment]
```

### Delayed Reaction
```
[Trigger] --trigger--> [Delay/value]
[Delay] --value--> [HTTP Request/trigger]
```

### Step Sequencer Pattern
```
[Metronome/beat] --> [Step Sequencer/clock]
[Step Sequencer/gate] --> [Envelope/trigger]
[Step Sequencer/value] --> [Map Range] --> [Oscillator/frequency]
```

### LFO Modulation
```
[LFO] --value--> [Map Range] --result--> [Filter/frequency]
(freq: 0.2, waveform: sine)
(inMin: -1, inMax: 1, outMin: 200, outMax: 2000)
```
