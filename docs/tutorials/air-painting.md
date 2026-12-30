# Paint in the air

We'll paint with a fingertip, in the air, over your own webcam. The computer finds your hand
in the picture, and we put paint where your finger is.

You need a webcam, and to have done [Your first picture](first-picture.md) and [Make it move](make-it-move.md).

![Someone pointing, with a rainbow figure of eight trailing from their fingertip](../images/tutorials/air-painting.webp)

[Open the finished flow](https://latch.design/?example=tutorial-air-painting).

## 1. Find your hand

1. Press **+** for an empty flow.
2. Put down a **Webcam** and a **Hand Tracking**.
3. Wire the Webcam's **Video** to it. That's the *blue* dot, the second one down.
4. Press **Play**, allow the camera, and hold up a hand.

The first time, LATCH fetches the part that knows what hands look like. Then you should see lines along your
fingers:

![Webcam wired to Hand Tracking, which has drawn a skeleton over a pointing hand and written RIGHT, pointing](../images/tutorials/air-painting-1.webp)

Your picture stays on your computer. The tracking runs there too.

> Blue is **Video**, the camera itself. Pink is **Texture**, a picture for effects. Hand Tracking wants the blue
> one.

## 2. Get the fingertip out

**Finger Tips** gives all five fingertips at once, each with an *x* (how far across) and a *y* (how far down). We
want two numbers out of that parcel.

1. Drop two **Object Get** nodes to the right, one above the other.
2. Wire Hand Tracking's **Finger Tips** to the **Object** dot of both.
3. In the first one's **Path**, type `index.x`. In the second, type `index.y`.

4. To see them, wire each **Value** to a **Monitor**.

![Finger Tips wired to two Object Gets, each showing a number on a Monitor](../images/tutorials/air-painting-2.webp)

*Index* is your pointing finger. Move it, and watch: both numbers go from 0 at one edge of the picture to 1 at the other.
You can delete the Monitors when you've seen enough.

## 3. Put a dot on it

1. Drop a **Shape Texture** to the right, and a **Main Output** after it. Wire one to the other.
2. On the Shape Texture, set **Size** to 0.08 and **Softness** to 0.04, and pick a bright **Color**.
3. Wire the first Object Get's **Value** to **Position X**.

Move your finger left and right. The dot follows.

Up and down needs one more thing. The camera counts from the top down, and a shape counts from the bottom up. So
we'll turn the number over.

4. Drop a **Map Range** after the second Object Get, and wire **Value** to **Value**.
5. Set **In Min** to 0, **In Max** to 1, **Out Min** to 1 and **Out Max** to 0.
6. Wire its **Result** to **Position Y**.

![A pink dot in Main Output, in the same place as the fingertip in the camera's picture](../images/tutorials/air-painting-3.webp)

Now the dot goes where you point.

Notice that when you move right, it goes left. The camera looks at you from the front, as a friend would. It isn't
a mirror.

## 4. Leave a trail

1. Click the wire into Main Output and press Delete.
2. Drop a **Feedback FX** there, and wire it in between.
3. Set **Amount** to 0.98, **Zoom** to 1 and **Hue Shift** to 3.

![Feedback FX after the Shape Texture, with the dot now a rainbow line](../images/tutorials/air-painting-4.webp)

You should see the dot smear into a line that fades and changes colour.

Feedback draws the last picture again underneath the new one, a little weaker. At 0.98 it takes a while to go. At
0.9 it's a comet's tail.

## 5. Put yourself behind it

A **Blend** lays one picture over another.

1. Drop one before Main Output, and a **Color Correction** before that.
2. Wire the Webcam's **Texture** (the pink dot) to the Color Correction, and its **Texture** to the Blend's
   **A**.
3. Wire the Feedback's **Texture** to the Blend's **B**, and the Blend's **Texture** to Main Output. Delete the
   old wire there.
4. On the Blend, set **Mode** to **screen** and **Mix** to 1.
5. On the Color Correction, set **Brightness** to -0.35 and **Saturation** to 0.4.

*Screen* adds light to light, so the black around the paint disappears. Making the room darker is what lets the
paint glow.

![The finished flow, with the painted trail over a darkened webcam picture](../images/tutorials/air-painting-5.webp)

Write your name. Press **○** on Main Output to record it.

## What you've made

A way to control things with your body. Those two numbers don't have to be paint: wire them to anything with a
slider.

Try these:

- `thumb.x` and `thumb.y` in place of `index`.
- **Zoom** at 1.01 on the Feedback: the paint drifts outwards.
- Hand Tracking's **Gesture** says what your hand is doing, such as `pointing`.

## Next

- [A synth with a wobble](synth.md) gives you something to play. Then try playing it with your hand.
- [A remote for another screen](clasp-two-screens.md) puts the picture somewhere else.
