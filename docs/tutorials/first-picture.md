# Your first picture

In this tutorial we'll make a kaleidoscope that turns by itself. On the way we'll put down nodes, wire
them together, and let one change another. Everything else in LATCH is more of the same.

You need a computer with a browser. There's nothing to install and no account.

![Five nodes wired together, ending in a green kaleidoscope pattern](../images/tutorials/first-picture-3.webp)

[Open the finished flow](https://latch.design/?example=lfo-kaleidoscope) if you'd like to see it move first.

## 1. Open LATCH

1. Go to [latch.design](https://latch.design).
2. Press **+** beside the tabs along the top. You get an empty flow.

The big empty space is the **canvas**. The list on the left has every **node** there is.

![The editor: a search for "kaleido" on the left, a Shader node on the canvas, and its properties on the right](../images/tutorials/editor-search.webp)

## 2. Put down two nodes

A node is a small machine that does one job. We'll start with one that draws a picture and one that shows
it.

1. Click the search box at the top left and type `shader`.
2. Drag **Shader** out of the list and drop it on the left of the canvas.
3. On the Shader, open the **Preset** list and choose **plasma**.
4. Search for `main output`, and drop **Main Output** to the right of the Shader.

## 3. Wire them together

Notice the dots down the sides of each node. The ones on the right are what it gives. The ones on the left
are what it takes.

1. Click the Shader. The names of its dots appear.
2. Press on the dot on its right, **Texture**. Keep holding, drag to the dot on the left of Main Output, and
   let go.
3. Press **Play** (▶) at the top.

You should see slow, bright colours in Main Output:

![A Shader wired to a Main Output, both showing a rainbow plasma](../images/tutorials/first-picture-1.webp)

*Texture* is LATCH's word for a picture. Pink dots and pink wires are always pictures.

> Still black? Check that the wire really joins the two dots, and that you pressed Play.

## 4. Put something in between

1. Click the pink wire and press Delete.
2. Search for `kaleidoscope` and drop **Kaleidoscope FX** between the two nodes.
3. Wire the Shader's **Texture** to the Kaleidoscope's **Source**.
4. Wire the Kaleidoscope's **Texture** to Main Output.
5. Drag **Segments** to 8.

![The Shader, a Kaleidoscope FX and Main Output in a row; the plasma is now an eight-pointed star](../images/tutorials/first-picture-2.webp)

Notice that it kept playing while you worked. You never have to stop to change something.

Now drag **Rotation** up and down. The pattern turns. Next we'll have something do that for you.

## 5. Make it move by itself

1. Search for `lfo` and drop an **LFO** below the Shader. An LFO is a number that swings up and down for
   ever.
2. Set its **Frequency (Hz)** to 0.1. That's one swing every ten seconds.
3. Click the Kaleidoscope to see its dots' names.
4. Wire the LFO's **Value** to the Kaleidoscope's **Rotation**.

![The Kaleidoscope FX selected, with the names of its dots beside them](../images/tutorials/dots.webp)

The pattern rocks from side to side. Notice that the Rotation slider has gone: the wire sets it now.

It's only a small swing, though. An LFO goes from -1 to 1, and a whole turn is 6.28. We need to stretch it.

## 6. Make it fit

A **Map Range** takes a number in one range and gives it back in another.

1. Click the wire you just made and press Delete.
2. Drop a **Map Range** between the LFO and the Kaleidoscope.
3. Wire the LFO's **Value** to the Map Range's **Value**, and its **Result** to **Rotation**.
4. Click the Map Range. In the panel on the right, set **In Min** to -1, **In Max** to 1, **Out Min** to 0 and
   **Out Max** to 6.28.

The kaleidoscope now turns all the way round, and all the way back.

To see the number itself, drop a **Monitor** beside it and wire the Map Range's **Result** to it.

![The finished flow: Shader, LFO, Map Range, Kaleidoscope FX, Monitor and Main Output](../images/tutorials/first-picture-3.webp)

## What you've made

A picture, something that changes it, and a Map Range to make the change the right size. Most of what people
make in LATCH is that shape, however big it gets.

It's saved already. You'll find it in the **Flows** list, in this browser.

Before you go, play with it: another **Preset**, more **Segments**, a faster **Frequency**.

## Next

- [A glitch mirror](glitch-mirror.md) puts you in the picture.
- [How a flow works](../guide/how-a-flow-works.md) says more about dots, wires and what Play does.
