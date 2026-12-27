import { defineNode } from '@/engine/defineNode'
import { press } from '@/engine/nodePresses'
import type { NodeDefinition } from '@/stores/nodes'
import { KEYS, SCALES, STYLES } from '@/services/audio/workstation/composer'
import { defaultTracks, trackPorts } from '@/services/audio/workstation/tracks'
import { exportWorkstation } from '@/services/audio/workstation/workstationManager'
import { saveFile } from '@/services/capture/recorder'

const definition: NodeDefinition = {
  id: 'bellows-workstation',
  name: 'Bellows Workstation',
  version: '1.1.0',
  category: 'audio',
  description: 'A generative band from a seed: song form, Markov chords and melodies, Euclidean drums and bass, on tracks you choose',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'seed', type: 'string', label: 'Seed' },
    { id: 'playing', type: 'boolean', label: 'Play' },
    { id: 'energy', type: 'number', label: 'Energy' },
    { id: 'next', type: 'trigger', label: 'New Seed' },
    { id: 'style', type: 'string', label: 'Style', description: 'A style id or name (lofi, House …); overrides the Style control' },
    { id: 'tracks', type: 'data', label: 'Tracks', description: 'A list of tracks, replacing the panel\'s while wired: role names ("drums", "lead") or objects {role, sound, level, pan, octave, density, reverb, mute, solo}' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'kick', type: 'trigger', label: 'Kick' },
    { id: 'snare', type: 'trigger', label: 'Snare' },
    { id: 'hat', type: 'trigger', label: 'Hat' },
    { id: 'bass', type: 'number', label: 'Bass Note' },
    { id: 'lead', type: 'number', label: 'Lead Note' },
    { id: 'leadHit', type: 'trigger', label: 'Lead Hit' },
    { id: 'chord', type: 'string', label: 'Chord' },
    { id: 'chordNotes', type: 'data', label: 'Chord Notes' },
    { id: 'section', type: 'string', label: 'Section' },
    { id: 'bar', type: 'number', label: 'Bar' },
    { id: 'step', type: 'number', label: 'Step', description: 'The 16th within the bar, 0 to 15' },
    { id: 'intensity', type: 'number', label: 'Intensity' },
    { id: 'song', type: 'string', label: 'Song' },
    { id: 'seedOut', type: 'string', label: 'Seed' },
    { id: 'activity', type: 'array', label: 'Track Activity', description: 'One number per track, 1 as it plays and falling back to 0' },
  ],
  controls: [
    { id: 'seed', type: 'text', label: 'Seed', default: 'latch', description: 'Any words. The same seed always plays the same song; share a song by sharing its seed.' },
    { id: 'style', type: 'select', label: 'Style', default: 'lofi', props: { options: STYLES.map((s) => ({ value: s.id, label: s.name })) } },
    { id: 'key', type: 'select', label: 'Key', default: 'auto', props: { options: [{ value: 'auto', label: 'From seed' }, ...KEYS.map((k) => ({ value: k, label: k }))] } },
    { id: 'scale', type: 'select', label: 'Mode', default: 'auto', props: { options: [{ value: 'auto', label: 'From style' }, ...Object.keys(SCALES).map((s) => ({ value: s, label: s }))] } },
    { id: 'bpm', type: 'number', label: 'BPM (0 = style)', default: 0, props: { min: 0, max: 220, step: 1 } },
    { id: 'playing', type: 'toggle', label: 'Play', default: true },
    { id: 'energy', type: 'slider', label: 'Energy', default: 0, description: 'Shifts the arrangement: up brings in drums, arpeggios and fills sooner; down strips it back.', props: { min: -1, max: 1, step: 0.01 } },
    { id: 'level', type: 'slider', label: 'Level', default: 0.8, props: { min: 0, max: 1.5, step: 0.01 } },
    {
      id: 'tracks', type: 'tracks', label: 'Tracks', default: defaultTracks(),
      description: 'The band: up to 8 tracks, each a role (drums, bass, chords, pad, lead, harmony, arpeggio) on an instrument, with its own level, pan, octave, density and reverb.',
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'newSeed', label: 'New seed' }, { type: 'button', bind: 'exportWav', label: 'Export WAV' }] },
      { widgets: [{ type: 'text', bind: 'seed', label: 'Seed' }] },
      { widgets: [{ type: 'select', bind: 'style', label: 'Style' }] },
      { inline: true, widgets: [{ type: 'select', bind: 'key', label: 'Key' }, { type: 'select', bind: 'scale', label: 'Mode' }] },
      { inline: true, widgets: [{ type: 'number', bind: 'bpm', label: 'BPM (0 = style)' }, { type: 'toggle', bind: 'playing', label: 'Play' }] },
      { widgets: [{ type: 'slider', bind: 'energy', label: 'Energy' }] },
      { widgets: [{ type: 'slider', bind: 'level', label: 'Level' }] },
      { widgets: [{ type: 'tracks', bind: 'tracks' }] },
      { widgets: [{ type: 'readout', bind: 'song', source: 'output', label: 'Song' }] },
    ],
  },
  info: {
    overview:
      'A whole piece of music from one seed. The seed picks a key, mode, tempo and song form (intro, verses, choruses, a break, an outro). Each section gets a chord progression from a Markov chain of functional harmony, a melody built from short motifs that repeat, vary and answer (a Markov chain over melodic steps, landing on chord tones), and Euclidean grooves for drums and bass. The band is a list of tracks: each takes a role (Drums, Bass, Chords, Pad, Lead, Harmony a third under the lead, Arpeggio) and plays it on the style\'s instrument or any of bellows\' 50 instruments and engines, with its own level, pan, octave, density and reverb, mute and solo. Add up to eight; two tracks can share a role (a lead doubled an octave up). Each track gets a level inlet. It keeps going: each pass through the form keeps the song and varies the details. The outputs follow the music, so visuals can move with the kick, the chords and the sections.',
    tips: [
      'Type any words as the seed. Same seed, same song: write it down to come back to one you like.',
      'Energy shapes the arrangement live. Wire an Audio Analyzer, a slider or a hand tracker into it.',
      'New Seed moves to a fresh song (seed+1, seed+2 …) and writes it into Seed, so the flow keeps it. With a seed wired in, it steps from the wired one until Stop; the Seed output shows the one playing.',
      'Kick, Snare and Hat fire as they sound, so they line up with the audio, not the scheduler.',
      'Every track has a level inlet: wire sliders, a MIDI controller or an LFO in to mix the band live. Track Activity gives one pulse per track for visuals.',
      'Density thins a track out: 50% plays half its notes, the same half every pass. A Harmony track at Density 60% sounds like a second player joining in now and then.',
      'Hits gives a track its own rhythm, spread evenly over the bar (Euclidean, like the bellows workbench strips); Rotation shifts it. 0 hits follows the song\'s rhythm. On Drums, Hits sets the hats.',
      'More on a strip opens the instrument\'s own settings (cutoff, brightness, decay …) and the delay send; double-click a setting to put it back.',
      'The Tracks input takes the whole band from the flow, e.g. a JSON list ["drums", "bass", {"role": "lead", "sound": "trumpet"}].',
      'Export WAV renders one pass of the song from the top, offline and faster than real time (bellows\' own sound; effects after the Audio output aren\'t in it: use Record Audio for those).',
    ],
    pairsWith: ['audio-output', 'bellows-reverb', 'audio-analyzer', 'shader', 'xy-pad'],
  },
  tags: ['bellows', 'generative', 'music', 'markov', 'euclidean', 'seed', 'song', 'band', 'workstation', 'procedural', 'tracks', 'mixer', 'instruments', 'audio'],
}

