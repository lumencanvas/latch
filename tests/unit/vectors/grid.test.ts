/**
 * The vector grid (N0 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md, §4.1): runs each recorded
 * node (native/ported.json, or LATCH_VECTORS_NODES) over generated cases, so every native port is
 * checked against more than its hand-written tests. Only runs with LATCH_VECTORS=<dir>; the
 * recorder (tests/helpers/vectorRecorder.ts) writes the frames.
 *
 * Cases, all deterministic:
 * - defaults, 3 frames;
 * - each input over the value set for its port type (others unset), 3 frames, present on the
 *   first two;
 * - each control over its default, min, max and off-type values, with typical inputs;
 * - a 12-frame sequence with uneven (zero, negative, large) deltaTime, toggling triggers and
 *   changing values, once with defaults and once per option of each select control.
 */
import { describe, it } from 'vitest'
import type { NodeSpec } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { runFrames, resetNodeState, type RunNodeOptions } from '../../helpers/testNode'

const recorder = (globalThis as { __latchVectors?: { wants(id: string): boolean } }).__latchVectors

const NUM: unknown[] = [0, 1, -1, 0.5, 2.5, 100, 1e21, 1e-7, -0, NaN, Infinity, -Infinity, '', '3abc', ' 4 ', 'x', '0x10', '1e3', '-0', true, false, null, undefined, [], [5], [1, 2], {}]
const STR: unknown[] = ['', 'a', 'Hello, World', '3', '{"a":1}', '$&', '$1', 'ünï 😀', 42, -0, 0.1, 1e21, 1e-7, NaN, Infinity, true, null, undefined, [1, 2], [], [null, undefined, 'x'], [NaN, -0, [3]], { a: 1 }, { b: [1, { c: 'd' }], u: undefined }, { $k: 1, '2': 'two', '1': 'one' }]
const BOOL: unknown[] = [true, false, 1, 0, -1, 2, 0.5, 'true', '1', '', 'false', null, undefined, NaN]
const ANY: unknown[] = [0, 1, -0, NaN, 3.25, '', 'a', '3', true, false, null, undefined, [1, 2], [], { a: 1 }, { $k: [true] }]

function inputSet(type: string): unknown[] {
  if (type === 'number') return NUM
  if (type === 'string') return STR
  if (type === 'boolean' || type === 'trigger') return BOOL
  return ANY
}

function typicalInput(type: string): unknown {
  if (type === 'number') return 0.37
  if (type === 'string') return 'abc'
  if (type === 'boolean') return true
  if (type === 'trigger') return 0
  return 'A'
}

type Control = NonNullable<NodeDefinition['controls']>[number]

function optionValues(c: Control): unknown[] {
  const opts = (c.props as { options?: unknown[] } | undefined)?.options ?? []
  return opts.map((o) => (o !== null && typeof o === 'object' && 'value' in o ? (o as { value: unknown }).value : o))
}

function controlSet(c: Control): unknown[] {
  const props = (c.props ?? {}) as { min?: unknown; max?: unknown }
  const out: unknown[] = [c.default]
  switch (c.type) {
    case 'number':
    case 'slider':
      out.push(props.min, props.max, 0, -1, 0.5, 1e21, -0, NaN, '', '2', '3abc', ' 4 ', null, true, 'x')
      break
    case 'select':
      out.push(...optionValues(c), 'bogus', '', null, 0)
      break
    case 'text':
    case 'textarea':
    case 'code':
      out.push('', 'x', '{a}', 'Hello {a}, {b}, {c}, {d}!', '{{a}}', '{e}{A}{ a}', '$&{a}$1', 5, null, true, [])
      break
    case 'toggle':
    case 'checkbox':
    case 'boolean':
      out.push(true, false, 1, 0, 'true', null)
      break
    default:
      out.push(null)
  }
  return out.filter((v, i) => v !== undefined || i === 0)
}

const SEQ_DT = [1 / 60, 0.1, 0, 0.5, -0.016, 1 / 30, 0.25, 1 / 60, 2, 1 / 120, 0.05, 1 / 60]
const SEQ_NUM: unknown[] = [0, 0.25, 1, -3, '2', NaN, 7.5, 7.5, undefined, 1e21, ' 4 ', -0.5]
const SEQ_TRIG: unknown[] = [0, 1, 1, 0, 1, 0, 0, 1, true, false, 2, 0]
const SEQ_ANY: unknown[] = [1, 'a', { a: 1 }, undefined, null, [1], 2, 2, 'b', -0, NaN, 'end']
const SEQ_STR: unknown[] = ['a', '', 'b{a}', 3, null, undefined, 'c', 'c', [1], { x: 1 }, 'd', '$&']

function seqValue(type: string, f: number): unknown {
  if (type === 'number') return SEQ_NUM[f]
  if (type === 'boolean' || type === 'trigger') return SEQ_TRIG[f]
  if (type === 'string') return SEQ_STR[f]
  return SEQ_ANY[f]
}

type Frame = Omit<RunNodeOptions, 'nodeId'>

function gridCases(def: NodeDefinition): Frame[][] {
  const inputs = def.inputs ?? []
  const controls = def.controls ?? []
  const defaults: Record<string, unknown> = Object.fromEntries(controls.map((c) => [c.id, c.default]))
  const typical: Record<string, unknown> = Object.fromEntries(inputs.map((p) => [p.id, typicalInput(p.type)]))
  const three = (ins: Record<string, unknown>, ctl: Record<string, unknown>): Frame[] => {
    const dts = [1 / 60, 0.05, 0.016]
    let t = 0
    return dts.map((dt, f) => {
      t += dt
      return { inputs: f < 2 ? ins : {}, controls: ctl, deltaTime: dt, totalTime: t, frameCount: f }
    })
  }
  const sequence = (ctl: Record<string, unknown>): Frame[] => {
    let t = 3.7
    return SEQ_DT.map((dt, f) => {
      t += dt
      return {
        inputs: Object.fromEntries(inputs.map((p) => [p.id, seqValue(p.type, f)])),
        controls: ctl,
        deltaTime: dt,
        totalTime: t,
        frameCount: 100 + f,
      }
    })
  }

  const cases: Frame[][] = [three({}, defaults)]
  for (const p of inputs) for (const v of inputSet(p.type)) cases.push(three({ [p.id]: v }, defaults))
  for (const c of controls) for (const v of controlSet(c)) cases.push(three(typical, { ...defaults, [c.id]: v }))
  cases.push(sequence(defaults))
  for (const c of controls) {
    if (c.type === 'select') for (const v of optionValues(c)) cases.push(sequence({ ...defaults, [c.id]: v }))
  }
  return cases
}

const mods = import.meta.glob<{ default: NodeSpec }>('/src/renderer/registry/**/node.ts')

describe.skipIf(!recorder)('vector grid', () => {
  const ids = Object.keys(mods)
    .map((file) => ({ file, id: file.split('/').at(-2) ?? '' }))
    .filter(({ id }) => recorder?.wants(id))

  it.each(ids)('$id', async ({ file, id }) => {
    const spec = (await mods[file]()).default
    if (spec.definition.id !== id) throw new Error(`${file} defines ${spec.definition.id}, not ${id}`)
    const cases = gridCases(spec.definition)
    for (let i = 0; i < cases.length; i++) {
      resetNodeState()
      try {
        await runFrames(spec, cases[i], `grid-${i}`)
      } catch {
        // Recorded as an error frame; the native side must fail the same frame.
      }
    }
    resetNodeState()
  })
})
