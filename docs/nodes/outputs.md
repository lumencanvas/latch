# Outputs Category

> Final output and display nodes in LATCH.

**Category Color:** Blue (`#3B82F6`)
**Icon:** `upload`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## DMX Fixture

A light (or a row of the same lights) by colour and dimmer, written into a DMX universe for DMX Out.

### Info

Writes one fixture, or several identical ones side by side, into a DMX universe. Type the fixture's channels as its manual lists them, for example `r g b` for an RGB par or `d r g b w` for a dimmer and RGBW one, and its address. Chain fixtures into DMX Out.

**Tips:**
- With no d in the layout, Dimmer scales the colour, so an RGB-only fixture still dims.
- For an LED bar of 8 RGB cells, use `r g b` with Fixtures 8 and wire a list of 8 colours into Colors.
- A fixture in a mode chosen by a channel (often the first): write that value as a number, e.g. `0 r g b`.
- Next address is where the next fixture in a chain can start.

**Works well with:** [DMX Out](#dmx-out), [Color](./visual.md#color), [Color Ramp](./visual.md#color-ramp), [LFO](./timing.md#lfo)

| Property | Value |
|----------|-------|
| **ID** | `dmx-fixture` |
| **Icon** | `lamp` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [data](./data.md) |
| **Tags** | dmx, fixture, par, rgb, rgbw, moving head, lighting, lights, patch |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `universe` | `array` | Universe: The universe so far, from another DMX Fixture; empty if none |
| `color` | `data` | Color: "#rrggbb" or [r, g, b] 0–1, for every fixture |
| `colors` | `array` | Colors: One colour per fixture (repeats if shorter); replaces Color |
| `dimmer` | `number` | Dimmer: 0–1 |
| `white` | `number` | White: 0–1, for a w channel |
| `pan` | `number` | Pan: 0–1 |
| `tilt` | `number` | Tilt: 0–1 |
| `strobe` | `number` | Strobe: 0–1, for an s channel |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `universe` | `array` | Universe: The universe with these fixtures in: to DMX Out or the next fixture |
| `next` | `number` | Next Address: The first channel after these fixtures |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `layout` | `text` | `r g b` |  | Channels: From the manual: d dimmer, r g b w, s strobe, p t pan/tilt (P T 16-bit), a number for a fixed value, - unused |
| `address` | `number` | `1` | 1 – 512, step 1 | Address |
| `count` | `number` | `1` | 1 – 512, step 1 | Fixtures |
| `color` | `color` | `#ffffff` |  | Color |

---

## DMX Out

Lights over a USB DMX interface (ENTTEC, DMXKing): one universe of 512 channels.

### Info

Sends one DMX universe through a USB DMX interface: an ENTTEC DMX USB Pro or a compatible one, a DMXKing ultraDMX Pro (either port), or an ENTTEC Open DMX. Press Choose interface… once; the choice lasts until the page reloads. Levels go out at the chosen rate whether or not they change, as fixtures expect, and Stop sends a blackout.

**Tips:**
- Wire DMX Fixture nodes in a chain (Universe to Universe) into Channels to light several fixtures by colour and dimmer instead of channel numbers.
- A list of numbers lands from Start address on: [255, 0, 0] at address 1 is channel 1 full, 2 and 3 off.
- Choose Levels 0–1 to wire sliders and LFOs straight in.
- Chrome and Edge have Web Serial; so does the desktop app. Safari and Firefox do not.

**Works well with:** [DMX Fixture](#dmx-fixture), [Slider](./inputs.md#slider), [LFO](./timing.md#lfo), [Color](./visual.md#color)

| Property | Value |
|----------|-------|
| **ID** | `dmx-out` |
| **Icon** | `lightbulb` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [connectivity](./connectivity.md) |
| **Requires** | `serial` |
| **Tags** | dmx, dmx512, lighting, lights, enttec, dmxking, fixture, stage, installation, serial, usb |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `channels` | `array` | Channels: Levels from Start address on, or a whole universe from DMX Fixture |
| `blackout` | `boolean` | Blackout: While on, every channel is 0 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `connected` | `boolean` | Connected |
| `universe` | `array` | Universe: The 512 levels being sent |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `interface` | `select` | `enttec-pro` | `enttec-pro`, `dmxking-a`, `dmxking-b`, `open-dmx` | Interface |
| `address` | `number` | `1` | 1 – 512, step 1 | Start Address |
| `range` | `select` | `255` | `255`, `1` | Levels |
| `rate` | `number` | `40` | 1 – 44, step 1 | Frames per Second: Up to 44; Open DMX sends at most 30 |
| `blackoutOnStop` | `toggle` | `true` |  | Blackout on Stop |

---

## Main Output

Final output viewer with large preview

### Info

Displays the final texture output as a large preview. Use this as the terminal node in any visual pipeline to see what your flow produces. Every flow that generates visuals should end with one of these.

**Tips:**
- Only one Main Output is needed per flow since additional instances will overwrite each other.
- Connect a blend node before this to layer multiple texture sources together.
- Drag or touch the preview to steer shaders: it feeds iMouse in Shadertoy's format. Move the node by its header.
- Under the preview: record, keep the screen awake, Fullscreen (the output alone, Esc to leave) and Perform (the output beside the Control Panel, fullscreen, Esc to return).

**Works well with:** [Shader](./visual.md#shader), [Blend](./visual.md#blend), [Webcam](./inputs.md#webcam), [Texture Display](./visual.md#texture-display), [Render 3D](./3d.md#render-3d)

| Property | Value |
|----------|-------|
| **ID** | `main-output` |
| **Icon** | `monitor-play` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | main output, output, screen, projector, display, render, final, master, preview |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `keepAwake` | `toggle` | `false` |  | Keep Screen Awake: Stop the display sleeping while the flow plays (installations, kiosks). Not in the desktop app. |

<!-- notes: main-output -->
### Custom UI
This node has a custom Vue component (`MainOutputNode.vue`) that provides:
- Large preview canvas
- Fullscreen toggle
- Resolution display
- Frame rate indicator

### Implementation

The MainOutput node uses a specialized rendering approach to bypass Vue reactivity issues:

1. **Direct Engine Access**: Gets texture from `ExecutionEngine.getNodeTexture()` instead of Vue reactive store
2. **Canvas 2D Display**: Uses `ThreeShaderRenderer.renderToCanvas()` to copy GPU texture to 2D canvas
3. **Animation Loop**: Runs `requestAnimationFrame` loop when runtime is active

```typescript
// Simplified flow:
const engine = getExecutionEngine()
const texture = engine.getNodeTexture(nodeId) as THREE.Texture
const threeRenderer = getThreeShaderRenderer()
threeRenderer.renderToCanvas(texture, canvas)
```

This approach is necessary because Vue's reactivity system loses `THREE.Texture` object identity when converting Map to plain object via `Object.fromEntries()`.

The custom UI component provides a larger preview than standard nodes, making it ideal as the final destination in visual processing pipelines.

### Usage
Connect any texture-producing node to the Main Output to see the final result:

```
[Shader] → [Blur] → [Color Correction] → [Main Output]
```

The Main Output node is typically the terminus of visual processing chains. Only one Main Output should generally be active in a flow, though multiple can exist for A/B comparison during development.
<!-- /notes -->

---

## Output Window

Shows a texture in its own window: on another screen, a projector or a second monitor.

### Info

Opens a window showing whatever is wired into Texture, for a projector, a second monitor or a big screen. Click Open window; choose Another screen to place it on a different display (the browser asks once to see your screens). With Fullscreen on it fills the screen: in the desktop app straight away, in a browser double-click the window or press F to hide the browser frame. The window keeps going when the editor is covered or minimised, survives Stop, and closes when you close it, delete the node, or close LATCH. Use several Output Window nodes for several screens.

**Tips:**
- Wire the same texture into Main Output and an Output Window to watch a preview while the audience sees the window.
- Touches and the mouse over the window steer shaders, like the Main Output preview does.
- On a projector, turn on Keep screen awake so the display never sleeps mid-show.

**Works well with:** [Main Output](#main-output), [Record Video](#record-video), [Feedback FX](./visual.md#feedback-fx), [Shader](./visual.md#shader)

| Property | Value |
|----------|-------|
| **ID** | `output-window` |
| **Icon** | `app-window` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [projection](./projection.md) |
| **Tags** | output, window, projector, second screen, monitor, fullscreen, display, window top, perform, installation, multi-screen |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `open` | `boolean` | Open: The window is open |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `display` | `select` | `same` | `same`, `other` | Display: Where the window opens. Another screen asks the browser for permission to see your screens the first time. |
| `fullscreen` | `toggle` | `true` |  | Fullscreen: Fill the screen. In a browser, double-click the window (or press F) to hide the browser frame too. |
| `keepAwake` | `toggle` | `true` |  | Keep Screen Awake: Stop the display sleeping while the window is open |

---

## Record Audio

Records LATCH's sound (or a wired audio input) to a compressed file or a lossless WAV.

### Info

Records sound to a file: everything LATCH plays, or whatever is wired into Audio. Compressed is small and plays anywhere; WAV is lossless for editing. Audio must be running (press Play on a flow that makes sound, or any audio node). A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can't be recorded: the browser's built-in speech (Text to Speech; Bellows Speak can) and the emulator's.

**Tips:**
- Wire a single instrument into Audio to record it on its own, without the rest of the mix.
- Use WAV when you'll edit or master the take; Compressed to share it.
- Record Video records sound too; use this when you only want the audio.

**Works well with:** [Audio Output](./audio.md#audio-output), [Bellows Instrument](./audio.md#bellows-instrument), [Record Video](#record-video), [Cue List](./timing.md#cue-list)

| Property | Value |
|----------|-------|
| **ID** | `record-audio` |
| **Icon** | `mic` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [audio](./audio.md) |
| **Tags** | record, recording, audio, sound, wav, bounce, export, capture, sfrecord, writesf, audio file out |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio: Sound to record; everything LATCH plays when not wired |
| `record` | `trigger` | Record |
| `stop` | `trigger` | Stop |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `recording` | `boolean` | Recording |
| `seconds` | `number` | Seconds |
| `file` | `string` | File: The last saved file's name |
| `done` | `trigger` | Done: Fires when a take has been saved |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `format` | `select` | `compressed` | `compressed`, `wav` | Format: Compressed: small (Opus in WebM or Ogg, AAC in Safari). WAV: lossless 16-bit, about 10 MB a minute. |
| `filename` | `text` | `latch-audio-{date}-{time}` |  | File Name: {date} and {time} are filled in; the extension is added |
| `autoDownload` | `toggle` | `true` |  | Auto-download: Save each take when it ends; off keeps it until you press Save |

---

## Record Video

Records the output (or a wired texture) and the sound to a video file or a PNG sequence.

### Info

Records what LATCH shows to a file. With nothing wired it records the output that drew last, with all of LATCH's sound; wire Texture or Audio to record something else. Video picks the best format the browser records (WebM in Chrome and Firefox, MP4 in Safari). PNG sequence saves every frame losslessly: click Record to choose a folder, or frames go into a zip. A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can't be recorded: the browser's built-in speech (Text to Speech's System voice; its Kokoro voice and Bellows Speak can) and the emulator's.

**Tips:**
- For one-click recording without wiring, use the Record button under Main Output instead.
- Wire a Cue List's Cue fired or a Counter's At Max into Record and Stop to film a scripted piece hands-free.
- PNG sequence into a folder keeps every frame for editing; turn the FPS down to keep up at high resolutions.

**Works well with:** [Main Output](#main-output), [Cue List](./timing.md#cue-list), [Audio Output](./audio.md#audio-output), [Record Audio](#record-audio)

| Property | Value |
|----------|-------|
| **ID** | `record-video` |
| **Icon** | `video` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [visual](./visual.md) |
| **Tags** | record, recording, video, capture, export, render, movie, webm, mp4, png sequence, moviefileout, jit.record, screen record |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture: What to record; the output shown last when not wired |
| `audio` | `audio` | Audio: Sound to record; all of LATCH's sound when not wired and Record sound is on |
| `record` | `trigger` | Record |
| `stop` | `trigger` | Stop |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `recording` | `boolean` | Recording |
| `seconds` | `number` | Seconds: Length of the take so far |
| `file` | `string` | File: The last saved file's name |
| `take` | `data` | Last Take: The recording itself (a Blob): into FFmpeg Convert for MP4 or GIF, or Save File |
| `done` | `trigger` | Done: Fires when a take has been saved |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `format` | `select` | `auto` | `auto`, `png` | Format: Video: the best the browser records (WebM, or MP4 in Safari). PNG sequence: one lossless image per frame, into a folder or a zip. |
| `fps` | `number` | `30` | 1 – 60, step 1 | Frames per Second |
| `quality` | `number` | `8` | 1 – 50, step 1 | Quality (Mbit/s): Video bit rate: higher is sharper and larger Shown when `format` is `auto`. |
| `sound` | `toggle` | `true` |  | Record Sound: Video: include the sound (the Audio input, or everything LATCH plays) Shown when `format` is `auto`. |
| `filename` | `text` | `latch-{date}-{time}` |  | File Name: {date} and {time} are filled in; the extension is added |
| `autoDownload` | `toggle` | `true` |  | Auto-download: Save each take when it ends; off keeps it until you press Save |

---

## Save File

Saves data to a file: in place, to a file you chose, or as a download.

### Info

Writes Data to a file each time Save fires. Press Choose file… once to pick where (it saves there straight away), and every Save after writes that same file in place, in Chrome, Edge and the desktop app; there, Save does nothing until a file is chosen. In browsers that can't write files (Firefox, Safari), each Save downloads a copy instead. Text is written as text, bytes as bytes, anything else as JSON.

**Tips:**
- CSV's CSV out into Data and a button into Save exports a table.
- A Metronome into Save keeps a file up to date while the flow runs.
- Only the file you chose is ever written: a flow can't pick a location by itself.

**Works well with:** [Open File](./inputs.md#open-file), [CSV](./data.md#csv), [JSON Stringify](./data.md#json-stringify), [Join](./data.md#join)

| Property | Value |
|----------|-------|
| **ID** | `file-save` |
| **Icon** | `file-down` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [data](./data.md) |
| **Tags** | file, save, write, export, download, disk, json, csv, log |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `data` | `any` | Data: Text, bytes, or any data (written as JSON) |
| `save` | `trigger` | Save: Write Data now |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `done` | `trigger` | Saved: Fires when a save has been written |
| `file` | `string` | File: Where it saves |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `fileName` | `text` | `latch-data.json` |  | File Name |
| `format` | `select` | `auto` | `auto`, `text`, `json` | Write as |

---

## Syphon / Spout Out

Shares a texture with other apps on this computer: Syphon on a Mac, Spout on Windows.

### Info

Sends whatever is wired into Texture to other apps on the same computer, live and at full size: Resolume, MadMapper, OBS, TouchDesigner, VDMX and others that take Syphon (Mac) or Spout (Windows). The picture appears in their source list under Name while the flow plays, and goes when it stops. It works in the desktop app and in flows played natively or exported; a browser can't share pictures with other apps, and Linux has neither system.

**Tips:**
- Use one node, with its own Name, for each picture you want to share.
- If the other app shows the picture upside down, turn on Flip.
- On a Mac nothing is copied until another app is looking, so leaving it on costs almost nothing.

**Works well with:** [Shader](./visual.md#shader), [Blend](./visual.md#blend), [Main Output](#main-output), [Syphon / Spout In](./inputs.md#syphon--spout-in)

| Property | Value |
|----------|-------|
| **ID** | `syphon-spout-out` |
| **Icon** | `share-2` |
| **Version** | 1.0.0 |
| **Platforms** | electron |
| **Also listed in** | [visual](./visual.md) |
| **Tags** | syphon, spout, share, texture sharing, resolume, madmapper, obs, touchdesigner, vdmx, output, video, syphon spout out top, inter-app |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `sharing` | `boolean` | Sharing: Other apps can find the picture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `name` | `text` | `LATCH` |  | Name: What other apps list the picture as |
| `flip` | `toggle` | `false` |  | Flip: Turn it upside down, for an app that shows it that way |

---
<!-- END GENERATED NODES -->

## Related Nodes

For other output-related functionality, see:

- **Audio Output** (`audio` category): Final audio output to speakers
- **Texture Display** (`visual` category): Inline texture preview
- **Monitor** (`debug` category): Value inspection
- **Console** (`debug` category): Text logging

---

## Output Philosophy

LATCH separates output destinations by media type:

| Media | Output Node | Category |
|-------|------------|----------|
| Visual/Texture | Main Output | outputs |
| Audio | Audio Output | audio |
| Data/Values | Monitor, Console | debug |
| External | HTTP, WebSocket, MIDI, etc. | connectivity |

This separation allows independent routing of different media streams and clear visualization of data flow in complex patches.
