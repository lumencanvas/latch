# Words you'll meet

LATCH borrows words from film, music and engineering. Here they are in plain English. You don't need to learn them: come
back when one trips you up.

## The basics

| Word | What it means |
|---|---|
| **Node** | A box that does one job. |
| **Wire** | Carries what one node makes to another. |
| **Port** | A dot on a node's side. Left is what it takes, right is what it gives. |
| **Flow** | Nodes and wires together. What you make in LATCH. |
| **Canvas** | The space you put nodes on. |
| **Preset** | Settings somebody chose already, so you can start from something good. |

## Numbers and movement

| Word | What it means |
|---|---|
| **LFO** | A number that swings up and down for ever, like a hand turning a knob back and forth. Used to make things move. The letters are *low frequency oscillator*. [Make it move](../tutorials/make-it-move.md) shows one. |
| **Frequency** | How often something happens. |
| **Hz** (hertz) | Times a second. 2 Hz is twice a second. 0.1 Hz is once every ten seconds. |
| **Waveform** | The shape of a swing: smooth (*sine*), zigzag (*triangle*), on and off (*square*), or climb and drop (*sawtooth*). |
| **Amplitude** | How big a swing is. |
| **Range** | The lowest and highest a number goes. An LFO's is -1 to 1. |
| **Map Range** | Stretches a number from one range to fit another. **Remap** does the same, and won't go past the ends. |
| **Trigger** | A tap on the shoulder: *now!* A beat or a button gives one. |
| **Gate** | On for as long as something is held, like a doorbell. |
| **Smoothing** | Takes the jitter out of a number, so it glides. |

## Pictures

| Word | What it means |
|---|---|
| **Texture** | A picture, or one frame of a video, that effects can work on. |
| **Shader** | A tiny program that paints a picture, very fast. |
| **FX** | An effect: picture in, changed picture out. |
| **Feedback** | Drawing the last picture again under the new one. It leaves trails. |
| **Blend** | Putting two pictures on top of each other. |
| **Screen** | A way to blend that adds light to light, so black disappears. |
| **Dither** | Making many colours out of a few, with dots. |
| **CRT** | An old, curved television. |
| **Tracking** | Finding something in a picture, such as a hand, and saying where it is. |
| **x** and **y** | How far across, and how far up or down. |

## Sound

| Word | What it means |
|---|---|
| **Synth** | An instrument that makes sound from electricity. |
| **Note** | Which key. In LATCH it's a number, and 60 is the middle of a piano. `c4` is another way to write it. |
| **Oscilloscope** | Draws a sound, or any number, as a line. |
| **Filter** | Lets part of a sound through and holds the rest back. |
| **Cutoff** | Where a filter stops letting sound through. Low is muffled, high is bright. |
| **Resonance** | How much a filter whistles at its cutoff. |
| **Reverb** | The echo of a room. |
| **Attack** and **release** | How slowly a sound starts, and how long it takes to go after you let go. |
| **Chord** | Several notes at once. |
| **BPM** | Beats per minute: how fast the music is. |
| **Bar** | Usually four beats. Most patterns repeat every bar. |
| **Kick, snare, hat** | The low thump, the crack, and the *tss tss* of a drum kit. |
| **Spectrum** | A sound split up from its deepest part to its highest. |
| **Mixer** | Joins several sounds into one, each with its own volume. |

## 3D

| Word | What it means |
|---|---|
| **Scene** | The place 3D things are in. |
| **Camera** | Where you're looking from. |
| **Render** | To turn the scene into a flat picture you can see. |
| **Torus** | A ring, like a doughnut. |
| **Transform** | Where a thing is, how it's turned, and how big it is. |
| **Material** | What a surface is made of: metal, plastic, chalk. |
| **Roughness** | How blurry the reflections are. 0 is a mirror. |
| **Environment** | What's all around the scene, for shiny things to reflect. |
| **Instances** | Many copies of one thing. |
| **Bloom** | A glow around bright things. |
| **Orbit** | A camera that circles something and keeps looking at it. |
| **Yaw** and **pitch** | Turning left and right, and tilting up and down. |

## Between screens

| Word | What it means |
|---|---|
| **CLASP** | A way for programs to tell each other things while they run. |
| **Relay** | The post office in the middle that passes messages along. |
| **Address** | The name on a message, such as `/purple-otter-42/spin`. Whoever listens for it, hears it. |
| **Subscribe** | To listen at an address. |
| **Room** | A name that video senders and watchers share. |

## See also

- [How a flow works](how-a-flow-works.md), for what the colours of the dots mean.
- [Every node](../nodes/README.md), for what each one does.
