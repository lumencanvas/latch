# A synth with a wobble

In this tutorial we'll build a bass synth you can play from your computer's keys, with the *wub wub* sound from
dubstep. You'll hear every part as it goes in.

You need headphones or speakers, and to have done [Your first picture](first-picture.md). You don't need to
play an instrument.

[Open the finished flow](https://latch.design/?example=tutorial-synth).

## 1. Make a sound

1. Press **+** for an empty flow.
2. Put down a **Keyboard**, a **Synth** and an **Audio Output**, left to right.
3. Wire the Keyboard's **Note** to the Synth's **Note**.
4. Wire the Keyboard's **Gate** to the Synth's **Gate**.
5. Wire the Synth's **Audio** to the Audio Output. Sound wires are green.
6. On the Synth, choose the Instrument **Moog Bass**.
7. Press **Play**, click an empty part of the canvas, and hold down V.

You should hear a low note for as long as you hold it. The letters on the Keyboard show which keys play what.

![Keyboard, Synth and Audio Output, with the V key held down and lit green](../images/tutorials/synth-1.webp)

*Note* says which key. *Gate* says whether it's still down. With only Note, the Synth would know what to play but
never when.

> No sound? Press **Enable Audio** in the bar at the bottom, if it's there. And keep the Keyboard in view:
> it only hears your keys while you can see it.

## 2. Muffle it

1. Click the green wire and press Delete.
2. Drop a **Bellows Filter** between the Synth and the Audio Output, and wire **Audio** to **Audio** through it.
3. Click the filter. In the panel on the right, set **Resonance** to 0.4.
4. Hold V, and drag **Cutoff (Hz)** up and down.

Low, it sounds like a party through a wall. High, the door is open. A filter lets the low part of a sound through
and holds the rest back, and *cutoff* is where it stops.

Moving that by hand is most of the wobble already.

## 3. Let something else move it

1. Drop an **LFO** below, and set its **Frequency (Hz)** to 3.
2. Drop a **Map Range** after it. Wire the LFO's **Value** to its **Value**.
3. Wire the Map Range's **Result** to the filter's **Cutoff (Hz)**.
4. On the Map Range, set **In Min** to -1, **In Max** to 1, **Out Min** to 200 and **Out Max** to 3000.

Hold V. *Wub wub wub.* Three a second, because the LFO swings three times a second.

Notice that this is the same LFO and Map Range that turned the kaleidoscope. They don't know what they're moving.

## 4. Put it in a big room

1. Drop a **Bellows Reverb** between the filter and the Audio Output, and wire **Audio** through it.
2. Drop an **Oscilloscope**, and wire the reverb's **Audio** to its **Audio**.

![The finished flow: Keyboard, Synth, Bellows Filter, Bellows Reverb and Audio Output in a row, an LFO and Map Range below, and an Oscilloscope](../images/tutorials/synth-2.webp)

The note hangs in the air after you let go. On the Oscilloscope you can see the sound itself, wobbling.

## What you've made

An instrument, wired the way real ones are: something to play, something that sounds, a filter, something that
moves the filter, and a room.

Try these:

- The LFO's **Waveform**: *square* jumps where *sine* slides.
- The LFO's **Frequency** at 6, or at 0.2.
- The Synth's other instruments. *Warm Pad* in a big room is another world.

## Next

- [A beat that plays itself](beat.md) gives you something to play along to.
- [The Control Panel](../guide/control-panel.md) turns this into a page of knobs, with MIDI.
