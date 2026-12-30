# How a flow works

About nodes, wires, and what happens when you press Play. You don't need any of this to make things, but it
explains most surprises. To make something first, start with [Your first picture](../tutorials/first-picture.md).

## Nodes give and take

A node does one job: it draws a picture, reads the camera, adds two numbers. What it needs comes in at the dots on
its left, its **inputs**. What it makes goes out at the dots on its right, its **outputs**.

A wire carries an output to an input. One output can feed any number of inputs. An input listens to one wire, with a
few exceptions, such as the **Objects** of a Scene 3D, which takes as many as you like. If you wire a second one into
an ordinary input, the newest wins, and the old wire stays drawn until you delete it.

Many inputs also have a control of the same name: a slider or a box. The control is the value until something is
wired in. Then the wire is.

## Colours are kinds

A dot's colour says what kind of thing travels there. A few cover most of what you'll do:

| Colour | Kind | For example |
|---|---|---|
| teal | a number | a slider, how loud the bass is |
| pink, dashed | a texture: a picture for effects | a webcam's picture, a shader |
| green | sound | a synth, a song |
| amber | a trigger: something just happened | a beat, a button |
| purple | text | an address, a word |
| blue | a 3D thing, or a camera's own video | a shape, a scene |

LATCH joins kinds that make sense together and refuses the rest. That's why a wire sometimes won't stick: you're
putting sound into a slot for a number. Something has to turn one into the other. For sound to number, that's an
**Audio Analyzer**. [Port types](../nodes/node-types.md) has the whole list.

## Everything happens, all the time

A recipe has steps: do this, then that. A flow isn't like that. When you press Play, LATCH runs *every* node, in
order from left to right along the wires, then does it all again. On most computers that's sixty times a second.

So nothing in a flow is ever finished. A slider doesn't *send* its value when you move it: it gives its value every
time, moved or not. The picture isn't drawn once and left there. It's drawn again, sixty times a second, from
whatever its inputs say right now.

This is why you can change a flow while it plays. There's no wrong moment.

**Triggers** are the exception. They're on for a single turn, then off again. A drum wants a trigger, because
otherwise it would be hit sixty times a second.

## Numbers need fitting

Most of the work in a good flow is making one thing's numbers suit another's. An LFO goes from -1 to 1. A rotation
wants 0 to 6.28. A filter wants 200 to 3,000. Wire one straight to another and you'll get hardly anything, or far
too much.

**Map Range** does it: tell it what comes in and what you want out. **Remap** is the same, and stops at the ends.

To know what comes in, look. Wire a **Monitor** to any output, or press the eye button in the canvas's corner to show
every number at its dot.

## Pictures and sound are different

A picture is made sixty times a second. Sound has to be made tens of thousands of times a second, or it crackles. So your computer
makes them in different places. The flow tells the sound nodes what to do, and they get on with it, which is why the
music keeps steady even when the picture stutters.

## See also

- [How it runs](how-it-runs.md): the engine, for the curious and for people building on LATCH.
- [How 3D works](how-3d-works.md).
- [The editor](editor.md): every button and shortcut.
