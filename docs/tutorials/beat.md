# A beat that plays itself

We'll write a slow, head-nodding beat: kick, snare, hats, and two chords going round. Each part
is a line of text. If you can type `c2 ~ [c2 c2] ~`, you can write drums.

You need headphones or speakers, and to have done [Your first sound](first-sound.md).

[Open the finished flow](https://latch.design/?example=tutorial-beat).

## 1. One drum

1. Press **+** for an empty flow.
2. Put down a **Metronome**, a **Note Pattern**, a **Bellows Instrument** and an **Audio Output**, left to right.
3. On the Metronome, set **BPM** (beats per minute) to 84 and **Subdivision** to **1/4**.
4. Wire the Metronome's **Beat** to the pattern's **Step**.
5. Wire the pattern's **Note** to the instrument's **Note**, and its **Trigger** to the instrument's **Trigger**.
6. Wire the instrument's **Audio** to the Audio Output.
7. Click the instrument. Leave **Preset** on *Manual*, and set **Engine** to **Kick**.
8. Click the pattern. Set **Pattern** to `c2 ~ [c2 c2] ~` and **Steps per Cycle** to 16.
9. Press **Play**.

You should hear *boom, boom-boom*, over and over. That's a *kick*, the biggest drum.

![Metronome, Note Pattern, Bellows Instrument and Audio Output in a row, with the pattern's dots named](../images/tutorials/beat-1.webp)

Read the pattern like this:

- The line is one *bar*: four beats. Everything in it gets an equal share. Four things, so each gets one beat.
- `c2` is a low note. `~` is a rest.
- `[c2 c2]` squeezes two notes into one share.

The Metronome ticks sixteen times a bar, which is why **Steps per Cycle** is 16.

## 2. A snare to answer it

A *snare* is the drum that cracks. An Audio Output takes one wire, so with two drums we need a **Mixer**.

1. Click the green wire and press Delete. Drop a **Mixer** before the Audio Output, and wire its **Audio** out.
2. Wire the kick to the Mixer's **In 1**.
3. Click the kick's Note Pattern and press ⌘D (Ctrl+D) to copy it. Do the same with its instrument.
4. Wire the copies the same way: **Beat** to **Step**, **Note** to **Note**, **Trigger** to **Trigger**, and
   **Audio** to the Mixer's **In 2**.
5. Set the new pattern to `~ c3 ~ c3`, and the new instrument's **Engine** to **Snare**.

![One Metronome feeding two patterns and two instruments, joined by a Mixer](../images/tutorials/beat-2.webp)

Boom, *clap*, boom-boom, *clap*. That's a beat.

## 3. Hats

Hats are the *tss tss tss* on top.

1. Copy a pattern and an instrument again, and wire them to **In 3**.
2. Set the pattern to `c4*8`, and the **Engine** to **Hat**.
3. Turn the Mixer's third **Level** down to 0.4.

![Three patterns and three instruments, all going into the Mixer](../images/tutorials/beat-3.webp)

`*8` means eight times in the space of one.

Now go to the Metronome and drag **Swing** to 20. Every other tick comes a little late. It stops sounding like a
machine.

## 4. Chords

1. Copy a pattern once more. This time drop a **Poly Voice** after it: a synth that can play several notes at once.
2. Wire **Beat** to **Step**, the pattern's **Notes (chord)** to **Notes**, and **Trigger** to **Trigger**.
3. Wire its **Audio** to the Mixer's **In 4**.
4. Set the Poly Voice's **Preset** to **Keys · Dx Epiano**.
5. Set the pattern to `<[c4,eb4,g4,bb4] [ab3,c4,eb4,g4]>`.

You should hear a warm electric piano, changing chord every bar.

- Commas mean *together*: `[c4,eb4,g4,bb4]` is four notes at once, a chord.
- `<one two>` takes turns: one this bar, two the next.

![The finished flow: one Metronome feeding four Note Patterns, four instruments, a Mixer and an Audio Output](../images/tutorials/beat-4.webp)

## What you've made

A song that never ends, from four lines of text. Leave it running and change a line: it changes on the spot.

Try these:

- Kick: `c2 ~ ~ c2 ~ c2 ~ ~`. Eight shares now, so each is half as long.
- Snare: `~ c3 ~ [c3 c3]`.
- **BPM** at 140, and **Swing** at 0. It's a different party.
- Play over it, with [the synth](synth.md) wired to the same speakers through a second
  Mixer.

## Next

- [Visuals that move to music](music-visuals.md): put the Mixer's **Audio** where that tutorial has the Workstation.
- [Note Pattern](../nodes/audio.md#note-pattern) lists everything a pattern can say.
