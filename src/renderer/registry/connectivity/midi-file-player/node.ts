import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { assetStorageManager } from '@/services/assets'
import { encodeMidi, midiSender, midiSupported, type MidiSender, type MidiMessage } from '@/services/midi/midi'
import { parseSong, SongPlayer, type Song, type SongEvent } from '@/services/midi/midiFile'

/** How far ahead notes are sent to a MIDI device, timestamped, so they play steadily. */
const SEND_AHEAD_MS = 120

interface PlayerState {
  source: string
  song: Song | null
  loading: boolean
  error: string
  /** Bumped per load, so a slow fetch for an old file is ignored. */
  gen: number
  player: SongPlayer | null
  out: MidiSender | null
  outDevice: string | null
  /** Notes sent to the device since the last silence, by `channel:note` (released on Stop). */
  touched: Map<string, { channel: number; note: number }>
  /** The latest time anything was queued for the device. */
  lastSentAt: number
  /** Track and channel filters last frame (a change releases notes the new filter would hide). */
  filter: string
  autoStarted: boolean
  playHigh: boolean
  stopHigh: boolean
  /** Notes held now among the events that pass Track and Channel, by `channel:note`. */
  held: Map<string, number>
  last: { note: number; velocity: number; cc: number; ccValue: number }
}

/**
 * Release every note this node may have left sounding on the device. Sends are queued up to
 * SEND_AHEAD_MS ahead: where the port can drop them (clear()) the note-offs go now, otherwise just
 * after the last one queued, so a queued note-on can't sound after its release.
 */
function silence(st: PlayerState): void {
  if (!st.out) { st.touched.clear(); return }
  const cleared = st.out.clear()
  const now = performance.now()
  const at = !cleared && st.lastSentAt > now ? st.lastSentAt + 1 : undefined
  for (const { channel, note } of st.touched.values()) st.out.send(encodeMidi({ type: 'noteoff', channel, note, velocity: 0 }), at)
  st.touched.clear()
  st.lastSentAt = 0
}

const state = defineNodeState<PlayerState>({
  label: 'midi-file-player',
  dispose: (st) => {
    st.gen++
    st.player?.stop()
    silence(st)
    st.out?.close()
  },
})

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

/**
 * Parsed songs by source, shared: players of one file load it once and start on the same frame,
 * and Stop → Play doesn't fetch it again. A failed load isn't kept.
 */
const songs = new Map<string, Promise<Song>>()
const SONG_CACHE = 8

