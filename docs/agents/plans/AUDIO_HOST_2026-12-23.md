# The audio host: `latch run` plays the audio graph (N6 step 5, 2026-12-23)

Every audio node is native (N6, `N6_AUDIO_2026-12-17.md`), but only as the calls it makes:
`Net::audio_new`, `audio_connect`, `audio_set`, `audio_call`, `kernel_post` and the rest are
no-ops on a live host. So the 34 shipped flows that use Audio Output run silent natively, and
every analyser reads silence (Sound City's towers stand still). Nothing here waits on a decision:
route B (bellows' C++ through FFI, output through cpal) was decided on 2026-12-16, and the kernel
is native and sample-exact (`latch-audio`).

## The engine: `web-audio-api` 1.8.0

A Rust implementation of the Web Audio spec (MIT, orottier/web-audio-api-rs; the engine behind
IRCAM's `node-web-audio-api`), playing through cpal. It has what the host needs underneath Tone:
the context and its graph, `AudioParam` automation, Oscillator (and `PeriodicWave`), BiquadFilter,
IIRFilter, Gain, Delay, Convolver, DynamicsCompressor, WaveShaper, Panner (HRTF and equal-power),
StereoPanner, ConstantSource, AudioBufferSource, Analyser, MediaStreamAudioDestination,
`decodeAudioData` (WAV, MP3, Ogg, FLAC, M4A through symphonia), AudioWorklet processors written in
Rust, and an `OfflineAudioContext`. Writing a Web Audio engine of our own would be months; this
one is spec-tested.

## Where it goes

- `latch-net` feature `audio`, as `camera` and `speech` are: `live_audio.rs` (the context, names,
  connections, reads) and `live_audio/tone.rs` (each Tone node built as Tone builds it). Off for
  wasm32.
- `latch-cli` feature `audio`: `latch run` plays to the default output. The speakers need no
  permission; the microphone does, so the host refuses it (`NotAllowedError`, the browser's
  refusal) until he says otherwise.
- The replay's harness keeps its own fake (`latch-nodes/tests/common/net.rs`): the host is not
  what the replay checks.

## The contract

`tests/helpers/fakeAudio.ts`'s calls, as the native nodes make them. "The Tone nodes keep what
they're given as given: Tone's own conversions are the host's", so each Tone node is built from
Tone 15's source (`node_modules/tone/build/esm`), its units and defaults included.

The kinds the recordings make (count of `audioNew` across `native/vectors`), and their builds:

| Kind | Made | Built as Tone builds it |
| --- | --- | --- |
| Gain, `gain` | 8285, 98 | GainNode (Tone's in gain or decibels as constructed) |
| Meter | 4595 | Analyser, RMS with Tone's smoothing (0.8), dB or normal range |
| PanVol | 3980 | StereoPanner then a Volume (gain in dB, mute) |
| `worklet` | 3559 | LATCH's processors: the audio tap, the Looper, Audio Code |
| Filter | 1425 | BiquadFilters in series by rolloff (−12/−24/−48/−96: 1, 2, 4, 8) |
| Panner3D | 1124 | PannerNode, its position and orientation params |
| WaveShaper | 522 | WaveShaperNode, a mapping function's curve (1024 points) or an array |
| Follower | 522 | Abs (a WaveShaper) then a one-pole IIR by its smoothing |
| `analyser` | 429 | AnalyserNode |
| Oscillator | 383 | OscillatorNode, partials as a PeriodicWave, phase |
| AmplitudeEnvelope | 354 | Tone's Envelope (its curves) on a Gain |
| FeedbackDelay | 254 | Delay with a feedback Gain, wet/dry CrossFade |
| Compressor | 223 | DynamicsCompressorNode |
| Noise | 200 | a looping AudioBufferSource of white, pink or brown noise |
| Distortion | 185 | WaveShaper of Tone's curve, oversampled, wet/dry |
| Signal | 184 | ConstantSource driving what it's connected to |
| BitCrusher | 175 | Tone's bit-crusher processor (a worklet in Rust), wet/dry |
| FFT | 149 | Analyser, frequency data in dB or normal range |
| Reverb | 126 | Convolver of Tone's generated impulse (noise, decay, pre-delay) |
| `kernel` | 84 | bellows: `latch_audio::Kernel` in a worklet processor, posts through its port |
| MediaElementSource | 319 | a `<video>`'s sound: silent until a host plays files |
| MediaStreamDestination | 39 | MediaStreamAudioDestination (Record Audio, the capture) |
| Player | 29 | AudioBufferSources as Tone's Player keeps them (loop, rate, fades, reverse) |
| UserMedia, MediaStreamSource | 15, 6 | the microphone: refused for now |
| PeriodicWave | 10 | PeriodicWave |
| Waveform | 7 | Analyser, time-domain data |

## The check

The replay can't check a live host, so each Tone node gets a Chrome check, as the models do: the
same graph rendered offline (an `OfflineAudioContext`, a fixed seed where Tone draws noise) by
Tone in Chrome (a page under `tests/audio/`, through Claude in Chrome) and by the host, compared
by the RMS and peak of the difference, held to measured numbers. The kernel is already
sample-exact against bellows.wasm, so its check is that it reaches the output. `latch run --wav
<file>` writes what the destination played (offline, frame by frame), so a flow's sound can be
compared without listening.

## Order

1. The context, names and connections; Gain, `gain`, Signal, Oscillator, PeriodicWave; the reads
   (`analyser`, Meter, FFT, Waveform): Sound City's towers move, a synth sounds.
2. bellows' kernel as a worklet: the bellows flows play.
3. Filter, PanVol, Panner3D, WaveShaper, Follower, AmplitudeEnvelope, FeedbackDelay, Compressor,
   Noise, Distortion, BitCrusher, Reverb.
4. Player and `audio_decode`.
5. The worklets of LATCH's own: the tap (`audio_blocks`), the Looper's processor ported from
   `services/audio/looper.ts`, Audio Code (JavaScript on the audio thread: later, and it says so).
6. `--wav`, and the flows by count.

## Progress

**Step 1 (2026-12-23):** `latch-net/src/live_audio.rs`, `latch run` built with `--features audio`.
The context, names and connections (a node, `master`, `destination`, a param such as `a5.gain`),
Gain, Signal, Oscillator, PeriodicWave, and the readings (the context's analyser as a waveform
and its byte frequencies, Meter as Tone reads it, FFT, Waveform); every other kind passes its
input through, every other source is silent. `--wav <file>` plays to no device (the spec's
`"none"` sink) through a pass-through worklet between the master and the destination that keeps
what passes, written as 32-bit float stereo when the run ends. A 440 Hz sine at −6 dB into Audio
Output at +1 dB measures 440.0 Hz at peak 0.4499 (0.501 × 1.122 × the master's 0.8), and Audio
Analyzer reads −8.97 dB on it (−9.03 expected from the oscillator alone, Tone's smoothing).
Two traps: an online context builds its HRTF database as it's made, about 5 s unoptimised, so the
engine and its DSP crates build at `opt-level = 3` in dev too (the workspace's `Cargo.toml`); and
a `MediaStreamAudioDestinationNode` isn't pulled by the renderer (nothing reads its output), so
the capture is a worklet in the destination's path instead.

**Step 2 (2026-12-23):** bellows' kernel is `latch_audio::kernel::Kernel` in a worklet processor,
as `bellows-kernel` runs it (the frame locked to the context's, the master on output 0, direct
inputs and outputs past it, each posted message parsed with `Message::from_value` and applied as
it arrives). The kernel is made on the main thread (one at a time, as the module allows). Endless
Melody plays (`--wav`: notes and their decays over five seconds). Trap: it routes a channel out
of a direct output and back into a direct input, a cycle the spec mutes without a DelayNode, and
web-audio-api does; Chrome plays it, the worklet reading its own previous block. Each kernel input
goes through a DelayNode of 0, held to one quantum inside a cycle, so the host does the same.

**Step 3 (2026-12-23):** Tone's effects, built as Tone builds them: Filter (one biquad, since
nothing sets a rolloff), PanVol, Panner3D, WaveShaper, Follower (Abs into a one-pole IIR),
AmplitudeEnvelope (Tone's attack, decay and release curves on a Gain), Compressor (its
`reduction` read), Noise (Tone's white, pink and brown buffers, looped), and the wet/dry Effects
(FeedbackDelay, Distortion, BitCrusher as a worklet, Reverb with Tone's impulse response) behind
CrossFade's equal-power fade. web-audio-api sets a WaveShaper's curve, an IIR's coefficients and a
buffer source's buffer only once, so those sit in a `Slot` between two Gains and are replaced
whole. Of the 37 recorded gallery flows with an Audio Output, the eleven
measured (Melody Synth, Orbiting Sound, Pattern Garden, Crushed Strings, Loop Station, Sound City,
Year of Weather, Comet Dodge, Rule 110 Garden, Bellows Progression, Frutiger Aero) all play,
peaks 0.05 to 0.40, no NaN. Not yet compared with Chrome.

**Step 4 (2026-12-23):** Player (Tone's: one source at a time, a new one at each start or restart
from the offset given, loop points and rate carried to it, the buffer flipped in place when
Reverse changes) and `Net::audio_decode`: symphonia through web-audio-api's
`decode_audio_data_sync` on an OfflineAudioContext at the rate asked, so it resamples as Chrome
does. A looped 0.5 s 220 Hz WAV from a `data:` URL plays at 220 Hz, peak 0.293 (its 0.366 × the
master's 0.8). One difference: 22050 frames at 44.1 kHz resample to 24001 at 48 kHz where Chrome
gives 24000, so Duration reads 0.50002.

**Step 5, first half (2026-12-23):** LATCH's own worklets, as Rust processors: the audio tap
(blocks of 1024 while something feeds it: Chrome gives an unconnected worklet no input channels,
so the host tracks what feeds each one), the PCM tap (blocks of 4096, silence counted, flushed on
stop) and the Looper (services/audio/looper.ts line for line, its reports posted back). Loop
Station records, closes on the bar at 9.6 s and plays it back; its Loudness reads −23 LUFS
integrated. Audio Code and bellows' voice probe are still silent.

**Step 5, Audio Code (2026-12-23):** `latch_core::net::AudioScript`, implemented by latch-code's
`audio_code` (the user's `process` in a QuickJS runtime of its own, compiled through the same
`new Function` wrapper, called bare, state fresh at each compile, output NaN-to-silence and held
to ±1, errors posted as `{ error }`), given to the live host by `latch run`
(`with_audio_scripts`), since latch-net can't depend on latch-code. P1–P4 are k-rate, set from the
main thread. One difference: a block may run 50 ms at most; past it the code stops with an error,
where Chrome's audio thread would hang. Crushed Strings plays through it (no error; its Loudness
reads −18.5 LUFS integrated). bellows' voice probe (Singer's) is still silent.
