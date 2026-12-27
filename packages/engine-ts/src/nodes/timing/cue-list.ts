import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { cueAt, parseCues, type Cue } from './cue-list/logic'
import declaration, { EXAMPLE } from '@/registry/timing/cue-list/node'

interface Playhead {
  playing: boolean
  /** Played (or jumped) at least once: before that, no cue is current. */
  started: boolean
  /** Wall-clock ms the list's 0:00 corresponds to (while playing). */
  startMs: number
  /** Where it is, in seconds (held while stopped). */
  position: number
  index: number
  text: string
  cues: Cue[]
  errors: string[]
  /** The last Go to value seen: a jump happens when it changes. */
  lastGoto?: unknown
}

/** Per-node playhead (cleared on Stop and delete). */
export const cueListState = defineNodeState<Playhead>({ label: 'cue-list' })

const executor = (ctx: ExecutionContext) => {
  const now = performance.now()
  const text = ctx.str('cues', EXAMPLE)
  let s = cueListState.get(ctx.nodeId)
  if (!s) {
    const parsed = parseCues(text)
    const autoplay = ctx.bool('autoplay', false)
    s = { playing: autoplay, started: autoplay, startMs: now, position: 0, index: -1, text, ...parsed }
    cueListState.set(ctx.nodeId, s)
  } else if (s.text !== text) {
    Object.assign(s, { text, ...parseCues(text) })
  }

  if (ctx.trig('stop') && s.playing) {
    s.position = (now - s.startMs) / 1000
    s.playing = false
  }
  if (ctx.trig('play') && !s.playing) {
    // Resume where it stopped, or from the start once it has played to the end.
    const last = s.cues.at(-1)?.time ?? 0
    if (s.position >= last && s.index === s.cues.length - 1 && s.cues.length > 0 && !ctx.bool('loop', false)) s.position = 0
    s.startMs = now - s.position * 1000
    s.playing = true
    s.started = true
  }

  const goto = ctx.inputs.get('goto')
  let jumped = false
  if (goto !== undefined && goto !== null && goto !== s.lastGoto) {
    const i = typeof goto === 'number' ? Math.round(goto) : s.cues.findIndex((c) => c.name === String(goto))
    if (i >= 0 && i < s.cues.length) {
      s.position = s.cues[i].time
      s.startMs = now - s.position * 1000
      s.started = true
      jumped = true
    }
  }
  s.lastGoto = goto

  let t = s.playing ? (now - s.startMs) / 1000 : s.position
  const end = ctx.num('length', 0) > 0 ? ctx.num('length', 0) : (s.cues.at(-1)?.time ?? 0)
  if (s.playing && ctx.bool('loop', false) && end > 0 && t >= end) {
    t %= end
    s.startMs = now - t * 1000
    s.index = -1 // the first cue fires again
  }
  if (s.playing) s.position = t

  const index = s.started ? cueAt(s.cues, t) : -1
  // Cues fire as the playhead reaches them, or on a jump; never while sitting stopped.
  const fired = index >= 0 && ((s.playing && index !== s.index) || jumped)
  s.index = index
  const cue = index >= 0 ? s.cues[index] : null
  return new Map<string, unknown>([
    ['value', cue?.value ?? null],
    ['cue', cue?.name ?? ''],
    ['index', index],
    ['fired', fired ? TRIGGER : 0],
    ['time', t],
    ['playing', s.playing],
    ['_error', s.errors.length ? s.errors.join('; ') : null],
  ])
}

export default defineNode({ ...declaration, executor })
