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

> Export App, Play natively and the Syphon / Spout nodes need desktop version 1.21 or later.

Your flows are saved where you make them, in that browser or that app. Nothing is uploaded.

## Make something

[Your first picture](../tutorials/first-picture.md) takes you from an empty canvas to a glowing snowflake, and
[Make it move](../tutorials/make-it-move.md) sets it turning. They're the best way in, and you don't need to know
anything first.

After them, there are [tutorials](../tutorials/README.md) for a glitch mirror, visuals that move to music, painting in
the air, a synth, a beat, 3D, and sending any of it to another screen.

## Start from an example

**Examples** in the header has finished flows to take apart. **Open as New** gives one a tab of its own;
**Insert** puts it on the canvas you're working on. Either way it's your copy to change.

![The example flows, by kind](../images/examples.webp)

Every node also explains itself: open the **Node Explorer** (the boxes icon) for what each one does,
tips, and what it works well with. The same text is in the [node reference](../nodes/README.md).

## Next

- [Your first picture](../tutorials/first-picture.md): start here.
- [Words you'll meet](words.md): LFO, texture, gate and the rest, in plain English.
- [How a flow works](how-a-flow-works.md): what the dots, wires and colours mean.
- [When something doesn't work](troubleshooting.md): the usual reasons.
