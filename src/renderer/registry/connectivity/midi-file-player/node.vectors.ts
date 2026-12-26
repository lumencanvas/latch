/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): songs
 * fetched on the scripted network (`respond` with the file's `bytes`), or found in the scripted
 * library, played against each frame's `performance.now()`, and sent to a scripted MIDI port.
 *
 * A Stop frame's clock is the frame before's: Stop reads `performance.now()` (the device's notes
 * are released after the last one queued), and natively a node's dispose has the last frame's.
 */
import { writeMidi, type MidiFileEvent } from 'bellowsjs'
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const bytes = (tracks: MidiFileEvent[][], tpq: number): number[] => [...new Uint8Array(writeMidi(tracks, tpq))]

// 120 BPM; C4 on channel 1 (track 1, "Keys"), E4 on channel 10 (track 2), each half a beat:
// C4 0–250 ms, E4 500–750 ms.
const A = bytes([
  [{ tick: 0, type: 'tempo', data: { usPerQuarter: 500_000 } }],
  [{ tick: 0, type: 'trackName', data: { text: 'Keys' } }, { tick: 0, type: 'noteOn', channel: 0, data: { note: 60, velocity: 127 } }, { tick: 240, type: 'noteOff', channel: 0, data: { note: 60, velocity: 0 } }],
  [{ tick: 480, type: 'noteOn', channel: 9, data: { note: 64, velocity: 64 } }, { tick: 720, type: 'noteOff', channel: 9, data: { note: 64, velocity: 0 } }],
], 480)

// One track at 96 ticks a beat: 150 BPM, then 60 BPM from the second beat. A name past 80
// characters; program, CC, bend, key and channel pressure, a sysex and a text meta (skipped); a
// note on at velocity 0 (a note off). G4 on channel 3, 200–650 ms, with C4 on channel 1 and G4
// again on channel 6 (held notes are listed once each, lowest first); the file ends at 1400 ms.
const B = bytes([[
  { tick: 0, type: 'tempo', data: { usPerQuarter: 400_000 } },
  { tick: 0, type: 'trackName', data: { text: `Lead ${'x'.repeat(84)}` } },
  { tick: 0, type: 'programChange', channel: 2, data: { program: 5 } },
  { tick: 0, type: 'controlChange', channel: 2, data: { controller: 74, value: 100 } },
  { tick: 48, type: 'noteOn', channel: 2, data: { note: 67, velocity: 90 } },
  { tick: 48, type: 'noteOn', channel: 0, data: { note: 60, velocity: 70 } },
  { tick: 48, type: 'noteOn', channel: 5, data: { note: 67, velocity: 50 } },
  { tick: 96, type: 'tempo', data: { usPerQuarter: 1_000_000 } },
  { tick: 96, type: 'pitchBend', channel: 2, data: { value: 16383 } },
  { tick: 96, type: 'keyPressure', channel: 2, data: { note: 67, value: 40 } },
  { tick: 120, type: 'noteOn', channel: 2, data: { note: 67, velocity: 0 } },
  { tick: 120, type: 'noteOff', channel: 0, data: { note: 60, velocity: 0 } },
  { tick: 120, type: 'noteOff', channel: 5, data: { note: 67, velocity: 0 } },
  { tick: 144, type: 'channelPressure', channel: 2, data: { value: 30 } },
  { tick: 144, type: 'sysex', data: { bytes: new Uint8Array([0x7e, 0x7f, 0x09, 0x01, 0xf7]) } },
  { tick: 150, type: 'meta', data: { metaType: 0x01, bytes: new Uint8Array([0x68, 0x69]) } },
  { tick: 192, type: 'controlChange', channel: 2, data: { controller: 1, value: 0 } },
]], 96)

// Made by hand, as other programs write files: format 1 at 480 ticks a beat; two tempos at the
// first tick (100 BPM, the song's BPM, then 120, which times the notes); running status (a note on
// at velocity 0 for the off); tracks out of time order with each other: 72 at 100–150 ms in the
// first, 71 at 12.5–31.25 ms in the second. Shorter than a beat, so the song is a beat long (500 ms).
const C = [
  0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 0x01, 0xe0,
  0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 25,
  0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20,
  96, 0x90, 72, 100, 48, 72, 0, 0, 0xff, 0x2f, 0,
  0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 12,
  12, 0x90, 71, 80, 18, 0x80, 71, 0, 0, 0xff, 0x2f, 0,
]

const SONG_A = 'https://songs.test/a.mid'
const SONG_B = 'https://songs.test/b.mid'
const SONG_C = 'https://songs.test/c.mid'
const synth: NetEvent = { midiPlug: 's', name: 'Synth', kind: 'output' }
const box: NetEvent = { midiPlug: 'b', name: 'Box', kind: 'output' }
const respond = (n: number, file: number[]): NetEvent => ({ respond: n, status: 200, bytes: file })

type Frame = { inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown>; perfNow: number; stop?: boolean }

/** Frames on the scripted network and MIDI; controls carry over from frame to frame. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, net: f.net ?? [], perfNow: f.perfNow, stop: f.stop }
  })
}

export default defineVectors({
  // A running flow has bellows loaded; the native reader is always there.
  prepare: () => import('bellowsjs'),
  net: [
    // A URL (trimmed) fetched, played in time from the frame it lands: notes, hits, held notes,
    // beat and progress, then Ended. Play and Stop on rising edges; Play restarts from the top.
    story({ url: `  ${SONG_A} `, loop: false }, [
      { perfNow: 1000 },
      { perfNow: 1050, net: [respond(0, A)] },
      { perfNow: 1150 },
      { perfNow: 1310 },
      { perfNow: 1560 },
      { perfNow: 1800 },
      { perfNow: 1900 },
      { perfNow: 2000, inputs: { play: 1 } },
      { perfNow: 2100, inputs: { play: 1 } },
      { perfNow: 2200, inputs: { stop: true } },
      { perfNow: 2300, inputs: { stop: 0, play: 'go' } },
      { perfNow: 2400, inputs: { play: 2 } },
      { perfNow: 2700, inputs: { stop: true } },
      { perfNow: 2800, inputs: { stop: true, play: true } },
      // Track 2 (the Keys) alone, then track 3.
      { perfNow: 2900, controls: { track: 2 } },
      { perfNow: 3000, inputs: { play: 1 } },
      { perfNow: 3600 },
      { perfNow: 3700, controls: { track: 3 }, inputs: { play: 1 } },
      { perfNow: 4300 },
    ]),
    // The hand-made file: its tempo, its notes in time order across the tracks, its length.
    story({ url: SONG_C, loop: false }, [
      { perfNow: 1000 },
      { perfNow: 1100, net: [respond(0, C)] },
      { perfNow: 1140 },
      { perfNow: 1300 },
      { perfNow: 1700 },
    ]),
    // A file's tempo map, its controllers and a name cut to 80; Play on Start off. Tempo at a BPM
    // (the input over the control, held to 20–300) keeps the file's changes in proportion. Track
    // and Channel pick a part (a change lets go of the held notes). Looping comes round; turned off
    // in a later pass, this pass plays to its end.
    story({ url: SONG_B, loop: true, autoPlay: false }, [
      { perfNow: 1000 },
      { perfNow: 1100, net: [respond(0, B)] },
      { perfNow: 1200 },
      { perfNow: 1300, inputs: { play: true } },
      { perfNow: 1550 },
      { perfNow: 1750 },
      { perfNow: 1960 },
      { perfNow: 2200 },
      { perfNow: 2700 },
      { perfNow: 2900, controls: { tempo: 'bpm', bpm: 75 } },
      { perfNow: 3100 },
      { perfNow: 3300, inputs: { bpm: 300 } },
      { perfNow: 3400, inputs: { bpm: 900 } },
      { perfNow: 3500, controls: { bpm: 2 } },
      { perfNow: 3600, controls: { tempo: 'file', channel: 3 } },
      { perfNow: 3850, controls: { channel: 4 } },
      { perfNow: 4100, controls: { channel: 0, track: 1 } },
      { perfNow: 4300, controls: { track: 2.4 } },
      { perfNow: 4500, controls: { track: -3, channel: 99 } },
      { perfNow: 5000, controls: { channel: 0 } },
      { perfNow: 5600, controls: { loop: false } },
      { perfNow: 6000 },
      { perfNow: 6300 },
      { perfNow: 7000 },
      { perfNow: 7100, controls: { loop: true } },
    ]),
    // What goes wrong says so: a status, a fetch that fails, a file that isn't MIDI, an asset the
    // library doesn't have (asked again once it failed). The library's file is fetched by its URL;
    // a wired file (trimmed) comes before the controls, and a URL before the asset.
    story({ url: 'https://songs.test/missing.mid' }, [
      { perfNow: 1000 },
      { perfNow: 1100, net: [{ respond: 0, status: 404, body: 'nope' }] },
      { perfNow: 1200, controls: { url: 'https://songs.test/x.mid' } },
      { perfNow: 1300, net: [{ fail: 1, error: 'Failed to fetch' }] },
      { perfNow: 1400, controls: { url: '/songs/junk.mid' } },
      { perfNow: 1500, net: [respond(2, [1, 2, 3])] },
      { perfNow: 1600, controls: { url: '', file: 'song_1' }, net: [{ asset: ['song_1', 'blob:latch/song1'] }] },
      { perfNow: 1700 },
      { perfNow: 1800, net: [respond(3, A)] },
      { perfNow: 1900 },
      { perfNow: 2000, controls: { file: 'nope' } },
      { perfNow: 2100 },
      { perfNow: 2150, controls: { file: 'blank' }, net: [{ asset: ['blank', ''] }] },
      { perfNow: 2180 },
      { perfNow: 2200, inputs: { file: `  ${SONG_A}\n` } },
      { perfNow: 2300, inputs: { file: SONG_A }, net: [respond(4, A)] },
      { perfNow: 2400, inputs: { file: '   ' } },
      { perfNow: 2500 },
      { perfNow: 2600, inputs: { file: 5 }, controls: { url: 'https://songs.test/x.mid' } },
      { perfNow: 2700, controls: { url: '', file: 7 } },
      { perfNow: 2800, controls: { file: null } },
    ]),
    // Songs are kept by source: a file changed while loading drops the old one (which still lands
    // in the cache), coming back to it needs no fetch, and Stop then Play starts it again from the
    // cache. A load in flight at Stop is the next run's when it lands.
    story({ url: SONG_A, loop: false }, [
      { perfNow: 1000 },
      { perfNow: 1100, controls: { url: SONG_B } },
      { perfNow: 1200, net: [respond(0, A)] },
      { perfNow: 1300, net: [respond(1, B)] },
      { perfNow: 1400 },
      { perfNow: 1500, controls: { url: SONG_A } },
      { perfNow: 1600 },
      { perfNow: 1700 },
      { perfNow: 1700, stop: true },
      { perfNow: 1800 },
      { perfNow: 1900, controls: { url: 'https://songs.test/c.mid' } },
      { perfNow: 1900, stop: true },
      { perfNow: 2000, net: [respond(2, A)] },
      { perfNow: 2100 },
    ]),
    // Sent to a MIDI device: notes go out 120 ms ahead with their times; Stop (the input, the
    // file ending, a filter change, a new device, Send off) releases the notes it sent, just after
    // the last one queued (the port can't drop what's queued).
    story({ url: SONG_A, output: 'midi', outDevice: '', loop: false }, [
      { perfNow: 1000, net: [synth] },
      { perfNow: 1050, net: [respond(0, A)] },
      { perfNow: 1150 },
      { perfNow: 1440 },
      { perfNow: 1460, inputs: { stop: 1 } },
      { perfNow: 1500, inputs: { play: 1 } },
      { perfNow: 1520, controls: { track: 1 } },
      { perfNow: 1600, controls: { track: 0 }, inputs: { play: 0 } },
      { perfNow: 1700, inputs: { play: 1 } },
      { perfNow: 1720, net: [box], controls: { outDevice: 'Box' } },
      { perfNow: 1800 },
      { perfNow: 2000 },
      { perfNow: 2300 },
      { perfNow: 2460 },
      // Loop back on after the end: not playing, yet what comes next still goes out ahead.
      { perfNow: 2470, controls: { loop: true } },
      { perfNow: 2650 },
      { perfNow: 2700, controls: { output: 'none', loop: false }, inputs: { play: 0 } },
      { perfNow: 2800, inputs: { play: 1 } },
      { perfNow: 2900, controls: { output: 'midi' } },
      { perfNow: 3200 },
      { perfNow: 3200, stop: true },
      { perfNow: 3300 },
    ]),
    // Send with MIDI refused: its error shows.
    story({ url: SONG_A, output: 'midi', outDevice: 'Synth' }, [
      { perfNow: 1000, net: [{ midiRefuse: 'SecurityError' }] },
      { perfNow: 1100, net: [respond(0, A)] },
      { perfNow: 1200 },
    ]),
  ],
})
