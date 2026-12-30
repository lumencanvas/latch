# Your first sound

We'll turn your computer's keys into an instrument, and then look at the sound it makes.

You need headphones or speakers, and to have done [Your first picture](first-picture.md). You don't need to play
anything.

[Open the finished flow](https://latch.design/?example=tutorial-first-sound).

## 1. Something to play, something to hear

1. Press **+** for an empty flow.
2. Put down three nodes, left to right: a **Keyboard**, a **Synth** and an **Audio Output**.
3. On the Synth, choose the **Instrument** *Moog Bass*.

A *synth* makes sound from nothing, with electricity instead of strings. The Audio Output is your speakers.

## 2. Wire them up

Click the Synth, so its dots show their names.

1. Wire the Keyboard's **Note** to the Synth's **Note**.
2. Wire the Keyboard's **Gate** to the Synth's **Gate**.
3. Wire the Synth's **Audio** to the Audio Output.

![Keyboard, Synth and Audio Output wired together, with the Synth's dots named](../images/tutorials/first-sound-1.webp)

Why two wires from the Keyboard? They answer two questions:

- **Note**: *which* key?
- **Gate**: is it still *held down*? Like a doorbell, it's on while you press and off when you let go.

## 3. Play

1. Press **Play**, and click an empty part of the canvas.
2. Hold down **V** on your real keyboard.

![The V key lit green on the Keyboard node](../images/tutorials/first-sound-2.webp)

You should hear a low note for as long as you hold it. The letters on the Keyboard show which keys play what. Further
right is higher.

> No sound? Press **Enable Audio** in the bar at the bottom, if it's there. And keep the Keyboard in view: it only hears
> your keys while you can see it.

## 4. See it

1. Drop an **Oscilloscope** below the Audio Output.
2. Wire the Synth's **Audio** to its **Audio**. That's the green one.
3. Drag its **Time** slider all the way right, and hold **P**.

![The finished flow, with the P key held down and a jagged wave on the Oscilloscope](../images/tutorials/first-sound-3.webp)

That line is the sound. It's your speaker's cone, moving in and out. Hold a higher key and the waves squeeze together: a
high note is only a faster wiggle.

## 5. Change the sound

- **Vol** is how loud.
- **Atk** (attack) is how slowly a note fades in. Turn it up, and a stab becomes a swell.
- **Rel** (release) is how long it lasts after you let go.
- **Instrument** changes everything at once. Try *Warm Pad*.

## What you've made

An instrument. Something to play, something that makes the sound, and somewhere for it to go.

## Next

- [A synth with a wobble](synth.md): keep this open. We'll add the *wub wub*.
- [A beat that plays itself](beat.md): drums, without playing at all.
