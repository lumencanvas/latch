# 3D, part 3: three hundred at once

We'll take one plain box and draw it three hundred times. One box is boring. Three hundred is a
pattern.

You need to have done [part 1](3d-1-shape.md).

![A wide spiral of small cubes, blue in the middle and magenta at the edge](../images/tutorials/3d-3.webp)

[Open the finished flow](https://latch.design/?example=tutorial-3d-3).

## 1. A new set

1. Press **+** for an empty flow.
2. Put down an **Instances 3D**, a **Scene 3D**, a **Render 3D** and a **Main Output** in a row, with a
   **Camera 3D** below the Scene.
3. Wire them as in part 1: **Object** to **Objects**, **Scene** to **Scene**, **Camera** to **Camera**, and
   **Texture** to Main Output.
4. Make the Scene's **Background** nearly black, and the Render 1280 by 720.
5. On the Camera, set **Mode** to *Orbit*, **Distance** to 14 and **Pitch (°)** to 35.
6. Press **Play**.

![Instances, Scene, Camera, Render and Main Output, showing rows of small boxes](../images/tutorials/3d-3-1.webp)

You should see a floor of 64 boxes, blue at one end and pink at the other.

*Instances* are copies. The computer is told about the box once, then where to put it, over and over. That's why it
can do thousands without slowing down.

## 2. From one to three hundred

1. Click the Instances, and set **Shape** to *box* and **Layout** to **Spiral (sunflower)**.
2. Set **Size** to 0.5 and **Spacing** to 0.7.
3. Set **Count** to 1. Then 5. Then 20. Then 300.

![The same flow with a count of 1, 5, 20 and 300](../images/tutorials/3d-3-2.webp)

You should see it grow outwards from the middle, each new box a bit further round than the last. It's how a
sunflower packs its seeds.

**Color (low)** is the first box and **Color (high)** is the last. The rest are in between.

## 3. Set them spinning

1. Drop a **Time** node below. It counts seconds.
2. Wire its **Time** to the Instances' **Spin**.

Every box turns on the spot. As their faces catch the light, sparkles run across the whole thing.

## 4. A little metal

1. Drop a **Material 3D** and wire it to the Instances' **Material**.
2. Set its **Color** to white, **Metalness** to 0.6 and **Roughness** to 0.3.

![The finished flow: a Material 3D and a Time node feeding Instances 3D, then Scene, Camera, Render and Main Output](../images/tutorials/3d-3-3.webp)

The sparkles get brighter.

## What you've made

A pattern out of one box and a rule. You changed one number, *Count*, and got a different picture each time. Artists
call that generative.

Try these:

- **Layout**: *Random cloud*, with **Spacing** at 3.
- **Shape**: *sphere*.
- **Count** at 5,000. Then move the camera down, with **Pitch (°)** at 5.
- **Auto-rotate (°/s)** on the Camera, at 10.

## Next

[Part 4: a city that dances](3d-4-music.md) gives the boxes something to listen to.
