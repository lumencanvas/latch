/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), where the real bellowsjs main thread posts its
 * kernel messages. The kernel boots in the first frame's settle and the band's clock starts then,
 * 50 ms ahead; bellows' clock timer runs once at the start of each frame (`tickClocks`), so a
 * second frame 30 ms on hears the first 16th, and frames 1 s apart schedule 1.5 s ahead.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number }

/** Frames `dt` apart after 1 s and 1.03 s (unless one says its time), controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[], dt = 0.1): Step[] => {
  let now = { ...controls }
  let t = 0
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    t = f.t ?? (i === 0 ? 1 : i === 1 ? 1.03 : Math.round((t + dt) * 1e6) / 1e6)
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? ['audio'], stop: f.stop, t }
  })
}

const play = (n: number, inputs: Record<string, unknown> = {}): Frame[] => Array.from({ length: n }, () => ({ inputs }))

const band = [
  { role: 'drums', id: 't1' },
  { role: 'bass', id: 't2' },
  { role: 'chords', id: 't3' },
  { role: 'lead', id: 't4' },
  { role: 'arp', id: 't5' },
]

export default defineVectors({
  net: [
    // Synthwave from the style: energy up, a level inlet, a harmony track joining and the lead an
    // octave up, the lead swapped to a trumpet (the old one rings 0.5 s), a macro and pan; paused
    // and played again; New Seed (its song written into Seed, the tempo moved while running);
    // unwired; Stop and Play.
    story({ seed: 'night drive', style: 'synthwave' }, [
      ...play(5),
      { inputs: { energy: 0.8 } },
      ...play(2, { energy: 0.8 }),
      { inputs: { energy: 0.8, level_t2: 0.4 } },
      { inputs: { energy: 0.8, level_t2: 0.4 } },
      { inputs: { energy: 0.8 }, controls: { tracks: [...band.slice(0, 3), { role: 'lead', id: 't4', octave: 1 }, band[4], { role: 'harmony', id: 't6', density: 0.6 }] } },
      ...play(2, { energy: 0.8 }),
      { controls: { tracks: [...band.slice(0, 3), { role: 'lead', id: 't4', octave: 1, sound: 'trumpet' }, band[4], { role: 'harmony', id: 't6', density: 0.6 }] } },
      ...play(3),
      { controls: { tracks: [...band.slice(0, 3), { role: 'lead', id: 't4', sound: 'trumpet', pan: -0.5, macros: { breath: 0.7, noise: 0.2 } }, band[4]] } },
      ...play(2),
      { controls: { tracks: [...band.slice(0, 3), { role: 'lead', id: 't4', sound: 'trumpet', pan: -0.5, macros: { noise: 0.9 } }, band[4]] } },
      { controls: { tracks: [...band.slice(0, 3), { role: 'lead', id: 't4', sound: 'trumpet', pan: -0.5 }, band[4]] } },
      { controls: { playing: false } },
      ...play(2),
      { controls: { playing: true } },
      ...play(2),
      { inputs: { next: true } },
      { inputs: { next: false } },
      ...play(3),
      { wired: [] },
      { wired: [] },
      { stop: true },
      ...play(3),
    ]),
    // The bellows workbench's Ember kit at 150 bpm (a 16th each 0.1 s) on tracks of their own:
    // Euclidean hats and parts, macros on the kit, a thinned pad, a harmony and a doubled arpeggio
    // on another sound, chords muted. The seed wired (New Seed steps from it), then a style by
    // name and a wired track list of role names.
    story(
      {
        seed: 'ember',
        style: 'ember',
        bpm: 150,
        tracks: [
          { role: 'drums', hits: 7, rot: 2, macros: { 'hat.decay': 0.1, 'kick.drive': 4 } },
          { role: 'bass', hits: 5, octave: -1 },
          { role: 'pad', density: 0.5 },
          { role: 'lead', hits: 6, rot: 1 },
          { role: 'harmony', density: 0.6 },
          { role: 'arp', hits: 9, sound: 'kalimba' },
          { role: 'chords', mute: true },
        ],
      },
      [
        ...play(8, { seed: 'wired one', energy: 0.5 }),
        { inputs: { seed: 'wired one', energy: 0.5, next: true } },
        ...play(4, { seed: 'wired one', energy: 0.5 }),
        { inputs: { seed: 'wired one', style: 'Temper (bellows)' } },
        ...play(4, { seed: 'wired one', style: 'Temper (bellows)' }),
        { inputs: { tracks: ['drums', 'bass', { role: 'lead', sound: 'trumpet', solo: true }] } },
        ...play(4, { tracks: ['drums', 'bass', { role: 'lead', sound: 'trumpet', solo: true }] }),
        { inputs: { tracks: ['drums', 'bass', { role: 'lead', sound: 'trumpet', solo: true, mute: true }] } },
        ...play(3, { tracks: ['drums', 'bass', { role: 'lead', sound: 'trumpet', solo: true, mute: true }] }),
      ],
    ),
    // A whole lo-fi piece at 220 bpm with its swing, in D, the melody held to the minor
    // pentatonic: frames 1 s apart, into the second pass of the form (the details vary).
    story({ seed: 'rain', style: 'lofi', bpm: 220, key: 'D', scale: 'minor pentatonic' }, [...play(58, { energy: 0.3 })], 1),
    // Whole pieces of the other grooves at 220 bpm, frames 1 s apart: Folk (soft drums, a pulsing
    // bass, strummed chords), Ambient (a held bass and pad, its arpeggio early), House (four on the
    // floor, stabs), Draw (no drums) and Strike (the kit's backbeat, pentatonic), each with tracks
    // of their own rhythm, octave and level.
    story({ seed: 'meadow', style: 'folk', bpm: 220, level: 0.6 }, [...play(50, { energy: 0.6 })], 1),
    story({ seed: 'tide', style: 'ambient', bpm: 220, energy: 0.4 }, [...play(54)], 1),
    story({ seed: 'club', style: 'house', bpm: 220, tracks: [...band, { role: 'harmony', id: 't6', hits: 4 }, { role: 'bass', id: 't7', hits: 3, octave: 1 }] }, [...play(50, { energy: -1 }), ...play(4, { energy: 1 })], 1),
    story({ seed: 'ink', style: 'draw', bpm: 220, tracks: [...band, { role: 'pad', id: 't6', octave: -2 }, { role: 'drums', id: 't7', octave: -2, hits: 3 }] }, [...play(50)], 1),
    story({ seed: 'flint', style: 'strike', bpm: 220, tracks: [{ role: 'drums' }, { role: 'lead', hits: 7, rot: 3 }, { role: 'arp' }, { role: 'harmony', hits: 5 }] }, [...play(50, { energy: 0.2 })], 1),
    // Synthwave's octave bass under a bass track on every 16th: its approach note shares step 14
    // with the octave there, and the track plays the later of the two.
    story({ seed: 'neon', style: 'synthwave', bpm: 220, tracks: [{ role: 'drums' }, { role: 'bass', hits: 16 }, { role: 'lead', hits: 16 }] }, [...play(50, { energy: 0.6 })], 1),
    // Frames 1 s apart, then 0.1 s: the scheduler's window shrinks from 1.5 s ahead a tenth a tick.
    story({ seed: 'slow', style: 'techno', bpm: 220 }, [
      ...play(5),
      ...Array.from({ length: 30 }, (_, i): Frame => ({ t: Math.round((5.03 + (i + 1) * 0.1) * 1e6) / 1e6 })),
    ], 1),
    // Paused from the start (no kernel), then played; track lists that aren't, and bad fields.
    story({ seed: 'odd', style: 'house', playing: false, tracks: 'nonsense' }, [
      ...play(2),
      { controls: { playing: true, tracks: [] } },
      ...play(2),
      {
        controls: {
          bpm: 'abc',
          tracks: [
            { role: 'nope' },
            5,
            null,
            ['lead'],
            'lead',
            { role: 'lead', id: 't1', level: '0.5', pan: -3, octave: 1.5, hits: '3', rot: 20 },
            { role: 'bass', id: 'way-too-long-an-id', sound: 'Bad Sound', density: '0.25', mute: 'yes' },
            { role: 'arp', id: 't1', macros: { '1': 2, 'a.b.c': 1, damp: 0.4, pickPos: 'x', '.x': 3 } },
            { role: 'drums', sound: 'tom', delay: 2, reverb: -1 },
          ],
        },
      },
      ...play(4),
    ]),
  ],
})
