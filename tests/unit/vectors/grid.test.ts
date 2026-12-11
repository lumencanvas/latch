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
 * - each pair of inputs over smaller value sets for their types, crossed (one frame each): the
 *   mixed cases (`'3abc'` beside `0.5`, NaN beside `'3'`) one input at a time never reaches;
 * - each control over its default, min, max and off-type values, with typical inputs;
 * - a 12-frame sequence with uneven (zero, negative, large) deltaTime, toggling triggers and
 *   changing values, once with defaults and once per option of each select control.
 */
import { describe, expect, it, vi } from 'vitest'
import type { NodeSpec } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { runNode, resetNodeState, type RunNodeOptions } from '../../helpers/testNode'

const recorder = (globalThis as { __latchVectors?: { wants(id: string): boolean } }).__latchVectors

const NUM: unknown[] = [0, 1, -1, 0.5, 2.5, 100, 1e21, 1e-7, -0, NaN, Infinity, -Infinity, '', '3abc', ' 4 ', 'x', '0x10', '1e3', '-0', true, false, null, undefined, [], [5], [1, 2], {}]
const STR: unknown[] = ['', 'a', 'Hello, World', '3', '{"a":1}', '$&', '$1', 'ünï 😀', 42, -0, 0.1, 1e21, 1e-7, NaN, Infinity, true, null, undefined, [1, 2], [], [null, undefined, 'x'], [NaN, -0, [3]], { a: 1 }, { b: [1, { c: 'd' }], u: undefined }, { $k: 1, '2': 'two', '1': 'one' }]
const BOOL: unknown[] = [true, false, 1, 0, -1, 2, 0.5, 'true', '1', '', 'false', null, undefined, NaN]
const ANY: unknown[] = [0, 1, -0, NaN, 3.25, '', 'a', '3', true, false, null, undefined, [1, 2], [], { a: 1 }, { $k: [true] }]

/** Smaller sets for crossing two inputs: the values most likely to mix badly. */
const PAIR_NUM: unknown[] = [0, -0, 2.5, -1, NaN, Infinity, '3abc', ' 4 ', '', true, null, undefined, [5]]
const PAIR_STR: unknown[] = ['', 'a', '3', '$&', 42, -0, NaN, null, undefined, [1, 2], { a: 1 }]
const PAIR_BOOL: unknown[] = [true, false, 1, 0, 'true', '', null, undefined, NaN]
const PAIR_ANY: unknown[] = [0, -0, NaN, '', 'a', '3', true, null, undefined, [1, 2], { a: 1 }]

function pairSet(type: string): unknown[] {
  if (type === 'number') return PAIR_NUM
  if (type === 'string') return PAIR_STR
  if (type === 'boolean' || type === 'trigger') return PAIR_BOOL
  return PAIR_ANY
}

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
      // Patterns, separators and JSON, for the regex, split and parse controls.
      out.push('(b)', '[a-c]+', 'a|', '[', ',', '\\n', 'b', 'gi', 'y', 'x', '{"a":1}', '[1,2]', '42', 'a.b')
      break
    case 'data':
      out.push('[]', '[{"operator":">","value":"0.5"},{"operator":"otherwise"}]', '[{"operator":"matches regex","value":"^a"}]', '[{"operator":"==","value":5}]', '[null]', 'null', '5', '"abc"', '{"length":2,"0":{"operator":"is true"}}', 'not json', [], {}, null)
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

type Frame = Omit<RunNodeOptions, 'nodeId'> & {
  /** What `performance.now()` reads during this frame; unset, the real clock. */
  perfNow?: number
}

/**
 * Control combinations the one-at-a-time cases miss, per node: options that only matter together
 * (a regex with Use Regex on, flags with a pattern, Check All with several conditions).
 */
