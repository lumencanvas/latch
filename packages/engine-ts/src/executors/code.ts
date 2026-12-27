/**
 * Code Node Executors
 *
 * These executors handle code execution and expressions:
 * - Function node (restricted JavaScript — see SANDBOX_PREAMBLE)
 * - Expression node (inline math)
 * - Template node (string interpolation)
 *
 * The user's code itself runs in userCode.ts.
 */

import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { CODE_DISABLED_KEY } from '@/services/security/flowTrust'
import { runExpression, runFunction } from '@/services/userCode'

/** Shown on a code node imported from an untrusted file with its code disabled. */
export const CODE_DISABLED_MESSAGE =
  'Code disabled: this node came from an imported file. Review the code, then enable it (or edit it) to run.'

/** True when the node was imported with its code disabled (never compile/run it). */
function codeDisabled(ctx: ExecutionContext): boolean {
  // Fails closed: any value counts. Only "Enable code" removes the flag.
  return ctx.controls.has(CODE_DISABLED_KEY)
}

// Counter, Toggle and Value Delay's state. Compound keys (`nodeId:…`); node ids never contain ':',
// so keyToNodeId splits on it.
const nodeState = defineNodeState<unknown>({ label: 'code-state', keyToNodeId: (k) => k.split(':')[0] })

function getCached<T>(key: string, defaultValue: T): T {
  const val = nodeState.get(key)
  return val !== undefined ? (val as T) : defaultValue
}

function setCached(key: string, value: unknown): void {
  nodeState.set(key, value)
}

// ============================================================================
// Function Node (restricted JavaScript — not an airtight sandbox)
// ============================================================================

export const functionExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const code = (ctx.controls.get('code') as string) ?? ''
  const outputs = new Map<string, unknown>()

  if (codeDisabled(ctx)) {
    outputs.set('result', null)
    outputs.set('error', CODE_DISABLED_MESSAGE)
    return outputs
  }

  if (!code.trim()) {
    outputs.set('result', null)
    outputs.set('error', null)
    return outputs
  }

  // Get all inputs as an object
  const inputs: Record<string, unknown> = {}
  ctx.inputs.forEach((value, key) => {
    inputs[key] = value
  })

  // Get all controls as an object
  const controls: Record<string, unknown> = {}
  ctx.controls.forEach((value, key) => {
    if (key !== 'code' && key !== CODE_DISABLED_KEY) {
      controls[key] = value
    }
  })

  return runFunction(ctx.nodeId, code, inputs, controls, ctx)
}

// ============================================================================
// Expression Node (Inline Math)
// ============================================================================

export const expressionExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const expression = (ctx.controls.get('expression') as string) ?? 'a + b'
  const outputs = new Map<string, unknown>()

  if (codeDisabled(ctx)) {
    outputs.set('result', 0)
    outputs.set('error', CODE_DISABLED_MESSAGE)
    return outputs
  }

  return runExpression(ctx.nodeId, expression, Object.fromEntries(ctx.inputs), ctx)
}

// ============================================================================
// Template Node (String Interpolation)
// ============================================================================

const TEMPLATE_PORTS = new Set(['a', 'b', 'c', 'd', 'time', 'frame'])

export const templateExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const template = (ctx.controls.get('template') as string) ?? ''
  const outputs = new Map<string, unknown>()

  if (!template) {
    outputs.set('output', '')
    return outputs
  }

  // Get all inputs
  const values: Record<string, unknown> = {}
  ctx.inputs.forEach((value, key) => {
    values[key] = value
  })

  // Also add time values
  values.time = ctx.totalTime.toFixed(2)
  values.frame = ctx.frameCount

  try {
    // Simple template replacement: {{key}} -> value
    const result = template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
      const value = values[key]
      // Disconnected a–d resolve to '' (as documented); unknown names stay literal so a
      // typo is visible.
      if (value === undefined || value === null) return TEMPLATE_PORTS.has(key) ? '' : match
      // Integers print as-is ({{frame}} was "123.00"); fractions keep 2 decimals.
      if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2)
      if (typeof value === 'object') {
        try {
          return JSON.stringify(value) ?? String(value)
        } catch {
          return String(value)
        }
      }
      return String(value)
    })
    outputs.set('output', result)
  } catch (error) {
    outputs.set('output', template)
  }

  return outputs
}

// ============================================================================
// Counter Node
// ============================================================================

/** A trigger input that takes several wires arrives as a list: it fires when any of them does. */
const anyFired = (v: unknown): boolean => (Array.isArray(v) ? v.some((x) => !!x) : !!v)

