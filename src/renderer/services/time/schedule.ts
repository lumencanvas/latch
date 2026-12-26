/**
 * Schedule (node parity plan, 2.5): when a schedule next fires, and keeping the engine running
 * around that moment while the page is hidden.
 *
 * Times are the computer's local time. Daylight-saving gaps follow JavaScript dates (a 02:30 that
 * doesn't exist fires at 03:30). Cron patterns go through `croner` (5 or 6 fields, Vixie cron
 * semantics); it only computes the next time here, it never runs timers of its own.
 */
import { cronNext } from './cron'
import { sunEventAt } from './sun'
import { holdEngineAwake } from '@/services/engineAwake'

export type ScheduleDays = 'every' | 'weekdays' | 'weekends'

export type ScheduleSpec =
  | { mode: 'time'; times: number[]; days: ScheduleDays }
  | { mode: 'sun'; event: 'sunrise' | 'sunset'; offsetMin: number; latitude: number; longitude: number; days: ScheduleDays }
  | { mode: 'cron'; pattern: string }

/** "09:00, 18:30" → seconds after midnight, sorted, no repeats. 24-hour, or with am/pm. */
export function parseTimes(text: string): { times: number[]; error: string } {
  const times = new Set<number>()
  for (const raw of text.split(/[,;\n]+/)) {
    const part = raw.trim()
    if (!part) continue
    const m = /^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*(am|pm)?$/i.exec(part)
    let h = m ? Number(m[1]) : NaN
    const min = m?.[2] ? Number(m[2]) : 0
    const s = m?.[3] ? Number(m[3]) : 0
    const ampm = m?.[4]?.toLowerCase()
    if (ampm) h = h === 12 ? (ampm === 'am' ? 0 : 12) : ampm === 'pm' ? h + 12 : h
    if (!m || h > 23 || min > 59 || s > 59 || (ampm && Number(m[1]) > 12) || (ampm && Number(m[1]) === 0)) {
      return { times: [], error: `"${part}" isn't a time: write it like 18:30 or 6:30 pm` }
    }
    times.add(h * 3600 + min * 60 + s)
  }
  if (!times.size) return { times: [], error: 'type a time, like 18:30' }
  return { times: [...times].sort((a, b) => a - b), error: '' }
}

function dayAllowed(d: Date, days: ScheduleDays): boolean {
  const wd = d.getDay()
  if (days === 'weekdays') return wd >= 1 && wd <= 5
  if (days === 'weekends') return wd === 0 || wd === 6
  return true
}

/** How far ahead to look for a sunrise or sunset (polar night and day last months). */
const SUN_SEARCH_DAYS = 400

