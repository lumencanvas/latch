# A glitch mirror

We'll turn your webcam into one of those glitch edits: boxes that snap onto whatever moves, with colours that tear
apart when you do.

You need a webcam, and to have done [Your first picture](first-picture.md) and [Make it move](make-it-move.md).

![Someone waving, in a few dotted colours that have come apart, with small labelled boxes around the hand](../images/tutorials/glitch-mirror.webp)

[Open the finished flow](https://latch.design/?example=tutorial-glitch-mirror).

## 1. See yourself

1. Press **+** for an empty flow.
2. Put down a **Webcam**, a **Blob Tracker** and a **Main Output**, left to right.
3. Wire the Webcam's **Texture** to the Blob Tracker's **Source**. It's the pink dot, at the top.
4. Wire the Blob Tracker's **Texture** to Main Output.
5. Press **Play**. Your browser asks for the camera: allow it.

Wave. You should see small white boxes land on your hand, each with a number, and thin lines between them:

![Webcam, Blob Tracker and Main Output, with boxes over a waving hand](../images/tutorials/glitch-mirror-1.webp)

Now sit still. The boxes go. A *blob* is a patch of the picture that changed since the last one, so the Blob Tracker
only sees you when you move.

The picture stays on your computer. Nothing in this flow sends it anywhere.

> No picture? If you said no to the camera, click the icon at the left of the address bar, allow it there,
> and press Stop and Play.

## 2. Split the colours

1. Click the wire into Main Output and press Delete.
2. Drop an **RGB Shift FX** there. Wire the Blob Tracker's **Texture** to its **Source**, and its **Texture** to
   Main Output.
3. Drag its **Amount** up.

![RGB Shift FX after the Blob Tracker, with a red and a blue ghost beside the person](../images/tutorials/glitch-mirror-2.webp)

Every picture on a screen is a red, a green and a blue one laid on top of each other: *RGB*. This slides them apart, like a
broken screen. Put Amount back near 0.

## 3. Let your movement do it

The Blob Tracker also gives a number, **Activity**: how much of the picture is moving. We'll use it to pull the
colours apart.

It needs stretching to fit, as the LFO did. This time we'll use a **Remap**: a Map Range that won't go past its ends.

1. Drop the **Remap** below, between the Blob Tracker and the RGB Shift.
2. Wire the Blob Tracker's **Activity (0–1)** to the Remap's **Value**. Click the Blob Tracker if you can't tell
   which dot it is.
3. Wire the Remap's **Result** to the RGB Shift's **Amount**.
4. Click the Remap, and set **In Min** to 0, **In Max** to 0.05, **Out Min** to 0 and **Out Max** to 0.05.

![The Blob Tracker's Activity wired through a Remap into the RGB Shift's Amount](../images/tutorials/glitch-mirror-3.webp)

Sit still, then move. The colours snap together, then tear.

Why 0.05? Activity only reaches 1 if the whole picture changes at once. Waving an arm is a few hundredths, so we told the
Remap that 0.05 is already a lot.

## 4. Make it look old

1. Click the wire into Main Output and press Delete.
2. Drop a **Dither FX** there, and wire it in between.
3. Set **Levels** to 4 and **Pixel Scale** to 2.

*Dithering* is how old computers faked colours they didn't have: with dots. You should see a handful of colours, like an
old game:

![The finished flow: Webcam, Blob Tracker, RGB Shift FX, Dither FX and Main Output, with a Remap below](../images/tutorials/glitch-mirror-4.webp)

## 5. Keep it

Press the **○** at the bottom of Main Output. It's recording. Do your thing, then press it again, and the video
is saved to your computer.

## What you've made

A flow that reacts to you. The new idea is that a picture can be *measured*: something looks at it and gives a
number, and that number can drive anything.

Try these:

- **Box Style** on the Blob Tracker: *Invert inside* is the harshest.
- **Lines**: *Everything to everything* makes a web.
- Turn off **Show Video** on the Blob Tracker, for boxes on black.
- Swap the Dither for a **CRT FX** (an old television) or a **Pixel Sort FX**.

## Next

- [Paint in the air](air-painting.md) finds your hand instead of any movement.
- [Visuals that move to music](music-visuals.md) measures a song.
