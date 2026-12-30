# A remote for another screen

We'll move a slider on one screen and turn a picture on another. The two can be on opposite
sides of a room, or of the world.

You need to have done [Your first picture](first-picture.md) and [Make it move](make-it-move.md), and two screens: two computers, or two browser
windows side by side on one.

![The screen's flow: a value arrives from CLASP and turns a snowflake](../images/tutorials/clasp-3.webp)

The finished flows: [the remote](https://latch.design/?example=tutorial-clasp-send) and [the
screen](https://latch.design/?example=tutorial-clasp-receive).

## What CLASP is

You've probably never heard of CLASP, and you don't need to know much. It's a way for programs to tell each other
things while they run.

One program says *"spin is now 0.7"* and puts a name on it, called an **address**. Anyone listening at that address
hears it. In the middle is a **relay**, which passes everything along, like a post office. There's a public one at
`relay.clasp.to` that anyone can use, and we'll use that.

## 1. Choose a name

Everyone on the public relay shares the same addresses. So choose a word or two that nobody else would. We'll use
`purple-otter-42`. **Use your own**, everywhere you see it below.

It isn't a password. Anyone who guesses it can listen in, so don't send anything private.

## 2. Build the remote

On the first screen:

1. Press **+** for an empty flow.
2. Put down a **CLASP Connection**. Set **URL** to `wss://relay.clasp.to`, and **Client Name** to `remote`.
3. Put down a **Slider** and an **Interval** below it. Set **Interval (ms)** to 50.
4. Put down a **CLASP Set** to the right. Set its **Address** to `/purple-otter-42/spin`, with your own name in
   it. It starts with a `/`.
5. Wire the Connection's **Connection ID** to the same on CLASP Set.
6. Wire the Slider's **Value** to its **Value**.
7. Wire the Interval's **Trigger** to its **Send**.
8. Press **Play**.

![CLASP Connection, Slider and Interval, all wired to a CLASP Set](../images/tutorials/clasp-1.webp)

Click the CLASP Connection, and find **Outputs** in the panel on the right. **Connected** should say `true`.

CLASP Set only speaks when it's told to. The Interval ticks twenty times a second, and on each tick it sends where
the slider is.

## 3. Build the screen

On the second screen, open [latch.design](https://latch.design) too:

1. Press **+** for an empty flow.
2. Put down a **CLASP Connection** with the same **URL**. Set **Client Name** to `screen`.
3. Put down a **CLASP Subscribe**. Set its **Pattern** to `/purple-otter-42/spin`, exactly as on the remote.
4. Wire **Connection ID** to **Connection ID**.
5. Put down a **Monitor**, and wire CLASP Subscribe's **Value** to it.
6. Press **Play**.

Now go back to the first screen and move the slider.

![CLASP Connection, CLASP Subscribe and a Monitor showing 0.7](../images/tutorials/clasp-2.webp)

You should see the number change on the second. That's it: they're talking.

> Nothing arriving? The two addresses must match exactly. And a flow pauses when its window is hidden, so keep both
> where you can see them, or click **Pauses when hidden** in the bottom bar.

## 4. Turn something with it

Still on the second screen:

1. Put down a **Shader** with the Preset **waves**, a **Kaleidoscope FX** and a **Main Output**, and wire them in a
   row.
2. Drop a **Map Range** before the Kaleidoscope. Wire CLASP Subscribe's **Value** to its **Value**, and its
   **Result** to **Rotation**.
3. Set **In Min** to 0, **In Max** to 1, **Out Min** to 0 and **Out Max** to 6.28.

![The finished screen: the number goes through a Map Range and turns the Kaleidoscope FX](../images/tutorials/clasp-3.webp)

Press full screen on Main Output, take the first computer to the other side of the room, and move the slider.

## What you've made

A remote control. Notice that neither flow knows anything about the other: only the address. So you can have three
screens listening to one slider, or ten sliders at ten addresses.

Try these:

- Open the screen's flow on a third computer. It turns too.
- Add a second slider at `/purple-otter-42/speed`, for the Shader's **Speed**.
- Send your [fingertip](air-painting.md) instead of a slider.

## Next

- [Your camera on another screen](clasp-video.md) sends a picture instead of a number.
- [About CLASP](../guide/about-clasp.md) says what else can speak it: lights, music programs, phones.
- To play a flow from a phone, there's a quicker way: [the Control Panel's **Phone**
  button](../guide/control-panel.md#from-a-phone).
