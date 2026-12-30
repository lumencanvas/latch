# Your first picture

We'll make a glowing snowflake out of three boxes and two wires. It takes about as long as making toast, and
everything else in LATCH is more of the same.

You need a computer with a browser. There's nothing to install and no account.

![A snowflake of glowing lines](../images/tutorials/first-picture.webp)

[Open the finished flow](https://latch.design/?example=tutorial-first-picture) if you'd like to see it move first.

## 1. Open LATCH

1. Go to [latch.design](https://latch.design).
2. Press **+** beside the tabs along the top. You get an empty page.

![The editor: a search for "kaleido" on the left, a Shader node on the canvas, and its settings on the right](../images/tutorials/editor-search.webp)

There are three places to know:

- **Left**: a list of every *node*. A node is a small machine that does one job.
- **Middle**: the *canvas*, where you put nodes.
- **Right**: the settings of whichever node you clicked.

## 2. Put down two nodes

One to draw a picture, and one to show it.

1. Click the search box at the top left and type `shader`.
2. Drag **Shader** out of the list and drop it on the canvas.
3. On the Shader, open the **Preset** list and choose **waves**.
4. Search for `main output`, and drop **Main Output** to the right of the Shader.

![A Shader and a Main Output side by side, not joined yet; the Main Output says No Input](../images/tutorials/first-picture-1.webp)

*A shader is a tiny program that paints. You don't have to write one: the presets are ready made.*

## 3. Join them with a wire

See the dots down the sides? Dots on the **right** are what a node gives. Dots on the **left** are what it takes.

1. Press on the dot on the Shader's right side, and keep holding.
2. Drag to the dot on the left of Main Output, and let go.
3. Press **Play** (▶) at the top.

![A pink wire from the Shader to Main Output, and glowing lines in both](../images/tutorials/first-picture-2.webp)

You should see glowing lines, slowly changing colour. That's a *flow*: nodes, joined by wires, running.

> Still black? Check that the wire touches both dots, and that you pressed Play.

## 4. Put something in between

Now we'll change the picture on its way across.

1. Click the pink wire and press Delete.
2. Search for `kaleidoscope`, and drop **Kaleidoscope FX** between the two nodes.
3. Wire the Shader to the Kaleidoscope's top left dot, **Source**.
4. Wire the Kaleidoscope to Main Output.
5. Drag **Segments** to 8.

![Shader, Kaleidoscope FX and Main Output in a row; the lines are now an eight-pointed snowflake](../images/tutorials/first-picture-3.webp)

The kaleidoscope cuts out a slice of the picture and mirrors it round in a ring. Segments is how many slices.

Notice that it kept playing while you worked. You never have to stop to change something, and you can't break
anything.

> Can't tell which dot is which? Click a node, and its dots show their names.

## 5. Play with it

- Drag **Rotation** on the Kaleidoscope. The snowflake turns.
- Drag **Amplitude** on the Shader. The waves get taller.
- Try another **Preset**.

## What you've made

A picture, and something that changes it. Most of what people make in LATCH has that shape, however big it gets.

It's saved already, in this browser. You'll find it under **Flows** at the top.

## Next

[Make it move](make-it-move.md): keep this one open, and we'll have something turn the snowflake for you.
