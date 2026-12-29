/**
 * MIDI clock (node parity plan, 2.4): 24 ticks per quarter note, plus Start / Continue / Stop.
 *
 * Sending schedules ticks a little ahead with timestamps (Web MIDI's `send(bytes, time)`), so the
 * clock is as steady as the browser's MIDI timing rather than the frame rate: sending once per
 * frame would wobble by up to a frame (~16 ms) at any tempo. Following measures the incoming
 * ticks' spacing for the tempo and keeps the transport and position.
 */
import type { MidiMessage } from '@/services/midi/midi'

export const PPQN = 24
/** How far ahead ticks are scheduled; frames (hidden ones included) come far more often. */
export const LOOKAHEAD_MS = 150
/** A frame later than this (the page was paused) restarts the tick grid instead of sending a burst. */
const LATE_MS = 60

export class ClockSender {
  bpm = 120
  running = false
  /** Ticks scheduled since Start. */
  ticks = 0
  private nextAt = 0
  /** Ticks are queued in the port up to here (performance.now() time), until it is cleared. */
  private queuedUntil = 0
  /** When a delayed Start goes out, so a Stop can't overtake it. */
  private startAt = 0
  /** Times of beats scheduled but not yet reached, for the Beat output. */
  private beats: number[] = []

  private get tickMs(): number {
    return 60_000 / (Math.max(1, this.bpm) * PPQN)
  }

  /**
   * Start at `now`: returns the bytes to send. Ticks scheduled before (a restart, or a quick
   * Stop/Start) may still be queued in the port; unless `cleared` says the port dropped them,
   * Start waits until after the last one, so the device doesn't count them as the new run's.
   */
  start(now: number, cleared = false): Array<{ bytes: number[]; at?: number }> {
    const at = cleared ? now : Math.max(now, this.queuedUntil)
    this.running = true
    this.ticks = 0
    this.beats = []
    this.nextAt = at
    this.queuedUntil = 0
    this.startAt = at
    return [at > now ? { bytes: [0xfa], at } : { bytes: [0xfa] }]
  }

  /** The port dropped what was queued (MIDIOutput.clear()). */
  cleared(): void {
    this.queuedUntil = 0
    this.startAt = 0
  }

  /** Stop; at `now`, unless a delayed Start is still to go out (then just after it). */
  stop(now = 0): Array<{ bytes: number[]; at?: number }> {
    if (!this.running) return []
    this.running = false
    this.beats = []
    return [this.startAt > now ? { bytes: [0xfc], at: this.startAt } : { bytes: [0xfc] }]
  }

  /** The ticks due before `now + LOOKAHEAD_MS`, each with its time. */
  schedule(now: number): Array<{ bytes: number[]; at: number }> {
    if (!this.running) return []
    if (now - this.nextAt > LATE_MS) this.nextAt = now
    const out: Array<{ bytes: number[]; at: number }> = []
    while (this.nextAt < now + LOOKAHEAD_MS) {
      if (this.ticks % PPQN === 0) this.beats.push(this.nextAt)
      out.push({ bytes: [0xf8], at: this.nextAt })
      this.ticks++
      this.queuedUntil = this.nextAt
      this.nextAt += this.tickMs
    }
    return out
  }

  /** Beats whose time has come since the last call. */
  beatsReached(now: number): number {
    let n = 0
    while (this.beats.length && this.beats[0] <= now) { this.beats.shift(); n++ }
    return n
  }
}

export class ClockFollower {
  bpm = 0
  playing = false
  /** Ticks since Start (or the song position), so beats = ticks / 24. */
  ticks = 0
  starts = 0
  stops = 0
  private lastTickAt: number | null = null
  private interval = 0

  receive(m: MidiMessage, at: number): void {
    switch (m.type) {
      case 'clock': {
        if (this.lastTickAt !== null) {
          const dt = at - this.lastTickAt
          // Ignore gaps (a stopped or restarted clock); smooth the rest over about a beat.
          if (dt > 0 && dt < 250) this.interval = this.interval ? this.interval + (dt - this.interval) / PPQN : dt
          if (this.interval) this.bpm = Math.round((60_000 / (this.interval * PPQN)) * 10) / 10
        }
        this.lastTickAt = at
        if (this.playing) this.ticks++
        break
      }
      case 'start': this.playing = true; this.ticks = 0; this.starts++; break
      case 'continue': this.playing = true; this.starts++; break
      case 'stop': this.playing = false; this.stops++; break
      case 'songposition': this.ticks = m.beats * 6; break // a MIDI beat is a sixteenth: 6 ticks
    }
  }
}