const EXTRA: Record<string, Array<{ inputs: Record<string, unknown>; controls: Record<string, unknown> }>> = {
  'string-replace': [
    { inputs: { input: 'a1b22c333' }, controls: { search: '(\\d+)', replace: '<$1>', useRegex: true, replaceAll: true } },
    { inputs: { input: 'a1b22c333' }, controls: { search: '\\d', replace: "[$&|$`|$']", useRegex: true, replaceAll: false } },
    { inputs: { input: 'aXbXc' }, controls: { search: 'X', replace: '$&$1', useRegex: false, replaceAll: false } },
    { inputs: { input: 'abc' }, controls: { search: '', replace: '-', useRegex: true, replaceAll: true } },
    { inputs: { input: 'abc' }, controls: { search: 'x*', replace: '-', useRegex: true, replaceAll: true } },
    { inputs: { input: 'abc' }, controls: { search: '(', replace: '-', useRegex: true, replaceAll: true } },
    { inputs: { input: '😀a😀' }, controls: { search: '.', replace: '_', useRegex: true, replaceAll: true } },
    { inputs: { input: 'a.b.c', search: '.' }, controls: { replace: '', useRegex: false, replaceAll: true } },
  ],
  'string-match': [
    { inputs: { input: 'Date: 2026-12-10' }, controls: { pattern: '(?<y>\\d{4})-(\\d\\d)-(\\d\\d)?(x)?', flags: 'g' } },
    { inputs: { input: 'HELLO' }, controls: { pattern: 'hel+o', flags: 'i' } },
    { inputs: { input: 'a\nb' }, controls: { pattern: '^b$', flags: 'm' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'b', flags: 'y' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'a', flags: 'iu' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'a', flags: 'q' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'a', flags: 3 } },
  ],
  'string-split': [
    { inputs: { input: 'a, b ,c,,d' }, controls: { separator: ',', trim: true, limit: 3 } },
    { inputs: { input: 'l1\nl2\nl3' }, controls: { separator: '\\n', trim: false, limit: 0 } },
    { inputs: { input: 'a,b' }, controls: { separator: ',', limit: 4294967296 } },
  ],
  dispatch: [
    { inputs: { value: 0.7 }, controls: { conditions: '[{"operator":">","value":"0.5"},{"operator":"<","value":"0.9"},{"operator":"otherwise"}]', checkAll: true } },
    { inputs: { value: { a: { b: 'apple' } } }, controls: { conditions: '[{"operator":"matches regex","value":"^ap"},{"operator":"contains","value":"pl"}]', property: 'a.b', checkAll: true } },
    { inputs: { value: 'B' }, controls: { conditions: '[{"operator":"<","value":"a"},{"operator":"is type","value":"string"}]', checkAll: true } },
    { inputs: { value: [] }, controls: { conditions: '[{"operator":"is empty"},{"operator":"==","value":"0"}]', checkAll: true } },
    { inputs: { value: 1 }, controls: { conditions: '[{"operator":"==","value":true}]' } },
    { inputs: { value: 1 }, controls: { conditions: '[{"operator":"==","value":1,"type":"number"}]' } },
    { inputs: { value: { a: 1 } }, controls: { conditions: '[{"operator":"is true"}]', property: 5 } },
  ],
  'object-set': [
    { inputs: { object: { a: { b: 1 }, list: [1, 2, 3] }, path: 'a.c', value: 5 }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list[1]', value: 'x' }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length', value: 1 }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length', value: '2' }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length', value: 1.5 }, controls: {} },
    { inputs: { object: { list: [1, 2, 3] }, path: 'list.length' }, controls: {} },
    { inputs: { object: { s: 'héllo' }, path: 's.x', value: 1 }, controls: {} },
    { inputs: { object: { n: 5 }, path: 'n.k', value: 1 }, controls: {} },
    { inputs: { object: {} }, controls: { defaultPath: 'toString.0' } },
    { inputs: { object: {}, path: 'a.0.b', value: true }, controls: {} },
    { inputs: { object: {}, path: 'a[0][1]', value: 7 }, controls: {} },
    { inputs: { object: { a: 1 }, path: '__proto__.x', value: 1 }, controls: {} },
    { inputs: { object: { a: 1 }, path: 'a.constructor', value: 1 }, controls: {} },
    { inputs: { object: [1, 2], path: 0, value: 9 }, controls: {} },
    { inputs: { object: [1, 2], path: 1, value: 9 }, controls: {} },
    { inputs: { object: 'abc', path: 'z', value: 1 }, controls: {} },
    { inputs: { object: { b: 1, 2: 'two', a: 0 }, path: '1', value: 'one' }, controls: {} },
    { inputs: { object: { a: 1 }, path: '', value: 1 }, controls: { defaultPath: 'q' } },
    { inputs: { object: { a: 1 }, path: null, value: 1 }, controls: { defaultPath: 'q' } },
  ],
  'json-parse': [
    { inputs: { input: '{"a":{"b":[10,{"c":"deep"}]}}' }, controls: { path: 'a.b[1].c' } },
    { inputs: { input: '{"items":[1,2,3]}' }, controls: { path: 'items.length' } },
    { inputs: { input: '{"a":{"b":null}}' }, controls: { path: 'a.b.c' } },
    { inputs: { input: '{"a":{"u":null}}' }, controls: { path: ' a' } },
    { inputs: { input: '{"a":1}' }, controls: { path: 'toString' } },
    { inputs: { input: '{"a":1}' }, controls: { path: 5 } },
    { inputs: { input: '{"a":1,}' }, controls: { path: '' } },
    { inputs: { input: '[1,2' }, controls: { path: '' } },
    { inputs: { input: '{"a":[1,2,{"b":tru}]}' }, controls: { path: 'a' } },
    { inputs: { input: '"😀' }, controls: { path: '' } },
    { inputs: { input: { a: [5, 6] } }, controls: { path: 'a[1]' } },
    { inputs: { input: 'NaN' }, controls: { path: '' } },
  ],
  template: [
    { inputs: { a: 1.5, b: 7, c: 'hi', d: [1, { x: 2 }] }, controls: { template: '{{a}}|{{b}}|{{c}}|{{d}}|{{e}}|{{time}}|{{frame}}' } },
    { inputs: { a: null, b: undefined, c: true, d: -0 }, controls: { template: '[{{a}}][{{b}}][{{c}}][{{d}}][{{ a }}][{{a}][{{{c}}}]' } },
    { inputs: { a: NaN, b: Infinity, c: 1e21, d: -2.345 }, controls: { template: '{{a}} {{b}} {{c}} {{d}} {{A}} {{a_1}} {{é}}' } },
    { inputs: {}, controls: { template: '{{constructor}} {{toString}} {{__proto__}} {{hasOwnProperty}}' } },
    { inputs: { a: 'x' }, controls: { template: 42 } },
    { inputs: { a: 'x' }, controls: { template: 0 } },
    { inputs: { a: 'x' }, controls: { template: ['{{a}}'] } },
    { inputs: { a: '😀', time: 'mine', frame: 3 }, controls: { template: '😀{{a}}{{time}}{{frame}}' } },
  ],
  knob: [
    { inputs: {}, controls: { value: 0.25, min: '2', max: 4 } },
    { inputs: {}, controls: { value: '0.5', min: -1, max: '3' } },
    { inputs: {}, controls: { value: [0.5], min: null, max: true } },
    { inputs: {}, controls: { value: 'x', min: 1, max: 2 } },
  ],
  'xy-pad': [
    { inputs: {}, controls: { normalizedX: 0.1, normalizedY: '0.9', minX: 'a', maxX: 3, minY: -5, maxY: 5 } },
    { inputs: {}, controls: { normalizedX: null, normalizedY: false, minX: 10, maxX: 0, minY: undefined, maxY: '7' } },
  ],
  'to-array': [
    { inputs: { value: ' a , b ,c' }, controls: { mode: 'split', separator: ',', trim: true } },
    { inputs: { value: 'l1\nl2' }, controls: { mode: 'split', separator: '\\n' } },
    { inputs: { value: 'abc' }, controls: { mode: 'split', separator: '' } },
    { inputs: { value: { length: 3, 0: 'a', 2: 'c' } }, controls: { mode: 'from' } },
    { inputs: { value: { length: '2', 1: 'b' } }, controls: { mode: 'from' } },
    { inputs: { value: { length: -1 } }, controls: { mode: 'from' } },
    { inputs: { value: { a: 1 } }, controls: { mode: 'from' } },
    { inputs: { value: 'abc' }, controls: { mode: 'from' } },
  ],
  'object-get': [
    { inputs: { object: { a: { b: [10, { c: 'deep' }] } }, path: 'a.b[1].c' }, controls: {} },
    { inputs: { object: { a: [1, 2, 3] }, path: 'a.length' }, controls: {} },
    { inputs: { object: { a: [1, 2, 3] }, path: 'a.01' }, controls: {} },
    { inputs: { object: { a: 'text' }, path: 'a.length' }, controls: { default: '{"x":1}' } },
    { inputs: { object: {} }, controls: { defaultPath: 'toString', default: 'nope' } },
    { inputs: { object: { a: { b: undefined } }, path: 'a.b' }, controls: { default: '[1,2]' } },
    { inputs: { object: { 7: 'seven' }, path: 7 }, controls: {} },
    { inputs: { object: { a: 1 }, path: Infinity }, controls: { default: 5 } },
  ],
  'array-range': [
    { inputs: {}, controls: { start: 0, end: 1, step: 0.1 } },
    { inputs: {}, controls: { start: 0.5, end: -2, step: 0.25 } },
    { inputs: {}, controls: { start: 1e-7, end: 1e-6, step: 1e-7 } },
    { inputs: {}, controls: { start: 0, end: 1e9, step: 1 } },
    { inputs: {}, controls: { start: 3, end: 3, step: 0 } },
  ],
  'to-string': [
    { inputs: { value: { a: [1, { b: null }], c: 'x', d: {}, e: [] } }, controls: { format: 'json' } },
    { inputs: { value: '3.14159' }, controls: { format: 'fixed', precision: 3 } },
    { inputs: { value: 1e21 }, controls: { format: 'fixed', precision: 2 } },
    { inputs: { value: -0.0001 }, controls: { format: 'fixed', precision: 2 } },
    { inputs: { value: [1, [2, 3]] }, controls: { format: 'default' } },
  ],
  equals: [
    { inputs: { a: 5 }, controls: { b: '5', strict: true } },
    { inputs: { a: '5' }, controls: { b: '5', strict: true } },
    { inputs: { a: [1, { b: [2] }], b: [1, { b: [2] }] }, controls: { strict: true } },
    { inputs: { a: { x: 1, y: 2 }, b: { y: 2, x: 1 } }, controls: { strict: true } },
    { inputs: { a: '1', b: 1 }, controls: { strict: false } },
    { inputs: { a: NaN, b: NaN }, controls: { strict: true } },
  ],
}

