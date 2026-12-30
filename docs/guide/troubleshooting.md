# When something doesn't work

Find what you're seeing. If it isn't here, [tell us](https://github.com/lumencanvas/latch/issues).

## Nothing happens at all

- Did you press **Play** (▶)?
- Is the wire joined at *both* ends? Drag a node a little: its wires should follow.
- Look at the bar at the bottom. It shows how many errors there are, and **Debug**, in the panel on the right, says
  what they are.
- Press the eye button in the canvas's corner to see the number at every dot. Follow them along the wires until they
  stop making sense. The problem is there.

## The picture is black

- **Main Output** needs a wire into **Texture**.
- An effect with nothing in its **Source** has nothing to show.
- For 3D, the usual reason is that Render 3D needs *both* a Scene and a Camera. If there is a picture but you can't
  see your shape, see [Where things are](how-3d-works.md#where-things-are).
- In a Blend, one side may be covering the other. Try **Mix**, or another **Mode**.

## There's no sound

- If **Enable Audio** is showing in the bar at the bottom, press it.
- Sound needs an **Audio Output** at the end.
- A synth needs a *Gate* or a *Trigger* as well as a *Note*.
- Is the browser's tab muted? Is the computer?

## The camera or microphone won't start

- Click the icon at the left of the address bar, allow it, and press Stop and Play.
- Close anything else that's using it, such as a video call.
- On a Mac, look in **System Settings → Privacy & Security → Camera**. Your browser, or LATCH, has to be on.
- If you have several, choose one under **Device** on the node.

## The number changes but nothing else does

The change is probably too small, or far too big. Look at the number, look at the slider it drives, and put a **Map
Range** between them. [Numbers need fitting](how-a-flow-works.md#numbers-need-fitting) says why.

## I changed a slider and it jumps back, or it has gone

Something is wired into the dot of the same name. The wire decides. Click it and press Delete to have the slider
back.

## Two wires go into one dot

The newest wins. Click the old one and press Delete.

## It works until I look at another window

A flow pauses when it's hidden. Click **Pauses when hidden** in the bar at the bottom, and it keeps going.

## It's slow

- The bar at the bottom shows frames per second. Sixty is as good as it gets on most screens.
- Large pictures cost the most. Try a smaller **Width** and **Height** on Render 3D or Shape Texture.
- AI nodes are heavy. One camera model at a time is plenty.
- In 3D, use one **Instances 3D**, not many separate shapes.
- Close other tabs that use the graphics card.

## A node says it can't run here

It says why, and what to do instead. Some devices only work in Chrome and Edge, and some only in the [desktop
app](https://github.com/lumencanvas/latch/releases/latest).

## Two screens can't hear each other over CLASP

- In both, **Connected** (under **Outputs** in the panel on the right) should say `true`.
- The address on one and the pattern on the other must be exactly the same, with the `/` at the front.
- **CLASP Set** only sends when something fires its **Send**. Wire an Interval to it.
- Both flows must be playing, and neither window hidden.

## I've lost a flow

Closing a tab doesn't delete it. Press **Flows** at the top.

Flows live in the browser they were made in. A different browser, or a private window, won't have them. Clearing a
browser's data for latch.design deletes them, so keep a copy of anything you care about: **Flows**, then **Export
all**.
