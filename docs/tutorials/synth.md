# A synth with a wobble

We'll take the bass from [Your first sound](first-sound.md) and give it the *wub wub* from dubstep. It's one LFO.

Carry on from that lesson, or [open where it ended](https://latch.design/?example=tutorial-first-sound). It helps to have
done [Make it move](make-it-move.md), where we met the LFO.

[Open the finished flow](https://latch.design/?example=tutorial-synth).

## 1. Muffle it

A *filter* lets some of a sound through and holds the rest back.

1. Click the wire going into the Audio Output and press Delete.
2. Drop a **Bellows Filter** between the Synth and the Audio Output.
3. Wire **Audio** to **Audio** through it: Synth, Filter, Audio Output.
4. Click the filter. On the right, set **Resonance** to 0.4.

![The Bellows Filter between the Synth and the Audio Output, with its dots named](../images/tutorials/synth-1.webp)

Now hold **V**, and drag **Cutoff (Hz)** slowly up and down.

Low, it sounds like a party through a wall. High, someone opened the door. *Cutoff* is how far open the door is.
*Resonance* makes the edge of it whistle.

Doing that by hand is most of the wobble already.

## 2. Let an LFO do it

1. Drop an **LFO** below, and set its **Frequency (Hz)** to 3.
2. Drop a **Map Range** to its right. Wire the LFO's **Value** to its **Value**.
3. Wire the Map Range's **Result** to the filter's **Cutoff (Hz)**.
4. On the Map Range, set **In Min** to -1, **In Max** to 1, **Out Min** to 200 and **Out Max** to 3000.

![The LFO and Map Range below, wired up into the filter's Cutoff](../images/tutorials/synth-2.webp)

Hold **V**. *Wub wub wub.* Three a second, because the LFO swings three times a second.

It's the same pair that turned the snowflake. They don't know what they're moving. That's what makes them so useful.

## 3. Put it in a big room

*Reverb* is echo: the sound of a space.

1. Click the wire going into the Audio Output and press Delete.
2. Drop a **Bellows Reverb** there, and wire **Audio** through it.
3. If you have the **Oscilloscope** from last time, wire the reverb's **Audio** to it.

![The finished flow: Keyboard, Synth, Bellows Filter, Bellows Reverb and Audio Output in a row, with an LFO, a Map Range and an Oscilloscope](../images/tutorials/synth-3.webp)

Tap a key and let go. The note hangs in the air.

## What you've made

A real synth, wired the way real ones are: something to play, something that sounds, a filter, something that moves the
filter, and a room.

Try these:

- The LFO's **Waveform** on *square*. It chops instead of sliding.
- The LFO's **Frequency** at 6, or at 0.2.
- Another instrument on the Synth. *Warm Pad* in a big room is another world.

## Next

- [A beat that plays itself](beat.md) gives you something to play along to.
- [The Control Panel](../guide/control-panel.md) turns this into a page of knobs.
