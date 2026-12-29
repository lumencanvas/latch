/**
 * MIDI files (node parity plan, 2.4 part 4): a parsed Standard MIDI File as a list of timed
 * messages (`Song`), a player that walks it against the clock (`SongPlayer`), and a recorder that
 * turns timed messages back into a file (`SongRecorder`). Parsing and writing are bellows'
 * (`parseMidi` / `writeMidi`); bellows is loaded only when a file is read or written.
 *
 * Times are "song ms": the file's own timing through its tempo map. Playback runs at a rate (1 =
 * the file's tempo; a BPM override scales it, keeping the file's tempo changes in proportion).
 */
import type { MidiFileEvent, ParsedMidi } from 'bellowsjs'
import type { MidiMessage } from '@/services/midi/midi'

export interface SongEvent {
  /** Song ms from the start. */
  ms: number
  /** The file track it came from (0-based). */
  track: number
  msg: MidiMessage
}

export interface Song {
  events: SongEvent[]
  /** To the last event (at least one beat), in song ms. */
  durationMs: number
  /** The file's first tempo (120 when it has none). */
  bpm: number
  /** Each track's name ('' when it has none). */
  trackNames: string[]
  ticksPerQuarter: number
}

/** Most events a song keeps (bellows caps the file at a million; a song this long is a mistake). */
export const MAX_SONG_EVENTS = 200_000

function toMessage(e: MidiFileEvent): MidiMessage | null {
  switch (e.type) {
    case 'noteOn': return e.data.velocity > 0
      ? { type: 'noteon', channel: e.channel, note: e.data.note, velocity: e.data.velocity }
      : { type: 'noteoff', channel: e.channel, note: e.data.note, velocity: 0 }
    case 'noteOff': return { type: 'noteoff', channel: e.channel, note: e.data.note, velocity: e.data.velocity }
    case 'controlChange': return { type: 'cc', channel: e.channel, controller: e.data.controller, value: e.data.value }
    case 'programChange': return { type: 'program', channel: e.channel, program: e.data.program }
    case 'channelPressure': return { type: 'pressure', channel: e.channel, value: e.data.value }
    case 'keyPressure': return { type: 'polypressure', channel: e.channel, note: e.data.note, value: e.data.value }
    case 'pitchBend': return { type: 'bend', channel: e.channel, value: e.data.value }
    default: return null
  }
}

/** A parsed file as timed messages, its tempo map applied. */
export function buildSong(parsed: ParsedMidi): Song {
  const tpq = parsed.ticksPerQuarter > 0 ? parsed.ticksPerQuarter : 480
  // The tempo map: tempo events from every track (format 1 keeps them in the first), by tick.
  const tempos = parsed.tracks.flat()
    .filter((e): e is Extract<MidiFileEvent, { type: 'tempo' }> => e.type === 'tempo' && e.data.usPerQuarter > 0)
    .sort((a, b) => a.tick - b.tick)
  // Each segment: from `tick` (at `ms`) on, `us` microseconds per quarter. Times are worked out in
  // whole steps and rounded to the microsecond, so 480 ticks at 500 000 µs is exactly 500 ms.
  const span = (ticks: number, us: number) => Math.round((ticks * us) / tpq) / 1000
  const segments: Array<{ tick: number; ms: number; us: number }> = [{ tick: 0, ms: 0, us: 500_000 }]
  for (const t of tempos) {
    const last = segments[segments.length - 1]
    const ms = last.ms + span(t.tick - last.tick, last.us)
    const seg = { tick: t.tick, ms, us: t.data.usPerQuarter }
    if (t.tick === last.tick) segments[segments.length - 1] = seg
    else segments.push(seg)
  }
  const msAt = (tick: number): number => {
    let lo = 0
    let hi = segments.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (segments[mid].tick <= tick) lo = mid
      else hi = mid - 1
    }
    const s = segments[lo]
    return Math.round((s.ms + span(tick - s.tick, s.us)) * 1000) / 1000
  }

  const events: SongEvent[] = []
  const trackNames: string[] = []
  let lastTick = 0
  parsed.tracks.forEach((track, i) => {
    trackNames[i] = ''
    for (const e of track) {
      if (e.type === 'trackName' && !trackNames[i]) trackNames[i] = e.data.text.slice(0, 80)
      lastTick = Math.max(lastTick, e.tick)
      const msg = toMessage(e)
      if (msg && events.length < MAX_SONG_EVENTS) events.push({ ms: msAt(e.tick), track: i, msg })
    }
  })
  // Stable by time: at the same moment a track's note-off stays before its next note-on.
  events.sort((a, b) => a.ms - b.ms)
  const first = tempos.find((t) => t.tick === 0) ?? tempos[0]
  return {
    events,
    durationMs: Math.max(msAt(lastTick), msAt(tpq)),
    bpm: first ? Math.round((60_000_000 / first.data.usPerQuarter) * 100) / 100 : 120,
    trackNames,
    ticksPerQuarter: tpq,
  }
}

