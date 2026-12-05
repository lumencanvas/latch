import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { SHUFFLE_MAX, dealShuffle, intRange, parseWeights, pickWeighted, seededStream, seededUnit, walkStep } from './logic'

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

const definition: NodeDefinition = {
  id: 'random',
  name: 'Random',
  version: '1.0.0',
  category: 'math',
  description: 'Random numbers: any value, a wandering walk, a shuffled deck, or weighted choices.',
  icon: 'shuffle',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'seed', type: 'number', label: 'Seed' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
    { id: 'weights', type: 'array', label: 'Weights', description: 'Weighted: how likely each index is, e.g. a Histogram\'s counts' },
  ],
  outputs: [
    { id: 'result', type: 'number', label: 'Result' },
    { id: 'index', type: 'number', label: 'Index', description: 'Which value was picked: its position from Min (Shuffle, Weighted, whole-number Uniform and Walk)' },
  ],
  controls: [
    {
      id: 'kind', type: 'select', label: 'Kind', default: 'uniform',
      description: 'Uniform: any value. Walk: wanders from the last value. Shuffle: every whole number from Min to Max once before any repeats. Weighted: picks indexes by weight.',
      props: { options: [
        { value: 'uniform', label: 'Uniform' }, { value: 'walk', label: 'Walk' },
        { value: 'shuffle', label: 'Shuffle' }, { value: 'weighted', label: 'Weighted' },
      ] },
    },
    { id: 'min', type: 'number', label: 'Min', default: 0 },
    { id: 'max', type: 'number', label: 'Max', default: 1 },
    { id: 'step', type: 'number', label: 'Step Size', default: 0.1, description: 'Walk: the most it moves per draw', when: { kind: 'walk' }, props: { min: 0, step: 0.01 } },
    { id: 'weights', type: 'text', label: 'Weights', default: '1, 1, 1', description: 'Weighted: one weight per index, e.g. "4, 2, 1" makes index 0 four times as likely as index 2. A wired Weights input replaces it.', when: { kind: 'weighted' } },
    { id: 'mode', type: 'select', label: 'Mode', default: 'every-frame', props: { options: ['every-frame', 'on-trigger'] } },
    { id: 'integer', type: 'toggle', label: 'Integers', default: false, description: 'Whole numbers (Shuffle and Weighted always are)' },
  ],
  tags: ['random', 'noise', 'rng', 'probabilistic', 'chance', 'generator', 'jitter', 'dice', 'drunk', 'urn', 'walk', 'shuffle', 'weighted', 'brownian'],
  info: {
    overview:
      'Draws random numbers, every frame or on each Trigger. Kind picks how: Uniform gives any value between Min and Max; Walk wanders up and down by at most Step size, bouncing off Min and Max; Shuffle deals every whole number from Min to Max once, in random order, before any repeats; Weighted picks index 0, 1, 2… with the odds in Weights and gives Min + index. A wired Seed makes Uniform a fixed value per seed and the other kinds a repeatable sequence.',
    tips: [
      'Walk with a small Step size on a filter cutoff or a colour drifts organically instead of jumping.',
      'Shuffle on a Metronome plays every clip or note once before repeating any, like a DJ\'s shuffle.',
      'Wire a Histogram\'s counts into Weights: Random then picks values as often as they turned up in the input.',
    ],
    pairsWith: ['metronome', 'histogram', 'chance', 'quantize'],
  },
}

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

export default defineNode({ definition, executor })