export const counterExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const increment = anyFired(ctx.inputs.get('increment'))
  const decrement = anyFired(ctx.inputs.get('decrement'))
  const reset = anyFired(ctx.inputs.get('reset'))
  const setRaw = ctx.inputs.get('set')

  const a = (ctx.controls.get('min') as number) ?? 0
  const b = (ctx.controls.get('max') as number) ?? 100
  // Normalise bad controls: inverted bounds, NaN, and a NaN step (which poisoned the count).
  const min = Number.isFinite(Math.min(a, b)) ? Math.min(a, b) : 0
  const max = Number.isFinite(Math.max(a, b)) ? Math.max(a, b) : 100
  // A wired Step overrides the control (1.4): adding a changing value each trigger is Max's accum.
  // (Read by hand rather than ctx.num: callers may pass a bare context.)
  const stepIn = ctx.inputs.get('step')
  const rawStep =
    typeof stepIn === 'number' ? stepIn
      : typeof stepIn === 'string' ? parseFloat(stepIn)
        : ((ctx.controls.get('step') as number) ?? 1)
  const step = Number.isFinite(rawStep) ? rawStep : 1
  const wrap = (ctx.controls.get('wrap') as boolean) ?? false

  const outputs = new Map<string, unknown>()
  // Past either end: wrap to the other, or stop there. Either end, since a wired Step can be negative.
  const bound = (c: number) => (c > max ? (wrap ? min : max) : c < min ? (wrap ? max : min) : c)

  // Get current count
  let count = getCached<number>(`${ctx.nodeId}:count`, min)
  const lastIncrement = getCached<boolean>(`${ctx.nodeId}:lastInc`, false)
  const lastDecrement = getCached<boolean>(`${ctx.nodeId}:lastDec`, false)
  const lastReset = getCached<boolean>(`${ctx.nodeId}:lastReset`, false)
  const lastSet = getCached<unknown>(`${ctx.nodeId}:lastSet`, undefined)

  // Handle reset (edge trigger)
  if (reset && !lastReset) {
    count = min
  }

  // Handle set value — when the Set input CHANGES (not every frame). A continuously-wired
  // Set (e.g. a Constant) used to pin the count, making increment/decrement dead.
  const setNum = typeof setRaw === 'number' ? setRaw : typeof setRaw === 'string' ? parseFloat(setRaw) : NaN
  if (setRaw !== undefined && setRaw !== lastSet && Number.isFinite(setNum)) {
    count = Math.min(max, Math.max(min, setNum))
  }
  setCached(`${ctx.nodeId}:lastSet`, setRaw)

  // Handle increment (edge trigger)
  if (increment && !lastIncrement) {
    count = bound(count + step)
  }

  // Handle decrement (edge trigger)
  if (decrement && !lastDecrement) {
    count = bound(count - step)
  }

  // Store state
  setCached(`${ctx.nodeId}:count`, count)
  setCached(`${ctx.nodeId}:lastInc`, increment)
  setCached(`${ctx.nodeId}:lastDec`, decrement)
  setCached(`${ctx.nodeId}:lastReset`, reset)

  outputs.set('count', count)
  outputs.set('normalized', max > min ? (count - min) / (max - min) : 0)
  outputs.set('atMin', count <= min)
  outputs.set('atMax', count >= max)

  return outputs
}

// ============================================================================
// Toggle Node
// ============================================================================

export const toggleExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const trigger = ctx.inputs.get('trigger') as boolean | undefined
  const set = ctx.inputs.get('set') as boolean | undefined
  const reset = ctx.inputs.get('reset') as boolean | undefined
  const initialValue = (ctx.controls.get('initial') as boolean) ?? false

  const outputs = new Map<string, unknown>()

  // Get current state
  let state = getCached<boolean>(`${ctx.nodeId}:state`, initialValue)
  const lastTrigger = getCached<boolean>(`${ctx.nodeId}:lastTrigger`, false)
  const lastSet = getCached<boolean>(`${ctx.nodeId}:lastSet`, false)
  const lastReset = getCached<boolean>(`${ctx.nodeId}:lastReset`, false)

  // Handle toggle (edge trigger)
  if (trigger && !lastTrigger) {
    state = !state
  }

  // Handle set (edge trigger)
  if (set && !lastSet) {
    state = true
  }

  // Handle reset (edge trigger)
  if (reset && !lastReset) {
    state = false
  }

  // Store state
  setCached(`${ctx.nodeId}:state`, state)
  setCached(`${ctx.nodeId}:lastTrigger`, !!trigger)
  setCached(`${ctx.nodeId}:lastSet`, !!set)
  setCached(`${ctx.nodeId}:lastReset`, !!reset)

  outputs.set('value', state)
  outputs.set('inverted', !state)
  outputs.set('number', state ? 1 : 0)

  return outputs
}

// ============================================================================
// Delay Node (for values, not audio)
// ============================================================================

const MAX_DELAY_FRAMES = 3600

export const valueDelayExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = ctx.inputs.get('input')
  // Integer frames, clamped: NaN/negative/fractional values misbehaved and a huge value grew
  // the buffer without bound.
  const rawFrames = (ctx.controls.get('frames') as number) ?? 1
  const frames = Number.isFinite(rawFrames) ? Math.max(0, Math.min(MAX_DELAY_FRAMES, Math.floor(rawFrames))) : 1

  const outputs = new Map<string, unknown>()

  // Get buffer
  const buffer = getCached<unknown[]>(`${ctx.nodeId}:buffer`, [])

  // Add current input to buffer
  buffer.push(input)

  // Limit buffer size
  while (buffer.length > frames + 1) {
    buffer.shift()
  }

  // Output the value from `frames` frames ago. While the line is still filling there IS no
  // such value yet: emit nothing (the old code emitted the LIVE input, so an early trigger
  // passed through undelayed and then fired a second time `frames` later).
  const delayedValue = buffer.length > frames ? buffer[0] : undefined

  setCached(`${ctx.nodeId}:buffer`, buffer)

  outputs.set('output', delayedValue)

  return outputs
}


// `counter` (+ function/expression/toggle/value-delay) is co-located at
// registry/code/<id>/node.ts and imports its executor from this module; there is no
// `codeExecutors` map to register. `counter` is served by THIS module's counterExecutor
// (rich count/normalized/atMin/atMax outputs) — the utility.ts rival was deleted.
