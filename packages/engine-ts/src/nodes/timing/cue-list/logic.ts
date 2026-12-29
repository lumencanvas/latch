/** Cue List parsing and lookup (node parity plan, 1.4), pure for tests. */

export interface Cue {
  /** Seconds from the start. */
  time: number
  name: string
  /** A number when the value reads as one, else the text; null when the line has none. */
  value: number | string | null
}

/** "1:02.5" / "62.5" / "1:00:00" → seconds; NaN if it isn't a time. */
export function parseTime(t: string): number {
  if (!/^\d+(:\d{1,2})*(\.\d+)?$/.test(t)) return NaN
  return t.split(':').reduce((acc, part) => acc * 60 + parseFloat(part), 0)
}

/**
 * One cue per line: `time  name  value`, e.g. `0:00.0  intro  0.2`. The value is the rest of the
 * line. Blank lines and lines starting with # are skipped; lines without a valid time are
 * reported. Sorted by time.
 */
export function parseCues(text: string): { cues: Cue[]; errors: string[] } {
  const cues: Cue[] = []
  const errors: string[] = []
  text.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    const [timeText, name = '', ...rest] = trimmed.split(/\s+/)
    const time = parseTime(timeText)
    if (!Number.isFinite(time)) {
      errors.push(`line ${i + 1}: "${timeText}" isn't a time (use 0:05.0 or 5)`)
      return
    }
    const raw = rest.join(' ')
    const num = Number(raw)
    cues.push({ time, name, value: raw === '' ? null : Number.isFinite(num) ? num : raw })
  })
  cues.sort((a, b) => a.time - b.time)
  return { cues, errors }
}

/** The cue in force at `t` seconds: the last one at or before it, or -1 before the first. */
export function cueAt(cues: Cue[], t: number): number {
  let lo = 0
  let hi = cues.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].time <= t) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}
