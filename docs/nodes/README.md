# LATCH Node Reference

> Complete reference documentation for all nodes in LATCH, the visual node-based creative coding environment.

> **Authoring a node?** See **[contributing.md](./contributing.md)** — a node is
> one self-contained `registry/<category>/<id>/node.ts`, auto-discovered by a glob.
> Scaffold one in seconds with `npm run new-node`. This page below is the *reference
> catalog* of existing nodes.

## Overview

LATCH uses a node-based system where each node represents a discrete operation or data source. Nodes are connected via ports (inlets and outlets) to create dataflow graphs called "flows". This document provides a comprehensive reference of all available nodes.

The catalog below and the node sections of each category page are generated from the node
definitions with `npm run docs:nodes`; a unit test fails when they fall behind.

<!-- BEGIN GENERATED CATALOG (npm run docs:nodes) -->

## Quick Navigation

| Category | Nodes | Description |
|----------|-------|-------------|
| [Debug](./debug.md) | 5 | Visualization and debugging tools for inspecting data flow in LATCH. |
| [Inputs](./inputs.md) | 21 | User-interactive input controls for creating values in LATCH flows. |
| [Outputs](./outputs.md) | 7 | Final output and display nodes in LATCH. |
| [Timing](./timing.md) | 24 | Time-based nodes, oscillators, and clock sources in LATCH. |
| [Math](./math.md) | 30 | Mathematical operations on numeric values in LATCH. |
| [Logic](./logic.md) | 23 | Boolean and conditional logic operations in LATCH. |
| [Audio](./audio.md) | 52 | Audio synthesis, processing, and analysis using Web Audio API in LATCH. |
| [Visual](./visual.md) | 52 | Image/texture processing and shader effects using WebGL/Three.js in LATCH. |
| [OpenCV](./opencv.md) | 9 | Classic computer vision with OpenCV.js in a worker: grayscale, thresholds, edges, corners, contours and morphology. |
| [Data](./data.md) | 42 | JSON parsing, serialization, and data conversion nodes in LATCH. |
| [AI (Local)](./ai.md) | 29 | Local machine learning inference nodes in LATCH. Everything runs on your device. |
| [Code](./code.md) | 6 | Custom logic, scripting, and state management nodes in LATCH. |
| [3D](./3d.md) | 33 | 3D geometry, materials, lighting, and rendering using Three.js in LATCH. |
| [Connectivity](./connectivity.md) | 9 | Network and device communication protocols in LATCH. |
| [Devices](./devices.md) | 6 | Hardware you pair from the browser or desktop app: Bluetooth LE devices, the Muse EEG headband, Neosensory Buzz and thermal printers. |
| [CLASP](./clasp.md) | 10 | Realtime messaging over CLASP, LumenCanvas's open protocol: share values, events, streams and video between flows, devices and apps through a relay. |
| [Subflows](./subflows.md) | 5 | Create reusable node groups with custom inputs and outputs in LATCH. |
| [String](./string.md) | 12 | Text manipulation and formatting nodes in LATCH. |
| [Messaging](./messaging.md) | 2 | Internal message passing between nodes via named channels in LATCH. |
| [Characters](./characters.md) | 11 | Characters nodes in LATCH. |
| [CONDUYT](./conduyt.md) | 12 | Microcontrollers (Arduino, ESP32, Pico and others) running CONDUYT firmware, over USB: a Board node holds the connection and one node per thing the board can do drives pins, servos, NeoPixels, an OLED, sensors and steppers. |
| [FFmpeg](./ffmpeg.md) | 5 | Convert, trim and inspect video, audio and GIFs with FFmpeg running in the browser (ffmpeg.wasm), on your device. |
| [Projection Mapping](./projection.md) | 3 | Projection Mapping nodes in LATCH. |

**Total: 408 nodes in 23 categories.**

## Node Categories

### [Debug](./debug.md)

