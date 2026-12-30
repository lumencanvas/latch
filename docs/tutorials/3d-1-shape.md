# 3D, part 1: a ring in space

We'll put a ring in empty space and set it turning. It's the first of four parts, and by the end of the last one you'll
have a glowing city that dances to a song.

You need to have done [Your first picture](first-picture.md) and [Make it move](make-it-move.md).

![A pink ring, tilted, in the dark](../images/tutorials/3d-1.webp)

[Open the finished flow](https://latch.design/?example=tutorial-3d-1).

## 1. Build the set

3D works like a film. There's a thing, a place it's in, and a camera pointed at it. Someone has to develop the
film, too.

1. Press **+** for an empty flow.
2. Put down these, left to right: a **Torus 3D** (a ring), a **Scene 3D** (the place), a **Render 3D** (the
   developing) and a **Main Output**.
3. Drop a **Camera 3D** below the Scene.
4. Wire the ring's **Object** to the Scene's **Objects**.
5. Wire the Scene's **Scene** and the Camera's **Camera** to the same names on the Render.
6. Wire the Render's **Texture** to Main Output.
7. Press **Play**.

![Torus, Scene, Camera, Render and Main Output, showing a small grey ring](../images/tutorials/3d-1-1.webp)

You should see a small grey ring.

Notice where the wires turn from blue to pink. Everything before the Render is 3D. What comes out of it is an
ordinary picture, so any effect works on it.

## 2. Make it worth looking at

Click each node, and set these in the panel on the right:

1. Torus 3D: **Radius** 0.9, **Tube** 0.35, and a bright pink **Color**.
2. Scene 3D: a very dark blue **Background**.
3. Camera 3D: **Mode** *Orbit*, and **Distance** 4.
4. Render 3D: **Width** 1280 and **Height** 720.

![Torus, Scene, Camera, Render and Main Output, showing a big pink ring](../images/tutorials/3d-1-2.webp)

*Orbit* keeps the camera pointed at the middle, like a dog on a lead. Drag **Yaw (°)** to walk round, **Pitch (°)**
to go up and look down, and **Distance** to step back. Put Yaw back to 0 and Pitch to 20 when you've had a look.

## 3. Turn it

A shape doesn't move by itself. A **Transform 3D** puts it somewhere, turns it, and sizes it.

1. Click the wire from the ring and press Delete.
2. Drop a **Transform 3D** in the gap. Wire **Object** to **Object**, then its **Object** to the Scene's
   **Objects**.
3. Set **Rotation X** to 30. The ring tips towards you.
4. Drag **Rotation Y**. It spins.

![A Transform 3D between the ring and the Scene, and the ring tilted](../images/tutorials/3d-1-3.webp)

A 3D thing can turn three ways. X tips it, like a nod. Y spins it, like shaking your head. Z rolls it, like a
steering wheel. They're in degrees, so 360 is all the way round.

## 4. Keep it turning

1. Drop an **LFO** below, with **Frequency (Hz)** 0.1 and **Waveform** *sawtooth*.
2. Drop a **Map Range** after it, and wire **Value** to **Value**.
3. Set **In Min** to -1, **In Max** to 1, **Out Min** to 0 and **Out Max** to 360.
4. Wire its **Result** to the Transform's **Rot Y**.

![The finished flow, with an LFO and a Map Range turning the ring](../images/tutorials/3d-1-4.webp)

The ring turns for ever, once every ten seconds. A sine would have swung back and forth. A sawtooth climbs, then
jumps back to the start, and since 360 degrees looks the same as 0, you never see the jump.

## What you've made

Object, Scene, Camera, Render. Every 3D flow has those four.

Try these:

- Swap the Torus for a **Box 3D** or a **Sphere 3D**.
- Wire a second shape into the same Scene. **Objects** takes as many as you like.
- Put a **Kaleidoscope FX** after the Render. It's only a picture now.

## Next

[Part 2: metal and light](3d-2-light.md). Keep this flow open: we'll carry on from here.
