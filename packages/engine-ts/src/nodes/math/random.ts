import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import {
  SHUFFLE_MAX,
  dealShuffle,
  intRange,
  parseWeights,
  pickWeighted,
  seededStream,
  seededUnit,
  walkStep,
} from './random/logic'
import declaration from '@/registry/math/random/node'

interface RandomState {
  /** Uniform, on-trigger: the held draw (0–1). */
  held?: number
  /** Walk: where it is. */
  walk?: number
  /** Shuffle: the rest of the deck, the range it was dealt for, and the last index. */
  deck: number[]
  deckFor: string
  last: number
  /** Weighted / Shuffle / Walk: the held result and index between triggers. */
  result?: number
  index: number
  /** A wired seed's generator, remade when the seed changes. */
  seed?: number
  rnd?: () => number
}

/** Per-node draws (auto gc/dispose; Stop→Play starts fresh). */
export const randomState = defineNodeState<RandomState>({ label: 'random' })

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const min = ctx.num('min', 0)
  const max = ctx.num('max', 1)
  const kind = ctx.str('kind', 'uniform')
  const mode = (ctx.controls.get('mode') as string) ?? 'every-frame'
  const integer = (ctx.controls.get('integer') as boolean) ?? false
  const seedRaw = ctx.inputs.get('seed')

  if (kind === 'uniform' || !['walk', 'shuffle', 'weighted'].includes(kind)) {
    const [lo, hi] = intRange(min, max)
    const scale = (u: number) => (integer ? lo + Math.min(hi - lo, Math.floor(u * (hi - lo + 1))) : u * (max - min) + min)
    const out = (v: number) => new Map<string, unknown>([['result', v], ['index', integer ? v - lo : 0]])
    // A connected seed gives a deterministic value per seed (same seed → same value).
    if (seedRaw !== undefined) return out(scale(seededUnit(ctx.num('seed', 0))))
    if (mode === 'on-trigger') {
      // Draw once, then hold until the Trigger input's rising edge.
      const s = randomState.getOrCreate(ctx.nodeId, () => ({ deck: [], deckFor: '', last: -1, index: 0 }))
      if (s.held === undefined || ctx.trig('trigger')) s.held = Math.random()
      return out(scale(s.held))
    }
    return out(scale(Math.random()))
  }

  const s = randomState.getOrCreate(ctx.nodeId, () => ({ deck: [], deckFor: '', last: -1, index: 0 }))
  // A wired seed: a repeatable sequence, restarted when the seed changes.
  let rnd: () => number = Math.random
  if (seedRaw !== undefined) {
    const seed = ctx.num('seed', 0)
    if (s.seed !== seed || !s.rnd) {
      Object.assign(s, { seed, rnd: seededStream(seed), deck: [], last: -1, walk: undefined, result: undefined })
    }
    rnd = s.rnd!
  } else if (s.rnd) {
    s.rnd = undefined
    s.seed = undefined
  }

  const draw = s.result === undefined || mode !== 'on-trigger' || ctx.trig('trigger')
  if (draw) {
    if (kind === 'walk') {
      const lo = integer ? intRange(min, max)[0] : Math.min(min, max)
      const hi = integer ? intRange(min, max)[1] : Math.max(min, max)
      // Starts in the middle, then wanders.
      const from = s.walk ?? (integer ? Math.round((lo + hi) / 2) : (lo + hi) / 2)
      s.walk = s.result === undefined ? from : walkStep(from, ctx.num('step', 0.1), lo, hi, rnd(), integer)
      s.result = s.walk
      s.index = integer ? s.walk - lo : 0
    } else if (kind === 'shuffle') {
      const [lo, hiRaw] = intRange(min, max)
      const hi = Math.min(hiRaw, lo + SHUFFLE_MAX - 1)
      const key = `${lo}:${hi}`
      if (s.deckFor !== key) Object.assign(s, { deck: [], deckFor: key, last: -1 })
      const i = dealShuffle(s.deck, hi - lo + 1, s.last, rnd)
      s.last = i
      s.index = i
      s.result = lo + i
    } else {
      const wired = ctx.inputs.get('weights')
      const weights = parseWeights(wired !== undefined && wired !== null ? wired : ctx.controls.get('weights'))
      const i = pickWeighted(weights, rnd())
      // No usable weights: Min, with index -1.
      s.index = i
      s.result = Math.ceil(min) + Math.max(0, i)
    }
  }
  return new Map<string, unknown>([['result', s.result], ['index', s.index]])
}

export default defineNode({ ...declaration, executor })