/**
 * Stateful scenarios that need more than two frames: each frame's inputs and controls, 0.1 s
 * apart. (A key present with `undefined` is a wired input with nothing on it.)
 */
type Step = { inputs: Record<string, unknown>; controls: Record<string, unknown>; dt?: number; t?: number; frame?: number; perfNow?: number }
const steps = (controls: Record<string, unknown>, inputs: Array<Record<string, unknown>>): Step[] =>
  inputs.map((i) => ({ inputs: i, controls }))
/**
 * `n` frames `dt` apart (time 1 + f·dt, and `performance.now()` the same in ms): each frame's
 * inputs and control changes from `at(f)`.
 */
const timed = (
  n: number,
  dt: number,
  controls: Record<string, unknown>,
  at: (f: number) => { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; frame?: number; perfNow?: number } = () => ({}),
): Step[] =>
  Array.from({ length: n }, (_, f) => {
    const s = at(f)
    const t = 1 + f * dt
    return { inputs: s.inputs ?? {}, controls: { ...controls, ...s.controls }, dt, t, frame: s.frame ?? f, perfNow: s.perfNow ?? t * 1000 }
  })
/** A trigger high on the listed frames. */
const on = (frames: number[]) => (f: number) => (frames.includes(f) ? 1 : 0)
const SEQUENCES: Record<string, Step[][]> = {
  batch: [
    // Unwired Add: each change of Item, with a sliding window.
    steps({ size: 3, interval: 0, overlap: 1 }, ['a', 'b', 'b', 'a', 'c', 'd', null, 'e', 'f', 'g'].map((item) => ({ item }))),
    // Wired Add counts repeats; an Add with no Item adds nothing.
    steps({ size: 2, interval: 0, overlap: 0 }, [1, 0, 1, 0, 1, 1, 0, 1].map((add, f) => ({ item: f === 4 ? undefined : 'x', add }))),
    // The time limit: 0.2 s after 1.0 is 199.99999999999997 ms, not yet due.
    steps({ size: 0, interval: 200, overlap: 0 }, [1, 2, 3, 4, 5, 6, 7].map((item) => ({ item }))),
    steps({ size: 0, interval: 250, overlap: 2 }, [1, 2, 3, 4, 5, 6, 7, 8].map((item) => ({ item }))),
    // Send Now high while full: its edge isn't read until the next frame.
    steps({ size: 3, interval: 0, overlap: 0 }, [{ item: 1 }, { item: 2 }, { item: 3, flush: 1 }, { item: 4, flush: 1 }, { item: 5, flush: 0 }, { item: 6, flush: 1 }]),
    steps({ size: 2, interval: 0, overlap: 5 }, [{ item: 1 }, { item: 2, flush: 1 }, { item: 3, flush: 1 }, { item: 4, flush: 0 }, { item: 4, flush: 1 }, { flush: 1 }]),
    steps({ size: 0, interval: 0, overlap: 1 }, [{ flush: 1 }, { item: 'q', flush: 0 }, { item: 'r', flush: 1 }, { item: 'r', flush: 0 }, { item: 's', flush: 1 }]),
  ],
  join: [
    steps({ count: 3 }, ['a', 'a', 'b', null, 'c', 'd', 'e', 'f', 'g'].map((item) => ({ item }))),
    steps({ count: 0 }, [{ item: 1, add: 1 }, { item: 1, add: 0 }, { item: 1, add: 1 }, { item: 2, add: 1, flush: 1 }, { item: 3, add: 0, reset: 1 }, { item: 3, add: 1 }, { item: 3, add: 0, flush: 0 }, { item: 3, add: 0, flush: 1 }]),
    // Finish high as the count is reached: read the frame after.
    steps({ count: 2 }, [{ item: 'a' }, { item: 'b', flush: 1 }, { item: 'c', flush: 1 }, { item: 'd', flush: 0 }, { item: 'd', flush: 1 }]),
    steps({ count: 2 }, [{ item: undefined, add: 1 }, { item: 'z', add: 0 }, { item: 'z', add: 1 }, { item: 'z', add: 0, reset: 1 }, { item: 'z', add: 1 }]),
  ],
  counter: [
    steps({ min: 0, max: 5, step: 2, wrap: false }, [1, 0, 1, 0, 1, 0, 1, 0].map((increment) => ({ increment }))),
    steps({ min: 0, max: 5, step: 2, wrap: true }, [1, 0, 1, 0, 1, 0, 1, 0].map((increment) => ({ increment, decrement: 0 }))),
    steps({ min: 10, max: -10, step: '2', wrap: 'yes' }, [{ decrement: 1 }, { decrement: 0 }, { decrement: [0, 1] }, { decrement: [0, 0], set: 3 }, { set: 3 }, { set: '3', increment: 1 }, { set: 'x', increment: 0, reset: 1 }, { set: 99, reset: 0 }]),
    steps({ min: 0, max: 100, step: 1, wrap: false }, [{ step: 5, increment: 1 }, { step: '2.5', increment: 0 }, { step: '2.5', increment: 1 }, { step: null, increment: 0 }, { step: true, increment: 1 }, { step: NaN, increment: 0 }, { step: -7, decrement: 1 }]),
    steps({ min: NaN, max: '50', step: 1, wrap: false }, [{ increment: 1 }, { increment: 0, set: -5 }, { set: 75 }, { set: [3] }]),
  ],
  toggle: [
    steps({ initial: 'yes' }, [{}, { trigger: 1 }, { trigger: 1 }, { trigger: 0 }, { trigger: 1, set: 1 }, { reset: 1 }, { set: 1, reset: 0 }]),
    steps({ initial: 0 }, [{ trigger: 'go' }, { trigger: '' }, { trigger: [] }, { trigger: 0, set: true, reset: true }, {}]),
  ],
  'value-delay': [
    steps({ frames: 2 }, ['a', 'b', 'c', undefined, 'e', 'f'].map((input) => ({ input }))),
    steps({ frames: 0 }, [1, 2, 3].map((input) => ({ input }))),
    steps({ frames: '3' }, [1, 2, 3, 4].map((input) => ({ input }))),
    steps({ frames: 2.9 }, [{ input: 1 }, { input: 2 }, {}, { input: 4 }]),
    steps({ frames: -4 }, [1, 2].map((input) => ({ input }))),
  ],
  trigger: [
    [false, true, true, false, 1, 'yes', 0, true].map((value) => ({ inputs: {}, controls: { outputType: 'boolean', value } })),
    ['number', 'string', 'json', 'json', 'json', 'timestamp', 'other', 7].flatMap((outputType) => [
      { inputs: {}, controls: { outputType, value: true, stringValue: 'hello', jsonValue: outputType === 7 ? 5 : '{"a":[1,2]}' } },
      { inputs: {}, controls: { outputType, value: false, stringValue: 'hello', jsonValue: '{bad' } },
    ]),
    [{ jsonValue: '{bad' }, { jsonValue: 42 }, { jsonValue: ['1'] }, { jsonValue: null }, { stringValue: 5 }].flatMap((c) => [
      { inputs: {}, controls: { outputType: 'stringValue' in c ? 'string' : 'json', value: true, ...c } },
      { inputs: {}, controls: { outputType: 'json', value: false } },
    ]),
  ],
  start: [
    timed(4, 1 / 60, {}, (f) => ({ frame: 5 + f })),
    timed(4, 1 / 60, {}, (f) => ({ frame: [3, 0, 4, 0][f] })),
  ],
  interval: [
    timed(30, 0.1, { interval: 250, enabled: true }),
    timed(20, 0.1, { interval: 300 }, (f) => ({ controls: { enabled: f < 6 || f > 9 } })),
    // A stall: time jumps far past several periods.
    [0, 0.1, 0.2, 0.3, 5, 5.1, 5.2, 5.3, 5.4].map((t, f) => ({ inputs: {}, controls: { interval: 250 }, dt: 0.1, t: 1 + t, frame: f })),
    timed(8, 0.1, { interval: -5 }),
    timed(8, 0.1, { interval: 'x' }),
  ],
  delay: [
    timed(24, 0.05, { delay: 150 }, (f) => ({ inputs: { value: on([2, 3, 10])(f) } })),
    // Slow frames: a pulse and its fall come due together.
    [0, 0.01, 0.02, 0.3, 0.31, 0.6, 0.9].map((t, f) => ({ inputs: { value: [1, 0, 1, 0, 0, undefined, 2][f] }, controls: { delay: 100 }, dt: 0.1, t: 1 + t, frame: f })),
    [0, 0.01, 0.3, 0.31, 0.32].map((t, f) => ({ inputs: { value: [1, 0, 0, 0, 0][f] }, controls: { delay: 100 }, dt: 0.1, t: 1 + t, frame: f })),
    timed(10, 0.1, { delay: 0 }, (f) => ({ inputs: f % 3 ? { value: 'v' + f } : {} })),
    timed(6, 0.1, { delay: 20000 }, (f) => ({ inputs: { value: f } })),
  ],
  timer: [
    timed(16, 0.1, {}, (f) => ({ inputs: { start: on([1, 3, 9])(f), stop: on([5, 6, 12])(f), reset: on([14])(f) } })),
    timed(8, 0.1, {}, (f) => ({ inputs: { start: on([0])(f), reset: on([0, 3])(f) } })),
  ],
  metronome: [
    timed(80, 1 / 60, { bpm: 120 }),
    timed(40, 1 / 60, { bpm: 600, subdivision: '1/16' }),
    timed(90, 1 / 60, { bpm: 240, subdivision: '1/8', swing: 50, beatsPerBar: 3 }),
    timed(60, 1 / 30, { bpm: 300, swing: 100, subdivision: '1/2' }),
    timed(50, 1 / 30, { bpm: 200 }, (f) => ({ controls: { running: !(f < 5 || (f >= 20 && f < 30)) } })),
    timed(40, 1 / 30, { bpm: 200, running: false }, (f) => ({ inputs: { start: on([3, 4, 25])(f), stop: on([15, 30])(f) } })),
    // Frames this node didn't run on: "high last frame" no longer holds.
    timed(30, 1 / 60, { bpm: 900, subdivision: '1/4' }, (f) => ({ frame: f < 10 ? f : f * 2 })),
    timed(20, 0.05, { bpm: 2000, beatsPerBar: 2.7 }, (f) => ({ controls: { bpm: f < 10 ? 2000 : 50 } })),
    timed(10, 0.1, { subdivision: 'toString' }),
    timed(20, 0.1, { subdivision: 4, bpm: 'fast' }),
    timed(20, 0.1, { subdivision: ['1/2'], bpm: -5 }),
  ],
  'step-sequencer': [
    ...['Forward', 'Backward', 'Ping-Pong', 'Random', 'Sideways', 7].map((mode) =>
      timed(24, 0.1, { mode, steps: 5, stepValues: [1, 0, '0.9', 'x', [1]] }, (f) => ({ inputs: { clock: f % 2, reset: on([17])(f) } }))),
    timed(20, 0.1, { mode: 'Ping-Pong', steps: 1 }, (f) => ({ inputs: { clock: f % 2 } })),
    timed(24, 0.1, { mode: 'Forward', stepValues: { 0: 1 } }, (f) => ({ inputs: { clock: f % 2 }, controls: { steps: f < 10 ? 8 : 3 } })),
    timed(10, 0.1, { mode: 'Backward', steps: 70.6 }, (f) => ({ inputs: { clock: f % 2, reset: f === 4 ? 1 : 0 } })),
  ],
  euclidean: [
    timed(18, 0.1, { steps: 8, pulses: 3, rotation: 0 }, (f) => ({ inputs: { step: f } })),
    timed(18, 0.1, { steps: 13, pulses: 5, rotation: -3 }, (f) => ({ inputs: { step: f - 4 } })),
    timed(10, 0.1, { steps: 2 }, (f) => ({ inputs: { step: Math.floor(f / 2) } })),
    timed(8, 0.1, { steps: 4, pulses: 4, rotation: 70 }, (f) => ({ inputs: { step: [0, 0, 1, 1e20, -1e20, 2.9, '3', 'x'][f] } })),
    timed(6, 0.1, { steps: '8', pulses: NaN, rotation: 2.5 }, (f) => ({ inputs: { step: f } })),
    // A number that isn't finite gives the fallback unclamped: 3 pulses of 2 steps.
    timed(4, 0.1, { steps: 2, pulses: Infinity }, (f) => ({ inputs: { step: f } })),
    timed(6, 0.1, { steps: 100, pulses: -2, rotation: -0 }, (f) => ({ inputs: { step: f * 7 } })),
  ],
  // dt 1/16 s: a 125 ms Delay or Interval is exactly two frames, so `>=` boundaries land.
  debounce: [
    // Settles on the boundary; a change back to the settled value while one is pending restarts
    // the wait for it; an equal new array, NaN again, and the same keys in another order are no
    // change.
    timed(24, 0.0625, { delay: 125 }, (f) => ({
      inputs: { value: [1, 1, 2, 2, 2, 2, 3, 2, 2, 2, 2, 2, [1, 2], [1, 2], [1, 2], 4, NaN, NaN, NaN, NaN, { a: 1, b: 2 }, { b: 2, a: 1 }, { b: 2, a: 1 }, { b: 2, a: 1 }][f] },
    })),
    // A wired Delay: '62.5' parsed, text falls back to 300 (not the control), below 0 is 0.
    timed(12, 0.0625, { delay: 125 }, (f) => ({
      inputs: { value: [1, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5][f], delay: [undefined, undefined, '62.5', '62.5', '62.5', 'x', 'x', 'x', 'x', -5, -5, -5][f] },
    })),
  ],
  throttle: [
    // Leading edge; a falling edge through at once; the trailing edge passing the last pending
    // value on the boundary; a falling value while one is pending waits; -0 is 0; null and
    // false are low; an equal new array is no change.
    timed(18, 0.0625, { interval: 250 }, (f) => ({
      inputs: { value: [1, 0, 1, 2, 2, 2, 3, 0, 0, -0, null, false, false, false, [5], [5], 6, 6][f] },
    })),
    // A wired Interval: text falls back to 100, below 0 is 0 (every change passes).
    timed(10, 0.0625, { interval: 250 }, (f) => ({
      inputs: { value: [1, 2, 3, 3, 4, 5, 6, 7, 8, 9][f], interval: ['x', 'x', 'x', 'x', -1, -1, -1, 125, 125, 125][f] },
    })),
  ],
  'tap-tempo': [
    [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].flatMap((t, i) => [
      { inputs: { tap: 1 }, controls: {}, dt: 0.05, t: 1 + t, frame: 2 * i },
      { inputs: { tap: 0 }, controls: {}, dt: 0.05, t: 1.05 + t, frame: 2 * i + 1 },
    ]),
    // A gap over 2 s restarts; Reset clears; only true or a positive number is a tap.
    [[0, true], [0.1, false], [0.4, true], [0.5, '1'], [0.6, 0], [2.7, 2], [3.1, 0], [3.3, 1], [3.4, 0], [3.5, -1], [3.6, 1]].map(([t, tap], f) => ({
      inputs: { tap, reset: f === 8 ? true : 0 }, controls: {}, dt: 0.1, t: 1 + (t as number), frame: f,
    })),
  ],
  ramp: [
    timed(20, 0.1, { mode: 'loop', rate: 2.5, from: -1, to: 3 }),
    timed(20, 0.1, { mode: 'loop', rate: -1.5 }, (f) => ({ inputs: { reset: on([12])(f) } })),
    timed(20, 0.1, { mode: 'once', duration: 0.35 }, (f) => ({ inputs: { start: on([2, 12])(f) } })),
    timed(12, 0.1, { mode: 'once', duration: 0, autoStart: true }),
    timed(16, 0.1, { duration: 0.5, autoStart: true }, (f) => ({ controls: { mode: f < 8 ? 'once' : 'loop' } })),
    timed(10, -0.1, { mode: 'loop', rate: 1 }),
  ],
  timeline: [
    timed(40, 0.25, { duration: 4, loop: true }),
    timed(30, 0.25, { duration: 3, loop: false, speed: 1.5 }, (f) => ({ inputs: { play: on([20])(f) } })),
    timed(30, 0.2, { duration: 2, loop: false, speed: -1 }, (f) => ({ inputs: { play: on([15])(f), restart: on([25])(f) } })),
    timed(20, 0.2, { autoPlay: false }, (f) => ({ inputs: { play: on([3])(f), stop: on([8])(f), time: f > 12 ? f - 14 : undefined } })),
    timed(10, 0.5, { duration: 0, curve1: [[0.5, 0.5], [0.2, 2], ['x', 1], [1, 0], 5], curve2: 'line', min3: -2, max3: 2, curve4: [[0, 0]] }),
    timed(12, 0.5, { duration: 5 }, (f) => ({ controls: { duration: f < 6 ? 5 : 1 } })),
  ],
  repeat: [
    timed(30, 1 / 60, { count: 4, spacing: 50 }, (f) => ({ inputs: { trigger: on([1, 20])(f) } })),
    timed(30, 1 / 60, { count: 6, spacing: 3, unit: 'frames' }, (f) => ({ inputs: { trigger: on([0])(f), stop: on([10])(f) } })),
    // Stop before any trigger: its edge isn't read, so a held Stop counts later.
    timed(20, 1 / 60, { count: 3, spacing: 0 }, (f) => ({ inputs: { stop: f < 6 ? 1 : 0, trigger: on([3])(f) } })),
    timed(20, 1 / 60, { count: 3, spacing: 0 }, (f) => ({ inputs: { stop: on([0, 1, 2, 3, 4, 5, 9])(f), trigger: on([3])(f) } })),
    timed(16, 1 / 60, { count: 2.5, spacing: -10, unit: 'ms' }, (f) => ({ inputs: { trigger: on([0, 8])(f) }, frame: f * 3 })),
    timed(12, 0.1, { count: 0, spacing: 'x', unit: 7 }, (f) => ({ inputs: { trigger: on([1])(f) } })),
    // The clock stalls while frames go on.
    timed(14, 1 / 60, { count: 3, spacing: 100 }, (f) => ({ inputs: { trigger: on([0])(f) }, perfNow: f < 8 ? 1000 : 1200 + f })),
  ],
  'cue-list': [
    timed(60, 0.25, { autoplay: true }),
    timed(70, 0.25, { autoplay: false, loop: true }, (f) => ({ inputs: { play: on([2, 40])(f), stop: on([30])(f) } })),
    timed(40, 0.5, { autoplay: true, cues: '2 b 2\n# note\n\n0:01 a hello world\n0:00.5 z\nnope x 1\r\n1:00:3 bad\n3.5\u00a0c\u3000Infinity\n0x10 hex' }),
    timed(30, 0.5, { autoplay: false, cues: '0 a 1\n2 b 2\n4 c 3' }, (f) => ({ inputs: { goto: [undefined, 1, 1, 'c', 'c', 'nope', 0.6, NaN, -1, 9, null, 'a', 'a', 2][f % 14] } })),
    timed(40, 0.25, { autoplay: true, cues: '0 a 1\n1 b 2', loop: true, length: 1.6 }, (f) => ({ controls: { cues: f < 20 ? '0 a 1\n1 b 2' : '0 a 1\n0.5 q 9' } })),
    timed(30, 0.25, { autoplay: true, cues: '0 a 1\n1 b 2' }, (f) => ({ inputs: { play: on([16])(f), stop: on([12])(f) } })),
    // Stopped past the last cue with Loop on: Play resumes there rather than from the start.
    timed(66, 0.25, { autoplay: true, loop: true, length: 16 }, (f) => ({ inputs: { stop: on([54])(f), play: on([60])(f) } })),
    timed(66, 0.25, { autoplay: true, loop: false }, (f) => ({ inputs: { stop: on([54])(f), play: on([60])(f) } })),
    timed(10, 0.5, { autoplay: true, cues: 42 }),
    timed(10, 0.5, { autoplay: true, cues: '' }),
  ],
  split: [
    steps({ loop: false }, Array.from({ length: 6 }, () => ({ array: [10, 20, 30] }))),
    steps({ loop: true }, Array.from({ length: 7 }, () => ({ array: ['a', NaN, { k: [1] }] }))),
    steps({ loop: false }, [{ array: [1, 2, 3], next: 1 }, { array: [1, 2, 3], next: 0 }, { array: [1, 2, 3], next: 1 }, { array: [1, 2, 3], next: 1, reset: 1 }, { array: [1, 2, 3], next: 0, reset: 0 }, { array: [1, 2, 3], next: 1, reset: 1 }, { array: [1, 2, 4], next: 0 }, { array: [1, 2, 4], next: 1 }]),
    steps({ loop: true }, [{ array: 'solo' }, { array: 'solo' }, { array: null }, { array: { a: 1 } }, { array: { a: 1 } }, { array: [] }, { array: [7] }]),
    steps({ loop: false }, [{ array: [1, 2], next: undefined }, { array: [1, 2], next: 1 }, { array: [1, 2], next: 0 }, { array: [1, 2], next: 1 }, { array: [1, 2], next: 0 }, { array: [1, 2], next: 1 }]),
  ],
}

