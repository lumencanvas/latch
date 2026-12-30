# Make it move

You can turn the snowflake by dragging a slider. Here we'll have a node do the dragging. It's called an LFO, and
once you know it you can make *anything* move.

Carry on from [Your first picture](first-picture.md), or [open where it
ended](https://latch.design/?example=tutorial-first-picture).

[Open the finished flow](https://latch.design/?example=tutorial-make-it-move).

## 1. Meet the LFO

An **LFO** gives out a number that swings up and down, over and over. Think of an invisible hand, slowly turning a
knob back and forth for you.

Let's look at one before we use it.

1. Drop an **LFO** in some empty space below the Shader.
2. Drop an **Oscilloscope** to its right. An oscilloscope draws a number as a line.
3. Wire the LFO's top right dot, **Value**, to the Oscilloscope's top left dot, **Signal**.
4. Press **Play**.

![An LFO wired to an Oscilloscope, which draws a smooth wave](../images/tutorials/make-it-move-1.webp)

The line goes up to 1, down to -1, and back up. That's all an LFO does.

*The letters stand for Low Frequency Oscillator, which is an engineer's way of saying "slow swinger". You can forget
that now.*

## 2. Change how it swings

Two settings matter most.

**Frequency (Hz)** is how fast. *Hz* means "times a second". So 1 is one swing a second, and 0.1 is one swing every ten
seconds. Try both.

**Waveform** is the shape of the swing. Choose each one, and watch the line:

![Four LFOs with their shapes: a smooth wave, a zigzag, a flat up-and-down, and a slope that drops](../images/tutorials/make-it-move-2.webp)

| Shape | How it moves |
|---|---|
| sine | gently, like a swing in a park |
| triangle | steadily up, steadily down |
| square | jumps: on, off, on, off |
| sawtooth | climbs, then drops back to the start |

Set it to **sine**, with **Frequency (Hz)** at 0.1.

## 3. Turn the snowflake

1. Click the Kaleidoscope, to see its dots' names.
2. Wire the LFO's **Value** to the Kaleidoscope's **Rotation**. One dot can feed two wires, so the Oscilloscope can
   stay.

![The LFO wired to the Kaleidoscope FX, with the Oscilloscope left out of the picture](../images/tutorials/make-it-move-3.webp)

It rocks from side to side by itself.

Notice that the Rotation slider has gone. The wire sets it now, so there's nothing left to drag.

## 4. Make it go all the way round

It only rocks a little, because the numbers don't match:

- the LFO gives **-1 to 1**
- a whole turn of the Kaleidoscope is **0 to 6.28**

A **Map Range** fixes that. It takes a number from one range and stretches it to fit another.

1. Click the wire going into **Rotation** and press Delete.
2. Drop a **Map Range** to the right of the LFO.
3. Wire the LFO's **Value** to the Map Range's **Value**.
4. Wire the Map Range's **Result** to **Rotation**.
5. Click the Map Range, and set these on the right:

| Setting | Number | Because |
|---|---|---|
| In Min | -1 | the lowest the LFO goes |
| In Max | 1 | the highest it goes |
| Out Min | 0 | no turn at all |
| Out Max | 6.28 | one whole turn |

It turns all the way round, then all the way back.

## 5. Make it spin for ever

Change the LFO's **Waveform** to **sawtooth**.

![The finished flow: the LFO goes through a Map Range to the Kaleidoscope, and an Oscilloscope shows the slope](../images/tutorials/make-it-move-4.webp)

Now it only turns one way, and never stops. A sawtooth climbs, then drops back to the start. The start of a turn looks
the same as the end of one, so you never see the drop.

## What you've made

Something that moves by itself, and the most useful trick in LATCH: **a number, a Map Range, and something with a
slider.** You'll use it in every lesson from here.

Try these:

- Add a second LFO, on *sine*, and a second Map Range. Send them to the Shader's **Amplitude**, from 0.05 to 0.3. The waves
  breathe.
- Set the first LFO's **Waveform** to *square*. The snowflake clicks from side to side.

## Next

- [A glitch mirror](glitch-mirror.md) puts you in the picture.
- [Your first sound](first-sound.md) does for your ears what this did for your eyes.