function fetchSong(source: string): Promise<Song> {
  const hit = songs.get(source)
  if (hit) return hit
  const p = (async () => {
    const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
    if (!url) throw new Error('MIDI file asset not found')
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Could not fetch the MIDI file (${res.status})`)
    return parseSong(await res.arrayBuffer())
  })()
  songs.set(source, p)
  p.catch(() => { if (songs.get(source) === p) songs.delete(source) })
  while (songs.size > SONG_CACHE) songs.delete(songs.keys().next().value as string)
  return p
}

/** Tests: forget the parsed songs. */
export function __clearSongCacheForTest(): void {
  songs.clear()
}

async function load(st: PlayerState, source: string): Promise<void> {
  const gen = ++st.gen
  st.loading = true
  st.error = ''
  try {
    const song = await fetchSong(source)
    if (gen !== st.gen) return
    st.song = song
    st.player = new SongPlayer(song)
  } catch (err) {
    if (gen !== st.gen) return
    st.song = null
    st.player = null
    st.error = `Couldn't read the MIDI file: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    if (gen === st.gen) st.loading = false
  }
}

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

const isHigh = (v: unknown) => v === true || (typeof v === 'number' && v > 0)

function passes(e: SongEvent, track: number, channel: number): boolean {
  if (track > 0 && e.track !== track - 1) return false
  if (channel > 0 && 'channel' in e.msg && e.msg.channel !== channel - 1) return false
  return true
}

const executor = (ctx: ExecutionContext) => {
  const st = state.getOrCreate(ctx.nodeId, () => ({
    source: '', song: null, loading: false, error: '', gen: 0, player: null, out: null, outDevice: null,
    touched: new Map(), lastSentAt: 0, filter: '', held: new Map(), autoStarted: false, playHigh: false, stopHigh: false, last: { note: 0, velocity: 0, cc: 0, ccValue: 0 },
  }))
  const now = performance.now()

  // The file: an asset or a URL; loading a new one stops the old.
  const asset = ctx.controls.get('file')
  const url = ctx.str('url', '').trim()
  const wired = ctx.inputs.get('file')
  const source = (typeof wired === 'string' && wired.trim()) || url || (typeof asset === 'string' ? asset : '')
  if (source !== st.source) {
    st.source = source
    st.player?.stop()
    silence(st)
    st.player = null
    st.song = null
    st.held.clear()
    st.autoStarted = false
    st.error = ''
    if (source) void load(st, source)
    else st.gen++
  }

  // The device, when sending.
  const sending = ctx.str('output', 'none') === 'midi'
  const device = sending ? ctx.str('outDevice', '') : null
  if (device !== st.outDevice) {
    silence(st)
    st.out?.close()
    st.out = device !== null && midiSupported() ? midiSender(device) : null
    st.outDevice = device
  }

  const p = st.player
  const track = Math.max(0, Math.round(ctx.num('track', 0)))
  const channel = Math.max(0, Math.min(16, Math.round(ctx.num('channel', 0))))
  let hit = false
  let ended = false
  let bpm = 0
  const filter = `${track}:${channel}`
  if (filter !== st.filter) {
    silence(st)
    st.held.clear()
    st.filter = filter
  }
  if (p) {
    p.setLoop(ctx.bool('loop', true), now)
    bpm = ctx.str('tempo', 'file') === 'bpm' ? Math.max(20, Math.min(300, ctx.num('bpm', 120))) : p.song.bpm
    p.setRate(bpm / p.song.bpm, now)

    const playIn = isHigh(ctx.inputs.get('play'))
    const stopIn = isHigh(ctx.inputs.get('stop'))
    if ((playIn && !st.playHigh) || (!st.autoStarted && ctx.bool('autoPlay', true))) {
      silence(st)
      st.held.clear()
      p.play(now)
      st.autoStarted = true
    }
    st.autoStarted = true // plays by itself once per file
    if (stopIn && !st.stopHigh && p.playing) {
      p.stop()
      silence(st)
      st.held.clear()
    }
    st.playHigh = playIn
    st.stopHigh = stopIn

    // To the device: ahead of time, timestamped.
    // Read even with no device, so turning Send back on doesn't fire everything skipped meanwhile.
    const ahead = p.ahead(now, SEND_AHEAD_MS)
    if (st.out) {
      for (const e of ahead) {
        if (!passes(e, track, channel)) continue
        const m = e.msg as MidiMessage
        st.out.send(encodeMidi(m), e.at)
        st.lastSentAt = Math.max(st.lastSentAt, e.at)
        if (m.type === 'noteon') st.touched.set(`${m.channel}:${m.note}`, { channel: m.channel, note: m.note })
      }
    }

    // To the outputs: what happened since the last frame.
    const due = p.due(now)
    ended = due.ended
    if (ended) {
      st.held.clear()
      silence(st) // the file's own note-offs have gone out; this catches any it lacks
    }
    for (const e of due.events) {
      if (!passes(e, track, channel)) continue
      const m = e.msg
      if (m.type === 'noteon') {
        st.last.note = m.note
        st.last.velocity = m.velocity / 127
        st.held.set(`${m.channel}:${m.note}`, m.note)
        hit = true
      } else if (m.type === 'noteoff') {
        st.held.delete(`${m.channel}:${m.note}`)
        if (m.note === st.last.note) st.last.velocity = 0
      }
      else if (m.type === 'cc') { st.last.cc = m.controller; st.last.ccValue = m.value / 127 }
    }
  }

  const held = [...new Set(st.held.values())].sort((a, b) => a - b)
  const position = p ? p.position(now) : 0
  const out = new Map<string, unknown>([
    ['note', st.last.note],
    ['velocity', st.last.velocity],
    ['hit', hit ? TRIGGER : 0],
    ['noteOn', held.length > 0],
    ['held', held],
    ['cc', st.last.cc],
    ['ccValue', st.last.ccValue],
    ['beat', p ? (position / 60_000) * p.song.bpm : 0],
    ['progress', p && p.song.durationMs > 0 ? position / p.song.durationMs : 0],
    ['playing', !!p?.playing],
    ['ended', ended ? TRIGGER : 0],
    ['bpm', bpm],
    ['tracks', st.song?.trackNames ?? []],
  ])
  const error = st.error || (sending && !midiSupported() ? 'Web MIDI is not available in this browser (Safari has none): use Chrome, Edge, Firefox or the desktop app' : st.out?.error)
  if (error) out.set('_error', error)
  return out
}

export default defineNode({ definition, executor })