/** Parse a .mid file's bytes (bellows, loaded on first use). Throws on a file that isn't MIDI. */
export async function parseSong(bytes: ArrayBuffer): Promise<Song> {
  const { parseMidi } = await import('bellowsjs')
  return buildSong(parseMidi(bytes))
}

// ── Playing ──────────────────────────────────────────────────────────────────

export interface ScheduledEvent extends SongEvent {
  /** performance.now() time it is due. */
  at: number
}

/**
 * Walks a song against the clock. `play` time runs on without wrapping ("play ms": song ms ×
 * loops), so a loop is just the same events again one duration later. Two readers: `due(now)`
 * gives what has happened since the last call (for outputs), `ahead(now, ms)` what is due in the
 * next `ms` (for timestamped MIDI sends), each exactly once.
 */
export class SongPlayer {
  playing = false
  private looping = false
  /** Notes sounding now, by `channel:note` (from what `due` has given). */
  readonly held = new Map<string, { channel: number; note: number }>()
  private rate = 1
  private anchorNow = 0
  private anchorPlay = 0
  private dueUntil = 0
  private sentUntil = 0
  private ended = false

  constructor(public song: Song) {}

  /** Start from the top at `now`. */
  play(now: number): void {
    this.playing = true
    this.ended = false
    this.anchorNow = now
    this.anchorPlay = 0
    this.dueUntil = -1 // an event at 0 is due at once
    this.sentUntil = -1
    this.held.clear()
  }

  stop(): void {
    this.playing = false
    this.held.clear()
  }

  get loop(): boolean {
    return this.looping
  }

  /**
   * Loop on or off. Turned off part-way through a later pass, the play position (and both readers)
   * move back into this pass, so the song plays on to its end instead of ending at once.
   */
  setLoop(loop: boolean, now: number): void {
    if (loop === this.looping) return
    const d = this.song.durationMs
    if (!loop && d > 0) {
      const play = this.playAt(now)
      const base = Math.floor(play / d) * d
      if (base > 0) {
        this.anchorPlay = play - base
        this.anchorNow = now
        this.dueUntil = Math.max(-1, this.dueUntil - base)
        this.sentUntil = Math.max(-1, this.sentUntil - base)
      }
    }
    this.looping = loop
  }

  /** Change speed without jumping: 1 = the file's tempo. */
  setRate(rate: number, now: number): void {
    const r = Math.max(0.01, Math.min(16, Number.isFinite(rate) ? rate : 1))
    if (r === this.rate) return
    this.anchorPlay = this.playAt(now)
    this.anchorNow = now
    this.rate = r
  }

  /** Song position at `now`, in song ms (within the loop). */
  position(now: number): number {
    const d = this.song.durationMs
    const p = this.playing ? this.playAt(now) : 0
    return this.looping ? p % d : Math.min(p, d)
  }

  /** What happened since the last call; ends the song (returns `ended`) when it ran out. */
  due(now: number): { events: SongEvent[]; ended: boolean } {
    if (!this.playing) return { events: [], ended: false }
    const to = this.cap(this.playAt(now))
    const events = this.between(this.dueUntil, to).map((x) => x.ev)
    this.dueUntil = to
    for (const e of events) {
      const k = `${'channel' in e.msg ? e.msg.channel : 0}:${'note' in e.msg ? e.msg.note : -1}`
      if (e.msg.type === 'noteon') this.held.set(k, { channel: e.msg.channel, note: e.msg.note })
      else if (e.msg.type === 'noteoff') this.held.delete(k)
    }
    if (!this.looping && to >= this.song.durationMs && !this.ended) {
      this.ended = true
      this.playing = false
      return { events, ended: true }
    }
    return { events, ended: false }
  }

  /** What is due before `now + aheadMs`, each with its time, not given before. */
  ahead(now: number, aheadMs: number): ScheduledEvent[] {
    if (!this.playing && !this.ended) return []
    const to = this.cap(this.playAt(now + aheadMs))
    const out = this.between(this.sentUntil, to).map(({ ev, play }) => ({ ...ev, at: this.anchorNow + (play - this.anchorPlay) / this.rate }))
    this.sentUntil = Math.max(this.sentUntil, to)
    return out
  }