/**
 * Version 2 (1.10): the five part switches became a track list. A 1.0 node gets the same band
 * as tracks, with the parts it had switched off muted.
 */
export function migrate(data: Record<string, unknown>, from: number): Record<string, unknown> {
  if (from >= 2) return data
  const { drums, bassOn, chordsOn, leadOn, arpOn, ...rest } = data
  const off: Record<string, unknown> = { drums, bass: bassOn, chords: chordsOn, lead: leadOn, arp: arpOn }
  // The 1.0 band's own mix, so an old flow sounds as it did: no delay (1.0 had none), its reverb
  // sends (chords and lead 0.35, arpeggio and the drums 0.2, bass none).
  const reverb: Record<string, number> = { drums: 0.2, bass: 0, chords: 0.35, lead: 0.35, arp: 0.2 }
  const tracks = defaultTracks().map((t) => ({ ...t, mute: off[t.role] === false, delay: 0, reverb: reverb[t.role] ?? t.reverb }))
  return { ...rest, tracks, _dynamicInputs: trackPorts(tracks) }
}

export default defineNode({
  definition,
  version: 2,
  migrate,
  initialData: () => {
    const tracks = defaultTracks()
    return { tracks, _dynamicInputs: trackPorts(tracks) }
  },
  actions: {
    newSeed: (nodeId) => press(nodeId, 'next'),
    exportWav: async (nodeId) => {
      const { wav, seconds, song } = await exportWorkstation(nodeId)
      const name = `workstation-${song.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()}.wav`
      saveFile(wav, name)
      return `Saved ${name} (${Math.round(seconds)} s)`
    },
  },
})
