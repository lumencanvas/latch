# 3D, part 2: metal and light

We'll turn the pink plastic ring into polished chrome. Along the way you'll see that most of how
a thing looks is really what's around it.

Carry on from [part 1](3d-1-shape.md), or [open where it ended](https://latch.design/?example=tutorial-3d-1).

![A chrome ring, with bright and pink reflections](../images/tutorials/3d-2.webp)

[Open the finished flow](https://latch.design/?example=tutorial-3d-2).

## 1. Make it metal

A *material* is what a surface is made of.

1. Drop a **Material 3D** to the left of the ring.
2. Wire its **Material** to the ring's **Material**.
3. Set its **Color** to white, **Metalness** to 1 and **Roughness** to 0.2.

*Metalness* is metal or not. *Roughness* is how blurry its reflections are.

![The ring, almost black, with two hard glints](../images/tutorials/3d-2-1.webp)

You should see the ring go almost black, with a hard glint or two on it.

It isn't broken. Metal has hardly any colour of its own: what you see in it is the room. This ring is alone in
the dark, so there's nothing to see.

## 2. Give it a room

1. Click the wire from the Scene to the Render and press Delete.
2. Drop an **Environment** in the gap. Wire **Scene** to **Scene**, and its **Scene** to the Render.
3. Leave **Light From** on *Studio*, and turn off **Show as Background**.

Now it's chrome:

![The flow with a Material 3D and an Environment, and a silver ring in the output](../images/tutorials/3d-2-2.webp)

The Environment is a photo studio wrapped round the scene. You can't see it, because we turned its picture off. You
can only see it *in the ring*.

## 3. Add a coloured lamp

1. Drop a **Point Light** below the Transform. It's a bare bulb: it shines every way from one spot.
2. Wire its **Object** to the Scene's **Objects**, beside the ring.
3. Set **Color** to pink and **Intensity** to 5.
4. Set **Position X** to -1.5, **Position Y** to 1.5 and **Position Z** to 1.5. That's to the left, above, and in
   front.

![A Point Light wired into the Scene, and a pink tint on the chrome](../images/tutorials/3d-2-3.webp)

Watch the ring turn. A pink glint slides over it.

Drag **Position X** from side to side and follow the glint.

## 4. Change what it's made of

Make its **Color** pink, then try each of these on the Material:

![Four pink rings: a mirror, brushed metal, wet plastic and chalk](../images/tutorials/3d-2-4.webp)

| Metalness | Roughness | Looks like |
|---|---|---|
| 1 | 0 | a mirror |
| 1 | 0.5 | brushed metal |
| 0 | 0.1 | wet plastic |
| 0 | 1 | chalk |

Two sliders, and it's a different object each time.

## What you've made

A lit scene. *Material* is the surface, *Environment* is what it reflects, and *lights* pick out parts of it.

Try these:

- **Light From** *Sky*, then drag **Sun Elevation (°)** down to sunset.
- A second Point Light, in blue, on the other side.

## Next

[Part 3: three hundred at once](3d-3-crowd.md).