  private playAt(now: number): number {
    return this.anchorPlay + Math.max(0, now - this.anchorNow) * this.rate
  }

  private cap(play: number): number {
    return this.looping ? play : Math.min(play, this.song.durationMs)
  }

  /** Events with play time in (from, to], in order, loops unrolled. */
  private between(from: number, to: number): Array<{ ev: SongEvent; play: number }> {
    const out: Array<{ ev: SongEvent; play: number }> = []
    const d = this.song.durationMs
    if (to <= from || !this.song.events.length || d <= 0) return out
    const first = Math.max(0, Math.floor(Math.max(0, from) / d))
    const last = this.looping ? Math.floor(to / d) : 0
    for (let k = first; k <= last; k++) {
      const base = k * d
      for (const ev of this.song.events) {
        const play = base + ev.ms
        if (play > to) break
        // Events at the very end (the last note-offs) play at the seam, before the next loop's first.
        if (play > from) out.push({ ev, play })
      }
      if (out.length > 10_000) break // a tiny loop at a huge rate: drop the rest of this frame
    }
    return out
  }
}

// ── Recording ────────────────────────────────────────────────────────────────

export const RECORD_TPQ = 480

/** Collects timed messages and writes them as a format-0 .mid at a tempo. */
export class SongRecorder {
  readonly events: Array<{ ms: number; msg: MidiMessage }> = []
  private held = new Map<string, number>()

  constructor(public readonly startedAt: number) {}

  add(msg: MidiMessage, at: number): void {
    if (!['noteon', 'noteoff', 'cc', 'program', 'pressure', 'polypressure', 'bend'].includes(msg.type)) return
    if (this.events.length >= MAX_SONG_EVENTS) return
    const ms = Math.max(0, at - this.startedAt)
    if (msg.type === 'noteon') this.held.set(`${msg.channel}:${msg.note}`, msg.channel)
    if (msg.type === 'noteoff') this.held.delete(`${msg.channel}:${msg.note}`)
    this.events.push({ ms, msg })
  }

  /** Notes held now. */
  get holding(): number {
    return this.held.size
  }

  /** The file's events at `bpm`, with notes still held released at `endAt`. */
  fileEvents(bpm: number, endAt: number, name = ''): MidiFileEvent[] {
    const ticksPerMs = (RECORD_TPQ * Math.max(1, bpm)) / 60_000
    const tick = (ms: number) => Math.max(0, Math.round(ms * ticksPerMs))
    const out: MidiFileEvent[] = [{ tick: 0, type: 'tempo', data: { usPerQuarter: Math.round(60_000_000 / Math.max(1, bpm)) } }]
    if (name) out.push({ tick: 0, type: 'trackName', data: { text: name } })
    const sorted = [...this.events].sort((a, b) => a.ms - b.ms)
    for (const { ms, msg } of sorted) {
      const t = tick(ms)
      switch (msg.type) {
        case 'noteon': out.push({ tick: t, type: 'noteOn', channel: msg.channel, data: { note: msg.note, velocity: Math.max(1, msg.velocity) } }); break
        case 'noteoff': out.push({ tick: t, type: 'noteOff', channel: msg.channel, data: { note: msg.note, velocity: msg.velocity } }); break
        case 'cc': out.push({ tick: t, type: 'controlChange', channel: msg.channel, data: { controller: msg.controller, value: msg.value } }); break
        case 'program': out.push({ tick: t, type: 'programChange', channel: msg.channel, data: { program: msg.program } }); break
        case 'pressure': out.push({ tick: t, type: 'channelPressure', channel: msg.channel, data: { value: msg.value } }); break
        case 'polypressure': out.push({ tick: t, type: 'keyPressure', channel: msg.channel, data: { note: msg.note, value: msg.value } }); break
        case 'bend': out.push({ tick: t, type: 'pitchBend', channel: msg.channel, data: { value: msg.value } }); break
      }
    }
    const end = tick(Math.max(0, endAt - this.startedAt))
    for (const k of this.held.keys()) {
      const [channel, note] = k.split(':').map(Number)
      out.push({ tick: end, type: 'noteOff', channel, data: { note, velocity: 0 } })
    }
    return out
  }

  /** The .mid file (bellows, loaded on first use). */
  async write(bpm: number, endAt: number, name = ''): Promise<Blob> {
    const { writeMidi } = await import('bellowsjs')
    const bytes = writeMidi([this.fileEvents(bpm, endAt, name)], RECORD_TPQ)
    return new Blob([bytes], { type: 'audio/midi' })
  }
}
