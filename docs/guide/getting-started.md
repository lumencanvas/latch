# Getting started

LATCH is a canvas of nodes. Each node does one thing: read a slider, play a sound, find a hand in the
camera, draw a shape. Wires carry what one node makes into the next, many times a second, for as long
as the flow plays.

![The LATCH editor with a flow playing: a shader through a kaleidoscope above, a keyboard and synth below](../images/editor.webp)

## Open it

- **In a browser**: [latch.design](https://latch.design). Nothing to install and no account. Chrome or
  Edge can do the most: Bluetooth, serial and some other device nodes need them. Other browsers run
  the rest.
- **On your computer**: the [desktop app](https://github.com/lumencanvas/latch/releases/latest) for
  macOS, Windows and Linux. It adds [kiosk mode](../KIOSK.md) and [Export App](../EXPORT_APP.md).

> Export App, Play natively and the Syphon / Spout nodes come with the first desktop
> version after 1.20.1. The website is always the newest.

Your flows are saved where you make them, in that browser or that app. Nothing is uploaded.

## Your first flow

A slider that changes the pitch of a tone.

1. Drag these from the sidebar onto the canvas, left to right: a [Slider](../nodes/inputs.md#slider), a
   [Map Range](../nodes/math.md#map-range), an [Oscillator](../nodes/audio.md#oscillator) and an
   [Audio Output](../nodes/audio.md#audio-output). The search at the top of the sidebar finds them by
   name.
2. Wire them in that order: drag from the Slider's output to Map Range's **Value**, from its result to
   the Oscillator's **Freq**, and from the Oscillator's **Audio** to the Audio Output.
3. A Slider goes from 0 to 1, far too low to hear as a pitch. Click Map Range, and in the Properties
   panel on the right set **Out Min** to 100 and **Out Max** to 800.
4. Press **Play** (▶) in the header and move the slider.

![Slider, Map Range, Oscillator and Audio Output wired in a row, with Map Range's properties open](../images/first-flow.webp)

Press **Stop** to end it. Pause keeps everything as it is, to carry on from.

> No sound? If **Enable Audio** is showing in the bar at the bottom, press it: browsers hold sound
> back until you click something.

## Start from an example

**Examples** in the header has finished flows to take apart. **Open as New** gives one a tab of its own;
**Insert** puts it on the canvas you're working on. Either way it's your copy to change.

![The example flows, by kind](../images/examples.webp)

Every node also explains itself: open the **Node Explorer** (the boxes icon) for what each one does,
tips, and what it works well with. The same text is in the [node reference](../nodes/README.md).

## Next

- [The editor](editor.md): wiring, undo, shortcuts, and what the badges mean.
- [The Control Panel](control-panel.md): play your flow like an instrument.
- [Sharing and showing](sharing.md): links, files, apps and installations.
