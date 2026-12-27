# Audio Category

> Audio synthesis, processing, and analysis using Web Audio API in LATCH.

**Category Color:** Green (`#22C55E`)
**Icon:** `music`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## 3D Panner

Places a sound in 3D space around the listener, quieter with distance.

### Info

Puts a sound at a point in 3D space. It is heard from the listener: by default at the origin facing −Z, or from a 3D Camera with Audio listener turned on, so a sound attached to a moving 3D object pans and fades as the camera moves. HRTF panning is convincing on headphones, including above and behind; it gets quieter beyond "Full volume within", faster with more Rolloff.

**Tips:**
- Wire the same X, Y and Z into a 3D object's transform so the sound comes from the object.
- Two LFOs (sine and cosine) into X and Z circle a sound around your head.
- Use headphones for HRTF; on speakers Equal power is clearer.

**Works well with:** [Camera 3D](./3d.md#camera-3d), [Transform 3D](./3d.md#transform-3d), [LFO](./timing.md#lfo), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `panner-3d` |
| **Icon** | `orbit` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | 3d, spatial, panner, hrtf, binaural, surround, position, distance, spat, audio 3d |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `x` | `number` | X: Right of the listener (default listener: the origin, facing −Z) |
| `y` | `number` | Y: Above |
| `z` | `number` | Z: Behind (negative is in front) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `x` | `number` | `0` |  | X |
| `y` | `number` | `0` |  | Y |
| `z` | `number` | `-1` |  | Z |
| `model` | `select` | `HRTF` | `HRTF`, `equalpower` | Panning: HRTF: realistic on headphones, including above and behind. Equal power: a simple left/right pan, lighter on the CPU. |
| `rolloff` | `slider` | `1` | 0 – 4, step 0.05 | Rolloff: How fast it gets quieter with distance |
| `refDistance` | `number` | `1` | 0.01 – …, step 0.1 | Full Volume Within |

---

## Audio Analyzer

Analyze audio levels and frequencies

### Info

Splits an incoming audio signal into level, bass, mid, and high frequency bands as numeric outputs. Use it to drive visuals, animations, or any parameter that should react to sound.

**Tips:**
- Increase smoothing (up to 0.99) for slower, more stable readings; decrease it for snappier response. At 1 the readings would never change, so 0.99 is the limit.
- Map the bass output to scale or brightness for kick-driven visual effects (with Bands on Musical, Bass is the kick and the bass line).
- Place this after a gain node to control the analysis input level independently of the output volume.
- Attack and Release turn Level into an envelope follower: a short attack with a long release gives a level that jumps on hits and decays smoothly.

**Works well with:** [Audio Player / Sampler](#audio-player--sampler), [Gain](#gain), [Oscillator](#oscillator), [Beat Detect](#beat-detect)

| Property | Value |
|----------|-------|
| **ID** | `audio-analyzer` |
| **Icon** | `bar-chart-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `level` | `number` | Level |
| `bass` | `number` | Bass |
| `mid` | `number` | Mid |
| `high` | `number` | High |
| `spectrum` | `data` | Spectrum (32 bands, 0–1) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `bands` | `select` | `wide` | `music`, `wide` | Bands: Where Bass, Mid and High split. Musical: Bass under 250 Hz (kick, bass line), Mid to 4 kHz (voices, chords), High to 16 kHz (hats, air). Wide: Bass is the bottom tenth of the spectrum (to about 2.4 kHz, so voices and most instruments land in it), Mid to half, High the rest. New Audio Analyzers start on Musical; Wide is how the bands split before 1.15, which flows and presets saved before then keep. |
| `smoothing` | `number` | `0.8` | 0 – 0.99, step 0.01 | Smoothing |
| `attack` | `number` | `0` | 0 – 5, step 0.005 | Attack (s): How fast Level rises (an envelope follower; 0 = instantly) |
| `release` | `number` | `0` | 0 – 10, step 0.01 | Release (s): How slowly Level falls back (0 = instantly) |

<!-- notes: audio-analyzer -->
### Implementation
Uses Web Audio `AnalyserNode.getByteFrequencyData()`:
- Bass: 20-250 Hz bands
- Mid: 250-4000 Hz bands
- High: 4000-20000 Hz bands
- Level: RMS of all bands
<!-- /notes -->

---

## Audio Code

Write your own audio effect or sound generator in JavaScript, running sample by sample.

### Info

Your own DSP in JavaScript. Define process(input, output, params): it runs on every block of 128 samples in the audio thread, with the incoming sound in input, the result written to output, and P1–P4 (wired numbers or the controls) in params. Keep values between blocks in params.state, for filters, phases and delays. A mistake shows in Error and silences the node until you fix it; output is limited to ±1 so a bug can't blast your speakers. Like the Function node, it runs code: a flow imported from a file asks before its code runs.

**Tips:**
- No input wired? Generate sound: a sine is output[ch][i] = Math.sin(2 * Math.PI * 220 * (params.frame + i) / params.sampleRate).
- A one-pole lowpass: state.y = (state.y ?? 0) + params.p1 * (x - state.y).
- Keep it fast: it runs about 375 times a second, and a slow loop glitches all audio.

**Works well with:** [Audio Input](./inputs.md#audio-input), [Oscillator](#oscillator), [Audio Output](#audio-output), [Slider](./inputs.md#slider), [LFO](./timing.md#lfo)

| Property | Value |
|----------|-------|
| **ID** | `audio-code` |
| **Icon** | `audio-waveform` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [code](./code.md) |
| **Tags** | audio code, audioworklet, dsp, gen~, custom effect, javascript, synthesis, code, waveshaper, filter |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `p1` | `number` | P1 |
| `p2` | `number` | P2 |
| `p3` | `number` | P3 |
| `p4` | `number` | P4 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `code` | `code` | *(code, 12 lines)* |  | Code |
| `p1` | `number` | `0` |  | P1 |
| `p2` | `number` | `0` |  | P2 |
| `p3` | `number` | `0` |  | P3 |
| `p4` | `number` | `0` |  | P4 |

---

## Audio Features

Measures how a sound sounds: bright or dark, tone or noise, and when each new hit lands.

### Info

Listens to a sound and describes it, sample-accurately: Brightness (where its energy sits, in Hz), Noisiness (tone versus hiss), Rolloff, Zero crossings, a Timbre fingerprint (MFCC) for classifiers, and an Onset trigger on each new hit or note. Unlike Audio Analyzer's bands, these follow what the sound is like rather than how loud it is.

**Tips:**
- Onset into a Counter or a visual trigger catches every drum hit or plucked note.
- Map Brightness to colour: dark sounds warm, bright sounds cool.
- Timbre (MFCC) into a classifier tells sounds apart (a clap from a snap).

**Works well with:** [Audio Input](./inputs.md#audio-input), [Audio Analyzer](#audio-analyzer), [Beat Detect](#beat-detect), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `audio-features` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | audio features, spectral centroid, brightness, flatness, rolloff, zcr, onset, mfcc, timbre, meyda, descriptors, analysis |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `brightness` | `number` | Brightness (Hz): Spectral centroid: where the sound's weight sits, in Hz. Higher is brighter. |
| `noisiness` | `number` | Noisiness: Spectral flatness: 0 for a pure tone, near 1 for noise. |
| `rolloff` | `number` | Rolloff (Hz): Spectral rolloff: the frequency below which 85% of the sound lies. |
| `zcr` | `number` | Zero Crossings: Zero-crossing rate per sample (0–1): high for hiss and noisy sounds. |
| `onset` | `trigger` | Onset: Fires on each new note or hit (spectral-flux onset detection). |
| `onsetStrength` | `number` | Onset Strength: How much the spectrum just changed (spectral flux), roughly 0–1. |
| `mfcc` | `array` | Timbre (MFCC): 13 mel-frequency cepstral coefficients: a fingerprint of the sound's colour, for classifiers. |

### Controls

None.

---

## Audio Output

Output audio to speakers

### Info

Routes audio to the system speakers or headphones. This is the final destination node in any audio chain. Volume is set in decibels and a mute toggle silences output without disconnecting the graph.

**Tips:**
- Start with the volume at -12 dB or lower to avoid unexpected loud output.
- Use the mute toggle for quick A/B testing without tearing down connections.
- Only one audio output node is needed per patch; connect a gain node before it for master volume control.

**Works well with:** [Gain](#gain), [Reverb](#reverb), [Filter](#filter), [Audio Player / Sampler](#audio-player--sampler)

| Property | Value |
|----------|-------|
| **ID** | `audio-output` |
| **Icon** | `volume-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [outputs](./outputs.md) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `volume` | `number` | `0` |  | Volume (dB) |
| `mute` | `toggle` | `false` |  | Mute |

<!-- notes: audio-output -->
### Implementation
Connects input audio node to the Web Audio `AudioContext.destination` through a gain node for volume control.
<!-- /notes -->

---

## Audio Player / Sampler

Plays a sound file, or records from an input, with loop points, reverse, scrubbing and pitch.

### Info

Plays a sound file from a URL, or a sound recorded into it from the Record from input. Loop a section between Loop start and Loop end, play it backwards, jump with Position, change Speed, and change Pitch without changing speed. Position outputs where playback is, for visuals that follow the sound.

**Tips:**
- Enable loop for continuous background music or ambient sound beds.
- Wire a microphone into Record from and fire Record twice to sample a phrase, then loop and pitch it.
- An LFO into Position scratches through the clip.
- Use the playing and duration outputs to synchronize other nodes with the audio timeline.
- Check the error output to detect broken URLs or unsupported formats.

**Works well with:** [Audio Output](#audio-output), [Gain](#gain), [Audio Analyzer](#audio-analyzer), [Reverb](#reverb), [Beat Detect](#beat-detect)

| Property | Value |
|----------|-------|
| **ID** | `audio-player` |
| **Icon** | `play-circle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [inputs](./inputs.md) |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL |
| `play` | `trigger` | Play |
| `stop` | `trigger` | Stop |
| `position` | `number` | Position: Jump to this point, 0 = start, 1 = end (when it changes) |
| `audio` | `audio` | Record from: Sound to record into the player |
| `record` | `trigger` | Record: Starts recording from Record from; fire again (or Stop) to finish |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `playing` | `boolean` | Playing |
| `duration` | `number` | Duration |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |
| `position` | `number` | Position: Where playback is, 0–1 |
| `recording` | `boolean` | Recording |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `url` | `text` | `""` |  | URL |
| `loop` | `toggle` | `false` |  | Loop |
| `autoplay` | `toggle` | `false` |  | Autoplay |
| `volume` | `slider` | `0` | -40 – 6, step 1 | Volume (dB) |
| `playbackRate` | `slider` | `1` | 0.5 – 2, step 0.1 | Speed |
| `pitch` | `slider` | `0` | -12 – 12, step 1 | Pitch (semitones): Changes pitch without changing speed (worked out once per setting; clips up to a minute) |
| `reverse` | `toggle` | `false` |  | Reverse |
| `loopStart` | `number` | `0` | 0 – …, step 0.01 | Loop Start (s) Shown when `loop` is `true`. |
| `loopEnd` | `number` | `0` | 0 – …, step 0.01 | Loop End (s): 0 = the end of the clip Shown when `loop` is `true`. |

<!-- notes: audio-player -->
### Implementation
Uses `fetch()` to load audio, `AudioContext.decodeAudioData()` to decode, and `AudioBufferSourceNode` for playback.
<!-- /notes -->

---

## Audio to MIDI

Hears the notes (and drum hits) in a recording and writes them as MIDI, on your machine

### Info

Listens to a recording and writes down what it hears as MIDI: the notes (Spotify's Basic Pitch, running on your machine; a 230 KB model fetched once), the drum hits (kick, snare, hat), or both, with the tempo. Pick a recording (or a URL) and press Convert. The notes come out as an array and as a .mid file, added to your files (File goes straight into MIDI File Player) or downloaded. Works best on one instrument at a time: run a song through Split Stems first and save a stem, or record a part with Audio Player.

**Tips:**
- Wire File into MIDI File Player and press its Play: hear the notes on a synth, or send them to a MIDI device.
- Listen for Drums on a drum part (Split Stems' Drums, saved): on other sounds it hears hits in every attack.
- Hummed or sung melodies work: set Detail to Tight to skip breaths and slides.
- Set Tempo when you know it: the .mid lines up with your DAW's grid.

**Works well with:** [MIDI File Player](./connectivity.md#midi-file-player), [Split Stems](#split-stems), [Audio Player / Sampler](#audio-player--sampler), [Synth](#synth), [MIDI Output](./connectivity.md#midi-output)

| Property | Value |
|----------|-------|
| **ID** | `audio-to-midi` |
| **Icon** | `file-music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [ai](./ai.md) |
| **Tags** | audio to midi, transcribe, transcription, basic pitch, pitch, notes, melody, drums, midi, convert, ai, music |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL: An audio file on the web; overrides the file |
| `convert` | `trigger` | Convert |
| `save` | `trigger` | Save: Download the last .mid |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `notes` | `array` | Notes: Each note: time and duration in seconds, note (60 = middle C), velocity 0–1 |
| `drums` | `array` | Drums: Each hit, as Notes, with drum: kick, snare, hat or tom |
| `file` | `string` | File: The .mid in your files (into MIDI File Player's File) |
| `bpm` | `number` | BPM: The tempo found (or the one you set) |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | Recording |
| `url` | `text` | `""` |  | or URL |
| `listen` | `select` | `notes` | `notes`, `drums`, `both` | Listen for |
| `detail` | `select` | `normal` | `tight`, `normal`, `loose` | Detail: Tight keeps only clear notes; Loose catches quiet and quick ones (and more mistakes) |
| `tempo` | `number` | `0` | 0 – 300, step 1 | Tempo: BPM for the file's grid; 0 finds it |
| `toAssets` | `toggle` | `true` |  | Add to My Files |
| `autoDownload` | `toggle` | `false` |  | Download |
| `name` | `text` | `""` |  | File Name |

---

## Beat Detect

Detect beats and estimate BPM

### Info

Analyzes an audio signal to detect rhythmic beats and estimate the tempo in BPM. Outputs a trigger on each detected beat, the current BPM estimate, and the instantaneous energy level.

**Tips:**
- Lower sensitivity to reduce false triggers on complex, busy audio material.
- Increase min interval to reject double-triggers on fast transients.
- Connect the beat trigger to an envelope or visual parameter for beat-synced animations.

**Works well with:** [Audio Player / Sampler](#audio-player--sampler), [Audio Analyzer](#audio-analyzer), [Envelope (ADSR)](#envelope-adsr), [Gain](#gain)

| Property | Value |
|----------|-------|
| **ID** | `beat-detect` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | beat, beat detect, bpm, tempo, onset, kick, rhythm, audio reactive |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio (required) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `beat` | `trigger` | Beat |
| `bpm` | `number` | BPM |
| `energy` | `number` | Energy |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `sensitivity` | `slider` | `1.5` | 1 – 3, step 0.1 | Sensitivity |
| `minInterval` | `number` | `200` | 50 – 500 | Min Interval (ms) |
| `decayRate` | `slider` | `0.95` | 0.8 – 0.99, step 0.01 | Decay Rate |

<!-- notes: beat-detect -->
### Implementation
Uses energy-based beat detection:
1. Calculate instantaneous energy from frequency data
2. Compare to running average energy
3. Trigger beat when energy exceeds threshold
4. Track beat intervals to estimate BPM
<!-- /notes -->

---

## Bellows Beatbox

A human beatboxer from a physical model of the mouth: kicks, snares, hats, clicks and hummed bass from a step pattern

### Info

Beatboxing from the same articulatory voice that sings: an ejective kick (the larynx rising like a piston behind closed lips), pulmonic hats and snares, an inward snare drawn in through the mouth, tongue clicks, lip pops and a hummed bass line. Pick one of eight grooves or type your own step pattern, and pulse Play. The mouth outputs show the lips and jaw making every sound.

**Tips:**
- Turn on Loop for a continuous groove, or drive Play from a Metronome’s bar output to start it on the beat.
- In a custom pattern, m:43 hums MIDI note 43, so a bass line rides along with the drums.
- Any voice can beatbox; the beatboxer voice has a close microphone that hears the air of each kick.

**Works well with:** [Metronome](./timing.md#metronome), [Bellows Reverb](#bellows-reverb), [Bellows Dynamics](#bellows-dynamics), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-beatbox` |
| **Icon** | `mic` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, beatbox, drums, voice, vocal, percussion, rhythm |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Play |
| `stop` | `trigger` | Stop |
| `pattern` | `string` | Pattern |
| `bpm` | `number` | BPM |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `busy` | `boolean` | Playing |
| `done` | `trigger` | Done |
| `jaw` | `number` | Jaw Open (0–1) |
| `mouthOpen` | `number` | Lip Opening (0–1) |
| `lipRound` | `number` | Lip Rounding (0–1) |
| `lipWidth` | `number` | Lip Spread (0–1) |
| `nasal` | `number` | Nasal / Velum (0–1) |
| `voicing` | `number` | Voicing (0–1) |
| `tongueX` | `number` | Tongue X (cm) |
| `tongueY` | `number` | Tongue Y (cm) |
| `phoneme` | `string` | Phoneme (IPA) |
| `sounding` | `boolean` | Sounding |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `preset` | `select` | `boots-and-cats` | `boots-and-cats`, `four-on-the-floor`, `breakbeat`, `rimshot-shuffle`, `inward-snare`, `clicks-and-pops`, `hum-bass`, `psh-groove`, … (9) | Pattern |
| `pattern` | `text` | `B . t . | Pf . t .` |  | Custom Pattern: One step per sixteenth. B kick, t hat, tss open hat, Pf snare, K rimshot, ^K inward snare, ! click, P! lip pop, kch crash, ch closed hat, Psh snare, m hum (m:43 hums MIDI 43), . rest, \| bar, > accent. Shown when `preset` is ``. |
| `bpm` | `number` | `0` | 0 – 220, step 1 | BPM (0 = pattern’s own) |
| `swing` | `number` | `-1` | -1 – 0.75, step 0.01 | Swing: -1 uses the pattern’s own swing. |
| `repeat` | `number` | `1` | 1 – 16, step 1 | Repeats per Play |
| `loop` | `toggle` | `false` |  | Loop: Start again each time the pattern finishes. |
| `vel` | `number` | `0.8` | 0 – 1, step 0.01 | Intensity |
| `voice` | `select` | `beatboxer` | `narrator-male`, `narrator-female`, `child`, `bass`, `baritone`, `tenor`, `contralto`, `mezzo`, … (14) | Voice |
| `accent` | `select` | `general-american` | `general-american`, `canadian`, `californian`, `new-york`, `boston`, `inland-north`, `southern-us`, `received-pronunciation`, … (31) | Accent |
| `shape` | `select` | `neutral` | `neutral`, `smile`, `pout`, `operatic`, `belt`, `nasal`, `muffled`, `tense`, … (10) | Mouth Posture |
| `mouth` | `toggle` | `true` |  | Mouth Outputs: Read the jaw / lips / tongue as it plays (up to 8 voices at once). |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Bellows Delay

Stereo, tape (wow, flutter, saturation, hiss) and four-tap delays from bellowsjs

### Info

Echoes. Stereo Delay has separate left and right times with cross feedback for ping-pong. Tape Delay models a tape echo: wow and flutter wobble the pitch, saturation and tone darken each repeat, and feedback past 1.0 self-oscillates into a runaway. Multitap plays four taps with their own times and levels, smeared by Diffusion.

**Tips:**
- Set left and right times to different values (e.g. 0.25 and 0.375 s) for a wide stereo bounce.
- Tape Delay with Feedback near 1 and a little Wow makes dub-style washes.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Bellows Reverb](#bellows-reverb), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-delay` |
| **Icon** | `repeat` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, delay, echo, tape, dub |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `fx_delay_mix` | `number` | Mix (dry → wet) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `effect` | `select` | `delay` | `delay`, `tapeDelay`, `multitap` | Effect |
| `fx_delay_timeL` | `number` | `0.35` | 0.001 – 4, step 0.0001 | Time Left (s) Shown when `effect` is `delay`. |
| `fx_delay_timeR` | `number` | `0.5` | 0.001 – 4, step 0.0001 | Time Right (s) Shown when `effect` is `delay`. |
| `fx_delay_feedback` | `number` | `0.4` | 0 – 0.99, step 0.0001 | Feedback Shown when `effect` is `delay`. |
| `fx_delay_crossFeedback` | `number` | `0` | 0 – 1, step 0.001 | Cross Feedback Shown when `effect` is `delay`. |
| `fx_delay_damping` | `number` | `8000` | 200 – 20000, step 1 | Damping (Hz) Shown when `effect` is `delay`. |
| `fx_delay_mix` | `number` | `0.35` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `delay`. |
| `fx_tapeDelay_time` | `number` | `0.35` | 0.005 – 2, step 0.0001 | Time (s) Shown when `effect` is `tapeDelay`. |
| `fx_tapeDelay_feedback` | `number` | `0.45` | 0 – 1.1, step 0.001 | Feedback Shown when `effect` is `tapeDelay`. |
| `fx_tapeDelay_wow` | `number` | `0.3` | 0 – 1, step 0.001 | Wow Shown when `effect` is `tapeDelay`. |
| `fx_tapeDelay_flutter` | `number` | `0.15` | 0 – 1, step 0.001 | Flutter Shown when `effect` is `tapeDelay`. |
| `fx_tapeDelay_saturation` | `number` | `0.4` | 0 – 1, step 0.001 | Saturation Shown when `effect` is `tapeDelay`. |
| `fx_tapeDelay_tone` | `number` | `4500` | 500 – 15000, step 1 | Tone (Hz) Shown when `effect` is `tapeDelay`. |
| `fx_tapeDelay_hiss` | `number` | `0` | 0 – 1, step 0.001 | Hiss Shown when `effect` is `tapeDelay`. |
| `fx_tapeDelay_mix` | `number` | `0.35` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `tapeDelay`. |
| `fx_multitap_time1` | `number` | `0.125` | 0.001 – 2, step 0.0001 | Time 1 (s) Shown when `effect` is `multitap`. |
| `fx_multitap_time2` | `number` | `0.25` | 0.001 – 2, step 0.0001 | Time 2 (s) Shown when `effect` is `multitap`. |
| `fx_multitap_time3` | `number` | `0.375` | 0.001 – 2, step 0.0001 | Time 3 (s) Shown when `effect` is `multitap`. |
| `fx_multitap_time4` | `number` | `0.5` | 0.001 – 2, step 0.0001 | Time 4 (s) Shown when `effect` is `multitap`. |
| `fx_multitap_level1` | `number` | `1` | 0 – 1, step 0.001 | Level 1 Shown when `effect` is `multitap`. |
| `fx_multitap_level2` | `number` | `0.8` | 0 – 1, step 0.001 | Level 2 Shown when `effect` is `multitap`. |
| `fx_multitap_level3` | `number` | `0.6` | 0 – 1, step 0.001 | Level 3 Shown when `effect` is `multitap`. |
| `fx_multitap_level4` | `number` | `0.45` | 0 – 1, step 0.001 | Level 4 Shown when `effect` is `multitap`. |
| `fx_multitap_diffusion` | `number` | `0.4` | 0 – 1, step 0.001 | Diffusion Shown when `effect` is `multitap`. |
| `fx_multitap_mix` | `number` | `0.5` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `multitap`. |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows Dynamics

Compressor, limiter, noise gate and transient shaper from bellowsjs

### Info

Controls loudness over time. The Compressor evens out levels (Threshold, Ratio, Attack, Release, Makeup), the Limiter stops peaks going over a Ceiling, the Gate silences anything below its Threshold, and the Transient Shaper boosts or softens the attack and the sustain of each hit independently.

**Tips:**
- A compressor at Ratio 4 with Threshold around -18 dB glues a mix together.
- Put the Limiter last before Audio Output to keep a live patch from clipping.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Audio Output](#audio-output), [Gain](#gain)

| Property | Value |
|----------|-------|
| **ID** | `bellows-dynamics` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, compressor, limiter, gate, transient, dynamics |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `effect` | `select` | `compressor` | `compressor`, `limiter`, `gate`, `transient` | Effect |
| `fx_compressor_threshold` | `number` | `-18` | -60 – 0, step 0.01 | Threshold (dB) Shown when `effect` is `compressor`. |
| `fx_compressor_ratio` | `number` | `4` | 1 – 20, step 0.01 | Ratio Shown when `effect` is `compressor`. |
| `fx_compressor_knee` | `number` | `6` | 0 – 24, step 0.01 | Knee (dB) Shown when `effect` is `compressor`. |
| `fx_compressor_attack` | `number` | `0.01` | 0.0001 – 0.5, step 0.00001 | Attack (s) Shown when `effect` is `compressor`. |
| `fx_compressor_release` | `number` | `0.2` | 0.01 – 2, step 0.0001 | Release (s) Shown when `effect` is `compressor`. |
| `fx_compressor_makeup` | `number` | `0` | -1 – 24, step 0.01 | Makeup Gain (dB) Shown when `effect` is `compressor`. |
| `fx_compressor_lookahead` | `number` | `0` | 0 – 0.01, step 0.00001 | Lookahead (s) Shown when `effect` is `compressor`. |
| `fx_compressor_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `compressor`. |
| `fx_limiter_ceiling` | `number` | `-0.3` | -24 – 0, step 0.01 | Ceiling (dB) Shown when `effect` is `limiter`. |
| `fx_limiter_release` | `number` | `0.05` | 0.001 – 1, step 0.00001 | Release (s) Shown when `effect` is `limiter`. |
| `fx_limiter_truePeak` | `toggle` | `false` |  | True Peak Shown when `effect` is `limiter`. |
| `fx_gate_threshold` | `number` | `-40` | -80 – 0, step 0.01 | Threshold (dB) Shown when `effect` is `gate`. |
| `fx_gate_attack` | `number` | `0.001` | 0.0001 – 0.1, step 0.000001 | Attack (s) Shown when `effect` is `gate`. |
| `fx_gate_hold` | `number` | `0.05` | 0 – 1, step 0.001 | Hold (s) Shown when `effect` is `gate`. |
| `fx_gate_release` | `number` | `0.1` | 0.001 – 2, step 0.0001 | Release (s) Shown when `effect` is `gate`. |
| `fx_gate_range` | `number` | `-60` | -80 – 0, step 0.01 | Range (dB) Shown when `effect` is `gate`. |
| `fx_transient_attack` | `number` | `0` | -1 – 1, step 0.001 | Attack Shown when `effect` is `transient`. |
| `fx_transient_sustain` | `number` | `0` | -1 – 1, step 0.001 | Sustain Shown when `effect` is `transient`. |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows EQ

Six-band parametric EQ (low shelf, four bells, high shelf) from bellowsjs

### Info

A six-band parametric equalizer: a low shelf, four bell bands and a high shelf, each with its own frequency, gain and Q, and an on/off switch. A band at 0 dB passes audio untouched.

**Tips:**
- Cut before you boost: a narrow bell cut removes a harsh resonance more cleanly than boosting everything else.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Audio Input](./inputs.md#audio-input), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-eq` |
| **Icon** | `sliders` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, eq, equalizer, tone |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `fx_eq_b0freq` | `number` | `80` | 20 – 20000, step 1 | Low Shelf Freq (Hz) |
| `fx_eq_b0gain` | `number` | `0` | -24 – 24, step 0.01 | Low Shelf Gain (dB) |
| `fx_eq_b0q` | `number` | `0.707` | 0.1 – 12, step 0.01 | Low Shelf Q |
| `fx_eq_b0enabled` | `toggle` | `true` |  | Low Shelf On |
| `fx_eq_b1freq` | `number` | `250` | 20 – 20000, step 1 | Bell 1 Freq (Hz) |
| `fx_eq_b1gain` | `number` | `0` | -24 – 24, step 0.01 | Bell 1 Gain (dB) |
| `fx_eq_b1q` | `number` | `1` | 0.1 – 12, step 0.01 | Bell 1 Q |
| `fx_eq_b1enabled` | `toggle` | `true` |  | Bell 1 On |
| `fx_eq_b2freq` | `number` | `800` | 20 – 20000, step 1 | Bell 2 Freq (Hz) |
| `fx_eq_b2gain` | `number` | `0` | -24 – 24, step 0.01 | Bell 2 Gain (dB) |
| `fx_eq_b2q` | `number` | `1` | 0.1 – 12, step 0.01 | Bell 2 Q |
| `fx_eq_b2enabled` | `toggle` | `true` |  | Bell 2 On |
| `fx_eq_b3freq` | `number` | `2500` | 20 – 20000, step 1 | Bell 3 Freq (Hz) |
| `fx_eq_b3gain` | `number` | `0` | -24 – 24, step 0.01 | Bell 3 Gain (dB) |
| `fx_eq_b3q` | `number` | `1` | 0.1 – 12, step 0.01 | Bell 3 Q |
| `fx_eq_b3enabled` | `toggle` | `true` |  | Bell 3 On |
| `fx_eq_b4freq` | `number` | `6000` | 20 – 20000, step 1 | Bell 4 Freq (Hz) |
| `fx_eq_b4gain` | `number` | `0` | -24 – 24, step 0.01 | Bell 4 Gain (dB) |
| `fx_eq_b4q` | `number` | `1` | 0.1 – 12, step 0.01 | Bell 4 Q |
| `fx_eq_b4enabled` | `toggle` | `true` |  | Bell 4 On |
| `fx_eq_b5freq` | `number` | `12000` | 20 – 20000, step 1 | High Shelf Freq (Hz) |
| `fx_eq_b5gain` | `number` | `0` | -24 – 24, step 0.01 | High Shelf Gain (dB) |
| `fx_eq_b5q` | `number` | `0.707` | 0.1 – 12, step 0.01 | High Shelf Q |
| `fx_eq_b5enabled` | `toggle` | `true` |  | High Shelf On |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows Filter

Studio filter from bellowsjs: low/high/band-pass, notch, shelves and a Moog-style ladder, 12 or 24 dB

### Info

Shapes the tone of any audio: cut the highs with a low-pass, thin out the lows with a high-pass, isolate a band, notch a frequency out, or boost and cut with a bell or shelf. The Ladder mode is a four-stage transistor-ladder low-pass with its own warm saturation (Drive), the classic resonant synth sweep. Cutoff glides smoothly, so wiring an LFO, envelope or slider into the Cutoff input sweeps without zipper noise.

**Tips:**
- Wire an LFO or Envelope into Cutoff for a filter sweep; Resonance adds the whistle at the cutoff.
- Slope 24 dB cuts twice as steeply as 12 dB; the Ladder is always 24 dB.
- Wire Audio out on to an Audio Output (through more effects if you like) to hear it.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Oscillator](#oscillator), [LFO](./timing.md#lfo), [Envelope (ADSR)](#envelope-adsr), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-filter` |
| **Icon** | `filter` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, filter, lowpass, highpass, ladder, eq |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `fx_filter_cutoff` | `number` | Cutoff (Hz) |
| `fx_filter_resonance` | `number` | Resonance |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `fx_filter_type` | `select` | `0` | `0`, `1`, `2`, `3`, `4`, `5`, `6`, `7`, … (10) | Type |
| `fx_filter_cutoff` | `number` | `1000` | 20 – 20000, step 1 | Cutoff (Hz) |
| `fx_filter_resonance` | `number` | `0.1` | 0 – 1, step 0.001 | Resonance |
| `fx_filter_gain` | `number` | `0` | -24 – 24, step 0.01 | Gain (dB) |
| `fx_filter_slope` | `select` | `0` | `0`, `1` | Slope |
| `fx_filter_drive` | `number` | `1` | 1 – 10, step 0.0001 | Drive |
| `fx_filter_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows Granular

Granular synthesis from any audio file: freeze, stretch, scatter and re-pitch a sound into clouds of tiny grains

### Info

Granular synthesis plays a sound as thousands of tiny overlapping grains read from anywhere in an audio file. Hold a note (Gate) and the file becomes an instrument: Position chooses where in the file the grains come from (sweep it to scrub or stretch time, hold it still to freeze a moment), Grain Size and Density set the texture from smooth pads to stuttering clouds, Spray scatters the read position, and Pitch or the played note re-pitches it without changing speed.

**Tips:**
- Wire a slow LFO into Position to drift through the file; a Slider gives you a hand-held scrub.
- Large grains with high density sound smooth; tiny grains with low density sound like rain.
- Root Note is the key that plays the file at its own pitch (69 = A4); other keys transpose it.
- Files longer than a minute are trimmed to their first 60 seconds.

**Works well with:** [LFO](./timing.md#lfo), [Keyboard](./inputs.md#keyboard), [MIDI Input](./inputs.md#midi-input), [Bellows Reverb](#bellows-reverb), [Bellows Filter](#bellows-filter), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-granular` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, granular, grains, sampler, texture, ambient, freeze, time stretch, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `notes` | `array` | Notes (chord) |
| `velocity` | `number` | Velocity |
| `gate` | `boolean` | Gate |
| `trigger` | `trigger` | Trigger |
| `url` | `string` | Audio URL |
| `position` | `number` | Position |
| `grainSize` | `number` | Grain Size |
| `density` | `number` | Density |
| `pitch` | `number` | Pitch |
| `spray` | `number` | Spray |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `seconds` | `number` | File Length (s) |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | Audio File |
| `url` | `text` | `""` |  | or URL |
| `grainSize` | `number` | `80` | 10 – 500, step 1 | Grain Size (ms) |
| `density` | `number` | `20` | 0.5 – 400, step 0.1 | Density (grains/s) |
| `position` | `number` | `0.25` | 0 – 1, step 0.001 | Position (0 → 1 through the file) |
| `spray` | `number` | `0.05` | 0 – 1, step 0.001 | Spray (position scatter) |
| `pitch` | `number` | `1` | 0.25 – 4, step 0.01 | Pitch (× speed) |
| `pitchJitter` | `number` | `0` | 0 – 12, step 0.01 | Pitch Jitter (semitones) |
| `spread` | `number` | `0.5` | 0 – 1, step 0.01 | Stereo Spread |
| `reverse` | `number` | `0` | 0 – 1, step 0.01 | Reverse Grains |
| `baseNote` | `number` | `69` | 24 – 96, step 1 | Root Note (plays the file at its own pitch) |
| `level` | `number` | `0.9` | 0 – 1, step 0.01 | Grain Level |
| `length` | `number` | `1` | 0.05 – 30, step 0.01 | Trigger Note Length (s) |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Bellows Instrument

bellowsjs synth voice — 50 presets or a hand-built engine, played by note / gate / trigger

### Info

A bellowsjs synthesizer voice with a layered surface. Pick one of fifty ready-to-play presets (guitars, strings, winds, brass, keys, mallets, voices, synths) for instant sound — or switch Preset to “Manual” and build a sound on any of seventeen engines (virtual analog, FM, additive, wavetable, plucked and bowed strings, wind tube, modal mallets, west-coast, formant, drums…). Manual mode opens on each engine’s core controls; “Show All Parameters” reveals the rest. Add an insert effect, and a Bellows Reverb after it for space. Play it from LATCH note / gate / trigger inputs: the trigger fires a one-shot eighth note; the gate sustains a note while it stays high. Wire its Audio output to an Audio Output to hear it, through any effects on the way (Bellows Filter, Reverb, Delay…, or any LATCH audio node).

**Tips:**
- Start with a Preset — 50 curated instruments, zero theory required. Choose “Manual” to pick an engine and shape it yourself.
- Changing Preset or Engine starts that sound fresh from its defaults — the previous sound rings out instead of cutting off.
- Wire a keyboard, sequencer, MIDI or Arpeggiator node into Note, then pulse Trigger for one-shot hits.
- Hold notes with the Gate input — it plays on the rising edge and releases when Gate goes low.
- This plays ONE note per trigger — to sound a chord array from Chord/Progression, use the Poly Voice node.
- Raw Engine Params reaches params the panel omits: e.g. “ratio2=3.5, level2=0.7” on FM, or “partial3=0.5” on additive. Delete an entry to return it to the engine default.
- Effect Settings tunes the insert effect, e.g. “semitones=7” on Pitch Shift or “feedback=0.7, mix=0.5” on a delay.

**Works well with:** [Arpeggiator](./timing.md#arpeggiator), [Poly Voice](#poly-voice), [Keyboard](./inputs.md#keyboard), `sequencer`, [MIDI Input](./inputs.md#midi-input)

| Property | Value |
|----------|-------|
| **ID** | `bellows-instrument` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, synth, instrument, preset, generative, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `velocity` | `number` | Velocity |
| `gate` | `boolean` | Gate |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `preset` | `select` | `""` | ``, `nylon-guitar`, `steel-guitar`, `twelve-string`, `muted-electric`, `clean-electric`, `bass-guitar`, `banjo`, … (51) | Preset: A ready-made instrument, or Manual to build your own from an engine. |
| `m_tone` | `slider` | `0` | -1 – 1, step 0.01 | Tone (darker ↔ brighter): Shades the preset: 0 is the instrument as voiced. Shown when `preset` isn't ``. |
| `m_attack` | `slider` | `0` | -1 – 1, step 0.01 | Attack (snappier ↔ softer) Shown when `preset` isn't ``. |
| `m_release` | `slider` | `0` | -1 – 1, step 0.01 | Release (shorter ↔ longer) Shown when `preset` isn't ``. |
| `m_length` | `slider` | `0` | -1 – 1, step 0.01 | Length (shorter ↔ longer ring) Shown when `preset` isn't ``. |
| `m_vibrato` | `slider` | `0` | 0 – 1, step 0.01 | Vibrato: Bowed strings and voices. Shown when `preset` isn't ``. |
| `engine` | `select` | `va` | `va`, `fm`, `additive`, `wavetable`, `pluck`, `string`, `tube`, `modal`, … (17) | Engine Shown when `preset` is ``. |
| `p_va_shape` | `select` | `0` | `0`, `1`, `2`, `3` | Waveform Shown when `engine` is `va` and `preset` is ``. |
| `p_va_detune` | `number` | `7` | 0 – 100, step 0.1 | Detune (cents) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_sub` | `number` | `0` | 0 – 1, step 0.001 | Sub Oscillator Shown when `engine` is `va` and `preset` is ``. |
| `p_va_cutoff` | `number` | `9000` | 20 – 20000, step 1 | Cutoff (Hz) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_resonance` | `number` | `0.2` | 0 – 1, step 0.001 | Resonance Shown when `engine` is `va` and `preset` is ``. |
| `p_va_filterType` | `select` | `0` | `0`, `1` | Filter Type Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_envAmount` | `number` | `0` | -6 – 6, step 0.01 | Filter Env Amount (oct) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_attack` | `number` | `0.005` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_decay` | `number` | `0.1` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_sustain` | `number` | `0.8` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `va` and `preset` is ``. |
| `p_va_release` | `number` | `0.2` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_fAttack` | `number` | `0.003` | 0 – 10, step 0.001 | Filter Attack (s) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_fDecay` | `number` | `0.15` | 0 – 10, step 0.001 | Filter Decay (s) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_fSustain` | `number` | `0.5` | 0 – 1, step 0.001 | Filter Sustain Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_fRelease` | `number` | `0.2` | 0 – 10, step 0.001 | Filter Release (s) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_drift` | `number` | `0` | 0 – 1, step 0.001 | Analog Drift Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_velLevel` | `number` | `0.5` | 0 – 1, step 0.001 | Velocity → Level Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_velFilter` | `number` | `0` | 0 – 4, step 0.001 | Velocity → Cutoff (oct) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_fm_ops` | `number` | `4` | 2 – 6, step 1 | Operators Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_algorithm` | `number` | `1` | 1 – 8, step 1 | Algorithm Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_feedback` | `number` | `0` | 0 – 1, step 0.001 | Feedback Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_brightness` | `number` | `0.5` | 0 – 2, step 0.001 | Brightness Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_attack` | `number` | `0.003` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_decay` | `number` | `0.3` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_sustain` | `number` | `0.7` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_release` | `number` | `0.3` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_mAttack` | `number` | `0.002` | 0 – 10, step 0.001 | Mod Attack (s) Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_mDecay` | `number` | `0.4` | 0 – 10, step 0.001 | Mod Decay (s) Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_mSustain` | `number` | `0.5` | 0 – 1, step 0.001 | Mod Sustain Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_mRelease` | `number` | `0.2` | 0 – 10, step 0.001 | Mod Release (s) Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_additive_morph` | `number` | `0` | 0 – 1, step 0.001 | Partial Morph Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_inharm` | `number` | `0` | 0 – 0.02, step 0.00001 | Inharmonicity Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_decay` | `number` | `2` | 0.01 – 20, step 0.001 | Partial Decay (s) Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_rolloff` | `number` | `0.8` | 0.3 – 1, step 0.0001 | Partial Rolloff Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_attack` | `number` | `0.002` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_release` | `number` | `0.3` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_gain` | `number` | `1` | 0 – 2, step 0.001 | Engine Gain Shown when `engine` is `additive` and `preset` is `` and `advanced` is `true`. |
| `p_wavetable_position` | `number` | `0` | 0 – 1, step 0.001 | Table Position Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_scanRate` | `number` | `0.5` | 0 – 20, step 0.001 | Scan Rate (Hz) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_scanDepth` | `number` | `0` | 0 – 1, step 0.001 | Scan Depth Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_envToPosition` | `number` | `0` | -1 – 1, step 0.001 | Envelope → Position Shown when `engine` is `wavetable` and `preset` is `` and `advanced` is `true`. |
| `p_wavetable_attack` | `number` | `0.005` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_decay` | `number` | `0.1` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_sustain` | `number` | `0.8` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_release` | `number` | `0.2` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_filter` | `number` | `0` | 0 – 1, step 0.001 | Filter Amount Shown when `engine` is `wavetable` and `preset` is `` and `advanced` is `true`. |
| `p_wavetable_cutoff` | `number` | `8000` | 20 – 20000, step 1 | Cutoff (Hz) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_resonance` | `number` | `0.1` | 0 – 1, step 0.001 | Resonance Shown when `engine` is `wavetable` and `preset` is `` and `advanced` is `true`. |
| `p_pluck_damp` | `number` | `0.35` | 0 – 1, step 0.001 | Damping Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_pickPos` | `number` | `0.28` | 0 – 0.95, step 0.0001 | Pick Position Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_exciteType` | `select` | `0` | `0`, `1` | Excitation Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_decay` | `number` | `2.5` | 0.05 – 20, step 0.001 | Decay (s) Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_level` | `number` | `0.9` | 0 – 1, step 0.001 | Level Shown when `engine` is `pluck` and `preset` is ``. |
| `p_string_damp` | `number` | `0.35` | 0 – 1, step 0.001 | Damping Shown when `engine` is `string` and `preset` is ``. |
| `p_string_sustain` | `number` | `0.6` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `string` and `preset` is ``. |
| `p_string_dispersion` | `number` | `0` | 0 – 1, step 0.001 | Stiffness Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_bow` | `number` | `0` | 0 – 1, step 0.001 | Bowing Shown when `engine` is `string` and `preset` is ``. |
| `p_string_bowPressure` | `number` | `0.5` | 0 – 1, step 0.001 | Bow Pressure Shown when `engine` is `string` and `preset` is ``. |
| `p_string_bowSpeed` | `number` | `0.5` | 0 – 1, step 0.001 | Bow Speed Shown when `engine` is `string` and `preset` is ``. |
| `p_string_level` | `number` | `0.9` | 0 – 1, step 0.001 | Level Shown when `engine` is `string` and `preset` is ``. |
| `p_string_body` | `number` | `0` | 0 – 1, step 0.001 | Body Resonance Shown when `engine` is `string` and `preset` is ``. |
| `p_string_bodySize` | `number` | `0` | 0 – 1, step 0.001 | Body Size Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_bowNoise` | `number` | `0` | 0 – 1, step 0.001 | Bow Noise Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_attackBite` | `number` | `0` | 0 – 1, step 0.001 | Attack Bite Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_vibRate` | `number` | `6.1` | 3 – 9, step 0.001 | Vibrato Rate (Hz) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_vibDepth` | `number` | `0` | 0 – 50, step 0.01 | Vibrato Depth (cents) Shown when `engine` is `string` and `preset` is ``. |
| `p_string_vibOnset` | `number` | `0.3` | 0 – 1, step 0.001 | Vibrato Onset (s) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_bowPos` | `number` | `0.11` | 0.06 – 0.2, step 0.0001 | Bow Position Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_dynamics` | `number` | `0` | 0 – 1, step 0.001 | Dynamics Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_polDetune` | `number` | `0` | 0 – 5, step 0.001 | Polarization Detune (cents) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_glide` | `number` | `0.03` | 0 – 0.5, step 0.0001 | Glide (s) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_legatoScratch` | `number` | `0.15` | 0 – 1, step 0.001 | Legato Scratch Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_tube_breath` | `number` | `0.85` | 0 – 1, step 0.001 | Breath Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_noise` | `number` | `0.1` | 0 – 1, step 0.001 | Noise Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_level` | `number` | `0.7` | 0 – 1, step 0.001 | Level Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_glide` | `number` | `0.03` | 0 – 0.5, step 0.0001 | Glide (s) Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_legatoScratch` | `number` | `0.15` | 0 – 1, step 0.001 | Legato Scratch Shown when `engine` is `tube` and `preset` is ``. |
| `p_modal_material` | `select` | `0` | `0`, `1`, `2`, `3`, `4` | Material Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_decay` | `number` | `2` | 0.05 – 30, step 0.001 | Decay (s) Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_brightness` | `number` | `0.5` | 0 – 1, step 0.001 | Brightness Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_strikeHardness` | `number` | `0.6` | 0 – 1, step 0.001 | Strike Hardness Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_level` | `number` | `0.6` | 0 – 1, step 0.001 | Level Shown when `engine` is `modal` and `preset` is ``. |
| `p_westcoast_foldAmount` | `number` | `0.35` | 0 – 1, step 0.001 | Fold Amount Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_foldStages` | `number` | `2` | 1 – 6, step 1 | Fold Stages Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_foldEnv` | `number` | `0.5` | 0 – 1, step 0.001 | Fold Envelope Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_lpgColor` | `number` | `0.7` | 0 – 1, step 0.001 | Low-Pass Gate Color Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_lpgDecay` | `number` | `0.5` | 0.02 – 5, step 0.0001 | Low-Pass Gate Decay (s) Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_level` | `number` | `0.8` | 0 – 1, step 0.001 | Level Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_formant_vowel` | `number` | `0` | 0 – 4, step 0.001 | Vowel (a → e → i → o → u) Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_breath` | `number` | `0.1` | 0 – 1, step 0.001 | Breath Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_vibratoRate` | `number` | `5` | 0 – 12, step 0.01 | Vibrato Rate (Hz) Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_vibratoDepth` | `number` | `0.25` | 0 – 2, step 0.001 | Vibrato Depth (semitones) Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_shape` | `select` | `0` | `0`, `1` | Source Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_level` | `number` | `1` | 0 – 2, step 0.001 | Level Shown when `engine` is `formant` and `preset` is ``. |
| `p_harmonic_brightness` | `number` | `0.5` | 0 – 1, step 0.001 | Brightness Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_evenOdd` | `number` | `0.5` | 0 – 1, step 0.001 | Even / Odd Harmonics Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_formantShift` | `number` | `1` | 0.25 – 4, step 0.0001 | Formant Shift Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_noiseMix` | `number` | `0.1` | 0 – 1, step 0.001 | Noise Mix Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_noiseColor` | `number` | `2` | 0.25 – 16, step 0.001 | Noise Color Shown when `engine` is `harmonic` and `preset` is `` and `advanced` is `true`. |
| `p_harmonic_portamento` | `number` | `0` | 0 – 4, step 0.001 | Portamento (s) Shown when `engine` is `harmonic` and `preset` is `` and `advanced` is `true`. |
| `p_harmonic_attack` | `number` | `0.01` | 0.001 – 4, step 0.0001 | Attack (s) Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_release` | `number` | `0.3` | 0.01 – 8, step 0.0001 | Release (s) Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_level` | `number` | `0.8` | 0 – 1, step 0.001 | Level Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_noise_color` | `select` | `0` | `0`, `1`, `2`, `3`, `4` | Noise Color Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_filterMode` | `select` | `0` | `0`, `1`, `2` | Filter Mode Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_cutoff` | `number` | `2000` | 20 – 20000, step 1 | Cutoff (Hz) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_resonance` | `number` | `0.1` | 0 – 1, step 0.001 | Resonance Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_envAmount` | `number` | `0` | -6 – 6, step 0.01 | Filter Env Amount (oct) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_keyTrack` | `number` | `0` | 0 – 1, step 0.001 | Key Tracking Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_attack` | `number` | `0.002` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_decay` | `number` | `0.15` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_sustain` | `number` | `0.3` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_release` | `number` | `0.1` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_fAttack` | `number` | `0.001` | 0 – 10, step 0.001 | Filter Attack (s) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_fDecay` | `number` | `0.12` | 0 – 10, step 0.001 | Filter Decay (s) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_fSustain` | `number` | `0` | 0 – 1, step 0.001 | Filter Sustain Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_fRelease` | `number` | `0.1` | 0 – 10, step 0.001 | Filter Release (s) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_kick_clickTune` | `number` | `6` | 1 – 16, step 1 | Click Pitch Shown when `engine` is `kick` and `preset` is ``. |
| `p_kick_pitchDecay` | `number` | `0.05` | 0.005 – 0.5, step 0.00001 | Pitch Decay (s) Shown when `engine` is `kick` and `preset` is ``. |
| `p_kick_decay` | `number` | `0.4` | 0.05 – 2, step 0.0001 | Decay (s) Shown when `engine` is `kick` and `preset` is ``. |
| `p_kick_drive` | `number` | `2` | 0 – 10, step 0.01 | Drive Shown when `engine` is `kick` and `preset` is ``. |
| `p_snare_tone` | `number` | `0.5` | 0 – 1, step 0.001 | Tone Shown when `engine` is `snare` and `preset` is ``. |
| `p_snare_decay` | `number` | `0.18` | 0.05 – 1, step 0.00001 | Decay (s) Shown when `engine` is `snare` and `preset` is ``. |
| `p_snare_snap` | `number` | `0.15` | 0.02 – 1, step 0.00001 | Snap (s) Shown when `engine` is `snare` and `preset` is ``. |
| `p_hat_decay` | `number` | `0.08` | 0.02 – 2, step 0.0001 | Decay (s) Shown when `engine` is `hat` and `preset` is ``. |
| `p_hat_tone` | `number` | `1` | 0.2 – 2, step 0.001 | Tone Shown when `engine` is `hat` and `preset` is ``. |
| `p_clap_decay` | `number` | `0.25` | 0.05 – 2, step 0.0001 | Decay (s) Shown when `engine` is `clap` and `preset` is ``. |
| `p_clap_spread` | `number` | `0.012` | 0.005 – 0.05, step 0.000001 | Spread (s) Shown when `engine` is `clap` and `preset` is ``. |
| `p_clap_tone` | `number` | `1200` | 400 – 4000, step 0.1 | Tone (Hz) Shown when `engine` is `clap` and `preset` is ``. |
| `p_tom_decay` | `number` | `0.35` | 0.05 – 2, step 0.0001 | Decay (s) Shown when `engine` is `tom` and `preset` is ``. |
| `p_tom_sweep` | `number` | `0.08` | 0.01 – 0.5, step 0.00001 | Pitch Sweep (s) Shown when `engine` is `tom` and `preset` is ``. |
| `p_tom_noise` | `number` | `0.15` | 0 – 1, step 0.001 | Noise Shown when `engine` is `tom` and `preset` is ``. |
| `advanced` | `toggle` | `false` |  | Show All Parameters Shown when `preset` is ``. |
| `insertFx` | `select` | `""` | ``, `filter`, `delay`, `tapeDelay`, `multitap`, `chorus`, `flanger`, `phaser`, … (23) | Insert Effect Shown when `preset` is ``. |
| `fxParams` | `text` | `""` |  | Effect Settings (k=v) Shown when `preset` is `` and `insertFx` isn't ``. |
| `params` | `text` | `""` |  | Raw Engine Params (k=v) Shown when `preset` is ``. |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Bellows Modulation

Chorus, flanger, phaser, tremolo, auto-pan, ring modulator and frequency shifter from bellowsjs

### Info

Movement and color. Chorus thickens, Flanger and Phaser sweep a comb or notches through the sound, Tremolo and Auto-Pan pulse the volume and stereo position, the Ring Modulator multiplies the audio by a sine for metallic, bell-like tones, and the Frequency Shifter moves every partial by a fixed number of Hz for inharmonic, barber-pole effects.

**Tips:**
- Ring Mod at a low frequency (under 20 Hz) becomes a choppy tremolo; higher is clangorous.
- A few Hz of Frequency Shift on a pad makes a slow, endless shimmer.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Oscillator](#oscillator), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-modulation` |
| **Icon** | `git-merge` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, chorus, flanger, phaser, tremolo, ringmod, modulation |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `fx_chorus_mix` | `number` | Mix (dry → wet) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `effect` | `select` | `chorus` | `chorus`, `flanger`, `phaser`, `tremolo`, `autopan`, `ringmod`, `freqshift` | Effect |
| `fx_chorus_rate` | `number` | `0.5` | 0.01 – 10, step 0.0001 | Rate (Hz) Shown when `effect` is `chorus`. |
| `fx_chorus_depth` | `number` | `0.5` | 0 – 1, step 0.001 | Depth Shown when `effect` is `chorus`. |
| `fx_chorus_mix` | `number` | `0.5` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `chorus`. |
| `fx_chorus_feedback` | `number` | `0` | 0 – 0.5, step 0.0001 | Feedback Shown when `effect` is `chorus`. |
| `fx_flanger_rate` | `number` | `0.25` | 0.01 – 10, step 0.0001 | Rate (Hz) Shown when `effect` is `flanger`. |
| `fx_flanger_depth` | `number` | `0.7` | 0 – 1, step 0.001 | Depth Shown when `effect` is `flanger`. |
| `fx_flanger_manual` | `number` | `0.25` | 0 – 1, step 0.001 | Manual Shown when `effect` is `flanger`. |
| `fx_flanger_feedback` | `number` | `0.4` | 0 – 0.9, step 0.0001 | Feedback Shown when `effect` is `flanger`. |
| `fx_flanger_mix` | `number` | `0.5` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `flanger`. |
| `fx_flanger_invert` | `toggle` | `false` |  | Invert Shown when `effect` is `flanger`. |
| `fx_phaser_rate` | `number` | `0.3` | 0.01 – 10, step 0.0001 | Rate (Hz) Shown when `effect` is `phaser`. |
| `fx_phaser_freqlo` | `number` | `300` | 40 – 2000, step 0.1 | Sweep Low (Hz) Shown when `effect` is `phaser`. |
| `fx_phaser_freqhi` | `number` | `3000` | 200 – 12000, step 1 | Sweep High (Hz) Shown when `effect` is `phaser`. |
| `fx_phaser_feedback` | `number` | `0.3` | 0 – 0.9, step 0.0001 | Feedback Shown when `effect` is `phaser`. |
| `fx_phaser_stages` | `number` | `6` | 4 – 8, step 1 | Stages Shown when `effect` is `phaser`. |
| `fx_phaser_spread` | `number` | `0.25` | 0 – 1, step 0.001 | Stereo Spread Shown when `effect` is `phaser`. |
| `fx_phaser_mix` | `number` | `0.5` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `phaser`. |
| `fx_tremolo_rate` | `number` | `4` | 0.05 – 40, step 0.001 | Rate (Hz) Shown when `effect` is `tremolo`. |
| `fx_tremolo_depth` | `number` | `0.8` | 0 – 1, step 0.001 | Depth Shown when `effect` is `tremolo`. |
| `fx_tremolo_shape` | `select` | `0` | `0`, `1`, `2`, `3`, `4` | Shape Shown when `effect` is `tremolo`. |
| `fx_tremolo_phase` | `number` | `0` | 0 – 1, step 0.001 | Phase Shown when `effect` is `tremolo`. |
| `fx_autopan_rate` | `number` | `1` | 0.05 – 20, step 0.001 | Rate (Hz) Shown when `effect` is `autopan`. |
| `fx_autopan_depth` | `number` | `1` | 0 – 1, step 0.001 | Depth Shown when `effect` is `autopan`. |
| `fx_autopan_shape` | `select` | `0` | `0`, `1`, `2`, `3`, `4` | Shape Shown when `effect` is `autopan`. |
| `fx_ringmod_freq` | `number` | `440` | 1 – 8000, step 0.1 | Frequency (Hz) Shown when `effect` is `ringmod`. |
| `fx_ringmod_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `ringmod`. |
| `fx_freqshift_shift` | `number` | `0` | -2000 – 2000, step 1 | Shift (Hz) Shown when `effect` is `freqshift`. |
| `fx_freqshift_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `freqshift`. |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows Reverb

Hall (8-line FDN) and Plate (Dattorro) reverbs from bellowsjs

### Info

Puts audio in a space. Hall is a modulated eight-line feedback delay network: Size and Decay set the room, Damping darkens the tail, Pre-Delay separates the dry sound from the reverb. Plate is the Dattorro plate, a dense bright classic for vocals and drums.

**Tips:**
- Mix sets dry against wet: around 0.3 for a room, 1.0 for a pure reverb return.
- Long Decay with high Damping gives a dark, ambient wash.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Bellows Singer](#bellows-singer), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-reverb` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, reverb, hall, plate, space |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `fx_fdn_mix` | `number` | Mix (dry → wet) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `effect` | `select` | `fdn` | `fdn`, `plate` | Effect |
| `fx_fdn_size` | `number` | `1` | 0.25 – 3, step 0.001 | Size Shown when `effect` is `fdn`. |
| `fx_fdn_decay` | `number` | `2` | 0.1 – 20, step 0.001 | Decay (s) Shown when `effect` is `fdn`. |
| `fx_fdn_damp` | `number` | `6000` | 500 – 20000, step 1 | Damping (Hz) Shown when `effect` is `fdn`. |
| `fx_fdn_chorus` | `number` | `0.3` | 0 – 1, step 0.001 | Modulation Shown when `effect` is `fdn`. |
| `fx_fdn_predelay` | `number` | `0.01` | 0 – 0.25, step 0.0001 | Pre-Delay (s) Shown when `effect` is `fdn`. |
| `fx_fdn_mix` | `number` | `0.35` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `fdn`. |
| `fx_plate_decay` | `number` | `0.5` | 0 – 0.98, step 0.0001 | Decay Shown when `effect` is `plate`. |
| `fx_plate_damping` | `number` | `0.3` | 0 – 0.99, step 0.0001 | Damping Shown when `effect` is `plate`. |
| `fx_plate_bandwidth` | `number` | `0.9995` | 0 – 1, step 0.001 | Bandwidth Shown when `effect` is `plate`. |
| `fx_plate_predelay` | `number` | `0` | 0 – 0.25, step 0.0001 | Pre-Delay (s) Shown when `effect` is `plate`. |
| `fx_plate_modDepth` | `number` | `1` | 0 – 2, step 0.001 | Modulation Depth Shown when `effect` is `plate`. |
| `fx_plate_mix` | `number` | `0.35` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `plate`. |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows Saturator

4x oversampled saturation and wavefolding from bellowsjs

### Info

Adds warmth, grit or full distortion without harsh aliasing (it runs at four times the sample rate). Curves: Tanh for warm tape-like saturation, Soft Clip, a Wavefolder for west-coast style folding, and Chebyshev for added harmonics. Output level is compensated automatically as Drive rises; Tone tilts the result darker or brighter.

**Tips:**
- Wire an LFO into Drive with the Wavefolder curve for evolving, metallic timbres.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Oscillator](#oscillator), [Bellows Filter](#bellows-filter)

| Property | Value |
|----------|-------|
| **ID** | `bellows-saturator` |
| **Icon** | `zap` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, distortion, saturation, overdrive, wavefolder |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `fx_saturator_drive` | `number` | Drive |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `fx_saturator_drive` | `number` | `2` | 0.1 – 20, step 0.001 | Drive |
| `fx_saturator_curve` | `select` | `0` | `0`, `1`, `2`, `3` | Curve |
| `fx_saturator_tone` | `number` | `0` | -1 – 1, step 0.001 | Tone |
| `fx_saturator_output` | `number` | `0` | -24 – 24, step 0.01 | Output (dB) |
| `fx_saturator_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows Singer

Sings lyrics on a melody with a physical model of a human voice, in 31 English accents (bellows-voice)

### Info

An articulatory singing voice: lyrics move a model of the jaw, tongue, lips and soft palate, and air from the lungs flows through that shape — so it actually sings the words, on your melody, in any of 31 English accents. Pick a starter voice (soprano, tenor, pop, rock…), type lyrics and a melody (or wire them in), and pulse Sing. Each note’s vowel lands on its beat. The mouth outputs report what the voice is doing as you hear it — wire Jaw or Lip Opening into a shader or a 3D face to lip-sync visuals.

**Tips:**
- One note per syllable: split words with hyphens (“twin-kle”), hold a vowel across notes with “~”, and end a phrase with punctuation or a rest.
- More words than notes? Melody “Loop” repeats the tune until every word is sung; “Make up a melody” ignores the Melody and writes one for whatever text comes in (great with Speech to Text or an LLM).
- Melody accepts note names or MIDI numbers: “C4 E4 G4:2 - A4” (“:2” = two beats, “-” = rest), or an array from a sequencer / Melody Walk.
- Write IPA between slashes for exact pronunciation: /ˈhɛ.loʊ/.
- Sing again while a line is still going and the new line starts when the current one ends; Stop cuts it off.
- Done fires when the line finishes — chain it into the next node’s trigger for call-and-response.
- Up to 8 voices can report mouth outputs at once; switch Mouth Outputs off on voices you only need to hear.

**Works well with:** [Bellows Speak](#bellows-speak), [Melody Walk](./timing.md#melody-walk), [Progression](./timing.md#progression), [Shader](./visual.md#shader), [Metronome](./timing.md#metronome)

| Property | Value |
|----------|-------|
| **ID** | `bellows-singer` |
| **Icon** | `mic` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, voice, sing, singing, vocal, lyrics, accent, lip-sync, articulator |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `lyrics` | `string` | Lyrics |
| `notes` | `data` | Melody |
| `trigger` | `trigger` | Sing |
| `stop` | `trigger` | Stop |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `ipa` | `string` | IPA |
| `busy` | `boolean` | Busy |
| `done` | `trigger` | Done |
| `jaw` | `number` | Jaw Open (0–1) |
| `mouthOpen` | `number` | Lip Opening (0–1) |
| `lipRound` | `number` | Lip Rounding (0–1) |
| `lipWidth` | `number` | Lip Spread (0–1) |
| `nasal` | `number` | Nasal / Velum (0–1) |
| `voicing` | `number` | Voicing (0–1) |
| `tongueX` | `number` | Tongue X (cm) |
| `tongueY` | `number` | Tongue Y (cm) |
| `phoneme` | `string` | Phoneme (IPA) |
| `sounding` | `boolean` | Sounding |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `voice` | `select` | `pop-female` | `narrator-male`, `narrator-female`, `child`, `bass`, `baritone`, `tenor`, `contralto`, `mezzo`, … (14) | Voice |
| `accent` | `select` | `general-american` | `general-american`, `canadian`, `californian`, `new-york`, `boston`, `inland-north`, `southern-us`, `received-pronunciation`, … (31) | Accent |
| `shape` | `select` | `neutral` | `neutral`, `smile`, `pout`, `operatic`, `belt`, `nasal`, `muffled`, `tense`, … (10) | Mouth Posture |
| `dictionary` | `toggle` | `true` |  | Dictionary Pronunciation: Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly. |
| `lyrics` | `text` | `twinkle twinkle little star` |  | Lyrics |
| `notes` | `text` | `C4 C4 G4 G4 A4 A4 G4:2` |  | Melody |
| `melodyMode` | `select` | `loop` | `loop`, `fixed`, `improvise` | Melody: Loop repeats the melody when there are more words than notes; Make Up writes a new tune for whatever text arrives. |
| `improvKey` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Key Shown when `melodyMode` is `improvise`. |
| `improvScale` | `select` | `major` | `major`, `minor`, `major pentatonic`, `minor pentatonic`, `dorian`, `blues` | Scale Shown when `melodyMode` is `improvise`. |
| `improvOctave` | `number` | `4` | 2 – 6, step 1 | Octave Shown when `melodyMode` is `improvise`. |
| `noteLength` | `select` | `1` | `0.25`, `0.5`, `1`, `2`, `4` | Note Length |
| `bpm` | `number` | `100` | 20 – 400, step 1 | Tempo (BPM) |
| `mouth` | `toggle` | `true` |  | Mouth Outputs: Read the jaw / lips / tongue as it plays (up to 8 voices at once). |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Bellows SoundFont

Plays any SoundFont (.sf2) instrument: pianos, orchestras, General MIDI sets, drum kits

### Info

Turns any SoundFont 2 file into a playable instrument. SoundFonts are free sample libraries (pianos, strings, guitars, full General MIDI sets, drum kits) in one .sf2 file. Upload one in the asset picker (or paste a URL), choose a Preset # (the Preset Name output tells you which instrument that is), and play it from Note + Trigger, hold notes with Gate, or send a whole chord to Notes. Wire Audio to an Audio Output to hear it, through any effects on the way.

**Tips:**
- Free, high-quality General MIDI fonts include GeneralUser GS and MuseScore General; in a GM font, Preset # 0 is the piano and the drum kits sit in bank 128 at the end of the list.
- Wire a Counter or Slider into Preset # to flip through instruments live; the All Presets output lists every name.
- A Chord or Progression node into Notes plus a Trigger plays the whole chord at once.
- Big fonts take a moment to load the first time; the Loading output is high meanwhile.

**Works well with:** [Keyboard](./inputs.md#keyboard), [MIDI Input](./inputs.md#midi-input), `sequencer`, [Progression](./timing.md#progression), [Arpeggiator](./timing.md#arpeggiator), [Bellows Reverb](#bellows-reverb)

| Property | Value |
|----------|-------|
| **ID** | `bellows-soundfont` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, soundfont, sf2, sampler, instrument, general midi, gm, piano, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `notes` | `array` | Notes (chord) |
| `velocity` | `number` | Velocity |
| `gate` | `boolean` | Gate |
| `trigger` | `trigger` | Trigger |
| `preset` | `number` | Preset # |
| `url` | `string` | SoundFont URL |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `presetName` | `string` | Preset Name |
| `presets` | `array` | All Presets |
| `presetCount` | `number` | Preset Count |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `font` | `asset-picker` | — |  | SoundFont (.sf2) |
| `url` | `text` | `""` |  | or URL |
| `preset` | `number` | `0` | 0 – 1023, step 1 | Preset #: Which instrument in the font, in bank / program order. The Preset Name output shows what you picked. |
| `attack` | `number` | `0.002` | 0 – 10, step 0.001 | Attack (s) |
| `release` | `number` | `0.25` | 0 – 10, step 0.01 | Release (s) |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Bellows Speak

Speaks text in 31 English accents with a physical model of a human voice — fully offline, no TTS service (bellows-voice)

### Info

Text-to-speech from a physical model of a voice — no cloud service, no samples, no network after load. The text is read in the chosen accent (General American, Scottish, Nigerian, Indian, Australian… 31 in all), with that accent’s vowels, rhythm and melody: statements fall, questions rise. Pulse Speak to say the Text (typed or wired from a string). The mouth outputs track the jaw, lips and tongue as you hear them, so a face, shader or particle system can lip-sync to the speech.

**Tips:**
- Wire an LLM, a text node or a speech-recognition transcript into Text, and a trigger into Speak.
- End with “?” for a rising question; commas and full stops make phrases (and breaths).
- Numbers, times and money are read as words (“$5.50”, “10:30”).
- Speed scales the accent’s own speaking rate; Pitch overrides the voice’s natural speaking pitch.
- Done fires when it finishes speaking — use it to advance a script or open a mic.

**Works well with:** [Bellows Singer](#bellows-singer), [Text Generate](./ai.md#text-generate), [Speech to Text](./ai.md#speech-to-text), [Shader](./visual.md#shader)

| Property | Value |
|----------|-------|
| **ID** | `bellows-speak` |
| **Icon** | `message-square` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, voice, speech, speak, tts, text-to-speech, accent, lip-sync, articulator |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Text |
| `trigger` | `trigger` | Speak |
| `stop` | `trigger` | Stop |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `ipa` | `string` | IPA |
| `busy` | `boolean` | Busy |
| `done` | `trigger` | Done |
| `jaw` | `number` | Jaw Open (0–1) |
| `mouthOpen` | `number` | Lip Opening (0–1) |
| `lipRound` | `number` | Lip Rounding (0–1) |
| `lipWidth` | `number` | Lip Spread (0–1) |
| `nasal` | `number` | Nasal / Velum (0–1) |
| `voicing` | `number` | Voicing (0–1) |
| `tongueX` | `number` | Tongue X (cm) |
| `tongueY` | `number` | Tongue Y (cm) |
| `phoneme` | `string` | Phoneme (IPA) |
| `sounding` | `boolean` | Sounding |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `voice` | `select` | `narrator-female` | `narrator-male`, `narrator-female`, `child`, `bass`, `baritone`, `tenor`, `contralto`, `mezzo`, … (14) | Voice |
| `accent` | `select` | `general-american` | `general-american`, `canadian`, `californian`, `new-york`, `boston`, `inland-north`, `southern-us`, `received-pronunciation`, … (31) | Accent |
| `shape` | `select` | `neutral` | `neutral`, `smile`, `pout`, `operatic`, `belt`, `nasal`, `muffled`, `tense`, … (10) | Mouth Posture |
| `dictionary` | `toggle` | `true` |  | Dictionary Pronunciation: Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly. |
| `text` | `text` | *(long text)* |  | Text |
| `rate` | `number` | `1` | 0.5 – 2, step 0.05 | Speed |
| `pitch` | `number` | `0` | 0 – 400, step 1 | Pitch (Hz, 0 = voice default) |
| `breath` | `select` | `between` | `between`, `all`, `none` | Breaths |
| `mouth` | `toggle` | `true` |  | Mouth Outputs: Read the jaw / lips / tongue as it plays (up to 8 voices at once). |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Bellows Spectral

Pitch shift, spectral freeze, blur, robotize, whisper and denoise from bellowsjs

### Info

Effects that work on the spectrum. Pitch Shift transposes without changing speed; Spectral Freeze holds the current sound as an endless drone while Freeze is on; Blur smears the spectrum into a wash; Robotize flattens pitch into a robot voice; Whisper removes pitch for a breathy whisper; Denoise removes steady background hiss.

**Tips:**
- Wire a Button or Gate into Freeze (choose Spectral Freeze) to capture a moment of sound and hold it.
- Robotize or Whisper on a Bellows Singer, mic or speech changes the character of the voice.

**Works well with:** [Bellows Singer](#bellows-singer), [Bellows Speak](#bellows-speak), [Audio Input](./inputs.md#audio-input), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-spectral` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, effect, fx, audio, spectral, pitch, freeze, robot, whisper, vocoder |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `fx_pitchshift_semitones` | `number` | Semitones (st) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `effect` | `select` | `pitchshift` | `pitchshift`, `freeze`, `blur`, `robot`, `whisper`, `denoise` | Effect |
| `fx_pitchshift_semitones` | `number` | `0` | -24 – 24, step 0.01 | Semitones (st) Shown when `effect` is `pitchshift`. |
| `fx_pitchshift_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `pitchshift`. |
| `fx_freeze_freeze` | `toggle` | `false` |  | Freeze Shown when `effect` is `freeze`. |
| `fx_freeze_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `freeze`. |
| `fx_blur_amount` | `number` | `0.5` | 0 – 1, step 0.001 | Amount Shown when `effect` is `blur`. |
| `fx_blur_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `blur`. |
| `fx_blur_seed` | `number` | `1` | 0 – 1000000000, step 1 | Seed Shown when `effect` is `blur`. |
| `fx_robot_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `robot`. |
| `fx_whisper_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `whisper`. |
| `fx_whisper_seed` | `number` | `1` | 0 – 1000000000, step 1 | Seed Shown when `effect` is `whisper`. |
| `fx_denoise_amount` | `number` | `1` | 0 – 4, step 0.001 | Amount Shown when `effect` is `denoise`. |
| `fx_denoise_mix` | `number` | `1` | 0 – 1, step 0.001 | Mix (dry → wet) Shown when `effect` is `denoise`. |
| `level` | `number` | `1` | 0 – 2, step 0.01 | Output Level |

---

## Bellows Tuning

Retunes every bellows instrument: any equal division of the octave (19-EDO, 24-EDO quarter tones…), just intonation, or a Scala .scl tuning

### Info

Changes the tuning system of every bellows sound in the flow (Bellows Instrument, Chord, SoundFont, Granular, Singer, Voice Keys). Equal Division splits the octave into any number of equal steps: 19-EDO for sweeter thirds, 24 for quarter tones, 31 for meantone-like harmony. Just Intonation tunes the twelve keys to pure whole-number ratios from the root. Scala loads any of the thousands of historical and experimental tunings in the .scl format. In EDO tunings each MIDI note number is one step, so a keyboard plays the new scale step by step.

**Tips:**
- Use one Tuning node per flow; deleting it returns bellows to standard tuning.
- Note → Hz converts a note through the current tuning, so you can feed a Tone.js Oscillator the same pitches.
- In 19-EDO the octave is 19 keys wide on the keyboard: play upward from MIDI 60 to hear the scale.

**Works well with:** [Bellows Instrument](#bellows-instrument), [Bellows SoundFont](#bellows-soundfont), [Keyboard](./inputs.md#keyboard), [MIDI Input](./inputs.md#midi-input), [Oscillator](#oscillator)

| Property | Value |
|----------|-------|
| **ID** | `bellows-tuning` |
| **Icon** | `sliders` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | tuning, microtonal, edo, just intonation, scala, xenharmonic, temperament, bellows |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `hz` | `number` | Note → Hz |
| `cents` | `number` | Cents from 12-TET |
| `name` | `string` | Tuning |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `edo` | `12`, `edo`, `ji`, `scala` | Tuning |
| `edo` | `number` | `19` | 5 – 72, step 1 | Notes per Octave Shown when `mode` is `edo`. |
| `root` | `select` | `C` | `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, … (12) | Root (1/1) Shown when `mode` isn't `edo`. |
| `scl` | `text` | `""` |  | Scala .scl: Paste the contents of a .scl file (thousands are free in the Scala archive). Shown when `mode` is `scala`. |
| `reference` | `number` | `440` | 380 – 480, step 0.1 | A4 Reference (Hz) |

---

## Bellows Voice Keys

Play the singing voice like an instrument: hold a vowel on each key, or step through lyrics one syllable per key

### Info

The articulatory singing voice as a keyboard instrument. In Lyrics mode, type a line of words: every key press sings the next syllable on that key’s pitch (its consonants, then the vowel, held for as long as the key is down, then the closing consonants on release), so playing a melody on a MIDI or on-screen keyboard sings the words. In Vowel mode every key sings the vowel you pick, like a choir patch. Legato glides between held keys instead of re-attacking.

**Tips:**
- Wire a Keyboard or MIDI In node’s Note, Velocity and Gate in, then play the melody: the lyric advances one syllable per key.
- Split a word across keys with a hyphen ("twin-kle"); the Syllable output shows what sings next.
- Pulse Back to First Syllable to restart the line; turn Loop off to stop at the end.
- Trigger plays a one-shot syllable of Trigger Note Length; drive it from a Sequencer for a sung pattern.
- Wire the mouth outputs (Jaw, Lip Opening…) into visuals to lip-sync to what you play.

**Works well with:** [Keyboard](./inputs.md#keyboard), [MIDI Input](./inputs.md#midi-input), `sequencer`, [Bellows Reverb](#bellows-reverb), [Bellows Singer](#bellows-singer)

| Property | Value |
|----------|-------|
| **ID** | `bellows-vocal-keys` |
| **Icon** | `mic` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, voice, vocal, sing, keyboard, instrument, lyrics, choir, chimera, lip-sync |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `velocity` | `number` | Velocity |
| `gate` | `boolean` | Gate (hold) |
| `trigger` | `trigger` | Trigger (one-shot) |
| `lyrics` | `string` | Lyrics |
| `reset` | `trigger` | Back to First Syllable |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `syllable` | `string` | Syllable |
| `syllableIndex` | `number` | Syllable # |
| `ipa` | `string` | IPA |
| `held` | `boolean` | Sounding |
| `jaw` | `number` | Jaw Open (0–1) |
| `mouthOpen` | `number` | Lip Opening (0–1) |
| `lipRound` | `number` | Lip Rounding (0–1) |
| `lipWidth` | `number` | Lip Spread (0–1) |
| `nasal` | `number` | Nasal / Velum (0–1) |
| `voicing` | `number` | Voicing (0–1) |
| `tongueX` | `number` | Tongue X (cm) |
| `tongueY` | `number` | Tongue Y (cm) |
| `phoneme` | `string` | Phoneme (IPA) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `lyrics` | `lyrics`, `vowel` | Play |
| `lyrics` | `text` | `twin-kle twin-kle lit-tle star` |  | Lyrics Shown when `mode` is `lyrics`. |
| `loop` | `toggle` | `true` |  | Loop Lyrics Shown when `mode` is `lyrics`. |
| `vowel` | `select` | `ɑ` | `ɑ`, `i`, `u`, `e`, `o`, `ɛ`, `æ`, `ɪ`, … (15) | Vowel Shown when `mode` is `vowel`. |
| `legato` | `toggle` | `false` |  | Legato: A new key while one is still held glides to it (and sings the next syllable) without a new attack. |
| `length` | `number` | `0.4` | 0.05 – 4, step 0.01 | Trigger Note Length (s) |
| `voice` | `select` | `pop-female` | `narrator-male`, `narrator-female`, `child`, `bass`, `baritone`, `tenor`, `contralto`, `mezzo`, … (14) | Voice |
| `accent` | `select` | `general-american` | `general-american`, `canadian`, `californian`, `new-york`, `boston`, `inland-north`, `southern-us`, `received-pronunciation`, … (31) | Accent |
| `shape` | `select` | `neutral` | `neutral`, `smile`, `pout`, `operatic`, `belt`, `nasal`, `muffled`, `tense`, … (10) | Mouth Posture |
| `dictionary` | `toggle` | `true` |  | Dictionary Pronunciation: Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly. |
| `mouth` | `toggle` | `true` |  | Mouth Outputs: Read the jaw / lips / tongue as it plays (up to 8 voices at once). |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Bellows Workstation

A generative band from a seed: song form, Markov chords and melodies, Euclidean drums and bass, on tracks you choose

### Info

A whole piece of music from one seed. The seed picks a key, mode, tempo and song form (intro, verses, choruses, a break, an outro). Each section gets a chord progression from a Markov chain of functional harmony, a melody built from short motifs that repeat, vary and answer (a Markov chain over melodic steps, landing on chord tones), and Euclidean grooves for drums and bass. The band is a list of tracks: each takes a role (Drums, Bass, Chords, Pad, Lead, Harmony a third under the lead, Arpeggio) and plays it on the style's instrument or any of bellows' 50 instruments and engines, with its own level, pan, octave, density and reverb, mute and solo. Add up to eight; two tracks can share a role (a lead doubled an octave up). Each track gets a level inlet. It keeps going: each pass through the form keeps the song and varies the details. The outputs follow the music, so visuals can move with the kick, the chords and the sections.

**Tips:**
- Type any words as the seed. Same seed, same song: write it down to come back to one you like.
- Energy shapes the arrangement live. Wire an Audio Analyzer, a slider or a hand tracker into it.
- New Seed moves to a fresh song (seed+1, seed+2 …) and writes it into Seed, so the flow keeps it. With a seed wired in, it steps from the wired one until Stop; the Seed output shows the one playing.
- Kick, Snare and Hat fire as they sound, so they line up with the audio, not the scheduler.
- Every track has a level inlet: wire sliders, a MIDI controller or an LFO in to mix the band live. Track Activity gives one pulse per track for visuals.
- Density thins a track out: 50% plays half its notes, the same half every pass. A Harmony track at Density 60% sounds like a second player joining in now and then.
- Hits gives a track its own rhythm, spread evenly over the bar (Euclidean, like the bellows workbench strips); Rotation shifts it. 0 hits follows the song's rhythm. On Drums, Hits sets the hats.
- More on a strip opens the instrument's own settings (cutoff, brightness, decay …) and the delay send; double-click a setting to put it back.
- The Tracks input takes the whole band from the flow, e.g. a JSON list ["drums", "bass", {"role": "lead", "sound": "trumpet"}].
- Export WAV renders one pass of the song from the top, offline and faster than real time (bellows' own sound; effects after the Audio output aren't in it: use Record Audio for those).

**Works well with:** [Audio Output](#audio-output), [Bellows Reverb](#bellows-reverb), [Audio Analyzer](#audio-analyzer), [Shader](./visual.md#shader), [XY Pad](./inputs.md#xy-pad)

| Property | Value |
|----------|-------|
| **ID** | `bellows-workstation` |
| **Icon** | `music` |
| **Version** | 1.1.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, generative, music, markov, euclidean, seed, song, band, workstation, procedural, tracks, mixer, instruments, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `seed` | `string` | Seed |
| `playing` | `boolean` | Play |
| `energy` | `number` | Energy |
| `next` | `trigger` | New Seed |
| `style` | `string` | Style: A style id or name (lofi, House …); overrides the Style control |
| `tracks` | `data` | Tracks: A list of tracks, replacing the panel's while wired: role names ("drums", "lead") or objects {role, sound, level, pan, octave, density, reverb, mute, solo} |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `kick` | `trigger` | Kick |
| `snare` | `trigger` | Snare |
| `hat` | `trigger` | Hat |
| `bass` | `number` | Bass Note |
| `lead` | `number` | Lead Note |
| `leadHit` | `trigger` | Lead Hit |
| `chord` | `string` | Chord |
| `chordNotes` | `data` | Chord Notes |
| `section` | `string` | Section |
| `bar` | `number` | Bar |
| `step` | `number` | Step: The 16th within the bar, 0 to 15 |
| `intensity` | `number` | Intensity |
| `song` | `string` | Song |
| `seedOut` | `string` | Seed |
| `activity` | `array` | Track Activity: One number per track, 1 as it plays and falling back to 0 |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `seed` | `text` | `latch` |  | Seed: Any words. The same seed always plays the same song; share a song by sharing its seed. |
| `style` | `select` | `lofi` | `lofi`, `house`, `synthwave`, `ambient`, `folk`, `techno`, `ember`, `draw`, … (12) | Style |
| `key` | `select` | `auto` | `auto`, `C`, `C#`, `D`, `Eb`, `E`, `F`, `F#`, … (13) | Key |
| `scale` | `select` | `auto` | `auto`, `major`, `minor`, `dorian`, `mixolydian`, `phrygian`, `lydian`, `harmonic minor`, … (9) | Mode |
| `bpm` | `number` | `0` | 0 – 220, step 1 | BPM (0 = style) |
| `playing` | `toggle` | `true` |  | Play |
| `energy` | `slider` | `0` | -1 – 1, step 0.01 | Energy: Shifts the arrangement: up brings in drums, arpeggios and fills sooner; down strips it back. |
| `level` | `slider` | `0.8` | 0 – 1.5, step 0.01 | Level |
| `tracks` | `tracks` | *(5 items)* |  | Tracks: The band: up to 8 tracks, each a role (drums, bass, chords, pad, lead, harmony, arpeggio) on an instrument, with its own level, pan, octave, density and reverb. |

---

## Bitcrusher

Bit-depth reduction for lo-fi, crunchy digital distortion.

### Info

Quantizes the signal to a reduced bit depth for a crunchy, lo-fi digital sound. Fewer Bits = harsher crush; Mix blends against the clean input.

**Tips:**
- Bits around 4–6 give a classic 8-bit / chiptune character.
- Pair with a low-pass Filter to tame the harsh high frequencies it adds.

**Works well with:** [Oscillator](#oscillator), [Distortion](#distortion), [Filter](#filter), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `audio-bitcrusher` |
| **Icon** | `grid-2x2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | bitcrusher, lo-fi, crush, digital, distortion, audio, effect, 8-bit |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `bits` | `number` | Bits |
| `wet` | `number` | Mix: Overrides the Mix control, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `bits` | `slider` | `4` | 1 – 16, step 1 | Bits |
| `wet` | `slider` | `1` | 0 – 1, step 0.01 | Mix |

---

## Compressor

Dynamic-range compressor / limiter — tames peaks and evens out levels.

### Info

Reduces the dynamic range of the signal: anything above the threshold is attenuated by the ratio. Use a high ratio (12–20) as a limiter to catch peaks, or a gentle ratio (2–4) to glue a mix together. The Reduction output reports current gain reduction in dB for metering.

**Tips:**
- Set Threshold so only the loudest moments cross it, then dial Ratio for the amount of squash.
- Short Attack catches transients; longer Release sounds more natural.

**Works well with:** [Audio Output](#audio-output), [Gain](#gain), [Audio Analyzer](#audio-analyzer), [Beat Detect](#beat-detect)

| Property | Value |
|----------|-------|
| **ID** | `audio-compressor` |
| **Icon** | `minimize-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | compressor, limiter, dynamics, audio, effect, mastering |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `threshold` | `number` | Threshold |
| `ratio` | `number` | Ratio: Overrides the Ratio control, 1–20 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `reduction` | `number` | Reduction (dB) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `threshold` | `slider` | `-24` | -60 – 0, step 1 | Threshold (dB) |
| `ratio` | `slider` | `4` | 1 – 20, step 0.5 | Ratio |
| `attack` | `slider` | `0.003` | 0 – 1, step 0.001 | Attack (s) |
| `release` | `slider` | `0.25` | 0 – 1, step 0.01 | Release (s) |
| `knee` | `slider` | `30` | 0 – 40, step 1 | Knee (dB) |

---

## Delay

Add delay/echo effect

### Info

Adds a delay or echo effect to the audio signal. The feedback control determines how many times the delayed signal repeats, and the wet control blends between dry and delayed audio.

**Tips:**
- Set feedback below 0.5 for a clean slapback echo, or above 0.7 for long, building repeats.
- Automate the delay time input for tape-style pitch warble effects.
- Use a short delay (under 30ms) with no feedback to create a simple doubling or comb filter effect.

**Works well with:** [Reverb](#reverb), [Gain](#gain), [Filter](#filter), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `audio-delay` |
| **Icon** | `repeat` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | delay, echo, feedback, repeat, effect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `time` | `number` | Time |
| `feedback` | `number` | Feedback: Overrides the Feedback control, 0–0.95 |
| `wet` | `number` | Wet: Overrides the Wet control, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `time` | `number` | `0.25` |  | Delay (s) |
| `feedback` | `number` | `0.5` | 0 – 0.95, step 0.01 | Feedback: How much of each echo comes back (kept below 0.95 so it can't run away) |
| `wet` | `number` | `0.5` | 0 – 1, step 0.01 | Wet: Echo level against the dry sound |

<!-- notes: audio-delay -->
### Implementation
Creates a feedback delay using `DelayNode` and `GainNode` for feedback routing. Wet/dry mixing combines original and delayed signals.
<!-- /notes -->

---

## Distortion

Waveshaping distortion / overdrive.

### Info

Adds harmonic distortion by waveshaping the signal. Amount controls how hard it is driven; Mix blends the distorted signal against the clean input.

**Tips:**
- Drive Amount from an envelope or LFO for evolving grit.
- Lower the Mix for parallel distortion that keeps the original punch.

**Works well with:** [Oscillator](#oscillator), [Filter](#filter), [Audio Output](#audio-output), [Bitcrusher](#bitcrusher)

| Property | Value |
|----------|-------|
| **ID** | `audio-distortion` |
| **Icon** | `flame` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | distortion, overdrive, fuzz, waveshaper, audio, effect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `amount` | `number` | Amount |
| `wet` | `number` | Mix: Overrides the Mix control, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `amount` | `slider` | `0.4` | 0 – 1, step 0.01 | Amount |
| `wet` | `slider` | `1` | 0 – 1, step 0.01 | Mix |

---

## Duck

Sidechain ducking: the music drops while another sound (a voice, a kick) plays.

### Info

Turns the music down while another sound plays, and back up when it stops: a voice over a backing track, a DJ talking over a mix, or a kick drum that makes pads pump. Wire the music into Audio and the sound that should win into Key. Depth is how far the music drops, Threshold how loud the key must be, Release how quickly the music comes back.

**Tips:**
- For a voice over music, Depth 0.6–0.8 and Release 0.3 keep it natural.
- For the pumping dance sound, key it with a kick, Depth 0.9 and Release 0.15.
- Amount tells you how far it is ducked: wire it into a visual to make it pulse with the key.
- The key is only listened to: send it to an Audio Output too if you want to hear it.

**Works well with:** [Audio Input](./inputs.md#audio-input), [Audio Output](#audio-output), [Compressor](#compressor), [Mixer](#mixer), [Bellows Speak](#bellows-speak)

| Property | Value |
|----------|-------|
| **ID** | `audio-duck` |
| **Icon** | `chevrons-down` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | duck, ducking, sidechain, side-chain, pump, compressor, voice over, podcast, dynamics, audio, effect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio: The music to duck |
| `key` | `audio` | Key: The sound that pushes the music down (sidechain) |
| `depth` | `number` | Depth: Overrides the Depth control, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `amount` | `number` | Amount: How far it is ducked now, 0–1 |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `depth` | `slider` | `0.75` | 0 – 1, step 0.01 | Depth: How far the music drops: 0.5 halves it, 1 silences it |
| `threshold` | `slider` | `-30` | -60 – 0, step 1 | Threshold (dB): How loud the key must be to start ducking; the full depth is 12 dB above |
| `release` | `slider` | `0.2` | 0.01 – 2, step 0.01 | Release (s): How smoothly it follows the key: longer comes back slower |

---

## Envelope (ADSR)

ADSR amplitude envelope

### Info

Generates a standard ADSR (Attack, Decay, Sustain, Release) amplitude envelope. When triggered, it ramps up through attack and decay to the sustain level, then ramps down on release. The envelope output can modulate volume, filter cutoff, or any other parameter.

**Tips:**
- Use a very short attack (under 5ms) for percussive sounds and longer values (50ms+) for pads.
- Connect the value output to non-audio parameters like visual brightness for synced animations.
- Pair with an oscillator and gain to build a basic subtractive synth voice from scratch.

**Works well with:** [Oscillator](#oscillator), [Gain](#gain), [Filter](#filter), [Synth](#synth), [Beat Detect](#beat-detect)

| Property | Value |
|----------|-------|
| **ID** | `envelope` |
| **Icon** | `trending-up` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger |
| `release` | `trigger` | Release |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `envelope` | `audio` | Envelope |
| `value` | `number` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `attack` | `slider` | `0.01` | 0.001 – 2, step 0.001 | Attack |
| `decay` | `slider` | `0.1` | 0.001 – 2, step 0.001 | Decay |
| `sustain` | `slider` | `0.5` | 0 – 1, step 0.01 | Sustain |
| `release` | `slider` | `0.3` | 0.001 – 5, step 0.001 | Release |

<!-- notes: envelope -->
### Implementation
Uses Web Audio `GainNode` with scheduled parameter automation for precise envelope timing. Can be used to modulate other audio parameters.
<!-- /notes -->

---

## Envelope Editor

Visual ADSR envelope with draggable curve control points

### Info

A visual ADSR envelope editor with draggable control points for shaping attack, decay, sustain, and release curves. Functions identically to the standard Envelope node but adds an interactive graphical display for intuitive editing.

**Tips:**
- Drag the control points directly on the curve for faster, more intuitive shaping than typing numbers.
- Use this node in place of the plain Envelope when you want visual feedback during design.
- Connect the value output to visual parameters for real-time envelope monitoring.

**Works well with:** [Oscillator](#oscillator), [Gain](#gain), [Filter](#filter), [Synth](#synth), [Beat Detect](#beat-detect)

| Property | Value |
|----------|-------|
| **ID** | `envelope-visual` |
| **Icon** | `trending-up` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Trigger |
| `release` | `trigger` | Release |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `envelope` | `audio` | Envelope |
| `value` | `number` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `attack` | `number` | `0.01` | 0.001 – 2, step 0.001 | Attack |
| `decay` | `number` | `0.1` | 0.001 – 2, step 0.001 | Decay |
| `sustain` | `number` | `0.5` | 0 – 1, step 0.01 | Sustain |
| `release` | `number` | `0.3` | 0.001 – 5, step 0.001 | Release |

---

## Filter

Filter audio frequencies

### Info

A standard biquad filter that removes or emphasizes frequencies in the audio signal. Supports lowpass, highpass, bandpass, and notch modes. The Q parameter controls the sharpness of the filter curve around the cutoff frequency.

**Tips:**
- Automate the frequency input with an envelope or LFO for classic filter sweep effects.
- Use bandpass mode with a high Q to isolate a narrow frequency band.
- Chain two filters in series for a steeper rolloff (24 dB/octave instead of 12).

**Works well with:** [Oscillator](#oscillator), [Gain](#gain), [Envelope (ADSR)](#envelope-adsr), [Audio Output](#audio-output), [SVF Filter](#svf-filter)

| Property | Value |
|----------|-------|
| **ID** | `filter` |
| **Icon** | `sliders` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | filter, lowpass, highpass, bandpass, cutoff, resonance, eq, effect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `frequency` | `number` | Freq |
| `Q` | `number` | Q: Overrides the Q control (resonance), 0.0001–100 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `frequency` | `number` | `1000` |  | Frequency |
| `Q` | `number` | `1` | 0.0001 – 100, step 0.1 | Q: Resonance: how sharp the filter is around its frequency |
| `type` | `select` | `lowpass` | `lowpass`, `highpass`, `bandpass`, `notch` | Type |

<!-- notes: filter -->
### Implementation
Creates a Web Audio `BiquadFilterNode` with the specified type and parameters.
<!-- /notes -->

---

## Gain

Adjust audio volume

### Info

Multiplies the audio signal amplitude by a gain factor. A value of 1 passes audio unchanged, values below 1 attenuate, and values above 1 amplify. This is the primary volume control node in any audio chain. Gain is a multiplier, so an envelope or LFO wired into it shapes the sound directly; the Volume controls on players and oscillators are in decibels instead.

**Tips:**
- Connect an envelope output to the gain input for amplitude modulation.
- Place a gain node right before audio output as a master volume control.
- Use a gain of 0 as a quick mute, or connect an LFO for tremolo effects.

**Works well with:** [Audio Output](#audio-output), [Oscillator](#oscillator), [Filter](#filter), [Envelope (ADSR)](#envelope-adsr), [Audio Player / Sampler](#audio-player--sampler)

| Property | Value |
|----------|-------|
| **ID** | `gain` |
| **Icon** | `volume-1` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | gain, volume, level, amplitude, amp, loudness |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `gain` | `number` | Gain (×): Times the signal: 1 unchanged, 0.5 half, 0 silent |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `gain` | `slider` | `1` | 0 – 4, step 0.01 | Gain (×): Times the signal, not decibels (Volume on players and oscillators is in dB): 1 unchanged, 0.5 half, 2 double, 0 silent |

<!-- notes: gain -->
### Implementation
Creates a Web Audio `GainNode`. Gain of 0 = silence, 1 = unity, 2 = double amplitude.
<!-- /notes -->

---

## Key Detect

Hears what key a sound or song is in. Unlike Chord Detect it listens to audio, not note numbers.

### Info

Listens to audio and estimates its musical key: the tonic (C to B) and whether it is major or minor, with a confidence. It collects which pitch classes sound over the last few seconds (chroma) and matches them against major and minor key profiles. Chord Detect, by contrast, names the chord from note numbers you give it.

**Tips:**
- Key # + 60 into a synth or Scale Quantize keeps generated notes in the song's key.
- Shorten "Listen over" for music that modulates; lengthen it for a steady read.
- Related keys share notes, so a single held chord can read as a neighbour (a G chord alone may say B minor or E minor): it is surest on a melody or a whole passage.

**Works well with:** [Audio Input](./inputs.md#audio-input), [Audio Player / Sampler](#audio-player--sampler), [Scale Quantize](./timing.md#scale-quantize), [Chord Detect](./timing.md#chord-detect)

| Property | Value |
|----------|-------|
| **ID** | `key-detect` |
| **Icon** | `key-round` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | key, key detection, tonality, scale, chroma, krumhansl, harmony, music analysis |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `reset` | `trigger` | Reset: Forget what it has heard and start over |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `key` | `string` | Key: The tonic: C, C#, D … B (empty until it has heard enough) |
| `scale` | `string` | Scale: major or minor |
| `confidence` | `number` | Confidence: How clearly it matches, 0–1 |
| `keyNumber` | `number` | Key #: The tonic as 0 (C) to 11 (B), −1 when unknown; add 60 for a MIDI note |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `window` | `number` | `10` | 1 – 120, step 1 | Listen Over (s): How much recent sound the estimate weighs: longer is steadier, shorter follows key changes |

---

## Looper

Records a loop from a sound, then plays it and layers more on top.

### Info

A live looper. Fire Record to start the first take and again to end it: that sets the loop's length, and it starts playing. Overdub layers whatever comes in on top as it plays; Play/Stop pauses it; Clear empties it. Wire a Metronome's Bar into Bar and the first take snaps to whole bars, so loops stay in time. Record also toggles overdub once a loop exists, for a one-button pedal.

**Tips:**
- A Keyboard key or a MIDI pedal into Record makes a one-button loop pedal.
- Wire a Metronome's Bar so loops line up with the beat.
- Several loopers on a Mixer give separate layers you can mute.

**Works well with:** [Metronome](./timing.md#metronome), [Mixer](#mixer), [Audio Input](./inputs.md#audio-input), [Bellows Instrument](#bellows-instrument)

| Property | Value |
|----------|-------|
| **ID** | `looper` |
| **Icon** | `repeat-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | looper, loop, overdub, record, layer, loop station, groove~, karma~, live looping |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `record` | `trigger` | Record: Start the first take, end it, then switch overdub on and off |
| `overdub` | `trigger` | Overdub: Layer what comes in on top of the loop (again to stop layering) |
| `play` | `trigger` | Play/Stop |
| `clear` | `trigger` | Clear |
| `bar` | `trigger` | Bar: A Metronome's Bar: the first take is snapped to whole bars |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `state` | `string` | State: empty, recording, playing, overdubbing or stopped |
| `length` | `number` | Length: Loop length in seconds |
| `position` | `number` | Position: Where the loop is, 0–1 |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `maxSeconds` | `number` | `60` | 1 – 300, step 1 | Longest Loop (s): Memory set aside for the loop (applies to a new looper: Stop and Play) |

---

## Loudness (LUFS)

Measures loudness the way broadcast and streaming do (LUFS), not just signal level.

### Info

A loudness meter to the EBU R128 / ITU BS.1770 standard. Momentary and Short-term follow how loud it sounds now; Integrated is the whole performance's loudness since you started or fired Reset, the figure streaming services normalise to (around −14 LUFS). True peak catches clipping between samples. Unlike Audio Analyzer's level, LUFS weighs frequencies the way ears do.

**Tips:**
- Put it on the master (an Audio Output's source) to check a set's level.
- Short-term through a Map Range makes a calmer level meter than raw level.
- Fire Reset at the start of a take so Integrated covers just that take.

**Works well with:** [Audio Analyzer](#audio-analyzer), [Mixer](#mixer), [Record Audio](./outputs.md#record-audio), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `loudness` |
| **Icon** | `gauge` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | loudness, lufs, lkfs, ebu r128, bs.1770, meter, true peak, mastering, broadcast |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `reset` | `trigger` | Reset: Start the Integrated measurement over |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `momentary` | `number` | Momentary: LUFS over the last 0.4 s (−70 is silence) |
| `shortTerm` | `number` | Short-term: LUFS over the last 3 s |
| `integrated` | `number` | Integrated: Gated LUFS since start or Reset: the number streaming targets (around −14) refer to |
| `truePeak` | `number` | True Peak (dB): Highest inter-sample peak, dBTP |

### Controls

None.

---

## Mixer

Mixes up to four sounds, each with its own level, pan, mute and solo.

### Info

Combines up to four sounds into one. Each channel has a level (1 = unchanged), a pan from left to right, mute, and solo: soloing a channel silences the ones that aren't soloed, in this mixer only. Levels outputs each channel's level after its fader, for meters or visuals.

**Tips:**
- Mix drums, bass and a pad here, then send the result to Audio Output or a Reverb.
- Expose the levels to the Control Panel for a live mixing desk.
- Levels into a visual makes each instrument drive its own shape.

**Works well with:** [Audio Output](#audio-output), [Reverb](#reverb), [Bellows Instrument](#bellows-instrument), [Audio Analyzer](#audio-analyzer)

| Property | Value |
|----------|-------|
| **ID** | `mixer` |
| **Icon** | `sliders-vertical` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | mixer, mix, channel, pan, mute, solo, bus, sum, matrix~, mixer chop, console |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `audio` | In 1 |
| `b` | `audio` | In 2 |
| `c` | `audio` | In 3 |
| `d` | `audio` | In 4 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `levels` | `array` | Levels: Each channel's level after its fader, 0–1 |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `level_a` | `slider` | `0.8` | 0 – 1.5, step 0.01 | Level 1 |
| `pan_a` | `slider` | `0` | -1 – 1, step 0.01 | Pan 1: −1 left, 0 centre, 1 right |
| `mute_a` | `toggle` | `false` |  | Mute 1 |
| `solo_a` | `toggle` | `false` |  | Solo 1 |
| `level_b` | `slider` | `0.8` | 0 – 1.5, step 0.01 | Level 2 |
| `pan_b` | `slider` | `0` | -1 – 1, step 0.01 | Pan 2: −1 left, 0 centre, 1 right |
| `mute_b` | `toggle` | `false` |  | Mute 2 |
| `solo_b` | `toggle` | `false` |  | Solo 2 |
| `level_c` | `slider` | `0.8` | 0 – 1.5, step 0.01 | Level 3 |
| `pan_c` | `slider` | `0` | -1 – 1, step 0.01 | Pan 3: −1 left, 0 centre, 1 right |
| `mute_c` | `toggle` | `false` |  | Mute 3 |
| `solo_c` | `toggle` | `false` |  | Solo 3 |
| `level_d` | `slider` | `0.8` | 0 – 1.5, step 0.01 | Level 4 |
| `pan_d` | `slider` | `0` | -1 – 1, step 0.01 | Pan 4: −1 left, 0 centre, 1 right |
| `mute_d` | `toggle` | `false` |  | Mute 4 |
| `solo_d` | `toggle` | `false` |  | Solo 4 |
| `master` | `slider` | `1` | 0 – 1.5, step 0.01 | Master |

---

## Mouth Calibrate

Records your mouth on a few vowels so Mouth Voice reads your face, not an average one

### Info

Teaches Mouth Voice your mouth. Turn on Calibrate Now (or pulse Start) and follow the Prompt: relax, then say and hold AH, EE, OO, OH and EH. Each shape is held for a moment while the node averages what the camera sees. The result is saved inside the node, so it stays with the flow, and comes out of Calibration: wire it into Mouth Voice. Run it again any time (new lighting, different person).

**Tips:**
- Wire Prompt into a Tracking Overlay Label so the instructions show over the video (it goes empty once calibrated).
- Exaggerate a little and keep your head still while each shape is held.
- Wire the same Landmarks into both nodes: calibration and playing must see the same features.

**Works well with:** [Mouth Voice](#mouth-voice), [Face Mesh](./ai.md#face-mesh), [Tracking Overlay](./visual.md#tracking-overlay)

| Property | Value |
|----------|-------|
| **ID** | `mouth-calibrate` |
| **Icon** | `scan-face` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | calibrate, mouth, face, vowel, voice, mediapipe, training |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `blendshapes` | `data` | Face Blendshapes |
| `landmarks` | `data` | Face Landmarks |
| `video` | `video` | Video (tongue reading) |
| `start` | `trigger` | Start |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `calibration` | `data` | Calibration |
| `prompt` | `string` | Prompt |
| `progress` | `number` | Progress |
| `calibrated` | `boolean` | Calibrated |
| `done` | `trigger` | Done |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `calibrate` | `toggle` | `false` |  | Calibrate Now: Turn on to start the guided run; it switches itself off when done. |
| `holdSeconds` | `slider` | `1.5` | 0.8 – 4, step 0.1 | Hold Each Shape (s) |
| `readTongue` | `toggle` | `false` |  | Record Tongue (experimental): Also record the tongue reading; match it with Read Tongue on in Mouth Voice. |
| `saved` | `text` | `""` |  | Saved Calibration: Filled in by the run. Clear it to forget the calibration. |

---

## Mouth Voice

Your mouth shape becomes a voice: face tracking picks the vowel you are making and the articulatory voice sings it

### Info

Mime and it speaks. Feed it MediaPipe Face blendshapes and it reads your mouth as three numbers: how open, how rounded (pucker) and how spread (smile). The nearest vowel (ee, ih, ay, eh, a, ah, uh, aw, oh, oo) is what the articulatory voice sings, morphing between them at your speed, while the voice’s own jaw, lips and tongue follow your mouth between vowels. Lip gestures add consonants: hum (m), puff then open (p), hum then open (b), oo opening fast (w), lower lip under the teeth (v), funnelled lips with teeth showing (sh), tongue out (th). Wire Face Landmarks too for a sharper reading of lip opening and width, and a Calibration from Mouth Calibrate to match YOUR mouth instead of an average one.

**Tips:**
- Basic: Webcam → MediaPipe Face → Blendshapes into Face Blendshapes, Audio on to an Audio Output.
- Better: also wire Face → Landmarks, and add a Mouth Calibrate node: run it once (relax, ah, ee, oo, oh, eh) and wire its Calibration in.
- Shapes read differently on every face. Uncalibrated, raise Mouth Sensitivity if the vowel rarely leaves "uh", lower it if it jumps to "ah".
- Read Tongue From Video is a rough guess from the colours inside your mouth; it helps ee vs eh in good light and does little in dim light.
- Wire a pitch into Note (a Keyboard, or eyebrows through a Remap and Scale Quantize) to sing with your mouth.

**Works well with:** [Face Mesh](./ai.md#face-mesh), [Mouth Calibrate](#mouth-calibrate), [Tracking Overlay](./visual.md#tracking-overlay), [Scale Quantize](./timing.md#scale-quantize), [Bellows Reverb](#bellows-reverb), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `bellows-mouth-voice` |
| **Icon** | `mic` |
| **Version** | 2.0.0 |
| **Platforms** | web, electron |
| **Tags** | bellows, voice, vocal, mouth, lip, face, vowel, ipa, puppet, mime, articulatory, mediapipe, calibrate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `blendshapes` | `data` | Face Blendshapes |
| `landmarks` | `data` | Face Landmarks (sharper) |
| `calibration` | `data` | Calibration |
| `video` | `video` | Video (tongue reading) |
| `note` | `number` | Note |
| `gate` | `boolean` | Gate (override) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `ipa` | `string` | Sound (IPA) |
| `word` | `string` | Sound (as in…) |
| `open` | `number` | Open |
| `round` | `number` | Round |
| `spread` | `number` | Spread |
| `tongue` | `number` | Tongue Height |
| `calibrated` | `boolean` | Calibrated |
| `sounding` | `boolean` | Sounding |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `voicing` | `select` | `open` | `open`, `face`, `gate` | Sound When |
| `threshold` | `slider` | `0.1` | 0.02 – 0.5, step 0.01 | Open Threshold |
| `sensitivity` | `slider` | `1.2` | 0.5 – 3, step 0.05 | Mouth Sensitivity |
| `follow` | `slider` | `0.6` | 0 – 1, step 0.05 | Follow Mouth Exactly: How far the voice’s jaw, lips and tongue follow your exact shape between vowels (0 = clean vowels only). |
| `glide` | `slider` | `0.08` | 0.01 – 0.4, step 0.01 | Morph Speed (s) |
| `consonants` | `toggle` | `true` |  | Lip Consonants (p b m w v sh th): Puffed cheeks then open = p; hum then open = b; oo opening fast = w; funnelled lips with teeth showing = sh. |
| `readTongue` | `toggle` | `false` |  | Read Tongue From Video (experimental): Looks inside the open mouth for how high the tongue sits. Needs Video and Landmarks wired and light on your face. |
| `baseNote` | `number` | `57` | 24 – 96, step 1 | Note (if unwired) |
| `voice` | `select` | `pop-female` | `narrator-male`, `narrator-female`, `child`, `bass`, `baritone`, `tenor`, `contralto`, `mezzo`, … (14) | Voice |
| `accent` | `select` | `general-american` | `general-american`, `canadian`, `californian`, `new-york`, `boston`, `inland-north`, `southern-us`, `received-pronunciation`, … (31) | Accent |
| `shape` | `select` | `neutral` | `neutral`, `smile`, `pout`, `operatic`, `belt`, `nasal`, `muffled`, `tense`, … (10) | Mouth Posture |
| `dictionary` | `toggle` | `true` |  | Dictionary Pronunciation: Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly. |
| `mouth` | `toggle` | `true` |  | Mouth Outputs: Read the jaw / lips / tongue as it plays (up to 8 voices at once). |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Noise (audio)

White, pink or brown noise: a sound source for wind, surf, hi-hats and risers.

### Info

Plays continuous noise. White noise is bright, pink noise sounds even from low to high, and brown noise is deep and soft, like surf. Shape it with a Filter and an Envelope to make wind, waves, hi-hats or risers.

**Tips:**
- Noise through a Filter with an LFO on the cutoff sounds like wind.
- A short Envelope on Level turns white noise into a hi-hat or snare.

**Works well with:** [Filter](#filter), [Envelope (ADSR)](#envelope-adsr), [Mixer](#mixer), [Reverb](#reverb)

| Property | Value |
|----------|-------|
| **ID** | `audio-noise` |
| **Icon** | `audio-waveform` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | noise, white noise, pink noise, brown noise, hiss, wind, noise~, pink~, noise chop |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `level` | `number` | Level |
| `gate` | `boolean` | On: Overrides the On control |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `color` | `select` | `white` | `white`, `pink`, `brown` | Color: White is bright and hissy; pink is even across octaves; brown is deep, like surf. |
| `level` | `slider` | `0.3` | 0 – 1, step 0.01 | Level |
| `gate` | `toggle` | `true` |  | On |

---

## Note Pattern

Plays a melody or rhythm written as text, one step at a time (Tidal-style mini-notation).

### Info

Write a melody as text and it plays one step each time Step fires. Items in a line share a cycle: "c4 e4 g4" is three steps, "[c4 e4] g4" squeezes two notes into the first half, "[c4,e4,g4]" is a chord, "~" a rest, "c4*2" repeats, "c4/2" stretches over two cycles, "\<c4 e4>" takes turns each cycle, and "c4?" plays only sometimes. Steps per cycle works itself out so every note lands on a step; wire a Metronome's Beat into Step and Note + Trigger into a synth.

**Tips:**
- A Metronome's Beat into Step, Notes and Trigger into Bellows SoundFont, Synth or SFZ Instrument.
- Set Steps per cycle to 16 to lock a pattern to sixteenth notes whatever it contains.
- <> is the easy way to vary a riff: "c4 e4 \<g4 a4 b4>" changes its last note each time round.
- A mistake shows on the node with the column where it is.

**Works well with:** [Metronome](./timing.md#metronome), [Bellows SoundFont](#bellows-soundfont), [SFZ Instrument](#sfz-instrument), [Synth](#synth), [Scale Quantize](./timing.md#scale-quantize)

| Property | Value |
|----------|-------|
| **ID** | `note-pattern` |
| **Icon** | `list-music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | pattern, mini-notation, tidal, strudel, melody, sequence, live coding, notes, rhythm, step |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `step` | `trigger` | Step: Advance one step (a Metronome's Beat, or a Clock) |
| `reset` | `trigger` | Reset: Back to the start of the pattern |
| `pattern` | `string` | Pattern: Replaces the Pattern text when wired |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note: MIDI note of the step (the lowest, for a chord) |
| `notes` | `array` | Notes (chord): Every note starting on this step |
| `velocity` | `number` | Velocity |
| `trigger` | `trigger` | Trigger: Fires on steps that play a note |
| `duration` | `number` | Duration (steps): How many steps the note lasts |
| `position` | `number` | Step in Cycle: 0-based step within the current cycle |
| `cycle` | `number` | Cycle |
| `error` | `string` | Error: What is wrong with the pattern text, with the column (empty when fine) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pattern` | `text` | `c4 e4 g4 [c5 b4]` |  | Pattern: Notes (c4, eb3, f#5 or 60), ~ rest, [ ] group, [a,b] chord, a*2 repeat, a/2 stretch, \<a b> alternate, a? sometimes |
| `steps` | `number` | `0` | 0 – 64, step 1 | Steps per Cycle: 0 works it out from the pattern so every note lands on a step |
| `velocity` | `number` | `100` | 0 – 127, step 1 | Velocity |
| `chance` | `number` | `0.5` | 0 – 1, step 0.01 | Chance for ?: How often a note marked ? plays |

---

## Oscillator

Generate audio waveform

### Info

Generates a continuous audio waveform at a specified frequency. Supports sine, square, triangle, and sawtooth shapes. This is a fundamental building block for synthesis, test tones, and modulation sources.

**Tips:**
- Use sine for pure tones and sub-bass; use sawtooth for harmonically rich leads and basses.
- Connect the frequency input from a MIDI node or envelope to play melodic pitches.
- Detune two oscillators slightly against each other for a thick, chorused sound.

**Works well with:** [Gain](#gain), [Filter](#filter), [Envelope (ADSR)](#envelope-adsr), [Audio Output](#audio-output), [Audio Analyzer](#audio-analyzer)

| Property | Value |
|----------|-------|
| **ID** | `oscillator` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | oscillator, osc, tone, sine, square, saw, triangle, synth, generator |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `frequency` | `number` | Freq |
| `detune` | `number` | Detune |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `frequency` | `number` | Freq |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `frequency` | `number` | `440` |  | Frequency |
| `detune` | `number` | `0` |  | Detune |
| `waveform` | `select` | `sine` | `sine`, `square`, `triangle`, `sawtooth` | Waveform |
| `volume` | `number` | `-6` |  | Volume (dB) |

<!-- notes: oscillator -->
### Implementation
Creates a Web Audio `OscillatorNode` connected to a `GainNode` for volume control.
<!-- /notes -->

---

## Parametric EQ

3-band parametric equalizer with visual frequency response and draggable bands

### Info

A 3-band parametric equalizer with a visual frequency response display and draggable band controls. Each band has independent frequency, gain, and Q settings for precise tonal shaping across the low, mid, and high ranges.

**Tips:**
- Drag the band handles in the visual display for quick, intuitive adjustments.
- Cut narrow bands (high Q, negative gain) to remove problem frequencies rather than boosting others.
- Use gentle broad boosts (low Q, small positive gain) for overall tonal warmth or brightness.

**Works well with:** [Audio Player / Sampler](#audio-player--sampler), [Gain](#gain), [Audio Output](#audio-output), [Reverb](#reverb), [Filter](#filter)

| Property | Value |
|----------|-------|
| **ID** | `parametric-eq` |
| **Icon** | `sliders-horizontal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `freq1` | `number` | `200` | 20 – 20000, step 1 | Freq 1 |
| `gain1` | `number` | `0` | -24 – 24, step 0.1 | Gain 1 |
| `q1` | `number` | `1` | 0.1 – 10, step 0.1 | Q 1 |
| `freq2` | `number` | `1000` | 20 – 20000, step 1 | Freq 2 |
| `gain2` | `number` | `0` | -24 – 24, step 0.1 | Gain 2 |
| `q2` | `number` | `1` | 0.1 – 10, step 0.1 | Q 2 |
| `freq3` | `number` | `5000` | 20 – 20000, step 1 | Freq 3 |
| `gain3` | `number` | `0` | -24 – 24, step 0.1 | Gain 3 |
| `q3` | `number` | `1` | 0.1 – 10, step 0.1 | Q 3 |

<!-- notes: parametric-eq -->
### Controls (per band, 3 bands)
| Control | Type | Default | Props | Description |
|---------|------|---------|-------|-------------|
| `freqN` | `number` | varies | min: 20, max: 20000 | Band frequency |
| `gainN` | `number` | `0` | min: -24, max: 24 | Band gain (dB) |
| `qN` | `number` | `1` | min: 0.1, max: 10 | Band Q factor |

### Implementation
Custom UI with visual frequency response curve and draggable band markers. Uses three `BiquadFilterNode`s in series for each band.
<!-- /notes -->

---

## Pitch Detect

Detect pitch from audio input

### Info

Analyzes an audio signal to estimate its fundamental pitch. Outputs the detected frequency in Hz, the musical note name, octave number, MIDI note value, and a confidence score indicating detection reliability.

**Tips:**
- Narrow the min/max frequency range to improve accuracy for a known instrument or voice.
- Use the confidence output to gate downstream processing so only strong detections pass through.
- Feed the MIDI output into a synth node to create a pitch-following harmonizer.

**Works well with:** [Audio Player / Sampler](#audio-player--sampler), [Audio Analyzer](#audio-analyzer), [Synth](#synth), [Oscillator](#oscillator)

| Property | Value |
|----------|-------|
| **ID** | `pitch-detect` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `frequency` | `number` | Frequency (Hz) |
| `note` | `string` | Note |
| `octave` | `number` | Octave |
| `midi` | `number` | MIDI |
| `confidence` | `number` | Confidence |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `minFreq` | `number` | `50` | 20 – 1000, step 1 | Min Freq |
| `maxFreq` | `number` | `2000` | 100 – 10000, step 1 | Max Freq |

<!-- notes: pitch-detect -->
### Implementation
Uses autocorrelation-based pitch detection (YIN algorithm or similar) on the audio signal's time-domain data.
<!-- /notes -->

---

## Poly Voice

Plays a chord — a MIDI-note array — as simultaneous bellowsjs voices

### Info

The polyphonic counterpart to the Bellows Instrument: it takes a Notes array (a chord) and plays every note at once on one bellowsjs voice, so harmony from a Chord or Progression node actually sounds as a chord. Pick a preset or a manual engine, just like Bellows Instrument. Trigger fires the whole chord as a one-shot; Gate sustains it until Gate goes low. Wire Chord.notes or Progression.notes into Notes and a clock into Trigger (or a held Gate).

**Tips:**
- Feed Chord or Progression’s Notes output straight in — no arpeggiator needed to hear a chord.
- Trigger plays the chord as a one-shot; hold Gate high to sustain it.
- Pick a polyphonic engine (additive, va, fm, modal…) so all voices ring together.

**Works well with:** [Chord](./timing.md#chord), [Progression](./timing.md#progression), [Metronome](./timing.md#metronome), [Bellows Instrument](#bellows-instrument), [Scale Quantize](./timing.md#scale-quantize)

| Property | Value |
|----------|-------|
| **ID** | `poly-voice` |
| **Icon** | `music` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | poly, chord, polyphony, bellows, harmony, voice |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `notes` | `data` | Notes |
| `velocity` | `number` | Velocity |
| `gate` | `boolean` | Gate |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `preset` | `select` | `""` | ``, `nylon-guitar`, `steel-guitar`, `twelve-string`, `muted-electric`, `clean-electric`, `bass-guitar`, `banjo`, … (51) | Preset: A ready-made instrument, or Manual to build your own from an engine. |
| `m_tone` | `slider` | `0` | -1 – 1, step 0.01 | Tone (darker ↔ brighter): Shades the preset: 0 is the instrument as voiced. Shown when `preset` isn't ``. |
| `m_attack` | `slider` | `0` | -1 – 1, step 0.01 | Attack (snappier ↔ softer) Shown when `preset` isn't ``. |
| `m_release` | `slider` | `0` | -1 – 1, step 0.01 | Release (shorter ↔ longer) Shown when `preset` isn't ``. |
| `m_length` | `slider` | `0` | -1 – 1, step 0.01 | Length (shorter ↔ longer ring) Shown when `preset` isn't ``. |
| `m_vibrato` | `slider` | `0` | 0 – 1, step 0.01 | Vibrato: Bowed strings and voices. Shown when `preset` isn't ``. |
| `engine` | `select` | `additive` | `va`, `fm`, `additive`, `wavetable`, `pluck`, `string`, `tube`, `modal`, … (17) | Engine Shown when `preset` is ``. |
| `p_va_shape` | `select` | `0` | `0`, `1`, `2`, `3` | Waveform Shown when `engine` is `va` and `preset` is ``. |
| `p_va_detune` | `number` | `7` | 0 – 100, step 0.1 | Detune (cents) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_sub` | `number` | `0` | 0 – 1, step 0.001 | Sub Oscillator Shown when `engine` is `va` and `preset` is ``. |
| `p_va_cutoff` | `number` | `9000` | 20 – 20000, step 1 | Cutoff (Hz) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_resonance` | `number` | `0.2` | 0 – 1, step 0.001 | Resonance Shown when `engine` is `va` and `preset` is ``. |
| `p_va_filterType` | `select` | `0` | `0`, `1` | Filter Type Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_envAmount` | `number` | `0` | -6 – 6, step 0.01 | Filter Env Amount (oct) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_attack` | `number` | `0.005` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_decay` | `number` | `0.1` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_sustain` | `number` | `0.8` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `va` and `preset` is ``. |
| `p_va_release` | `number` | `0.2` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `va` and `preset` is ``. |
| `p_va_fAttack` | `number` | `0.003` | 0 – 10, step 0.001 | Filter Attack (s) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_fDecay` | `number` | `0.15` | 0 – 10, step 0.001 | Filter Decay (s) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_fSustain` | `number` | `0.5` | 0 – 1, step 0.001 | Filter Sustain Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_fRelease` | `number` | `0.2` | 0 – 10, step 0.001 | Filter Release (s) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_drift` | `number` | `0` | 0 – 1, step 0.001 | Analog Drift Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_velLevel` | `number` | `0.5` | 0 – 1, step 0.001 | Velocity → Level Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_va_velFilter` | `number` | `0` | 0 – 4, step 0.001 | Velocity → Cutoff (oct) Shown when `engine` is `va` and `preset` is `` and `advanced` is `true`. |
| `p_fm_ops` | `number` | `4` | 2 – 6, step 1 | Operators Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_algorithm` | `number` | `1` | 1 – 8, step 1 | Algorithm Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_feedback` | `number` | `0` | 0 – 1, step 0.001 | Feedback Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_brightness` | `number` | `0.5` | 0 – 2, step 0.001 | Brightness Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_attack` | `number` | `0.003` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_decay` | `number` | `0.3` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_sustain` | `number` | `0.7` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_release` | `number` | `0.3` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `fm` and `preset` is ``. |
| `p_fm_mAttack` | `number` | `0.002` | 0 – 10, step 0.001 | Mod Attack (s) Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_mDecay` | `number` | `0.4` | 0 – 10, step 0.001 | Mod Decay (s) Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_mSustain` | `number` | `0.5` | 0 – 1, step 0.001 | Mod Sustain Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_fm_mRelease` | `number` | `0.2` | 0 – 10, step 0.001 | Mod Release (s) Shown when `engine` is `fm` and `preset` is `` and `advanced` is `true`. |
| `p_additive_morph` | `number` | `0` | 0 – 1, step 0.001 | Partial Morph Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_inharm` | `number` | `0` | 0 – 0.02, step 0.00001 | Inharmonicity Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_decay` | `number` | `2` | 0.01 – 20, step 0.001 | Partial Decay (s) Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_rolloff` | `number` | `0.8` | 0.3 – 1, step 0.0001 | Partial Rolloff Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_attack` | `number` | `0.002` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_release` | `number` | `0.3` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `additive` and `preset` is ``. |
| `p_additive_gain` | `number` | `1` | 0 – 2, step 0.001 | Engine Gain Shown when `engine` is `additive` and `preset` is `` and `advanced` is `true`. |
| `p_wavetable_position` | `number` | `0` | 0 – 1, step 0.001 | Table Position Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_scanRate` | `number` | `0.5` | 0 – 20, step 0.001 | Scan Rate (Hz) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_scanDepth` | `number` | `0` | 0 – 1, step 0.001 | Scan Depth Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_envToPosition` | `number` | `0` | -1 – 1, step 0.001 | Envelope → Position Shown when `engine` is `wavetable` and `preset` is `` and `advanced` is `true`. |
| `p_wavetable_attack` | `number` | `0.005` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_decay` | `number` | `0.1` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_sustain` | `number` | `0.8` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_release` | `number` | `0.2` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_filter` | `number` | `0` | 0 – 1, step 0.001 | Filter Amount Shown when `engine` is `wavetable` and `preset` is `` and `advanced` is `true`. |
| `p_wavetable_cutoff` | `number` | `8000` | 20 – 20000, step 1 | Cutoff (Hz) Shown when `engine` is `wavetable` and `preset` is ``. |
| `p_wavetable_resonance` | `number` | `0.1` | 0 – 1, step 0.001 | Resonance Shown when `engine` is `wavetable` and `preset` is `` and `advanced` is `true`. |
| `p_pluck_damp` | `number` | `0.35` | 0 – 1, step 0.001 | Damping Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_pickPos` | `number` | `0.28` | 0 – 0.95, step 0.0001 | Pick Position Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_exciteType` | `select` | `0` | `0`, `1` | Excitation Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_decay` | `number` | `2.5` | 0.05 – 20, step 0.001 | Decay (s) Shown when `engine` is `pluck` and `preset` is ``. |
| `p_pluck_level` | `number` | `0.9` | 0 – 1, step 0.001 | Level Shown when `engine` is `pluck` and `preset` is ``. |
| `p_string_damp` | `number` | `0.35` | 0 – 1, step 0.001 | Damping Shown when `engine` is `string` and `preset` is ``. |
| `p_string_sustain` | `number` | `0.6` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `string` and `preset` is ``. |
| `p_string_dispersion` | `number` | `0` | 0 – 1, step 0.001 | Stiffness Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_bow` | `number` | `0` | 0 – 1, step 0.001 | Bowing Shown when `engine` is `string` and `preset` is ``. |
| `p_string_bowPressure` | `number` | `0.5` | 0 – 1, step 0.001 | Bow Pressure Shown when `engine` is `string` and `preset` is ``. |
| `p_string_bowSpeed` | `number` | `0.5` | 0 – 1, step 0.001 | Bow Speed Shown when `engine` is `string` and `preset` is ``. |
| `p_string_level` | `number` | `0.9` | 0 – 1, step 0.001 | Level Shown when `engine` is `string` and `preset` is ``. |
| `p_string_body` | `number` | `0` | 0 – 1, step 0.001 | Body Resonance Shown when `engine` is `string` and `preset` is ``. |
| `p_string_bodySize` | `number` | `0` | 0 – 1, step 0.001 | Body Size Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_bowNoise` | `number` | `0` | 0 – 1, step 0.001 | Bow Noise Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_attackBite` | `number` | `0` | 0 – 1, step 0.001 | Attack Bite Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_vibRate` | `number` | `6.1` | 3 – 9, step 0.001 | Vibrato Rate (Hz) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_vibDepth` | `number` | `0` | 0 – 50, step 0.01 | Vibrato Depth (cents) Shown when `engine` is `string` and `preset` is ``. |
| `p_string_vibOnset` | `number` | `0.3` | 0 – 1, step 0.001 | Vibrato Onset (s) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_bowPos` | `number` | `0.11` | 0.06 – 0.2, step 0.0001 | Bow Position Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_dynamics` | `number` | `0` | 0 – 1, step 0.001 | Dynamics Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_polDetune` | `number` | `0` | 0 – 5, step 0.001 | Polarization Detune (cents) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_glide` | `number` | `0.03` | 0 – 0.5, step 0.0001 | Glide (s) Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_string_legatoScratch` | `number` | `0.15` | 0 – 1, step 0.001 | Legato Scratch Shown when `engine` is `string` and `preset` is `` and `advanced` is `true`. |
| `p_tube_breath` | `number` | `0.85` | 0 – 1, step 0.001 | Breath Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_noise` | `number` | `0.1` | 0 – 1, step 0.001 | Noise Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_level` | `number` | `0.7` | 0 – 1, step 0.001 | Level Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_glide` | `number` | `0.03` | 0 – 0.5, step 0.0001 | Glide (s) Shown when `engine` is `tube` and `preset` is ``. |
| `p_tube_legatoScratch` | `number` | `0.15` | 0 – 1, step 0.001 | Legato Scratch Shown when `engine` is `tube` and `preset` is ``. |
| `p_modal_material` | `select` | `0` | `0`, `1`, `2`, `3`, `4` | Material Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_decay` | `number` | `2` | 0.05 – 30, step 0.001 | Decay (s) Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_brightness` | `number` | `0.5` | 0 – 1, step 0.001 | Brightness Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_strikeHardness` | `number` | `0.6` | 0 – 1, step 0.001 | Strike Hardness Shown when `engine` is `modal` and `preset` is ``. |
| `p_modal_level` | `number` | `0.6` | 0 – 1, step 0.001 | Level Shown when `engine` is `modal` and `preset` is ``. |
| `p_westcoast_foldAmount` | `number` | `0.35` | 0 – 1, step 0.001 | Fold Amount Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_foldStages` | `number` | `2` | 1 – 6, step 1 | Fold Stages Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_foldEnv` | `number` | `0.5` | 0 – 1, step 0.001 | Fold Envelope Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_lpgColor` | `number` | `0.7` | 0 – 1, step 0.001 | Low-Pass Gate Color Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_lpgDecay` | `number` | `0.5` | 0.02 – 5, step 0.0001 | Low-Pass Gate Decay (s) Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_westcoast_level` | `number` | `0.8` | 0 – 1, step 0.001 | Level Shown when `engine` is `westcoast` and `preset` is ``. |
| `p_formant_vowel` | `number` | `0` | 0 – 4, step 0.001 | Vowel (a → e → i → o → u) Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_breath` | `number` | `0.1` | 0 – 1, step 0.001 | Breath Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_vibratoRate` | `number` | `5` | 0 – 12, step 0.01 | Vibrato Rate (Hz) Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_vibratoDepth` | `number` | `0.25` | 0 – 2, step 0.001 | Vibrato Depth (semitones) Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_shape` | `select` | `0` | `0`, `1` | Source Shown when `engine` is `formant` and `preset` is ``. |
| `p_formant_level` | `number` | `1` | 0 – 2, step 0.001 | Level Shown when `engine` is `formant` and `preset` is ``. |
| `p_harmonic_brightness` | `number` | `0.5` | 0 – 1, step 0.001 | Brightness Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_evenOdd` | `number` | `0.5` | 0 – 1, step 0.001 | Even / Odd Harmonics Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_formantShift` | `number` | `1` | 0.25 – 4, step 0.0001 | Formant Shift Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_noiseMix` | `number` | `0.1` | 0 – 1, step 0.001 | Noise Mix Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_noiseColor` | `number` | `2` | 0.25 – 16, step 0.001 | Noise Color Shown when `engine` is `harmonic` and `preset` is `` and `advanced` is `true`. |
| `p_harmonic_portamento` | `number` | `0` | 0 – 4, step 0.001 | Portamento (s) Shown when `engine` is `harmonic` and `preset` is `` and `advanced` is `true`. |
| `p_harmonic_attack` | `number` | `0.01` | 0.001 – 4, step 0.0001 | Attack (s) Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_release` | `number` | `0.3` | 0.01 – 8, step 0.0001 | Release (s) Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_harmonic_level` | `number` | `0.8` | 0 – 1, step 0.001 | Level Shown when `engine` is `harmonic` and `preset` is ``. |
| `p_noise_color` | `select` | `0` | `0`, `1`, `2`, `3`, `4` | Noise Color Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_filterMode` | `select` | `0` | `0`, `1`, `2` | Filter Mode Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_cutoff` | `number` | `2000` | 20 – 20000, step 1 | Cutoff (Hz) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_resonance` | `number` | `0.1` | 0 – 1, step 0.001 | Resonance Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_envAmount` | `number` | `0` | -6 – 6, step 0.01 | Filter Env Amount (oct) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_keyTrack` | `number` | `0` | 0 – 1, step 0.001 | Key Tracking Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_attack` | `number` | `0.002` | 0 – 10, step 0.001 | Attack (s) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_decay` | `number` | `0.15` | 0 – 10, step 0.001 | Decay (s) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_sustain` | `number` | `0.3` | 0 – 1, step 0.001 | Sustain Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_release` | `number` | `0.1` | 0 – 10, step 0.001 | Release (s) Shown when `engine` is `noise` and `preset` is ``. |
| `p_noise_fAttack` | `number` | `0.001` | 0 – 10, step 0.001 | Filter Attack (s) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_fDecay` | `number` | `0.12` | 0 – 10, step 0.001 | Filter Decay (s) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_fSustain` | `number` | `0` | 0 – 1, step 0.001 | Filter Sustain Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_noise_fRelease` | `number` | `0.1` | 0 – 10, step 0.001 | Filter Release (s) Shown when `engine` is `noise` and `preset` is `` and `advanced` is `true`. |
| `p_kick_clickTune` | `number` | `6` | 1 – 16, step 1 | Click Pitch Shown when `engine` is `kick` and `preset` is ``. |
| `p_kick_pitchDecay` | `number` | `0.05` | 0.005 – 0.5, step 0.00001 | Pitch Decay (s) Shown when `engine` is `kick` and `preset` is ``. |
| `p_kick_decay` | `number` | `0.4` | 0.05 – 2, step 0.0001 | Decay (s) Shown when `engine` is `kick` and `preset` is ``. |
| `p_kick_drive` | `number` | `2` | 0 – 10, step 0.01 | Drive Shown when `engine` is `kick` and `preset` is ``. |
| `p_snare_tone` | `number` | `0.5` | 0 – 1, step 0.001 | Tone Shown when `engine` is `snare` and `preset` is ``. |
| `p_snare_decay` | `number` | `0.18` | 0.05 – 1, step 0.00001 | Decay (s) Shown when `engine` is `snare` and `preset` is ``. |
| `p_snare_snap` | `number` | `0.15` | 0.02 – 1, step 0.00001 | Snap (s) Shown when `engine` is `snare` and `preset` is ``. |
| `p_hat_decay` | `number` | `0.08` | 0.02 – 2, step 0.0001 | Decay (s) Shown when `engine` is `hat` and `preset` is ``. |
| `p_hat_tone` | `number` | `1` | 0.2 – 2, step 0.001 | Tone Shown when `engine` is `hat` and `preset` is ``. |
| `p_clap_decay` | `number` | `0.25` | 0.05 – 2, step 0.0001 | Decay (s) Shown when `engine` is `clap` and `preset` is ``. |
| `p_clap_spread` | `number` | `0.012` | 0.005 – 0.05, step 0.000001 | Spread (s) Shown when `engine` is `clap` and `preset` is ``. |
| `p_clap_tone` | `number` | `1200` | 400 – 4000, step 0.1 | Tone (Hz) Shown when `engine` is `clap` and `preset` is ``. |
| `p_tom_decay` | `number` | `0.35` | 0.05 – 2, step 0.0001 | Decay (s) Shown when `engine` is `tom` and `preset` is ``. |
| `p_tom_sweep` | `number` | `0.08` | 0.01 – 0.5, step 0.00001 | Pitch Sweep (s) Shown when `engine` is `tom` and `preset` is ``. |
| `p_tom_noise` | `number` | `0.15` | 0 – 1, step 0.001 | Noise Shown when `engine` is `tom` and `preset` is ``. |
| `advanced` | `toggle` | `false` |  | Show All Parameters Shown when `preset` is ``. |
| `insertFx` | `select` | `""` | ``, `filter`, `delay`, `tapeDelay`, `multitap`, `chorus`, `flanger`, `phaser`, … (23) | Insert Effect Shown when `preset` is ``. |
| `fxParams` | `text` | `""` |  | Effect Settings (k=v) Shown when `preset` is `` and `insertFx` isn't ``. |
| `params` | `text` | `""` |  | Raw Engine Params (k=v) Shown when `preset` is ``. |
| `gain` | `number` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `number` | `0` | -1 – 1, step 0.01 | Pan (L ← → R) |

---

## Reverb

Add reverb effect

### Info

Simulates the reflections of a physical space by applying a reverb tail to the audio signal. The decay control sets how long the reverb rings out, and the wet control blends between dry and reverberant audio.

**Tips:**
- Keep wet below 0.3 for subtle room ambience, or push above 0.7 for atmospheric wash effects.
- Increase pre-delay slightly to preserve transient clarity before the reverb tail begins.
- Place reverb after delay in the signal chain for a cleaner echo-into-space effect.

**Works well with:** [Delay](#delay), [Gain](#gain), [Audio Output](#audio-output), [Filter](#filter)

| Property | Value |
|----------|-------|
| **ID** | `reverb` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | reverb, room, space, ambience, hall, echo, effect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio (required) |
| `wet` | `number` | Wet: Overrides the Wet control, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `decay` | `slider` | `1.5` | 0.1 – 10, step 0.1 | Decay |
| `wet` | `slider` | `0.5` | 0 – 1, step 0.01 | Wet |
| `preDelay` | `slider` | `0.01` | 0 – 0.1, step 0.001 | Pre-Delay |

<!-- notes: reverb -->
### Implementation
Generates impulse response programmatically or uses `ConvolverNode` with a synthesized IR based on decay time.
<!-- /notes -->

---

## SFZ Instrument

Plays an SFZ sample instrument from a folder or a URL.

### Info

Plays a sample instrument in the open SFZ format: a text file mapping recordings to keys and velocities, with its sample files beside it. Choose its folder (it stays loaded for this session; pick it again after reopening the flow) or give a URL to the .sfz, then play it from Note + Trigger, hold notes with Gate, or send a chord to Notes. Free SFZ instruments include the Salamander piano and VCSL orchestra.

**Tips:**
- A folder with several .sfz files: type which one into ".sfz in folder".
- Wire Audio into an Audio Output, or through Reverb and the Mixer first.
- Big instruments take a moment to decode; Loading is high meanwhile.

**Works well with:** [Keyboard](./inputs.md#keyboard), [MIDI Input](./inputs.md#midi-input), [Note Pattern](#note-pattern), [Bellows Reverb](#bellows-reverb)

| Property | Value |
|----------|-------|
| **ID** | `sfz-instrument` |
| **Icon** | `piano` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | sfz, sampler, instrument, samples, piano, multisample, sforzando, sample library, bellows |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `notes` | `array` | Notes (chord) |
| `velocity` | `number` | Velocity |
| `gate` | `boolean` | Gate |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `regions` | `number` | Regions: Sample regions loaded |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `url` | `text` | `""` |  | .sfz URL: Its samples load from next to it. Leave empty to use a picked folder. |
| `file` | `text` | `""` |  | .sfz in folder: Which .sfz in the picked folder (the first when empty) |
| `gain` | `slider` | `0.8` | 0 – 2, step 0.01 | Level |
| `pan` | `slider` | `0` | -1 – 1, step 0.01 | Pan |

---

## Split Stems

Splits a song into drums, bass, other and vocals (htdemucs, on your machine) and plays them together

### Info

Splits a song into four stems, drums, bass, other (keys, guitars, the rest) and vocals, with Meta's htdemucs model running on your machine, then plays them together from four audio outputs. Mute the vocals for karaoke, put the drums through an effect, drive visuals from the bass alone. Pick a song from your library (or a URL) and press Separate: the model downloads once (166 MB, or 316 MB for Best), and a song takes a while (minutes on a laptop; Progress counts it, and Speed says how fast it went: above 1 is faster than real time). Songs up to 10 minutes.

**Tips:**
- Wire Vocals and the rest into a Mixer to balance the stems live, or leave Vocals unwired for a karaoke track.
- Feed Drums into Beat Detect or an Audio Analyzer: it hears the beat without the rest of the band.
- Best takes longer and gives cleaner edges between instruments; try Fast first.

**Works well with:** [Mixer](#mixer), [Audio Output](#audio-output), [Beat Detect](#beat-detect), [Audio Analyzer](#audio-analyzer), [Record Audio](./outputs.md#record-audio)

| Property | Value |
|----------|-------|
| **ID** | `stem-split` |
| **Icon** | `split` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | stems, stem separation, demucs, htdemucs, vocals, drums, bass, karaoke, remix, isolate, unmix, ai, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL: An audio file on the web; overrides the file |
| `separate` | `trigger` | Separate |
| `play` | `trigger` | Play |
| `stop` | `trigger` | Stop |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `drums` | `audio` | Drums |
| `bass` | `audio` | Bass |
| `other` | `audio` | Other |
| `vocals` | `audio` | Vocals |
| `progress` | `number` | Progress: 0 to 1 through the separation |
| `ready` | `boolean` | Ready |
| `done` | `trigger` | Done: Pulses when the stems are ready |
| `speed` | `number` | Speed: How many times faster than real time the last separation ran (above 1 is faster) |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | Song |
| `url` | `text` | `""` |  | or URL |
| `quality` | `select` | `fast` | `fast`, `best` | Quality: Fast: 166 MB model, quicker. Best: 316 MB, cleaner edges, slower |
| `autoPlay` | `toggle` | `true` |  | Play When Ready |
| `loop` | `toggle` | `true` |  | Loop |

---

## SVF Filter

State Variable Filter with multiple outputs

### Info

A state variable filter that provides simultaneous lowpass, highpass, bandpass, and notch outputs from a single input. This lets you tap multiple filter shapes at once without duplicating nodes. Includes a drive control for mild saturation.

**Tips:**
- Use the bandpass output for vocal or instrument isolation in a specific frequency range.
- Increase drive for warm saturation before the filter stage.
- Modulate the cutoff input with an LFO or envelope for evolving timbral movement.

**Works well with:** [Oscillator](#oscillator), [Gain](#gain), [Envelope (ADSR)](#envelope-adsr), [Filter](#filter), [Audio Output](#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `svf-filter` |
| **Icon** | `filter` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `cutoff` | `number` | Cutoff |
| `resonance` | `number` | Resonance |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `lowpass` | `audio` | Lowpass |
| `highpass` | `audio` | Highpass |
| `bandpass` | `audio` | Bandpass |
| `notch` | `audio` | Notch |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `cutoff` | `number` | `1000` | 20 – 20000, step 1 | Cutoff (Hz) |
| `resonance` | `slider` | `0.5` | 0 – 1, step 0.01 | Resonance |
| `drive` | `slider` | `0` | 0 – 2, step 0.01 | Drive |

<!-- notes: svf-filter -->
### Implementation
Implements a state variable filter topology using Web Audio API, providing all four filter responses simultaneously from a single filter.
<!-- /notes -->

---

## Synth

Easy synthesizer: pick an instrument and play it with notes (bellows engine)

### Info

The easy synthesizer. Pick an instrument and play it from a Keyboard, MIDI, a sequencer or any note source: Gate holds a note while high, Trigger plays a short one. Sine, Moog Bass, Warm Pad and Pluck follow the envelope and filter knobs; the rest (electric piano, organ, guitar, harp, cello, flute, brass, mallets, bell, choir, leads) are modelled bellows instruments, shaded by Tone, Attack, Release, Length and Vibrato dials (whichever the instrument responds to; centred = as designed). Wire Audio to an Audio Output to hear it. For every engine and parameter, use Bellows Instrument.

**Tips:**
- Changing notes while the gate stays high glides the voice to the new note, so legato playing never leaves a note hanging.
- Moog Bass: lower Cutoff and raise Resonance and Filter Env for acid squelch.
- Add Bellows Reverb between Synth and Audio Output for space.

**Works well with:** [Keyboard](./inputs.md#keyboard), [MIDI Input](./inputs.md#midi-input), [Step Sequencer](./timing.md#step-sequencer), [Audio Output](#audio-output), [Bellows Reverb](#bellows-reverb), [Bellows Instrument](#bellows-instrument)

| Property | Value |
|----------|-------|
| **ID** | `synth` |
| **Icon** | `music` |
| **Version** | 2.0.0 |
| **Platforms** | web, electron |
| **Tags** | synth, instrument, keyboard, bellows, piano, bass, pad |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `note` | `number` | Note |
| `velocity` | `number` | Velocity |
| `gate` | `boolean` | Gate |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `instrument` | `select` | `sine` | `sine`, `moog`, `pad`, `pluck`, `piano`, `organ`, `guitar`, `harp`, … (18) | Instrument |
| `volume` | `number` | `-6` | -60 – 6, step 1 | Volume |
| `attack` | `number` | `0.01` | 0.001 – 4, step 0.001 | Attack |
| `decay` | `number` | `0.2` | 0.001 – 4, step 0.001 | Decay |
| `sustain` | `number` | `0.7` | 0 – 1, step 0.01 | Sustain |
| `release` | `number` | `0.4` | 0.001 – 8, step 0.001 | Release |
| `cutoff` | `number` | `2000` | 20 – 20000, step 1 | Cutoff |
| `resonance` | `number` | `1` | 0.1 – 30, step 0.1 | Resonance |
| `filterEnv` | `number` | `0.5` | 0 – 1, step 0.01 | Filter Env |
| `brightness` | `number` | `0.5` | 0 – 1, step 0.01 | Brightness |
| `damping` | `number` | `0.5` | 0 – 1, step 0.01 | Damping |
| `detune` | `number` | `10` | 0 – 50, step 1 | Detune |
| `m_tone` | `slider` | `0` | -1 – 1, step 0.01 | Tone (darker ↔ brighter): Shades the preset: 0 is the instrument as voiced. |
| `m_attack` | `slider` | `0` | -1 – 1, step 0.01 | Attack (snappier ↔ softer) |
| `m_release` | `slider` | `0` | -1 – 1, step 0.01 | Release (shorter ↔ longer) |
| `m_length` | `slider` | `0` | -1 – 1, step 0.01 | Length (shorter ↔ longer ring) |
| `m_vibrato` | `slider` | `0` | 0 – 1, step 0.01 | Vibrato: Bowed strings and voices. |

<!-- notes: synth -->
### Implementation
Polyphonic synth using Tone.js. Connects directly to Keyboard node for MIDI-style input. Each instrument preset uses different synthesis techniques:
- **sine**: Pure sine wave with ADSR envelope
- **moog**: Subtractive synth with resonant filter
- **piano**: FM synthesis piano sound
- **organ**: Additive Hammond-style organ
- **pluck**: Karplus-Strong physical modeling
- **pad**: Detuned multi-voice pad
<!-- /notes -->

---

## Wavetable

Wavetable oscillator with drawable/editable waveform

### Info

A wavetable oscillator that lets you select from preset waveforms or draw a custom waveshape. The drawn waveform is stored as a wavetable and played back at the specified frequency, giving you full control over the harmonic content.

**Tips:**
- Select the custom preset and draw directly on the waveform display to create unique timbres.
- Start from a preset waveform and modify it slightly for variations on familiar sounds.
- Modulate the frequency input with an LFO for vibrato or with a MIDI source for melodic play.

**Works well with:** [Gain](#gain), [Filter](#filter), [Envelope (ADSR)](#envelope-adsr), [Audio Output](#audio-output), [SVF Filter](#svf-filter)

| Property | Value |
|----------|-------|
| **ID** | `wavetable` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `frequency` | `number` | Freq |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `waveform` | `data` | *(64 items)* |  | Waveform |
| `frequency` | `number` | `440` | 20 – 2000, step 1 | Frequency |
| `volume` | `slider` | `0.5` | 0 – 1, step 0.01 | Volume |
| `preset` | `select` | `sine` | `sine`, `square`, `sawtooth`, `triangle`, `custom` | Preset |

<!-- notes: wavetable -->
### Implementation
Custom UI allows drawing custom waveforms. Uses `PeriodicWave` API to create custom oscillator waveforms from the drawn shape.
<!-- /notes -->

---
<!-- END GENERATED NODES -->