function sequenceCases(id: string): Frame[][] {
  return (SEQUENCES[id] ?? []).map((frames) =>
    frames.map(({ inputs, controls, dt, t, frame, perfNow }, f) => ({
      inputs,
      controls,
      deltaTime: dt ?? 0.1,
      totalTime: t ?? 1 + f * 0.1,
      frameCount: frame ?? f,
      perfNow,
    })),
  )
}

function extraCases(id: string): Frame[][] {
  return (EXTRA[id] ?? []).map(({ inputs, controls }) => [
    { inputs, controls, deltaTime: 1 / 60, totalTime: 1, frameCount: 1 },
    { inputs, controls, deltaTime: 1 / 60, totalTime: 1.02, frameCount: 2 },
  ])
}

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
  const one = (ins: Record<string, unknown>): Frame[] => [{ inputs: ins, controls: defaults, deltaTime: 1 / 60, totalTime: 1 / 60, frameCount: 0 }]
  for (let i = 0; i < inputs.length; i++) {
    for (let j = i + 1; j < inputs.length; j++) {
      const [p, q] = [inputs[i], inputs[j]]
      for (const v of pairSet(p.type)) for (const w of pairSet(q.type)) cases.push(one({ [p.id]: v, [q.id]: w }))
    }
  }
  for (const c of controls) for (const v of controlSet(c)) cases.push(three(typical, { ...defaults, [c.id]: v }))
  cases.push(sequence(defaults))
  for (const c of controls) {
    if (c.type === 'select') for (const v of optionValues(c)) cases.push(sequence({ ...defaults, [c.id]: v }))
  }
  return cases
}

