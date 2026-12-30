# 3D, part 4: a city that dances

We'll join the two halves of LATCH, sound and picture. We'll build a ring of towers and give each
one a note to listen to.

You need headphones or speakers, and to have done [part 3](3d-3-crowd.md). [Visuals that move to
music](music-visuals.md) helps too.

![A glowing ring of towers, tall and magenta on one side, low and blue on the other](../images/tutorials/3d-4.webp)

[Open the finished flow](https://latch.design/?example=tutorial-3d-4).

## 1. The band

1. Press **+** for an empty flow.
2. Drop a **Bellows Workstation** on the left. Set **Seed** to `my first city` and **Style** to **Synthwave**.
3. Drop an **Audio Output** and an **Audio Analyzer** beside it, and wire the Workstation's **Audio** to both.
4. Set the Analyzer's **Smoothing** to 0.7.
5. Press **Play**.

![A Bellows Workstation wired to an Audio Analyzer and an Audio Output](../images/tutorials/3d-4-1.webp)

You should hear a slow synth tune. The Analyzer turns it into numbers.

## 2. The city

1. To the right, put down an **Instances 3D**, a **Scene 3D**, a **Camera 3D**, a **Render 3D** and a **Main
   Output**, and wire them as you did in part 3.
2. On the Instances, set **Layout** to *Ring*, **Size** to 0.7 and **Spacing** to 0.9.
3. Make the Scene's **Background** nearly black, and the Render 1280 by 720.
4. On the Camera, set **Mode** to *Orbit*, **Distance** to 14 and **Pitch (°)** to 30.

![Instances, Scene, Camera, Render and Main Output, showing a flat ring of boxes](../images/tutorials/3d-4-2.webp)

You should see a ring of boxes on the ground, not doing much.

## 3. Introduce them

1. Wire the Analyzer's **Spectrum** to the Instances' **Values (0–1)**.
2. Set the Instances' **Value Scale** to 8.

![The Analyzer's Spectrum wired to the Instances, and the boxes now tall towers](../images/tutorials/3d-4-3.webp)

The towers leap up.

*Spectrum* isn't one number. It's 32 of them, from the deepest part of the sound to the highest. Give Instances a
list, and it makes one box for each, as tall as its number. So one tower is the kick drum, and its neighbour is the
bass, all the way round to the hi-hats.

## 4. Lights, camera

1. On the Camera, set **Auto-rotate (°/s)** to 12. It starts to circle.
2. On the Render, turn on **Effects**, then **Bloom**. Set **Bloom Strength** to 0.5, **Bloom Radius** to 0.6 and
   **Bloom Threshold** to 0.1.

The towers light up like neon. *Bloom* is that glow. *Threshold* is how bright a thing must be before it glows, and purple is a darker
colour than it looks.

![The finished flow: the Workstation and Audio Analyzer on the left, then Instances, Scene, Camera, Render and Main Output](../images/tutorials/3d-4-4.webp)

Press full screen on Main Output, and turn off the lights.

## What you've made

A music video that's different every time you change the seed. It's also everything from the last three parts, plus
one wire.

Try these:

- **New seed** on the Workstation, or another **Style**.
- **Shape** *sphere*, with **Values Drive** on *Size*: bubbles instead of towers.
- The chrome from [part 2](3d-2-light.md), on the towers.
- Press **○** on Main Output to record it, sound and all.

## Next

- [How 3D works](../guide/how-3d-works.md) says more about scenes, cameras and light.
- [Sharing and showing](../guide/sharing.md): send it to a friend as a link, or make it an app.