| Node | Description |
|------|-------------|
| [Console](./debug.md#console) | Log value to console |
| [Equalizer](./debug.md#equalizer) | Visualize audio frequency spectrum as bars |
| [Graph](./debug.md#graph) | Plot X/Y values with dynamic point inputs |
| [Monitor](./debug.md#monitor) | Display input values |
| [Oscilloscope](./debug.md#oscilloscope) | Visualize signal waveform over time |

### [Inputs](./inputs.md)

| Node | Description |
|------|-------------|
| [Audio Input](./inputs.md#audio-input) | Capture audio from microphone |
| [Clock](./inputs.md#clock) | The current time and date, sunrise and sunset, and a tick every second, minute and hour. |
| [Constant](./inputs.md#constant) | Output a constant value |
| [Gamepad](./inputs.md#gamepad) | Read a physical game controller via the Web Gamepad API as a unified ControllerState |
| [Key Input](./inputs.md#key-input) | Arrow keys / WASD as X and Y axes, plus Space, Shift and a custom key: game controls from the keyboard |
| [Keyboard](./inputs.md#keyboard) | Virtual piano keyboard for MIDI note input |
| [Knob](./inputs.md#knob) | Rotary knob control (0-1) |
| [Location](./inputs.md#location) | Where this device is: latitude, longitude and how accurate that is. |
| [MIDI Input](./inputs.md#midi-input) | Notes, knobs and more from MIDI keyboards and controllers. |
| [Mouse & Touch](./inputs.md#mouse--touch) | The mouse, pen or fingers over the output (or the whole window): position, buttons, pressure, wheel and touches. |
| [Open File](./inputs.md#open-file) | Opens a file from your computer as text, JSON, bytes or a URL. |
| [Phone Motion](./inputs.md#phone-motion) | How a phone or tablet is tilted, turned and shaken. |
| [Screen Capture](./inputs.md#screen-capture) | A screen, window or browser tab as live video, with its sound where the browser shares it. |
| [Slider](./inputs.md#slider) | Slider control (0-1) |
| [Stream Deck](./inputs.md#stream-deck) | Elgato Stream Deck keys as triggers, with colours or an image shown on the keys. |
| [Textbox](./inputs.md#textbox) | Resizable text input that outputs a string |
| [Trigger](./inputs.md#trigger) | Manual trigger button with various output types |
| [Visual Gamepad](./inputs.md#visual-gamepad) | A controller you can see and play — visualizes an incoming ControllerState and outputs your touches |
| [Webcam](./inputs.md#webcam) | Capture video from camera |
| [XR Input](./inputs.md#xr-input) | Your head, controllers and hands in VR or AR: positions in the scene, triggers, thumbsticks and pinches |
| [XY Pad](./inputs.md#xy-pad) | 2D position controller with X/Y outputs |

### [Outputs](./outputs.md)

| Node | Description |
|------|-------------|
| [DMX Fixture](./outputs.md#dmx-fixture) | A light (or a row of the same lights) by colour and dimmer, written into a DMX universe for DMX Out. |
| [DMX Out](./outputs.md#dmx-out) | Lights over a USB DMX interface (ENTTEC, DMXKing): one universe of 512 channels. |
| [Main Output](./outputs.md#main-output) | Final output viewer with large preview |
| [Output Window](./outputs.md#output-window) | Shows a texture in its own window: on another screen, a projector or a second monitor. |
| [Record Audio](./outputs.md#record-audio) | Records LATCH's sound (or a wired audio input) to a compressed file or a lossless WAV. |
| [Record Video](./outputs.md#record-video) | Records the output (or a wired texture) and the sound to a video file or a PNG sequence. |
| [Save File](./outputs.md#save-file) | Saves data to a file: in place, to a file you chose, or as a download. |

### [Timing](./timing.md)

| Node | Description |
|------|-------------|
| [Arpeggiator](./timing.md#arpeggiator) | Clock-driven arpeggiator — emits a note stream over a chord/scale (bellowsjs) |
| [Cellular Rhythm](./timing.md#cellular-rhythm) | Rhythms that evolve by themselves: an elementary cellular automaton (Rule 30, 90, 110…) read as a step sequence (bellowsjs) |
| [Chord](./timing.md#chord) | Harmony source — emits a chord as a MIDI note array (bellowsjs theory) |
| [Chord Detect](./timing.md#chord-detect) | Names the chord in a set of notes (C, Dm7, F#m7b5…) and its Roman numeral in a key (bellowsjs theory) |
| [Cue List](./timing.md#cue-list) | A timed list of cues for a show: each line gives a time, a name and a value. |
| [Delay](./timing.md#delay) | Delays a value by specified time |
| [Euclidean Rhythm](./timing.md#euclidean-rhythm) | Distribute N pulses evenly across M steps (Euclidean / Bjorklund pattern) |
| [Interval](./timing.md#interval) | Fires at regular intervals |
| [L-System Melody](./timing.md#l-system-melody) | Grows a melody from rewriting rules (a Lindenmayer system), the way plants grow: self-similar phrases in key (bellowsjs) |
| [LFO](./timing.md#lfo) | Low frequency oscillator |
| [Melody Walk](./timing.md#melody-walk) | Clock-driven random walk over scale degrees — a tonal, stepwise melody generator (bellowsjs) |
| [Metronome](./timing.md#metronome) | Musical tempo source with beats and bars |
| [MIDI Clock](./timing.md#midi-clock) | Follows the tempo and transport of a DAW or drum machine over MIDI, or sends them. |
| [Progression](./timing.md#progression) | Clock-driven, voice-led diatonic chord progression (bellowsjs) |
| [Ramp](./timing.md#ramp) | A value that climbs from From to To: over and over at a rate (a phasor), or once over a duration when started. |
| [Repeat](./timing.md#repeat) | Turns one trigger into a burst: fires Count times, Spacing apart, with the index of each. |
| [Scale Quantize](./timing.md#scale-quantize) | Snap a MIDI note to the nearest tone of a musical scale (bellowsjs theory) |
| [Schedule](./timing.md#schedule) | Fires at set times: every day at a time, at sunrise or sunset, or on a cron pattern. |
| [Start](./timing.md#start) | Fires once when flow starts running |
| [Step Sequencer](./timing.md#step-sequencer) | Step-based pattern sequencer for rhythm and automation |
| [Tap Tempo](./timing.md#tap-tempo) | Derive BPM by tapping a trigger in time with the beat. |
| [Time](./timing.md#time) | Current time and frame info |
| [Timeline](./timing.md#timeline) | Tracks of values drawn over time, played start to end: fades, camera moves, cues, builds. |
| [Timer](./timing.md#timer) | Stopwatch timer with start/stop/reset |

### [Math](./math.md)

| Node | Description |
|------|-------------|
| [Absolute](./math.md#absolute) | Get absolute value |
| [Add](./math.md#add) | Add two numbers |
| [Atan2](./math.md#atan2) | Quadrant-aware angle (radians) from Y and X components |
| [Clamp](./math.md#clamp) | Clamp a value between min and max |
| [Derivative](./math.md#derivative) | Rate of change of the input signal per second (velocity). |
| [Divide](./math.md#divide) | Divide two numbers |
| [Easing](./math.md#easing) | Shape a 0–1 value through an easing curve (ease in/out, back, elastic, bounce) |
| [Histogram](./math.md#histogram) | Counts how often values fall in each range: the shape of a signal, and its most common value. |
| [Integral](./math.md#integral) | Time-accumulated sum of the input (with optional clamping). |
| [Lerp](./math.md#lerp) | Linear interpolation between two values |
| [Map Range](./math.md#map-range) | Remap a value from one range to another |
| [Max](./math.md#max) | Output the larger of two numbers |
| [Min](./math.md#min) | Output the smaller of two numbers |
| [Modulo](./math.md#modulo) | Modulo (remainder) operation |
| [Multiply](./math.md#multiply) | Multiply two numbers |
| [Noise](./math.md#noise) | Coherent simplex noise — smooth pseudo-random values for organic motion |
| [Power/Root](./math.md#powerroot) | Power, root, and logarithm functions |
| [Quantize](./math.md#quantize) | Round value to nearest step |
| [Random](./math.md#random) | Random numbers: any value, a wandering walk, a shuffled deck, or weighted choices. |
| [Remap](./math.md#remap) | Remap value with clamping and easing |
| [Slew Limiter](./math.md#slew-limiter) | Limit how fast a value can change — separate rise/fall rates (units per second). |
| [Smooth](./math.md#smooth) | Smooth value changes over time |
| [Smoothstep](./math.md#smoothstep) | Hermite interpolation between 0 and 1 |
| [Spring](./math.md#spring) | Physics spring toward a target (mass / tension / friction) — natural overshoot and settle |
| [Step](./math.md#step) | Returns 0 if value < edge, otherwise 1 |
| [Subtract](./math.md#subtract) | Subtract two numbers |
| [Trig](./math.md#trig) | Trigonometric functions |
| [Tween To Target](./math.md#tween-to-target) | Smoothly ease toward a moving target value (frame-rate independent). |
| [Vector Math](./math.md#vector-math) | 3D vector operations |
| [Wrap](./math.md#wrap) | Wrap value to stay within range |

### [Logic](./logic.md)

| Node | Description |
|------|-------------|
| [And](./logic.md#and) | Logical AND |
| [Catch Errors](./logic.md#catch-errors) | Fires when a node in the flow reports an error, with the message and which node. |
| [Chance](./logic.md#chance) | On each trigger, roll the dice: fires Yes with the given probability, otherwise No. |
| [Changed](./logic.md#changed) | Only output when value changes from previous |
| [Coalesce](./logic.md#coalesce) | Return first non-null/undefined value |
| [Compare](./logic.md#compare) | Compare two values |
| [Default](./logic.md#default) | Return input value, or default if null/undefined/empty |
| [Dispatch](./logic.md#dispatch) | Route to outputs based on multiple conditions |
| [Edge](./logic.md#edge) | Fires when a value crosses a threshold: on the way up, on the way down, or both. |
| [Equals](./logic.md#equals) | Type-agnostic equality comparison |
| [Gate](./logic.md#gate) | Pass or block value |
| [In Range](./logic.md#in-range) | Check if number is within a range |
| [Is Empty](./logic.md#is-empty) | Check if value is null, undefined, empty string, or empty array |
| [Is Null](./logic.md#is-null) | Check if value is null or undefined |
| [Latch](./logic.md#latch) | Flip-flop style latch with set and reset inputs |
| [Match Value](./logic.md#match-value) | Check if input equals a specific value |
| [Not](./logic.md#not) | Logical NOT |
| [Or](./logic.md#or) | Logical OR |
| [Pass If](./logic.md#pass-if) | Pass value through only if condition is met |
| [Sample & Hold](./logic.md#sample--hold) | Sample value when triggered, hold until next trigger |
| [Select](./logic.md#select) | Select one of multiple inputs by index |
| [Switch](./logic.md#switch) | Select between two values |
| [Type Of](./logic.md#type-of) | Get the type of a value |

### [Audio](./audio.md)

| Node | Description |
|------|-------------|
| [3D Panner](./audio.md#3d-panner) | Places a sound in 3D space around the listener, quieter with distance. |
| [Audio Analyzer](./audio.md#audio-analyzer) | Analyze audio levels and frequencies |
| [Audio Code](./audio.md#audio-code) | Write your own audio effect or sound generator in JavaScript, running sample by sample. |
| [Audio Features](./audio.md#audio-features) | Measures how a sound sounds: bright or dark, tone or noise, and when each new hit lands. |
| [Audio Output](./audio.md#audio-output) | Output audio to speakers |
| [Audio Player / Sampler](./audio.md#audio-player--sampler) | Plays a sound file, or records from an input, with loop points, reverse, scrubbing and pitch. |
| [Audio to MIDI](./audio.md#audio-to-midi) | Hears the notes (and drum hits) in a recording and writes them as MIDI, on your machine |
| [Beat Detect](./audio.md#beat-detect) | Detect beats and estimate BPM |
| [Bellows Beatbox](./audio.md#bellows-beatbox) | A human beatboxer from a physical model of the mouth: kicks, snares, hats, clicks and hummed bass from a step pattern |
| [Bellows Delay](./audio.md#bellows-delay) | Stereo, tape (wow, flutter, saturation, hiss) and four-tap delays from bellowsjs |
| [Bellows Dynamics](./audio.md#bellows-dynamics) | Compressor, limiter, noise gate and transient shaper from bellowsjs |
| [Bellows EQ](./audio.md#bellows-eq) | Six-band parametric EQ (low shelf, four bells, high shelf) from bellowsjs |
| [Bellows Filter](./audio.md#bellows-filter) | Studio filter from bellowsjs: low/high/band-pass, notch, shelves and a Moog-style ladder, 12 or 24 dB |
| [Bellows Granular](./audio.md#bellows-granular) | Granular synthesis from any audio file: freeze, stretch, scatter and re-pitch a sound into clouds of tiny grains |
| [Bellows Instrument](./audio.md#bellows-instrument) | bellowsjs synth voice — 50 presets or a hand-built engine, played by note / gate / trigger |
| [Bellows Modulation](./audio.md#bellows-modulation) | Chorus, flanger, phaser, tremolo, auto-pan, ring modulator and frequency shifter from bellowsjs |
| [Bellows Reverb](./audio.md#bellows-reverb) | Hall (8-line FDN) and Plate (Dattorro) reverbs from bellowsjs |
| [Bellows Saturator](./audio.md#bellows-saturator) | 4x oversampled saturation and wavefolding from bellowsjs |
| [Bellows Singer](./audio.md#bellows-singer) | Sings lyrics on a melody with a physical model of a human voice, in 31 English accents (bellows-voice) |
| [Bellows SoundFont](./audio.md#bellows-soundfont) | Plays any SoundFont (.sf2) instrument: pianos, orchestras, General MIDI sets, drum kits |
| [Bellows Speak](./audio.md#bellows-speak) | Speaks text in 31 English accents with a physical model of a human voice — fully offline, no TTS service (bellows-voice) |
| [Bellows Spectral](./audio.md#bellows-spectral) | Pitch shift, spectral freeze, blur, robotize, whisper and denoise from bellowsjs |
| [Bellows Tuning](./audio.md#bellows-tuning) | Retunes every bellows instrument: any equal division of the octave (19-EDO, 24-EDO quarter tones…), just intonation, or a Scala .scl tuning |
| [Bellows Voice Keys](./audio.md#bellows-voice-keys) | Play the singing voice like an instrument: hold a vowel on each key, or step through lyrics one syllable per key |
| [Bellows Workstation](./audio.md#bellows-workstation) | A generative band from a seed: song form, Markov chords and melodies, Euclidean drums and bass, on tracks you choose |
| [Bitcrusher](./audio.md#bitcrusher) | Bit-depth reduction for lo-fi, crunchy digital distortion. |
| [Compressor](./audio.md#compressor) | Dynamic-range compressor / limiter — tames peaks and evens out levels. |
| [Delay](./audio.md#delay) | Add delay/echo effect |
| [Distortion](./audio.md#distortion) | Waveshaping distortion / overdrive. |
| [Duck](./audio.md#duck) | Sidechain ducking: the music drops while another sound (a voice, a kick) plays. |
| [Envelope (ADSR)](./audio.md#envelope-adsr) | ADSR amplitude envelope |
| [Envelope Editor](./audio.md#envelope-editor) | Visual ADSR envelope with draggable curve control points |
| [Filter](./audio.md#filter) | Filter audio frequencies |
| [Gain](./audio.md#gain) | Adjust audio volume |
| [Key Detect](./audio.md#key-detect) | Hears what key a sound or song is in. Unlike Chord Detect it listens to audio, not note numbers. |
| [Looper](./audio.md#looper) | Records a loop from a sound, then plays it and layers more on top. |
| [Loudness (LUFS)](./audio.md#loudness-lufs) | Measures loudness the way broadcast and streaming do (LUFS), not just signal level. |
| [Mixer](./audio.md#mixer) | Mixes up to four sounds, each with its own level, pan, mute and solo. |
| [Mouth Calibrate](./audio.md#mouth-calibrate) | Records your mouth on a few vowels so Mouth Voice reads your face, not an average one |
| [Mouth Voice](./audio.md#mouth-voice) | Your mouth shape becomes a voice: face tracking picks the vowel you are making and the articulatory voice sings it |
| [Noise (audio)](./audio.md#noise-audio) | White, pink or brown noise: a sound source for wind, surf, hi-hats and risers. |
| [Note Pattern](./audio.md#note-pattern) | Plays a melody or rhythm written as text, one step at a time (Tidal-style mini-notation). |
| [Oscillator](./audio.md#oscillator) | Generate audio waveform |
| [Parametric EQ](./audio.md#parametric-eq) | 3-band parametric equalizer with visual frequency response and draggable bands |
| [Pitch Detect](./audio.md#pitch-detect) | Detect pitch from audio input |
| [Poly Voice](./audio.md#poly-voice) | Plays a chord — a MIDI-note array — as simultaneous bellowsjs voices |
| [Reverb](./audio.md#reverb) | Add reverb effect |
| [SFZ Instrument](./audio.md#sfz-instrument) | Plays an SFZ sample instrument from a folder or a URL. |
| [Split Stems](./audio.md#split-stems) | Splits a song into drums, bass, other and vocals (htdemucs, on your machine) and plays them together |
| [SVF Filter](./audio.md#svf-filter) | State Variable Filter with multiple outputs |
| [Synth](./audio.md#synth) | Easy synthesizer: pick an instrument and play it with notes (bellows engine) |
| [Wavetable](./audio.md#wavetable) | Wavetable oscillator with drawable/editable waveform |

### [Visual](./visual.md)

| Node | Description |
|------|-------------|
| [Analyze Image](./visual.md#analyze-image) | Measures an image: its average colour, brightness and brightest point. |
| [Blend](./visual.md#blend) | Blend two textures together |
| [Blob Tracker](./visual.md#blob-tracker) | Boxes, labels and connecting lines on everything that moves (the blob-tracking look) |
| [Blur](./visual.md#blur) | Apply Gaussian blur to texture |
| [Chroma Key FX](./visual.md#chroma-key-fx) | Green-screen keying — makes a key color transparent for compositing. |
| [Color](./visual.md#color) | Create RGBA color value |
| [Color Correction](./visual.md#color-correction) | Adjust brightness, contrast, saturation, hue, and gamma |
| [Color Map FX](./visual.md#color-map-fx) | Recolours by brightness through a palette or gradient: heat maps, false colour, duotones. |
| [Color Ramp](./visual.md#color-ramp) | Map a 0–1 value to a colour via a gradient palette (colormap) |
| [Crop FX](./visual.md#crop-fx) | Keeps a rectangle of the image, cut in from each edge. |
| [CRT FX](./visual.md#crt-fx) | Makes the image look like an old tube TV: curved glass, scanlines, an RGB mask. |
| [Displacement](./visual.md#displacement) | Displace texture using displacement map |
| [Dither FX](./visual.md#dither-fx) | Ordered (Bayer) dithering with color quantization. |
| [Edges FX](./visual.md#edges-fx) | Finds edges and draws them white on black (GPU Sobel). |
| [Emboss FX](./visual.md#emboss-fx) | Turns the image into a raised relief lit from one side. |
| [Emulator](./visual.md#emulator) | Run a retro game ROM with EmulatorJS — outputs video + audio and takes controller inlets |
| [Feedback FX](./visual.md#feedback-fx) | Trails and echoes: the last frame, zoomed, turned and faded, under the source. |
| [Film Grain FX](./visual.md#film-grain-fx) | Adds moving film grain and a little flicker. |
| [Frame Delay](./visual.md#frame-delay) | Shows the source as it was a number of frames ago. |
| [Glitch FX](./visual.md#glitch-fx) | Digital glitch / datamosh effect — block displacement and RGB tearing. |
| [Glow FX](./visual.md#glow-fx) | Makes bright areas bloom with a soft halo. |
| [Gradient Texture](./visual.md#gradient-texture) | A smooth two-colour gradient at any angle. |
| [Image Loader](./visual.md#image-loader) | Load images from URL, file, or asset library |
| [Kaleidoscope FX](./visual.md#kaleidoscope-fx) | Mirror-segment kaleidoscope symmetry. |
| [Lens FX](./visual.md#lens-fx) | Bends the image like a lens: barrel (fisheye) or pincushion. |
| [Levels FX](./visual.md#levels-fx) | Sets black and white points and gamma, like Levels in a photo editor. |
| [Luma Key FX](./visual.md#luma-key-fx) | Makes dark (or bright) areas transparent so layers show through. |
| [LUT FX](./visual.md#lut-fx) | Colour grades through a 3D LUT: a .cube file from a colourist or camera maker, or a built-in look. |
| [Mirror FX](./visual.md#mirror-fx) | Reflects one half of the image onto the other half, or one quarter onto all four. |
| [Noise Texture](./visual.md#noise-texture) | Animated smooth noise, for organic movement, masks and displacement. |
| [Normal Map FX](./visual.md#normal-map-fx) | Turns brightness into a normal map for lighting 3D materials. |
| [Painterly FX](./visual.md#painterly-fx) | Turns the image into flat, brush-like patches while keeping edges sharp. |
| [Pixel At](./visual.md#pixel-at) | Reads the colour of one point of an image. |
| [Pixel Sort FX](./visual.md#pixel-sort-fx) | Sorts runs of pixels by brightness into glitchy streaks. |
| [Pixelate FX](./visual.md#pixelate-fx) | Mosaic / pixelation effect by quantizing UV coordinates. |
| [Posterize FX](./visual.md#posterize-fx) | Quantize colors into a small number of discrete bands. |
| [RGB Shift FX](./visual.md#rgb-shift-fx) | Chromatic aberration — separates the red/green/blue channels. |
| [Scanlines FX](./visual.md#scanlines-fx) | CRT-style horizontal scanlines with optional roll. |
| [Shader](./visual.md#shader) | Custom GLSL shader with dynamic uniform inputs. Uniforms in your code automatically become input ports. |
| [Shape Texture](./visual.md#shape-texture) | A circle, rectangle, polygon or ring on a background, with soft edges. |
| [Snapshot](./visual.md#snapshot) | Latch and hold a still frame from any texture feed on trigger |
| [Test Pattern](./visual.md#test-pattern) | A grid, colour bars or circles with a centre cross, for lining up projectors and checking a chain. |
| [Text Overlay](./visual.md#text-overlay) | Draw text and live numbers over a texture: scores, captions, titles |
| [Texture Display](./visual.md#texture-display) | Display texture on canvas |
| [Threshold FX](./visual.md#threshold-fx) | Splits the image into bright and dark on the GPU, with an adjustable soft edge. |
| [Tile FX](./visual.md#tile-fx) | Repeats the image in a grid, optionally mirroring every other tile. |
| [Tilt-Shift FX](./visual.md#tilt-shift-fx) | Keeps a horizontal band sharp and blurs above and below, so scenes look like miniatures. |
| [Tracking Overlay](./visual.md#tracking-overlay) | Draws hand, body or face tracking over the video as a styled overlay (tech HUD, neon, dots) |
| [Transform 2D](./visual.md#transform-2d) | Apply 2D transforms (scale, rotate, translate) |
| [Video Player](./visual.md#video-player) | Play video from URL or file |
| [Webcam Snapshot](./visual.md#webcam-snapshot) | Capture snapshots from webcam on trigger |
| [Zoom Blur FX](./visual.md#zoom-blur-fx) | Streaks the image outward from a point, like zooming during a long exposure. |

### [OpenCV](./opencv.md)

| Node | Description |
|------|-------------|
| [CV Background Subtraction](./opencv.md#cv-background-subtraction) | Isolate moving foreground from a static background (OpenCV.js MOG2) |
| [CV Blur](./opencv.md#cv-blur) | Gaussian or median blur with OpenCV.js |
| [CV Canny Edges](./opencv.md#cv-canny-edges) | Detect edges with the OpenCV.js Canny detector |
| [CV Contours](./opencv.md#cv-contours) | Find and draw contours, with bounding-box data output |
| [CV Corners](./opencv.md#cv-corners) | Detect and mark Shi-Tomasi corner features with OpenCV.js |
| [CV Grayscale](./opencv.md#cv-grayscale) | Convert a feed to grayscale with OpenCV.js |
| [CV Morphology](./opencv.md#cv-morphology) | Erode, dilate, open, or close with OpenCV.js |
| [CV Optical Flow](./opencv.md#cv-optical-flow) | Dense Farneback optical flow visualized as a motion field |
| [CV Threshold](./opencv.md#cv-threshold) | Binarize a feed with fixed, Otsu, or adaptive thresholding |

### [Data](./data.md)

| Node | Description |
|------|-------------|
| [Array Contains](./data.md#array-contains) | Check if array contains a value |
| [Array First/Last](./data.md#array-firstlast) | Get first and last elements |
| [Array Get](./data.md#array-get) | Get element at index |
| [Array Join](./data.md#array-join) | Join array elements into string |
| [Array Length](./data.md#array-length) | Get length of array |
| [Array Push](./data.md#array-push) | Add element(s) to array |
| [Array Range](./data.md#array-range) | Generate an array of sequential numbers |
| [Array Reverse](./data.md#array-reverse) | Reverse array order |
| [Array Slice](./data.md#array-slice) | Get subset of array |
| [Array Sort](./data.md#array-sort) | Sort array values |
| [Array Unique](./data.md#array-unique) | Remove duplicate values |
| [Batch](./data.md#batch) | Groups a stream of items into lists of N, or whatever arrived every so many milliseconds. |
| [CSV](./data.md#csv) | Reads spreadsheet text (CSV) into rows, or writes rows out as CSV. |
| [Debounce](./data.md#debounce) | Only output value after it stops changing for a period |
| [Filter Nulls](./data.md#filter-nulls) | Remove null/undefined/empty values from array |
| [Format Number](./data.md#format-number) | Format number with locale and options |
| [HTML Select](./data.md#html-select) | Picks text or links out of a web page with a CSS selector. |
| [Join](./data.md#join) | Collects items into a list: a set number of them, or until Finish fires. |
| [JSON Parse](./data.md#json-parse) | Parse JSON string to object |
| [JSON Stringify](./data.md#json-stringify) | Convert object to JSON string |
| [Object Create](./data.md#object-create) | Create object from key/value pairs |
| [Object Entries](./data.md#object-entries) | Get array of [key, value] pairs |
| [Object Get](./data.md#object-get) | Get property from object by path |
| [Object Has](./data.md#object-has) | Check if object has property |
| [Object Keys](./data.md#object-keys) | Get array of object keys |
| [Object Merge](./data.md#object-merge) | Merge two objects (shallow merge) |
| [Object Set](./data.md#object-set) | Set property on object (returns new object) |
| [Object Values](./data.md#object-values) | Get array of object values |
| [Parse Float](./data.md#parse-float) | Parse string to floating point number |
| [Parse Int](./data.md#parse-int) | Parse string to integer with radix support |
| [Router](./data.md#router) | Route value to one of multiple outputs based on index |
| [Scene Morph](./data.md#scene-morph) | Glides the Control Panel between two saved scenes, driven by a wire. |
| [Split](./data.md#split) | Hands out a list one item at a time: one per frame, or one per Next trigger. |
| [Store](./data.md#store) | Remembers a value under a name, even after the page is reloaded. |
| [Texture to Data](./data.md#texture-to-data) | Convert texture to image data for AI processing |
| [Throttle](./data.md#throttle) | Limit how often value is output |
| [To Array](./data.md#to-array) | Wrap value in array, or split string to array |
| [To Boolean](./data.md#to-boolean) | Convert value to boolean (truthy/falsy) |
| [To Number](./data.md#to-number) | Convert value to number |
| [To String](./data.md#to-string) | Convert any value to string |
| [XML](./data.md#xml) | Reads XML (RSS feeds, SVG, config files) into data, or writes data as XML. |
| [YAML](./data.md#yaml) | Reads YAML (the readable config format) into data, or writes data as YAML. |

### [AI (Local)](./ai.md)

| Node | Description |
|------|-------------|
| [Agent](./ai.md#agent) | A small AI agent that works on this flow toward a goal you write: it looks at the nodes, and if you let it, adds, wires and sets them, asking you before each change |
| [Audio Classifier](./ai.md#audio-classifier) | Classify audio using MediaPipe YamNet model |
| [Caption Image](./ai.md#caption-image) | Generate captions for images |
| [Classify Image](./ai.md#classify-image) | Classify images using Vision Transformer |
| [Depth Estimation](./ai.md#depth-estimation) | Estimate a per-pixel depth map from any image/video feed (Depth-Anything). |
| [Detect Objects](./ai.md#detect-objects) | Detect and locate objects in images |
| [Detect Objects (Live)](./ai.md#detect-objects-live) | Continuously detect objects on a live feed with an annotated texture output |
| [Detect Objects (YOLO)](./ai.md#detect-objects-yolo) | Live object detection with a raw YOLOv8/v9/v10 ONNX model via onnxruntime-web |
| [EEG Classify](./ai.md#eeg-classify) | Learns two of your own brain states from a few labelled minutes of EEG (focus and rest, imagined left and right hand), then says live which one you are in |
| [Face Mesh](./ai.md#face-mesh) | Detect face landmarks and blendshapes using MediaPipe |
| [Gesture Recognition](./ai.md#gesture-recognition) | Recognize hand gestures using MediaPipe |
| [Hand Tracking](./ai.md#hand-tracking) | Detect and track hand landmarks using MediaPipe |
| [LLM (Streaming)](./ai.md#llm-streaming) | Stream text from an LLM: on your GPU (WebLLM), Chrome's built-in model, or your own endpoint |
| [LLM → JSON](./ai.md#llm--json) | Asks a local WebGPU LLM for one JSON object of the shape you give: a schema or an example |
| [Object Detection (MediaPipe)](./ai.md#object-detection-mediapipe) | Detect objects in video using MediaPipe EfficientDet |
| [Pose Estimation](./ai.md#pose-estimation) | Detect body pose landmarks using MediaPipe |
| [Retrieve](./ai.md#retrieve) | Rank pre-embedded documents by similarity to a query embedding (RAG) |
| [Segment Anything](./ai.md#segment-anything) | Cut out whatever is under a point: outputs its mask and the cut-out (SlimSAM, on-device). |
| [Segment Everything](./ai.md#segment-everything) | Finds every object in a picture: a coloured map of the segments, their list, and any one as a mask (SlimSAM, on-device). |
| [Selfie Segmentation](./ai.md#selfie-segmentation) | Segment person from background using MediaPipe |
| [Sentiment](./ai.md#sentiment) | Analyze text sentiment (positive/negative) |
| [Speech to Text](./ai.md#speech-to-text) | Transcribe audio to text (Whisper or Moonshine) on a trigger, continuously, or as people speak, with barge-in |
| [Text Embed](./ai.md#text-embed) | Convert text to embedding vectors |
| [Text Generate](./ai.md#text-generate) | Generate text using local language models |
| [Text to Image](./ai.md#text-to-image) | A picture from a prompt, made on your GPU (Janus-Pro) |
| [Text to Speech](./ai.md#text-to-speech) | Speak text aloud: the system's voice (offline, no download) or Kokoro (natural, through the master, opt in) |
| [Text Transform](./ai.md#text-transform) | Transform text - summarize, translate, or rewrite using T5/Flan models |
| [Vector Memory](./ai.md#vector-memory) | Build a RAG corpus incrementally — store embeddings + text over time |
| [Vision-Language-Action](./ai.md#vision-language-action) | Image + instruction → an action/answer, in-browser (SmolVLM) |

### [Code](./code.md)

| Node | Description |
|------|-------------|
| [Counter](./code.md#counter) | Increment/decrement counter with min/max |
| [Expression](./code.md#expression) | Inline math expression evaluator |
| [Function](./code.md#function) | Run custom JavaScript (restricted — no DOM/network/storage globals) |
| [Template](./code.md#template) | String template with variable interpolation |
| [Toggle](./code.md#toggle) | Flip-flop toggle with set/reset |
| [Value Delay](./code.md#value-delay) | Delay value by N frames |

### [3D](./3d.md)

| Node | Description |
|------|-------------|
| [3D Model](./3d.md#3d-model) | Loads a 3D model from a URL: glTF/GLB, OBJ, FBX or USD/USDZ, with its animations |
| [Ambient Light](./3d.md#ambient-light) | Uniform lighting from all directions |
| [Box 3D](./3d.md#box-3d) | Create a box/cube mesh |
| [Camera 3D](./3d.md#camera-3d) | Perspective or orthographic camera |
| [Clip Player](./3d.md#clip-player) | Plays a 3D model's animations (a walk, a wave, an idle), with speed, looping and crossfades. |
| [Collide 3D](./3d.md#collide-3d) | Detects when a point (a player) touches any of a list of positions: hit trigger, contact, nearest distance |
| [Cylinder 3D](./3d.md#cylinder-3d) | Create a cylinder mesh |
| [Depth to 3D](./3d.md#depth-to-3d) | A depth map as a 3D point cloud, or as a relief you can 3D print (STL) |
| [Directional Light](./3d.md#directional-light) | Light from a specific direction (like sun) |
| [Environment](./3d.md#environment) | Light a 3D scene from a studio, a sky or an HDRI, and show it behind |
| [Gaussian Splat](./3d.md#gaussian-splat) | A Gaussian splat scan (.ply, .spz, .splat, .sog) in a 3D scene |
| [GPU Particles](./3d.md#gpu-particles) | Up to a million particles moved on the GPU each frame (WGSL), as Positions for Points 3D |
| [Group 3D](./3d.md#group-3d) | Combine multiple objects into a group |
| [Heightfield 3D](./3d.md#heightfield-3d) | A surface lifted by a texture's brightness: terrain from an image, a camera, a shader or noise. |
| [Instances 3D](./3d.md#instances-3d) | Draw one shape hundreds of times: grid, ring, spiral or your own positions, with heights and colours from data |
| [Lathe 3D](./3d.md#lathe-3d) | Spins a profile of points around an axis into a solid: vases, bottles, bowls, columns. |
| [Line 3D](./3d.md#line-3d) | A line through points in 3D: thin, or a tube with a thickness; straight or smooth, open or closed. |
| [Material 3D](./3d.md#material-3d) | Create a PBR material |
| [Particles 3D](./3d.md#particles-3d) | A particle emitter: sparks, embers, smoke, snow, fountains, bursts on a beat. |
| [Physics Body](./3d.md#physics-body) | Gives a 3D object a body in a Physics World: it falls, bounces and collides, or stays put as a wall |
| [Physics World](./3d.md#physics-world) | Gravity, a floor and time for Physics Body nodes: things fall, bounce, stack and collide |
| [Pick 3D](./3d.md#pick-3d) | Finds the 3D object under a point of the camera's view: hover and click on 3D scenes. |
| [Plane 3D](./3d.md#plane-3d) | Create a plane mesh |
| [Point Light](./3d.md#point-light) | Light that radiates in all directions from a point |
| [Point Stream 3D](./3d.md#point-stream-3d) | Endless stream of points flowing past the camera (asteroids, stars, rain): positions for Instances 3D |
| [Points 3D](./3d.md#points-3d) | Many points in one draw: from GPU Particles' Positions or a list of points |
| [Render 3D](./3d.md#render-3d) | Render 3D scene to texture |
| [Scene 3D](./3d.md#scene-3d) | Container for 3D objects |
| [Sphere 3D](./3d.md#sphere-3d) | Create a sphere mesh |
| [Spot Light](./3d.md#spot-light) | Cone-shaped light like a spotlight |
| [Text 3D](./3d.md#text-3d) | Words as solid 3D letters, in the built-in font or any TTF, OTF or WOFF. |
| [Torus 3D](./3d.md#torus-3d) | Create a torus (donut) mesh |
| [Transform 3D](./3d.md#transform-3d) | Apply position, rotation, and scale |

### [Connectivity](./connectivity.md)

| Node | Description |
|------|-------------|
| [Bluetooth LE](./connectivity.md#bluetooth-le) | Bluetooth Low Energy communication (Web Bluetooth API) |
| [HTTP Request](./connectivity.md#http-request) | Make HTTP/REST API requests with optional template support |
| [MIDI File Player](./connectivity.md#midi-file-player) | Plays a MIDI file (.mid): its notes and controllers drive LATCH, and can play a synth over MIDI. |
| [MIDI File Recorder](./connectivity.md#midi-file-recorder) | Records what you play on a MIDI controller, or notes from the flow, to a MIDI file (.mid). |
| [MIDI Output](./connectivity.md#midi-output) | Plays notes and sends knobs, pitch bend and program changes to MIDI synths and software. |
| [MQTT](./connectivity.md#mqtt) | MQTT pub/sub messaging using ConnectionManager |
| [OSC](./connectivity.md#osc) | Open Sound Control over WebSocket |
| [Serial Port](./connectivity.md#serial-port) | Serial port communication (Web Serial API) |
| [WebSocket](./connectivity.md#websocket) | Real-time WebSocket connection using ConnectionManager |

### [Devices](./devices.md)

| Node | Description |
|------|-------------|
| [BLE Characteristic](./devices.md#ble-characteristic) | Read, write, and subscribe to BLE characteristic values — pick a device, then a service & characteristic |
| [BLE Device](./devices.md#ble-device) | Connect to a Bluetooth LE device and enumerate its services |
| [BLE Scanner](./devices.md#ble-scanner) | Scan for Bluetooth LE devices and select one to connect |
| [Muse EEG](./devices.md#muse-eeg) | Muse 2 EEG headband: raw channels, δ/θ/α/β/γ band powers, blink & jaw-clench, focus/calm, contact & battery |
| [Neosensory Buzz](./devices.md#neosensory-buzz) | Drive a Neosensory Buzz haptic wristband — 4 vibration motors, battery, buttons, LED |
| [Thermal Printer](./devices.md#thermal-printer) | Print images, textures, or text to a Bluetooth thermal printer (cat printers, Phomemo, YHK, ORGBRO and ESC/POS), with a live dithered preview |

### [CLASP](./clasp.md)

| Node | Description |
|------|-------------|
| [CLASP Bundle](./clasp.md#clasp-bundle) | Send atomic bundles of operations |
| [CLASP Connection](./clasp.md#clasp-connection) | Manage a named CLASP connection (can be shared across nodes) |
| [CLASP Emit](./clasp.md#clasp-emit) | Emit a CLASP event (one-time trigger) |
| [CLASP Gesture](./clasp.md#clasp-gesture) | Receive gesture signals (touch/pen/motion) from CLASP |
| [CLASP Get](./clasp.md#clasp-get) | Get current value of a CLASP parameter |
| [CLASP Set](./clasp.md#clasp-set) | Set a CLASP parameter value (persistent state) |
| [CLASP Stream](./clasp.md#clasp-stream) | Stream high-rate data (continuous updates) |
| [CLASP Subscribe](./clasp.md#clasp-subscribe) | Subscribe to CLASP address patterns and receive values |
| [CLASP Video Receive](./clasp.md#clasp-video-receive) | Receive video stream from a CLASP relay room or direct address |
| [CLASP Video Send](./clasp.md#clasp-video-send) | Send video stream to a CLASP relay room |

### [Subflows](./subflows.md)

| Node | Description |
|------|-------------|
| [Copy Index](./subflows.md#copy-index) | Inside a subflow a Replicator runs: which copy this is (0, 1, 2 …) and how far along (0 to 1). |
| [Replicator](./subflows.md#replicator) | Runs a subflow many times at once: a row of lights, a field of shapes, a choir of voices. |
| [Subflow](./subflows.md#subflow) | Runs one of your subflows as a single node: its Subflow Inputs and Outputs become this node's ports. |
| [Subflow Input](./subflows.md#subflow-input) | Input port for a subflow |
| [Subflow Output](./subflows.md#subflow-output) | Output port for a subflow |

### [String](./string.md)

| Node | Description |
|------|-------------|
| [Regex Match](./string.md#regex-match) | Match string against regex pattern |
| [Starts/Ends With](./string.md#startsends-with) | Check if string starts or ends with substring |
| [String Case](./string.md#string-case) | Convert string case |
| [String Concat](./string.md#string-concat) | Concatenate multiple strings |
| [String Contains](./string.md#string-contains) | Check if string contains a substring |
| [String Length](./string.md#string-length) | Get length of a string |
| [String Pad](./string.md#string-pad) | Pad string to target length |
| [String Replace](./string.md#string-replace) | Replace text in a string |
| [String Slice](./string.md#string-slice) | Extract a portion of a string |
| [String Split](./string.md#string-split) | Split string into parts |
| [String Template](./string.md#string-template) | String interpolation with placeholders |
| [String Trim](./string.md#string-trim) | Remove whitespace from string |

### [Messaging](./messaging.md)

| Node | Description |
|------|-------------|
| [Receive](./messaging.md#receive) | Receive values from a named channel |
| [Send](./messaging.md#send) | Send values to a named channel |

### [Characters](./characters.md)

| Node | Description |
|------|-------------|
| [Alive](./characters.md#alive) | Makes an avatar look present: arms down, breathing, blinking, looking around, a mood on its face |
| [Avatar](./characters.md#avatar) | A character from a VRM, GLB or FBX file, ready to pose and animate, with its expressions |
| [Body → Avatar](./characters.md#body--avatar) | A tracked body moves an avatar: torso, head, arms and legs from Pose |
| [Character Chat](./characters.md#character-chat) | Chat with a character from a Character Card (JSON or PNG): its persona, greeting and lorebook, on the LLM engines |
| [Face → Avatar](./characters.md#face--avatar) | A tracked face drives an avatar: its expressions, blinks, mouth and head turn |
| [Lip Sync](./characters.md#lip-sync) | Moves an avatar's mouth with a voice: the exact mouth of a bellows voice, or any sound by its level |
| [Live2D](./characters.md#live2d) | A Live2D character (the 2D models VTubers use), moved by your face, voice and words |
| [Look At](./characters.md#look-at) | Turns an object, or an avatar's head, toward a point or another object |
| [Motion](./characters.md#motion) | Plays motion on an avatar: a BVH, VMD, VRMA, FBX or GLB animation, or the avatar's own clips |
| [Reach](./characters.md#reach) | An avatar's arm reaches for a point or an object |
| [Speech Actions](./characters.md#speech-actions) | A character acts as it speaks: tags in a reply ([happy] Hello! *waves*) become moods, gestures and postures that fire as the voice reaches them |

### [CONDUYT](./conduyt.md)

| Node | Description |
|------|-------------|
| [Analog In](./conduyt.md#analog-in) | Reads a knob, slider, light or other analog sensor on the board, as 0–1. |
| [CONDUYT Board](./conduyt.md#conduyt-board) | Connects to a microcontroller running CONDUYT firmware over USB, for the CONDUYT pin and module nodes. |
| [Datastream](./conduyt.md#datastream) | Reads or writes a named value the board firmware declares (temperature, setpoint, mode…). |
| [DHT Sensor](./conduyt.md#dht-sensor) | Reads temperature and humidity from a DHT11 or DHT22, through the board firmware's DHT module. |
| [Digital In](./conduyt.md#digital-in) | Reads a button, switch or sensor pin on the board. |
| [Digital Out](./conduyt.md#digital-out) | Turns a board pin on or off: an LED, a relay, a buzzer. |
| [Encoder](./conduyt.md#encoder) | Counts a rotary encoder's clicks, through the board firmware's encoder module. |
| [NeoPixel](./conduyt.md#neopixel) | Colours a NeoPixel (WS2812) strip or ring, through the board firmware's NeoPixel module. |
| [OLED Text](./conduyt.md#oled-text) | Shows text on a small SSD1306 OLED screen, through the board firmware's OLED module. |
| [PWM Out](./conduyt.md#pwm-out) | Drives a board pin with PWM: dim an LED, set a motor speed. |
| [Servo](./conduyt.md#servo) | Turns a hobby servo to an angle, through the board firmware's servo module. |
| [Stepper](./conduyt.md#stepper) | Moves a stepper motor to a position through a step/dir driver, with the board firmware's stepper module. |

### [FFmpeg](./ffmpeg.md)

| Node | Description |
|------|-------------|
| [FFmpeg Convert](./ffmpeg.md#ffmpeg-convert) | Converts video and audio: WebM to MP4, any video to GIF, or the sound out as MP3 or WAV. |
| [FFmpeg Extract Frames](./ffmpeg.md#ffmpeg-extract-frames) | Pulls still frames out of a video: a list of images, and a zip of them. |
| [FFmpeg Frames to Video](./ffmpeg.md#ffmpeg-frames-to-video) | Turns a sequence of images into an MP4: Record Video's PNG sequence, or a list of frames. |
| [FFmpeg Probe](./ffmpeg.md#ffmpeg-probe) | Tells you what a video or sound file is: length, size, frame rate and codecs. |
| [FFmpeg Trim](./ffmpeg.md#ffmpeg-trim) | Cuts a video or sound file down to a start and end time. |

### [Projection Mapping](./projection.md)

| Node | Description |
|------|-------------|
| [Corner Pin](./projection.md#corner-pin) | Fits an image onto a surface at an angle by moving its four corners: projection mapping. |
| [Edge Blend](./projection.md#edge-blend) | Fades the edges where two projectors overlap, so the overlap is no brighter than the rest. |
| [Mesh Warp](./projection.md#mesh-warp) | Bends an image onto a curved or uneven surface by dragging the points of a grid: projection mapping. |

<!-- END GENERATED CATALOG -->

---

## Architecture Reference

For detailed information about the node system architecture, see:

- **[Node Type Definitions](./node-types.md)** - TypeScript interfaces, data types, and registration system
- **[Contributing Nodes](./contributing.md)** - Guide for creating new nodes
- **[Controllers & Emulation](./emulation.md)** - How the gamepad, controller-state and emulator nodes fit together

---

## Data Types

Nodes communicate through typed ports. See [node-types.md](./node-types.md) for complete type definitions.

| Type | Color | Description |
|------|-------|-------------|
| `trigger` | Amber | One-shot event signals |
| `number` | Teal | Numeric values |
| `string` | Purple | Text values |
| `boolean` | Red | True/false values |
| `audio` | Green | Audio signal (Web Audio API) |
| `video` | Blue | Video element |
| `texture` | Pink | WebGL texture |
| `data` | Gray | Arbitrary data objects |
| `array` | Cyan | Array of values |
| `any` | White | Any type (polymorphic) |
| `scene3d` | Blue | Three.js scene |
| `object3d` | Light Blue | Three.js object |
| `geometry3d` | Lighter Blue | Three.js geometry |
| `material3d` | Pale Blue | Three.js material |
| `camera3d` | Dark Blue | Three.js camera |
| `light3d` | Yellow | Three.js light |
| `transform3d` | Cyan | 3D transform data |
