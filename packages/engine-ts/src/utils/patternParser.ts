/**
 * Note Pattern's text (node parity plan, 3.5): a small subset of Tidal's mini-notation, written
 * here because Strudel's parser is AGPL. Pure, and fully unit-tested.
 *
 *   c4 e4 g4      a sequence: the items share one cycle equally
 *   60 64 67      MIDI numbers work too; a name without an octave is octave 4 (c = 60)
 *   [c4 e4] g4    a group fits several items into one item's time
 *   [c4,e4,g4]    commas inside brackets layer sequences: a chord
 *   ~             a rest
 *   c4*2          repeat within its time;  c4/2  stretch over 2 cycles
 *   <c4 e4 g4>    one item per cycle, in turn
 *   c4?           plays half the time
 *
 * Why not bellows' StepPattern combinators (the plan's idea): they work in whole steps, so `fast`
 * drops values and nothing can split a step for `[a b]`. Here a pattern is evaluated per cycle as
 * events with fractional start times, and the node maps a cycle onto its incoming steps.
 */

export type PatternNode =
  | { kind: 'note'; note: number }
  | { kind: 'rest' }
  | { kind: 'seq'; items: PatternNode[] }
  | { kind: 'stack'; layers: PatternNode[] }
  | { kind: 'alt'; items: PatternNode[] }
  | { kind: 'fast'; n: number; node: PatternNode }
  | { kind: 'slow'; n: number; node: PatternNode }
  | { kind: 'maybe'; node: PatternNode }

export interface PatternEvent {
  /** Start and end within the cycle, 0–1. */
  start: number
  end: number
  note: number
  /** From `?`: plays half the time. */
  maybe: boolean
}

export class PatternError extends Error {
  constructor(
    message: string,
    /** 1-based column of the problem. */
    readonly column: number,
  ) {
    super(`column ${column}: ${message}`)
  }
}

const NOTE_NAME = /^([a-gA-G])(#|b|s|f)?(-?\d+)?$/
const SEMITONE: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }

/** A note word to a MIDI number, or null. `c4` = 60; `eb3`, `f#5`, `cs2` (s = sharp, f = flat after a letter). */
export function noteNumber(word: string): number | null {
  if (/^-?\d+(\.\d+)?$/.test(word)) {
    const n = Number(word)
    return n >= 0 && n <= 127 ? n : null
  }
  const m = NOTE_NAME.exec(word)
  if (!m) return null
  const acc = m[2] === '#' || m[2] === 's' ? 1 : m[2] === 'b' || m[2] === 'f' ? -1 : 0
  const octave = m[3] === undefined ? 4 : Number(m[3])
  const n = (octave + 1) * 12 + SEMITONE[m[1].toLowerCase()] + acc
  return n >= 0 && n <= 127 ? n : null
}

const MAX_LENGTH = 2000
const MAX_FACTOR = 64
/** Most notes one cycle may hold: `c*64*64*64*64` would be 16.7 million and hang the app. */
export const MAX_EVENTS_PER_CYCLE = 4096

/** The most events any one cycle of `node` can produce (an upper bound, without building them). */
export function maxEventsPerCycle(node: PatternNode): number {
  switch (node.kind) {
    case 'note':
      return 1
    case 'rest':
      return 0
    case 'seq':
      return node.items.reduce((n, i) => n + maxEventsPerCycle(i), 0)
    case 'stack':
      return node.layers.reduce((n, l) => n + maxEventsPerCycle(l), 0)
    case 'alt':
      return Math.max(0, ...node.items.map(maxEventsPerCycle))
    case 'fast':
      return node.n * maxEventsPerCycle(node.node)
    case 'slow':
    case 'maybe':
      return maxEventsPerCycle(node.node)
  }
}

