import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const OUT = { output: 'midi' }

const definition: NodeDefinition = {
  id: 'midi-file-player',
  name: 'MIDI File Player',
  version: '1.0.0',
  category: 'connectivity',
  alsoIn: ['audio', 'timing'],
  description: 'Plays a MIDI file (.mid): its notes and controllers drive LATCH, and can play a synth over MIDI.',
  icon: 'file-music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'play', type: 'trigger', label: 'Play', description: 'From the top' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
    { id: 'bpm', type: 'number', label: 'BPM', description: 'Overrides the BPM control (with Tempo set to BPM)' },
    { id: 'file', type: 'string', label: 'File', description: 'A MIDI file asset or URL, used instead of the controls (from Audio to MIDI)' },
  ],
  outputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'The last note played (60 = middle C)' },
    { id: 'velocity', type: 'number', label: 'Velocity', description: '0–1; 0 once the note is released' },
    { id: 'hit', type: 'trigger', label: 'Note Hit', description: 'Fires for every note played' },
    { id: 'noteOn', type: 'boolean', label: 'Note On', description: 'On while any note is held (into an instrument\'s Gate)' },
    { id: 'held', type: 'array', label: 'Held Notes', description: 'Every note sounding now, lowest first' },
    { id: 'cc', type: 'number', label: 'CC Number', description: 'The last controller moved' },
    { id: 'ccValue', type: 'number', label: 'CC Value', description: '0–1' },
    { id: 'beat', type: 'number', label: 'Beat', description: 'Position in quarter notes' },
    { id: 'progress', type: 'number', label: 'Progress', description: '0–1 through the file' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'ended', type: 'trigger', label: 'Ended', description: 'Fires when the file ends (not when looping)' },
    { id: 'bpm', type: 'number', label: 'BPM', description: 'The tempo it plays at' },
    { id: 'tracks', type: 'array', label: 'Tracks', description: 'The file\'s track names' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'MIDI File', default: null, description: 'A .mid file from your assets, or a sample', props: { assetType: 'all', samples: 'midi' } },
    { id: 'url', type: 'text', label: 'or URL', default: '', description: 'A .mid file on the web (used instead of the asset)', props: { placeholder: 'https://…/song.mid' } },
    {
      id: 'tempo', type: 'select', label: 'Tempo', default: 'file', description: 'The file\'s own tempo, or a BPM (tempo changes in the file keep their proportions)',
      props: { options: [{ value: 'file', label: 'From the file' }, { value: 'bpm', label: 'BPM' }] },
    },
    { id: 'bpm', type: 'number', label: 'BPM', default: 120, description: 'Tempo when Tempo is BPM', when: { tempo: 'bpm' }, props: { min: 20, max: 300, step: 0.1 } },
    { id: 'loop', type: 'toggle', label: 'Loop', default: true, description: 'Start again at the end' },
    { id: 'autoPlay', type: 'toggle', label: 'Play on Start', default: true, description: 'Start as soon as the flow plays and the file is loaded' },
    { id: 'track', type: 'number', label: 'Track', default: 0, description: '0 = every track; 1, 2… = only that track', props: { min: 0, max: 64, step: 1 } },
    { id: 'channel', type: 'number', label: 'Channel', default: 0, description: '0 = every channel; 1–16 = only that one', props: { min: 0, max: 16, step: 1 } },
    {
      id: 'output', type: 'select', label: 'Send', default: 'none', description: 'Also play the file on a MIDI device (a synth, a DAW)',
      props: { options: [{ value: 'none', label: 'Outputs only' }, { value: 'midi', label: 'Also to a MIDI device' }] },
    },
    { id: 'outDevice', type: 'select', label: 'To', default: '', description: 'Which device plays it', when: OUT, props: { deviceType: 'midi-output' } },
  ],
  tags: ['midi', 'midi file', '.mid', 'smf', 'sequencer', 'song', 'playback', 'player', 'score', 'piano roll', 'midi player', 'ableton', 'daw', 'karaoke'],
  info: {
    overview: 'Plays a Standard MIDI File (.mid): every note and controller in it comes out as the same outputs MIDI In gives (Note, Velocity, Note hit, Held notes, CC), in time, so a song can drive an instrument, a visual or anything else in LATCH. It can also send the file to a MIDI device to play a hardware or software synth. Choose the file\'s tempo or your own BPM, loop it, and pick one track or channel.',
    tips: [
      'Note and Note hit into a Bellows Instrument or SoundFont play the file with LATCH\'s own sounds; Held notes into Notes plays chords.',
      'Track and Channel pick one part: a drum track to drive visuals, the melody to an instrument.',
      'MIDI File Recorder makes files this can play (turn on Add to assets there).',
      'Progress into a timeline or a colour ramp shows where in the song you are.',
    ],
    pairsWith: ['bellows-instrument', 'bellows-soundfont', 'midi-output', 'midi-file-recorder', 'midi-clock'],
  },
}

export default defineNode({ definition })
