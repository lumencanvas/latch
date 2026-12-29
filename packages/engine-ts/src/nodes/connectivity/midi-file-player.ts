import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { assetStorageManager } from '@/services/assets'
import {
  encodeMidi,
  midiSender,
  midiSupported,
  type MidiSender,
  type MidiMessage,
} from '@/services/midi/midi'
import { parseSong, SongPlayer, type Song, type SongEvent } from '../../services/midi/midiFile'
import declaration from '@/registry/connectivity/midi-file-player/node'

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

export default defineNode({ ...declaration, executor })
