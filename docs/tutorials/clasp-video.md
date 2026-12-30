# Your camera on another screen

We'll send live video from one computer to another, and put it on an old television. It's how you
get a dancer in one room onto the wall of another.

You need a webcam, two computers (or two browser windows side by side), and to have done [A remote for another
screen](clasp-two-screens.md).

![Someone waving, on a curved, lined television screen](../images/tutorials/clasp-video.webp)

The finished flows: [the camera](https://latch.design/?example=tutorial-clasp-camera-send) and [the
screen](https://latch.design/?example=tutorial-clasp-camera-receive).

## 1. Before you start

Video goes to a **room**, which is a name, like the address in the last tutorial. **Anyone who knows the name can
watch**, and the public relay passes your video along as it is. So choose a name nobody would guess, and don't show
anything you wouldn't want a stranger to see.

We'll use `purple-otter-42`. Use your own.

## 2. The camera

On the computer with the webcam:

1. Press **+** for an empty flow.
2. Put down a **CLASP Connection**, with the **URL** `wss://relay.clasp.to` and the **Client Name** `camera`.
3. Put down a **Webcam** below it, and a **CLASP Video Send** to the right.
4. Wire **Connection ID** to **Connection ID**, and the Webcam's **Texture** to CLASP Video Send's **Texture**.
5. Set **Room** to your name.
6. Turn on **Auto Start**.
7. Press **Play**, and allow the camera.

![CLASP Connection and Webcam wired to CLASP Video Send](../images/tutorials/clasp-video-1.webp)

Click CLASP Video Send, and find **Outputs** in the panel on the right. **Broadcasting** should say `true`. You're on
air until you press **Stop**.

> If **Error** says the browser couldn't encode the video, choose a lower **Quality**.

## 3. The screen

On the other computer:

1. Press **+** for an empty flow.
2. Put down a **CLASP Connection** with the same **URL**, and the **Client Name** `screen`.
3. Put down a **CLASP Video Receive** and a **Main Output**.
4. Wire **Connection ID** to **Connection ID**, and **Texture** to Main Output.
5. Set **Room** to the same name.
6. Press **Play**.

![CLASP Connection, CLASP Video Receive and Main Output, showing someone waving](../images/tutorials/clasp-video-2.webp)

Give it a few seconds. You should see the other camera.

Wave at it, and count how long it takes to arrive. The video goes to the relay and back, so there's always a small
delay.

## 4. Do something to it

What arrives is a picture like any other, so any effect works on it.

1. Click the wire into Main Output and press Delete.
2. Drop a **CRT FX** there, and wire it in between.

![CLASP Connection, CLASP Video Receive, CRT FX and Main Output](../images/tutorials/clasp-video-3.webp)

Now it's coming from 1985. Press full screen.

## What you've made

A live video link between two computers, with nothing to install on either.

Try these:

- It needn't be a camera. Wire any **Texture** into CLASP Video Send, such as [the kaleidoscope](first-picture.md)
  or [the dancing city](3d-4-music.md).
- Do both at once: send your camera, and show theirs.
- Send the glitched picture from [the glitch mirror](glitch-mirror.md), not the plain one.

When you've finished, press **Stop** at the camera.

## Next

- [About CLASP](../guide/about-clasp.md): running a relay of your own, for a show or for privacy.
- [Kiosk mode](../KIOSK.md) keeps a screen showing something, day after day.