const mods = import.meta.glob<{ default: NodeSpec }>('/src/renderer/registry/**/node.ts')

// Always runs: a misspelled node, input or control id in EXTRA or SEQUENCES would run nothing (an
// unknown input is never read, an unknown control is never looked at) and pass. Private keys
// (`_expandError`, `_dynamicOutputs`) are the engine's and aren't declared.
describe('vector grid tables', () => {
  it('name real nodes, inputs and controls', async () => {
    const byId = new Map(Object.keys(mods).map((file) => [file.split('/').at(-2) ?? '', file]))
    const problems: string[] = []
    // Wired on purpose though undeclared (a file can wire any port id): template's built-in
    // {{time}} and {{frame}} win over inputs of those names.
    const undeclared: Record<string, string[]> = { template: ['time', 'frame'] }
    const tables: Array<[string, Array<{ inputs?: Record<string, unknown>; controls?: Record<string, unknown> }>]> = [
      ...Object.entries(EXTRA),
      ...Object.entries(SEQUENCES).map(([id, runs]) => [id, runs.flat()] as [string, Step[]]),
    ]
    for (const [id, frames] of tables) {
      const file = byId.get(id)
      if (!file) {
        problems.push(`${id}: no such node`)
        continue
      }
      const def = (await mods[file]()).default.definition
      const inputs = new Set((def.inputs ?? []).map((p) => p.id))
      const controls = new Set((def.controls ?? []).map((c) => c.id))
      for (const f of frames) {
        for (const k of Object.keys(f.inputs ?? {})) if (!inputs.has(k) && !k.startsWith('_') && !undeclared[id]?.includes(k)) problems.push(`${id}: no input ${k}`)
        for (const k of Object.keys(f.controls ?? {})) if (!controls.has(k) && !k.startsWith('_')) problems.push(`${id}: no control ${k}`)
      }
    }
    expect([...new Set(problems)]).toEqual([])
  })
})

describe.skipIf(!recorder)('vector grid', () => {
  const ids = Object.keys(mods)
    .map((file) => ({ file, id: file.split('/').at(-2) ?? '' }))
    .filter(({ id }) => recorder?.wants(id))

  it.each(ids)('$id', async ({ file, id }) => {
    const spec = (await mods[file]()).default
    if (spec.definition.id !== id) throw new Error(`${file} defines ${spec.definition.id}, not ${id}`)
    const cases = [...gridCases(spec.definition), ...extraCases(id), ...sequenceCases(id)]
    for (let i = 0; i < cases.length; i++) {
      resetNodeState()
      try {
        for (const { perfNow, ...frame } of cases[i]) {
          const clock = perfNow === undefined ? undefined : vi.spyOn(performance, 'now').mockReturnValue(perfNow)
          try {
            await runNode(spec, { ...frame, nodeId: `grid-${i}` })
          } finally {
            clock?.mockRestore()
          }
        }
      } catch {
        // Recorded as an error frame; the native side must fail the same frame.
      }
    }
    resetNodeState()
  })
})
