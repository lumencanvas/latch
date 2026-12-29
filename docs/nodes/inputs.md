# Inputs Category

> User-interactive input controls for creating values in LATCH flows.

**Category Color:** Green (`#22C55E`)
**Icon:** `download`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Audio Input

Capture audio from microphone

### Info

Listens to a microphone or another of the system's audio inputs. Audio is the sound itself, Level how loud it is in dB, and Beat fires on each beat of the bass. Source picks which input to hear; two of these nodes with different Sources hear two at once. The input is let go of when the flow stops.

**Tips:**
- Wire Beat to a Counter or Toggle for patches that follow the rhythm. For the tempo, or to set how easily a beat is found, use Beat Detect on Audio.
- Level is in dB: 0 is as loud as it gets, and quiet is far below it. Map Range turns it into a range another node wants.
- The names of the inputs show in Source once the browser has let LATCH listen.

**Works well with:** [Audio Analyzer](./audio.md#audio-analyzer), [Beat Detect](./audio.md#beat-detect), [Gain](./audio.md#gain), [Filter](./audio.md#filter)

| Property | Value |
|----------|-------|
| **ID** | `audio-input` |
| **Icon** | `mic` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [audio](./audio.md) |
| **Requires** | `camera` |
| **Tags** | audio input, microphone, mic, line in, capture, source |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `level` | `number` | Level |
| `beat` | `trigger` | Beat |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `source` | `select` | `default` |  | Source |

<!-- notes: audio-input -->
### Implementation
Uses Web Audio API's `getUserMedia()` to capture microphone input. Creates a `MediaStreamSourceNode` connected to:
- Direct output (for audio signal)
- `AnalyserNode` (for level detection)
- Beat detection algorithm (for beat trigger)

The device selector is dynamically populated with available audio input devices via `navigator.mediaDevices.enumerateDevices()`.
<!-- /notes -->

---

## Clock

The current time and date, sunrise and sunset, and a tick every second, minute and hour.

### Info

Reads the computer's clock every frame: hour, minute, second, date, and Day phase (0 at midnight to 1). Turn on Sunrise & sunset and enter a latitude and longitude to get the local sunrise and sunset. The ticks fire once each time the second, minute or hour changes.

**Tips:**
- Day phase into a Color Ramp tints an installation through the day.
- Compare the hour with Sunset to switch a piece into night mode.
- Minute tick into a Counter counts minutes; to fire at a set time, use Schedule.
- Wire a Location node into Latitude and Longitude for sun times wherever the device is.

**Works well with:** [Color Ramp](./visual.md#color-ramp), [Compare](./logic.md#compare), [Counter](./code.md#counter), [Location](#location)

| Property | Value |
|----------|-------|
| **ID** | `clock` |
| **Icon** | `clock` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | clock, time, date, hour, sunrise, sunset, clock chop, date max, schedule, day |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `latitude` | `number` | Latitude: Overrides the Latitude control |
| `longitude` | `number` | Longitude: Overrides the Longitude control |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `hour` | `number` | Hour: 0–23 |
| `minute` | `number` | Minute: 0–59 |
| `second` | `number` | Second: 0–59 |
| `weekday` | `number` | Weekday: 0 = Sunday … 6 = Saturday |
| `day` | `number` | Day: Day of the month, 1–31 |
| `month` | `number` | Month: 1–12 |
| `year` | `number` | Year |
| `dayPhase` | `number` | Day Phase: How far through the day: 0 at midnight, 0.5 at noon, 1 at midnight |
| `sunrise` | `number` | Sunrise: Local time in hours (6.5 = 06:30); −1 when sun times are off or the sun doesn't rise |
| `sunset` | `number` | Sunset: Local time in hours (18.25 = 18:15); −1 when off or the sun doesn't set |
| `secondTick` | `trigger` | Second Tick: Fires when the second changes |
| `minuteTick` | `trigger` | Minute Tick: Fires when the minute changes |
| `hourTick` | `trigger` | Hour Tick: Fires when the hour changes |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `sun` | `toggle` | `false` |  | Sunrise & Sunset: Work out sunrise and sunset for the place below |
| `latitude` | `number` | `0` | -90 – 90, step 0.0001 | Latitude (°): North positive Shown when `sun` is `true`. |
| `longitude` | `number` | `0` | -180 – 180, step 0.0001 | Longitude (°): East positive Shown when `sun` is `true`. |

---

## Constant

Output a constant value

### Info

Outputs a single fixed numeric value that does not change over time. It is the simplest way to feed a known number into other nodes. The value control can be exposed for quick adjustment without opening the node.

**Tips:**
- Use constants for thresholds or multipliers that you want to label clearly in the flow.
- Prefer a slider or knob instead when you need to tweak a value interactively during playback.

**Works well with:** [Multiply](./math.md#multiply), [Add](./math.md#add), [Expression](./code.md#expression), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `constant` |
| **Icon** | `hash` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | constant, value, number, fixed, literal, source |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `value` | `number` | `0` |  | Value |

<!-- notes: constant -->
### Implementation
Simply outputs the control value on every frame.
<!-- /notes -->

---

## Gamepad

Read a physical game controller via the Web Gamepad API as a unified ControllerState

### Info

Reads a connected game controller through the browser Gamepad API every frame and outputs a unified ControllerState — named buttons (0..1) and sticks (-1..1). After plugging in a pad, press any button once so the browser exposes it. Wire State into the Visual Gamepad, the Emulator node, or any logic.

**Tips:**
- Choose "First connected" or pin a specific player slot.
- Raise Deadzone if the sticks drift while at rest.
- Wire State into a Monitor node to see the live values.

**Works well with:** [Visual Gamepad](#visual-gamepad), [Emulator](./visual.md#emulator), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `gamepad` |
| **Icon** | `gamepad-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | gamepad, controller, input, joystick |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `state` | `data` | State |
| `connected` | `boolean` | Connected |
| `anyButton` | `trigger` | Any Button |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pad` | `select` | `auto` | `auto`, `0`, `1`, `2`, `3` | Controller |
| `deadzone` | `number` | `0.08` | 0 – 0.5, step 0.01 | Deadzone |

---

## Key Input

Arrow keys / WASD as X and Y axes, plus Space, Shift and a custom key: game controls from the keyboard

### Info

Use the keyboard as a game controller. X is −1 with ← (or A) and +1 with → (or D); Y is +1 with ↑ (or W) and −1 with ↓ (or S). Space, Shift and one Custom Key come out as held booleans and press triggers, and Last Key names the most recent key. Number Key gives the digit of a number key on the frame it goes down. Keys typed into a text field are ignored, and everything releases when the window loses focus.

**Tips:**
- Feed X through a Spring or Slew Limiter, then into a Transform 3D position, to steer an object.
- Space Pressed makes a good jump / fire / restart trigger.
- Raise Axis Smoothing for a softer, analog feel without extra nodes.
- Number Key into a Counter’s Set Value picks a scene with 1, 2, 3…; Space Pressed into its Increment steps through them.

**Works well with:** [Transform 3D](./3d.md#transform-3d), [Spring](./math.md#spring), [Slew Limiter](./math.md#slew-limiter), [Counter](./code.md#counter), [Collide 3D](./3d.md#collide-3d)

| Property | Value |
|----------|-------|
| **ID** | `key-input` |
| **Icon** | `keyboard` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | keyboard, keys, arrows, wasd, game, controls, input, space, number keys, scenes |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `x` | `number` | X (← −1 … +1 →) |
| `y` | `number` | Y (↓ −1 … +1 ↑) |
| `space` | `boolean` | Space |
| `spacePressed` | `trigger` | Space Pressed |
| `shift` | `boolean` | Shift |
| `custom` | `boolean` | Custom Key |
| `customPressed` | `trigger` | Custom Key Pressed |
| `lastKey` | `string` | Last Key |
| `anyPressed` | `trigger` | Any Key Pressed |
| `number` | `number` | Number Key: The digit (0–9) on the frame its key goes down, and nothing in between: into Counter’s Set Value, it jumps with the number keys |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `keys` | `select` | `both` | `both`, `arrows`, `wasd` | Axis Keys |
| `customKey` | `text` | `e` |  | Custom Key |
| `smoothing` | `slider` | `0` | 0 – 0.95, step 0.05 | Axis Smoothing: 0 = instant; higher eases the axes in and out like an analog stick. |

---

## Keyboard

Virtual piano keyboard for MIDI note input

### Info

Provides an on-screen piano keyboard that outputs MIDI note numbers, velocity, note-on triggers, and a gate signal. You can configure the key range, starting octave, and whether black keys are visible. It works standalone or alongside a physical MIDI controller.

**Tips:**
- Use the gate output to control an envelope node for shaping audio amplitude.
- Set velocity sensitivity to false for uniform note-on values when precision is not needed.
- Connect the note output to an oscillator frequency input through a MIDI-to-frequency expression.

**Works well with:** [Oscillator](./audio.md#oscillator), [Envelope (ADSR)](./audio.md#envelope-adsr), [MIDI Input](#midi-input), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `keyboard` |
| **Icon** | `piano` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | keyboard, piano, midi, notes, keys, music |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `velocity` | `number` | Velocity |
| `noteOn` | `trigger` | Note On |
| `gate` | `boolean` | Gate |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `numKeys` | `select` | `25` | `25`, `49`, `61`, `88` | Keys |
| `startOctave` | `number` | `3` | 0 – 8 | Start Octave |
| `octaveShift` | `number` | `0` | -4 – 4 | Key Shift |
| `includeBlackKeys` | `toggle` | `true` |  | Black Keys |
| `velocitySensitive` | `toggle` | `true` |  | Velocity |

<!-- notes: keyboard -->
### Implementation
Custom UI with interactive piano keyboard. Click or use computer keyboard to play notes. Outputs MIDI-compatible values suitable for connecting to Synth or MIDI Output nodes.
<!-- /notes -->

---

## Knob

Rotary knob control (0-1)

### Info

A rotary knob that outputs a numeric value within a configurable range. The default range is 0 to 1 but can be adjusted with the min and max controls. The knob value can be exposed for direct manipulation on the node surface.

**Tips:**
- Set custom min/max to output frequency or gain values directly without a downstream map-range.
- Use the exposable option to adjust the knob without opening the node inspector.
- Knobs work well for parameters you rotate slowly, while sliders suit fast sweeps.

**Works well with:** [Gain](./audio.md#gain), [Filter](./audio.md#filter), [Oscillator](./audio.md#oscillator), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `knob` |
| **Icon** | `disc` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `value` | `slider` | `0.5` | 0 – 1, step 0.01 | Value |
| `min` | `number` | `0` |  | Min |
| `max` | `number` | `1` |  | Max |

<!-- notes: knob -->
### Implementation
Uses a custom Vue component with rotary knob UI. Value is internally 0-1 but mapped to min/max range for output.
<!-- /notes -->

---

## Location

Where this device is: latitude, longitude and how accurate that is.

### Info

Reports where this device is while the flow plays. The browser asks permission the first time. Laptops place themselves from Wi-Fi to within tens or hundreds of metres; phones with Precise on use GPS. The position stays on this device. Not available in the desktop app.

**Tips:**
- Wire Latitude and Longitude into Clock's matching inputs (with Sunrise & sunset on) for sun times where you are.
- Check Accuracy before trusting a small move: a new fix can jump by its accuracy.

**Works well with:** [Clock](#clock), [Compare](./logic.md#compare), [Map Range](./math.md#map-range), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `location` |
| **Icon** | `map-pin` |
| **Version** | 1.0.0 |
| **Platforms** | web |
| **Requires** | `geolocation` |
| **Tags** | location, gps, geolocation, latitude, longitude, map, where, position, place |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `latitude` | `number` | Latitude: Degrees, north positive |
| `longitude` | `number` | Longitude: Degrees, east positive |
| `accuracy` | `number` | Accuracy: Metres; the true spot is probably within this distance |
| `altitude` | `number` | Altitude: Metres above sea level, where the device knows it (−1 if not) |
| `speed` | `number` | Speed: Metres per second while moving, where the device knows it (−1 if not) |
| `updated` | `trigger` | Updated: Fires on each new position |
| `status` | `string` | Status: waiting, located, or why not |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `precise` | `toggle` | `false` |  | Precise: Use GPS where there is one: more accurate, uses more battery |

---

## MIDI Input

Notes, knobs and more from MIDI keyboards and controllers.

### Info

Receives MIDI from keyboards, pad controllers, knob boxes and other software. Notes give Note, Velocity, Note On and a Note hit trigger; knobs and faders give CC Number and CC Value. Messages adds pitch bend, program change, aftertouch or everything. Pick a Device to listen to one controller, or listen to them all.

**Tips:**
- Note hit into an Envelope or a Sampler plays a sound per key; Velocity scales how loud.
- CC Value into a Map Range drives any control; turn one knob and watch CC Number to see which it is.
- Channel is zero-based (0 = "Channel 1" on most hardware); -1 listens to all.
- Web MIDI is unavailable in Safari: use Chrome, Edge, Firefox or the desktop app.

**Works well with:** [MIDI Output](./connectivity.md#midi-output), [Map Range](./math.md#map-range), [Envelope (ADSR)](./audio.md#envelope-adsr), [Audio Player / Sampler](./audio.md#audio-player--sampler), [Bellows Instrument](./audio.md#bellows-instrument)

| Property | Value |
|----------|-------|
| **ID** | `midi-input` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [connectivity](./connectivity.md) |
| **Requires** | `midi` |
| **Tags** | midi, input, controller, keyboard, cc, notes, pitch bend, aftertouch, program change, midiin, notein, ctlin, midi in chop, music, hardware |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note: The last note played (60 = middle C) |
| `velocity` | `number` | Velocity: 0–1; 0 once the note is released |
| `noteOn` | `boolean` | Note On: On while any note is held |
| `hit` | `trigger` | Note Hit: Fires for every note played |
| `cc` | `number` | CC Number: The last knob or fader moved |
| `ccValue` | `number` | CC Value: 0–1 |
| `bend` | `number` | Pitch Bend: −1…1, 0 at rest Shown when `messages` is `bend` or `all`. |
| `program` | `number` | Program: The last program change, 0–127 Shown when `messages` is `program` or `all`. |
| `pressure` | `number` | Pressure: Aftertouch, 0–1 Shown when `messages` is `pressure` or `all`. |
| `held` | `array` | Held Notes: Every note held now, lowest first Shown when `messages` is `all`. |
| `channel` | `number` | Channel: Of the last message, 0–15 Shown when `messages` is `all`. |
| `message` | `data` | Message: The last message: { type, channel, … } Shown when `messages` is `all`. |
| `connected` | `boolean` | Connected: A matching device is plugged in |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `device` | `select` | `""` |  | Device: Which controller to listen to; All MIDI inputs listens to every one |
| `channel` | `number` | `-1` | -1 – 15, step 1 | Channel (0–15, -1 = all) |
| `messages` | `select` | `notes` | `notes`, `bend`, `program`, `pressure`, `all` | Messages: Which outputs show (beyond notes and CC) |

<!-- notes: midi-input -->
### Implementation
Uses Web MIDI API (`navigator.requestMIDIAccess()`). Listens to all connected MIDI input devices.
<!-- /notes -->

---

## Mouse & Touch

The mouse, pen or fingers over the output (or the whole window): position, buttons, pressure, wheel and touches.

### Info

Follows the mouse, a pen or your fingers. By default it reads the pointer over the output (Main Output's preview, the Control Panel tile, output windows), in 0–1 with the origin at the bottom left like shader positions; Whole window reads it anywhere. A pen also gives pressure and tilt, and every finger on a touch screen shows up in Touches.

**Tips:**
- X and Y into Shape Texture's position makes a shape follow your finger on the output.
- Pressure into a brush size or an audio volume makes a pen expressive.
- Click into a Counter or an Envelope for a tap-to-trigger control.

**Works well with:** [Shape Texture](./visual.md#shape-texture), [Pixel At](./visual.md#pixel-at), [Envelope Editor](./audio.md#envelope-editor), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `pointer` |
| **Icon** | `mouse-pointer-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | mouse, touch, pointer, pen, stylus, multitouch, mouse in, panel chop, mousestate, hi, cursor |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `x` | `number` | X: 0–1 from the left |
| `y` | `number` | Y: 0–1 from the bottom, like shader positions |
| `down` | `boolean` | Down: A button, pen or finger is pressed |
| `buttons` | `number` | Buttons: Pressed buttons: 1 left, 2 right, 4 middle, added together |
| `wheel` | `number` | Wheel: Scrolled so far, in notches (down positive) |
| `pressure` | `number` | Pressure: Pen or touch pressure, 0–1 (a mouse reports 0.5 while pressed) |
| `tiltX` | `number` | Tilt X: Pen tilt left/right, degrees |
| `tiltY` | `number` | Tilt Y: Pen tilt toward/away, degrees |
| `pointerType` | `string` | Type: mouse, pen or touch |
| `touches` | `array` | Touches: Every finger or pointer down, as [x, y] pairs |
| `count` | `number` | Count: How many are down |
| `click` | `trigger` | Click: Fires on each press |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `area` | `select` | `output` | `output`, `page` | Area: Where to read the pointer: over the output (Main Output, Control Panel, output windows) or anywhere in the window |

---

## Open File

Opens a file from your computer as text, JSON, bytes or a URL.

### Info

Opens a file you pick from your computer and gives you its contents: Text, JSON (when it is JSON), raw Bytes, and a URL that players and image nodes can load. Reload reads it again after you edit it elsewhere. The file stays open while the flow runs and across Stop; a saved flow doesn't keep it, so pick it again after reopening the flow.

**Tips:**
- Text into CSV or YAML reads a spreadsheet or settings file from disk.
- URL into Audio Player plays a sound file from your computer.
- A Keyboard key into Reload re-reads a file you are editing in another app.

**Works well with:** [CSV](./data.md#csv), [YAML](./data.md#yaml), [Audio Player / Sampler](./audio.md#audio-player--sampler), [Save File](./outputs.md#save-file), [Split](./data.md#split)

| Property | Value |
|----------|-------|
| **ID** | `file-open` |
| **Icon** | `file-input` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [data](./data.md) |
| **Tags** | file, open, load, import, read, upload, csv, json, text, disk |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `reload` | `trigger` | Reload: Read the file again, e.g. after editing it (Chrome, Edge, desktop app) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Text: The contents as text (files up to 16 MB) |
| `json` | `data` | JSON: The contents parsed as JSON, when they are JSON |
| `bytes` | `data` | Bytes: The raw bytes (files up to 64 MB) |
| `url` | `string` | URL: A link to the file for Audio Player, Video Player or image nodes |
| `name` | `string` | Name |
| `size` | `number` | Size (bytes) |
| `loaded` | `trigger` | Loaded: Fires when a file has been read |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `accept` | `text` | `""` |  | File Types: Extensions to offer, e.g. .csv .json .txt (empty: any file) |

---

## Phone Motion

How a phone or tablet is tilted, turned and shaken.

### Info

Reads the motion sensors of a phone or tablet: tilt, compass heading, acceleration and rotation rate, plus a Shake trigger. Open LATCH on the phone itself. On iPhone and iPad, tap Allow motion first; other phones send motion straight away. Desktops and laptops have no motion sensors.

**Tips:**
- Tilt X and Tilt Y into an XY position steer something by tilting the phone.
- Shake into a Counter or an Envelope for a shake-to-trigger.
- Smooth the tilt values before mapping them: raw sensors jitter.

**Works well with:** [Smooth](./math.md#smooth), [Map Range](./math.md#map-range), [Envelope Editor](./audio.md#envelope-editor), [Counter](./code.md#counter)

| Property | Value |
|----------|-------|
| **ID** | `device-motion` |
| **Icon** | `smartphone` |
| **Version** | 1.0.0 |
| **Platforms** | web |
| **Requires** | `deviceMotion` |
| **Tags** | motion, accelerometer, gyroscope, tilt, orientation, compass, shake, phone, accelerometer chop, mobile |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `tiltX` | `number` | Tilt X: Left/right tilt, degrees (−90 to 90) |
| `tiltY` | `number` | Tilt Y: Front/back tilt, degrees (−180 to 180) |
| `heading` | `number` | Heading: Compass heading, degrees from north |
| `accelX` | `number` | Accel X: m/s², gravity removed where the device can |
| `accelY` | `number` | Accel Y: m/s² |
| `accelZ` | `number` | Accel Z: m/s² |
| `rotationRate` | `array` | Rotation Rate: [alpha, beta, gamma], degrees per second |
| `shake` | `trigger` | Shake: Fires when shaken harder than Shake threshold |
| `status` | `string` | Status: listening, waiting for motion, tap Allow motion, or not allowed |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `shakeThreshold` | `slider` | `15` | 5 – 40, step 0.5 | Shake Threshold (m/s²): How hard a shake must be |

---

## Screen Capture

A screen, window or browser tab as live video, with its sound where the browser shares it.

### Info

Brings a screen, an app window or a browser tab into the flow as live video. Click Pick screen and choose what to share; the browser (or the desktop app) asks every time, and shows that sharing is on. Sharing ends when you click Stop sharing, use the browser's own stop button, stop the flow or delete the node.

**Tips:**
- Run another app's visuals through LATCH effects: pick its window, then wire Texture into an effect.
- To use a tab's sound, pick a tab and tick "Share tab audio", then wire Audio into an analyser.
- Sharing the screen LATCH is on makes a feedback loop: pick a different window or screen.

**Works well with:** [Crop FX](./visual.md#crop-fx), [Blend](./visual.md#blend), [Main Output](./outputs.md#main-output), [Audio Analyzer](./audio.md#audio-analyzer)

| Property | Value |
|----------|-------|
| **ID** | `screen-capture` |
| **Icon** | `monitor-up` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [visual](./visual.md) |
| **Requires** | `screenCapture` |
| **Tags** | screen, capture, share, window, tab, desktop, screen grab top, screencapture, jit.desktop, record |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `video` | `video` | Video |
| `audio` | `audio` | Audio: The shared sound, if you chose to share it (Chrome: a tab, or the whole screen on Windows) |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `sharing` | `boolean` | Sharing: A screen is being shared |

### Controls

None.

---

## Slider

Slider control (0-1)

### Info

A horizontal slider that outputs a normalized 0-to-1 value. It provides fine-grained control with a step size of 0.01 by default. The value can be exposed on the node surface for quick access.

**Tips:**
- Feed the slider into a map-range node to rescale the 0-1 output to any target range.
- Expose the slider value to adjust it without opening the node, which speeds up live tweaking.
- Connect to a smooth node to filter out abrupt jumps when dragging quickly.

**Works well with:** [Map Range](./math.md#map-range), [Smooth](./math.md#smooth), [Gain](./audio.md#gain), [Lerp](./math.md#lerp)

| Property | Value |
|----------|-------|
| **ID** | `slider` |
| **Icon** | `sliders-horizontal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | slider, fader, value, range, control, input |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `value` | `slider` | `0.5` | 0 – 1, step 0.01 | Value |

<!-- notes: slider -->
### Implementation
Outputs the slider value on every frame. Commonly used for real-time parameter control.
<!-- /notes -->

---

## Stream Deck

Elgato Stream Deck keys as triggers, with colours or an image shown on the keys.

### Info

Turns an Elgato Stream Deck into a control surface. Press Choose Stream Deck… once; after a reload, Play finds it again. Key down and Key up fire with each press, Key says which (0 is top left, counting along each row), and Held keys lists what is down now. Light the keys with Key colors, or wire an Image to spread a picture or a live visual across them. Needs Chrome, Edge or the desktop app.

**Tips:**
- Key into Switch or Cue List makes each key fire a different cue.
- A Shader into Image turns the deck into a tiny screen (about 15 updates a second).
- Close the Elgato app first: only one program can use the deck at a time.

**Works well with:** [Cue List](./timing.md#cue-list), [Switch](./logic.md#switch), [Scene Morph](./data.md#scene-morph), [Shader](./visual.md#shader), [Counter](./code.md#counter)

| Property | Value |
|----------|-------|
| **ID** | `stream-deck` |
| **Icon** | `grid-3x3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [connectivity](./connectivity.md), [outputs](./outputs.md) |
| **Requires** | `webHid` |
| **Tags** | stream deck, elgato, buttons, keys, controller, macro, hid, show control, pads |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `colors` | `any` | Key Colors: One colour for every key, or a list (one per key) |
| `source` | `texture` | Image: A picture spread across all the keys (replaces the colours) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `down` | `trigger` | Key Down: Fires when any key is pressed |
| `up` | `trigger` | Key Up |
| `key` | `number` | Key: The last key pressed (0 is top left, row by row); -1 before any |
| `pressed` | `array` | Held Keys: One true/false per key |
| `keys` | `number` | Key Count |
| `model` | `string` | Model |
| `error` | `string` | Error |

### Controls

None.

---

## Syphon / Spout In

A picture another app on this computer shares, as a live texture: Syphon on a Mac, Spout on Windows.

### Info

Brings the picture another app shares into the flow, live: from Resolume, MadMapper, TouchDesigner, VDMX and others that send Syphon (Mac) or Spout (Windows). Choose it in Source, or leave First one found. If the app closes, the node waits and picks it up again when it is back. It works in the desktop app and in flows played natively or exported; a browser can't receive pictures from other apps, and Linux has neither system.

**Tips:**
- Source remembers the app and the picture's name, so it finds it again after either app restarts.
- Send your effects back to the same app with Syphon / Spout Out.
- If the picture is upside down, turn on Flip.

**Works well with:** [Shader](./visual.md#shader), [Blend](./visual.md#blend), [Crop FX](./visual.md#crop-fx), [Main Output](./outputs.md#main-output), [Syphon / Spout Out](./outputs.md#syphon--spout-out)

| Property | Value |
|----------|-------|
| **ID** | `syphon-spout-in` |
| **Icon** | `import` |
| **Version** | 1.0.0 |
| **Platforms** | electron |
| **Also listed in** | [visual](./visual.md) |
| **Tags** | syphon, spout, receive, texture sharing, resolume, madmapper, obs, touchdesigner, vdmx, input, video, syphon spout in top, inter-app |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `connected` | `boolean` | Connected: The other app is sending pictures |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `source` | `select` | `""` |  | Source: Which picture to take; First one found takes any that another app shares |
| `flip` | `toggle` | `false` |  | Flip: Turn it upside down, if it arrives that way |

---

## Textbox

Resizable text input that outputs a string

### Info

A resizable text input area that outputs its contents as a string. The optional trigger input lets you control when the text value updates downstream. The height control adjusts the visible editing area without affecting output.

**Tips:**
- Use the trigger input to send text only on demand rather than on every keystroke.
- Pair with a template node to insert the text output into a larger formatted string.
- Set a tall height for multi-line content like JSON payloads or code snippets.

**Works well with:** [Template](./code.md#template), [JSON Parse](./data.md#json-parse), [Console](./debug.md#console), [String Concat](./string.md#string-concat)

| Property | Value |
|----------|-------|
| **ID** | `textbox` |
| **Icon** | `type` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | textbox, text, string, input, label, type |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Text |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `""` |  | Text |
| `height` | `number` | `100` |  | Height |

<!-- notes: textbox -->
### Implementation
Custom UI with a resizable textarea. Can be triggered to emit text or emits on change (based on usage).
<!-- /notes -->

---

## Trigger

Manual trigger button with various output types

### Info

A manual button that fires a trigger signal when clicked. It supports multiple output types including boolean, number, string, JSON, and timestamp. This makes it useful for both simple fire-and-forget pulses and sending specific data payloads on demand.

**Tips:**
- Use timestamp mode to tag events with the exact time they were triggered.
- Set the type to JSON and provide a payload to send structured data to downstream nodes with one click.
- Connect multiple trigger nodes to a counter for a manual step-through interface.

**Works well with:** [Counter](./code.md#counter), [Toggle](./code.md#toggle), [Sample & Hold](./logic.md#sample--hold), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `trigger` |
| **Icon** | `zap` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | trigger, button, bang, pulse, fire, gate, manual |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `outputType` | `select` | `boolean` | `boolean`, `number`, `string`, `json`, `timestamp` | Type |
| `value` | `toggle` | `false` |  | Value |
| `stringValue` | `text` | `""` |  | String Value |
| `jsonValue` | `text` | `{}` |  | JSON Value |

<!-- notes: trigger -->
### Implementation
Custom UI with a prominent button. When clicked, emits a trigger signal followed by value reset (creates a pulse). Output format depends on `outputType`:
- `boolean`: Sends true then false
- `number`: Sends 1 then 0
- `string`: Sends the configured string
- `json`: Sends parsed JSON object
- `timestamp`: Sends `Date.now()`
<!-- /notes -->

---

## Visual Gamepad

A controller you can see and play — visualizes an incoming ControllerState and outputs your touches

### Info

Shows a live controller that lights up from a ControllerState wired into its input, and is itself playable — click or touch the buttons and drag the sticks to generate a ControllerState on its output. Add it to the Control Panel to use it as a virtual controller during a performance.

**Tips:**
- Wire a Gamepad node’s State in to mirror a physical pad.
- Click/touch buttons and drag the sticks to play; the output is input + your touches.
- Add it to the Control Panel for a big, playable pad.

**Works well with:** [Gamepad](#gamepad), [Emulator](./visual.md#emulator)

| Property | Value |
|----------|-------|
| **ID** | `gamepad-visual` |
| **Icon** | `gamepad-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | gamepad, controller, virtual, input, visual |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `state` | `data` | State |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `state` | `data` | State |
| `connected` | `boolean` | Connected |

### Controls

None.

---

## Webcam

Capture video from camera

### Info

Streams live video from a camera and outputs it as a continuously updating texture. Also provides a raw video element and the current resolution. This is the primary node for getting real-time camera input into a visual flow.

**Tips:**
- Disable the node when not in use to release the camera and free system resources.
- With several cameras, pick one in Device. Two Webcam nodes with different Devices show both at once.
- The video element output can be fed into both shader and blend nodes simultaneously for parallel processing.

**Works well with:** [Shader](./visual.md#shader), [Blend](./visual.md#blend), [Color Correction](./visual.md#color-correction), [Displacement](./visual.md#displacement), [Texture Display](./visual.md#texture-display)

| Property | Value |
|----------|-------|
| **ID** | `webcam` |
| **Icon** | `camera` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [visual](./visual.md) |
| **Requires** | `camera` |
| **Tags** | webcam, camera, video, live, input, capture, source |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `video` | `video` | Video |
| `width` | `number` | Width |
| `height` | `number` | Height |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `device` | `select` | `default` |  | Device |

<!-- notes: webcam -->
### Implementation
Uses `navigator.mediaDevices.getUserMedia()` to access camera. Creates a `VideoTexture` that updates each frame.
<!-- /notes -->

---

## XR Input

Your head, controllers and hands in VR or AR: positions in the scene, triggers, thumbsticks and pinches

### Info

Reads a VR or AR headset while a Render 3D node is in VR or AR (its Enter VR and Enter AR buttons). X, Y and Z are where the chosen hand or controller is in the scene, in metres, and Rot X/Y/Z its rotation in degrees, ready for Transform 3D. With controllers: Trigger (0–1), Select (the trigger pulled), Squeeze, the thumbstick and the A/B (X/Y on the left) buttons. With hand tracking: Trigger is how close your thumb and index finger are, Select is a pinch, and Hand Landmarks are the 21 joints in Hand Tracking’s order. Head X/Y/Z and Head Rot are where you are looking from.

**Tips:**
- X/Y/Z and Rot X/Y/Z → Transform 3D on a Box 3D → Physics Body set to Follow its position: a paddle in your hand that knocks things over.
- Select → a trigger input: pinch or pull the trigger to fire it.
- Use two XR Input nodes, one Right and one Left, for both hands.
- Outside VR or AR everything reads 0 and Tracked is off.

**Works well with:** [Render 3D](./3d.md#render-3d), [Transform 3D](./3d.md#transform-3d), [Physics Body](./3d.md#physics-body), [Body → Avatar](./characters.md#body--avatar)

| Property | Value |
|----------|-------|
| **ID** | `xr-input` |
| **Icon** | `glasses` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | vr, ar, xr, webxr, headset, quest, vision pro, controller, hand tracking, pinch, thumbstick, head |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `x` | `number` | X |
| `y` | `number` | Y |
| `z` | `number` | Z |
| `rotX` | `number` | Rot X |
| `rotY` | `number` | Rot Y |
| `rotZ` | `number` | Rot Z |
| `trigger` | `number` | Trigger |
| `select` | `boolean` | Select |
| `squeeze` | `number` | Squeeze |
| `stickX` | `number` | Stick X |
| `stickY` | `number` | Stick Y |
| `buttonA` | `boolean` | A / X |
| `buttonB` | `boolean` | B / Y |
| `landmarks` | `data` | Hand Landmarks |
| `tracked` | `boolean` | Tracked |
| `headX` | `number` | Head X |
| `headY` | `number` | Head Y |
| `headZ` | `number` | Head Z |
| `headRotX` | `number` | Head Rot X |
| `headRotY` | `number` | Head Rot Y |
| `headRotZ` | `number` | Head Rot Z |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `side` | `select` | `right` | `right`, `left` | Hand |

---

## XY Pad

2D position controller with X/Y outputs

### Info

A two-dimensional pad that outputs X and Y positions in both raw and normalized forms. The raw outputs use the configured min/max ranges while the normalized outputs always produce 0-to-1 values. This is ideal for controlling two parameters simultaneously with a single gesture.

**Tips:**
- Map normalized X and Y to different shader uniforms for interactive 2D visual control.
- Set asymmetric min/max ranges to bias the raw output toward a useful operating region.
- Connect each axis to a smooth node independently to get different smoothing rates for X and Y.

**Works well with:** [Smooth](./math.md#smooth), [Shader](./visual.md#shader), [Map Range](./math.md#map-range), [Oscillator](./audio.md#oscillator)

| Property | Value |
|----------|-------|
| **ID** | `xy-pad` |
| **Icon** | `move` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | xy pad, xy, pad, 2d, joystick, position, vector, touch |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `rawX` | `number` | Raw X |
| `rawY` | `number` | Raw Y |
| `normX` | `number` | X (0–1) |
| `normY` | `number` | Y (0–1) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `normalizedX` | `number` | `0.5` |  | X |
| `normalizedY` | `number` | `0.5` |  | Y |
| `minX` | `number` | `0` |  | Min X |
| `maxX` | `number` | `1` |  | Max X |
| `minY` | `number` | `0` |  | Min Y |
| `maxY` | `number` | `1` |  | Max Y |

<!-- notes: xy-pad -->
### Implementation
Custom UI with a 2D pad that can be dragged. Outputs both raw (mapped to range) and normalized (0-1) values.
<!-- /notes -->

---
<!-- END GENERATED NODES -->

## Usage Examples

### Basic Parameter Control
```
[Slider] --value--> [Math/Multiply] --result--> [Oscillator/frequency]
```

### Trigger-Based Actions
```
[Trigger] --trigger--> [HTTP Request/trigger]
```

### 2D Visual Control
```
[XY Pad] --normX--> [Transform 2D/translateX]
         --normY--> [Transform 2D/translateY]
```

### Text Input for Prompts
```
[Textbox] --text--> [Text Generate/prompt]
[Trigger] --trigger--> [Text Generate/trigger]
```
