# Visuals that move to music

In this tutorial we'll make a pattern that jumps with the bass and turns with the tune, the way the screens
behind a DJ do.

You need headphones or speakers, and to have done [Your first picture](first-picture.md).

![A green and blue kaleidoscope, with the star in its middle split into three colours by a bass note](../images/tutorials/music-visuals.webp)

[Open the finished flow](https://latch.design/?example=tutorial-music-visuals).

## 1. Make the picture

1. Press **+** for an empty flow.
2. Put down a **Shader**, a **Kaleidoscope FX**, an **RGB Shift FX** and a **Main Output**, in a row.
3. Wire them left to right: **Texture** to **Source** each time, then into Main Output.
4. On the Shader, choose the Preset **voronoi**.
5. Press **Play**.

![Shader, Kaleidoscope FX, RGB Shift FX and Main Output in a row](../images/tutorials/music-visuals-1.webp)

You should see coloured cells, folded into a star. It moves, but it can't hear anything yet.

## 2. Make some music

A **Bellows Workstation** is a whole band in one node. It writes a song from a few words you type.

1. Drop one below the Shader. Leave room: it's tall.
2. In **Seed**, type `my first show`. For **Style**, choose **House**.
3. Drop an **Audio Output** to the right of it, and wire **Audio** to **Audio**. Sound wires are green.

You should hear drums, a bass and chords.

> No sound? If **Enable Audio** is showing in the bar at the bottom, press it. Browsers keep quiet until you
> click something.

Press **New seed** for another song. Type `my first show` to have this one back: the same words always make the
same song.

## 3. Listen to it

1. Drop an **Audio Analyzer** beside the Audio Output.
2. Wire the Workstation's **Audio** to it as well. One dot can feed as many wires as you like.
3. Click the Analyzer and set **Smoothing** to 0.6 in the panel on the right.

The Analyzer turns sound into numbers: **Bass**, **Mid** and **High** say how loud each part is right now.

To see one, wire **Bass** to a **Monitor**. With this song it bounces between about 0.4 and 0.8.

## 4. Bass splits the colours

1. Drop a **Remap** to the right of the Analyzer.
2. Wire the Analyzer's **Bass** to its **Value**.
3. Wire its **Result** to the RGB Shift's **Amount**.
4. Set **In Min** to 0.4, **In Max** to 0.8, **Out Min** to 0 and **Out Max** to 0.08.

You should see the colours jump apart on every kick.

Notice where the numbers came from. In Min and In Max are what you saw on the Monitor. Out Min and Out Max are
what looks good on the slider.

## 5. The tune turns the pattern

Do it again, for the middle of the sound.

1. Drop a second **Remap** below the first.
2. Wire the Analyzer's **Mid** to its **Value**, and its **Result** to the Kaleidoscope's **Rotation**.
3. Set **In Min** to 0.15, **In Max** to 0.6, **Out Min** to 0 and **Out Max** to 1.5.

![The finished flow: the picture along the top, the band and its analyzer below, and two Remaps between them](../images/tutorials/music-visuals-2.webp)

Press the full-screen button at the bottom of Main Output, and turn it up. Escape brings you back.

## What you've made

An audio-reactive visual. The recipe never changes: sound, Analyzer, Remap, anything with a slider.

Try these:

- Wire **High** to something. Hi-hats are good at making small things flicker.
- Use your own song: swap the Workstation for an **Audio Player**.
- Use the room: swap it for an **Audio Input**, which listens to your microphone. Leave out the Audio Output,
  or it will howl.
- If your picture hardly moves, or never stops, look at the number on a Monitor and change **In Min** and
  **In Max** to match.

## Next

- [A beat that plays itself](beat.md) makes the music by hand.
- [A city that dances](3d-4-music.md) does this in 3D.