/** Parse pattern text. Throws PatternError with the column of the first problem. */
export function parsePattern(text: string): PatternNode {
  if (text.length > MAX_LENGTH) throw new PatternError(`too long (over ${MAX_LENGTH} characters)`, MAX_LENGTH)
  let i = 0
  const col = () => i + 1
  const skip = () => {
    while (i < text.length && /\s/.test(text[i])) i++
  }

  // sequence := term+ ; stops at ] > , or the end
  const sequence = (closers: string): PatternNode => {
    const items: PatternNode[] = []
    skip()
    while (i < text.length && !closers.includes(text[i])) {
      items.push(term())
      skip()
    }
    if (items.length === 0) throw new PatternError('expected a note, ~, [ or <', col())
    return items.length === 1 ? items[0] : { kind: 'seq', items }
  }

  const number = (what: string): number => {
    const m = /^\d+(\.\d+)?/.exec(text.slice(i))
    if (!m) throw new PatternError(`expected a number after ${what}`, col())
    const n = Number(m[0])
    if (!(n > 0) || n > MAX_FACTOR) throw new PatternError(`${what}${m[0]}: use a number from 1 to ${MAX_FACTOR}`, col())
    if (!Number.isInteger(n)) throw new PatternError(`${what}${m[0]}: use a whole number`, col())
    i += m[0].length
    return n
  }

  const term = (): PatternNode => {
    let node = atom()
    for (;;) {
      const c = text[i]
      if (c === '*') {
        i++
        node = { kind: 'fast', n: number('*'), node }
      } else if (c === '/') {
        i++
        node = { kind: 'slow', n: number('/'), node }
      } else if (c === '?') {
        i++
        node = { kind: 'maybe', node }
      } else return node
    }
  }

  const atom = (): PatternNode => {
    const c = text[i]
    const at = col()
    if (c === '[') {
      i++
      const layers = [sequence(',]')]
      while (text[i] === ',') {
        i++
        layers.push(sequence(',]'))
      }
      if (text[i] !== ']') throw new PatternError('expected ]', col())
      i++
      return layers.length === 1 ? layers[0] : { kind: 'stack', layers }
    }
    if (c === '<') {
      i++
      const inner = sequence('>')
      if (text[i] !== '>') throw new PatternError('expected >', col())
      i++
      return { kind: 'alt', items: inner.kind === 'seq' ? inner.items : [inner] }
    }
    if (c === ']' || c === '>' || c === ',') throw new PatternError(`unexpected ${c}`, at)
    const m = /^[^\s[\]<>,*/?]+/.exec(text.slice(i))
    if (!m) throw new PatternError(`unexpected ${c}`, at)
    i += m[0].length
    if (m[0] === '~') return { kind: 'rest' }
    const n = noteNumber(m[0])
    if (n === null) throw new PatternError(`"${m[0]}" isn't a note (try c4, eb3, f#5 or 60)`, at)
    return { kind: 'note', note: n }
  }

  const root = sequence('')
  skip()
  if (i < text.length) throw new PatternError(`unexpected ${text[i]}`, col())
  if (maxEventsPerCycle(root) > MAX_EVENTS_PER_CYCLE) throw new PatternError(`too many notes in one cycle (the most is ${MAX_EVENTS_PER_CYCLE})`, 1)
  return root
}

/** The events of `node` in cycle `cycle`, fitted into [start, end). */
function query(node: PatternNode, cycle: number, start: number, end: number, maybe: boolean, out: PatternEvent[]): void {
  const span = end - start
  switch (node.kind) {
    case 'note':
      out.push({ start, end, note: node.note, maybe })
      return
    case 'rest':
      return
    case 'seq':
      node.items.forEach((item, k) => query(item, cycle, start + (span * k) / node.items.length, start + (span * (k + 1)) / node.items.length, maybe, out))
      return
    case 'stack':
      for (const layer of node.layers) query(layer, cycle, start, end, maybe, out)
      return
    case 'alt': {
      const n = node.items.length
      const k = ((cycle % n) + n) % n
      // Nested alternations advance each time this one comes back round to them.
      query(node.items[k], Math.floor(cycle / n), start, end, maybe, out)
      return
    }
    case 'fast':
      for (let r = 0; r < node.n; r++) query(node.node, cycle * node.n + r, start + (span * r) / node.n, start + (span * (r + 1)) / node.n, maybe, out)
      return
    case 'slow': {
      // This cycle shows one n-th of the inner pattern, stretched over n of our spans.
      const n = node.n
      const part = ((cycle % n) + n) % n
      const inner: PatternEvent[] = []
      query(node.node, Math.floor(cycle / n), start - part * span, start + (n - part) * span, maybe, inner)
      const eps = 1e-9
      for (const e of inner) if (e.start >= start - eps && e.start < end - eps) out.push({ ...e, end: Math.min(e.end, end) })
      return
    }
    case 'maybe':
      query(node.node, cycle, start, end, true, out)
      return
  }
}

/** Every event of cycle `cycle`, sorted by start. */
export function cycleEvents(node: PatternNode, cycle: number): PatternEvent[] {
  const out: PatternEvent[] = []
  query(node, cycle, 0, 1, false, out)
  return out.sort((a, b) => a.start - b.start || a.note - b.note)
}

/**
 * How many steps a cycle needs so every event starts on a step: the smallest grid (up to 64)
 * that fits the onsets of the first `cycles` cycles. 64 when nothing fits exactly.
 */
export function stepsPerCycle(node: PatternNode, cycles = 16): number {
  const starts = new Set<number>()
  for (let c = 0; c < cycles; c++) for (const e of cycleEvents(node, c)) starts.add(e.start)
  for (let k = 1; k <= 64; k++) {
    if ([...starts].every((s) => Math.abs(s * k - Math.round(s * k)) < 1e-6)) return k
  }
  return 64
}

/**
 * The events starting in step `step` (0-based, counting across cycles) of a `steps`-step cycle.
 * Pass `cycleOf` to reuse a cycle's events across its steps instead of rebuilding them each step.
 */
export function stepEvents(node: PatternNode, step: number, steps: number, cycleOf: (cycle: number) => PatternEvent[] = (c) => cycleEvents(node, c)): PatternEvent[] {
  const cycle = Math.floor(step / steps)
  const from = (step - cycle * steps) / steps
  const to = from + 1 / steps
  const eps = 1e-9
  return cycleOf(cycle).filter((e) => e.start >= from - eps && e.start < to - eps)
}