/** The first time the schedule fires strictly after `from`, or null when it never does. Throws on a bad cron pattern. */
export function nextTime(spec: ScheduleSpec, from: Date): Date | null {
  if (spec.mode === 'cron') {
    try {
      return cronNext(spec.pattern.trim(), from)
    } catch (e) {
      throw new Error(`couldn't read the cron pattern: ${String((e as Error)?.message ?? e).replace(/^CronPattern:\s*/, '')}`, { cause: e })
    }
  }
  const y = from.getFullYear()
  const mo = from.getMonth()
  const da = from.getDate()
  const span = spec.mode === 'time' ? 8 : SUN_SEARCH_DAYS
  // A sun time shifted by up to 12 h can land on the next day, so yesterday's may fire today.
  for (let i = spec.mode === 'sun' ? -1 : 0; i < span; i++) {
    const day = new Date(y, mo, da + i, 12)
    if (spec.mode === 'time') {
      if (!dayAllowed(day, spec.days)) continue
      for (const t of spec.times) {
        const at = new Date(y, mo, da + i, Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60)
        if (at > from) return at
      }
    } else {
      const ev = sunEventAt(day, spec.latitude, spec.longitude, spec.event)
      if (!ev) continue
      // To the minute: sun times aren't more accurate than that, and "today 16:50" reads better.
      const at = new Date(Math.round((ev.getTime() + spec.offsetMin * 60_000) / 60_000) * 60_000)
      // Days is about the day it fires, which a large offset can move off the sun event's day.
      if (at > from && dayAllowed(at, spec.days)) return at
    }
  }
  return null
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')

/** "today 18:42", "tomorrow 07:13", "Sat 09:00", "12 Dec 09:00", "3 Jan 2028 09:00". */
export function describeNext(at: Date, now: Date): string {
  const clock = `${two(at.getHours())}:${two(at.getMinutes())}${at.getSeconds() ? `:${two(at.getSeconds())}` : ''}`
  const days = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000)
  if (days === 0) return `today ${clock}`
  if (days === 1) return `tomorrow ${clock}`
  if (days > 1 && days < 7) return `${WEEKDAYS[at.getDay()]} ${clock}`
  const year = at.getFullYear() !== now.getFullYear() ? ` ${at.getFullYear()}` : ''
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${year} ${clock}`
}

// ── Running while hidden ─────────────────────────────────────────────────────

/** Hold the engine from this long before a fire time: hidden pages' timers can run up to a minute late. */
export const WAKE_LEAD_MS = 90_000
/** And this long after it fires, so what the trigger starts (a request, a MIDI message) gets its frames. */
export const WAKE_AFTER_MS = 3_000
/** setTimeout can't wait longer than ~24.8 days; longer waits are taken in steps. */
const MAX_WAIT_MS = 86_400_000

export interface WakeDeps {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  /** Keep the engine running while hidden until the returned release is called. */
  keepAwake(reason: string): Promise<() => void>
}

const defaultDeps: WakeDeps = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  keepAwake: holdEngineAwake,
}
let depsForNew: WakeDeps = defaultDeps

/** Tests: the clock, timers and engine hold new ScheduleWakes use (null = the real ones). */
export function __setWakeDepsForTest(deps: WakeDeps | null): void {
  depsForNew = deps ?? defaultDeps
}

/**
 * Keeps the engine running from WAKE_LEAD_MS before one fire time until WAKE_AFTER_MS after it,
 * so a schedule fires while the page is hidden without holding the engine awake all day.
 */
export class ScheduleWake {
  private timer: unknown = null
  private release: (() => void) | null = null
  private armedFor: number | null = null
  /** Bumped on every change, so a hold that arrives late for an old time is let go at once. */
  private gen = 0
  private readonly deps = depsForNew

  /**
   * Hold around `at` (epoch ms); null lets go. Arming for the time already armed changes nothing.
   * `now` is the caller's reading of the clock, when it has one (the executor's, for the frame).
   */
  arm(at: number | null, now?: number): void {
    if (at === this.armedFor) return
    this.disarm()
    this.armedFor = at
    if (at !== null) this.wait(at, now)
  }

  /** The schedule fired: let go a moment later. */
  fired(): void {
    this.clearTimer()
    this.gen++
    this.armedFor = null
    const release = this.release
    this.release = null
    if (release) this.deps.setTimeout(release, WAKE_AFTER_MS)
  }

  disarm(): void {
    this.clearTimer()
    this.gen++
    this.armedFor = null
    this.release?.()
    this.release = null
  }

  /** Holding the engine now (for tests and diagnostics). */
  get holding(): boolean {
    return this.release !== null
  }

  private wait(at: number, now = this.deps.now()): void {
    const left = at - WAKE_LEAD_MS - now
    if (left <= 0) { void this.hold(); return }
    this.timer = this.deps.setTimeout(() => {
      this.timer = null
      if (this.armedFor === at) this.wait(at)
    }, Math.min(left, MAX_WAIT_MS))
  }

  private async hold(): Promise<void> {
    if (this.release) return
    const gen = this.gen
    let release: () => void
    try {
      release = await this.deps.keepAwake('schedule')
    } catch {
      return // no engine (tests, or it failed to load): the schedule still fires while visible
    }
    if (gen !== this.gen || this.release) release()
    else this.release = release
  }

  private clearTimer(): void {
    if (this.timer !== null) this.deps.clearTimeout(this.timer)
    this.timer = null
  }
}
