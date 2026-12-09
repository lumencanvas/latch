/**
 * Code Node Executors
 *
 * These executors handle code execution and expressions:
 * - Function node (restricted JavaScript — see SANDBOX_PREAMBLE)
 * - Expression node (inline math)
 * - Template node (string interpolation)
 *
 * NOTE: user code runs IN-PROCESS (it must operate on live textures/audio, so a
 * Worker isn't viable). SANDBOX_PREAMBLE shadows the dangerous host globals as
 * defense-in-depth — it is NOT an airtight sandbox (the Function-constructor
 * escape remains). The real boundary for UNTRUSTED flows is the import
 * trust-prompt: `flowsStore.importFlowsWithTrustPrompt` (file import) asks the
 * user before any file carrying Function/Expression code is opened, and by default
 * stamps those nodes `_codeDisabled` (services/security/flowTrust.ts) — the guard
 * below then refuses to compile or run them. Do not advertise this as "sandboxed".
 */

import type { ExecutionContext, NodeExecutorFn } from '../ExecutionEngine'
import { defineNodeState } from '../nodeState'
import { CODE_DISABLED_KEY } from '@/services/security/flowTrust'

/** Shown on a code node imported from an untrusted file with its code disabled. */
export const CODE_DISABLED_MESSAGE =
  'Code disabled: this node came from an imported file. Review the code, then enable it (or edit it) to run.'

/** True when the node was imported with its code disabled (never compile/run it). */
function codeDisabled(ctx: ExecutionContext): boolean {
  // Fails closed: any value counts. Only "Enable code" removes the flag.
  return ctx.controls.has(CODE_DISABLED_KEY)
}

// Cache for compiled functions and state. Both use compound keys (`nodeId:fn`,
// `nodeId:state:…`); node ids never contain ':', so keyToNodeId splits on it so
// the auto-registered gc keeps entries for live nodes. defineNodeState wires the
// gc/dispose path into the engine's generic lifecycle loop.
const codeKeyToNodeId = (k: string) => k.split(':')[0]
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
const compiledFunctions = defineNodeState<Function>({ label: 'code-fn', keyToNodeId: codeKeyToNodeId })
const nodeState = defineNodeState<unknown>({ label: 'code-state', keyToNodeId: codeKeyToNodeId })

/**
 * Prepended to user code: shadows host globals so casual/accidental access to the
 * network, storage, DOM and Electron bridge fails. Defense-in-depth only.
 */
const SANDBOX_PREAMBLE =
  'const window=undefined,self=undefined,globalThis=undefined,document=undefined,' +
  'fetch=undefined,XMLHttpRequest=undefined,WebSocket=undefined,EventSource=undefined,' +
  'localStorage=undefined,sessionStorage=undefined,indexedDB=undefined,caches=undefined,' +
  'navigator=undefined,location=undefined,history=undefined,parent=undefined,top=undefined,' +
  'opener=undefined,frames=undefined,electronAPI=undefined,importScripts=undefined,' +
  'Worker=undefined,SharedWorker=undefined,require=undefined,process=undefined,' +
  'module=undefined,exports=undefined,global=undefined;'

/**
 * Helper to get cached value
 */
function getCached<T>(key: string, defaultValue: T): T {
  const val = nodeState.get(key)
  return val !== undefined ? (val as T) : defaultValue
}

/**
 * Helper to set cached value
 */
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

  // Create execution context for the function
  const execContext = {
    inputs,
    controls,
    time: ctx.totalTime,
    deltaTime: ctx.deltaTime,
    frame: ctx.frameCount,
    // State management
    getState: (key: string, defaultValue: unknown = null) =>
      getCached(`${ctx.nodeId}:state:${key}`, defaultValue),
    setState: (key: string, value: unknown) =>
      setCached(`${ctx.nodeId}:state:${key}`, value),
    // Math helpers
    Math,
    // Utility functions
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    clamp: (v: number, min: number, max: number) => Math.min(max, Math.max(min, v)),
    map: (v: number, inMin: number, inMax: number, outMin: number, outMax: number) => {
      const t = (v - inMin) / (inMax - inMin)
      return outMin + t * (outMax - outMin)
    },
  }

  try {
    // Check if we need to recompile
    const cacheKey = `${ctx.nodeId}:fn`
    const codeHash = `${ctx.nodeId}:${code}`
    let fn = compiledFunctions.get(cacheKey)
    const lastHash = getCached<string>(`${ctx.nodeId}:hash`, '')

    if (!fn || lastHash !== codeHash) {
      // Compile the function
      // The function receives the context and should return an object with outputs
      fn = new Function('ctx', `${SANDBOX_PREAMBLE}
        with (ctx) {
          ${code}
        }
      `)
      compiledFunctions.set(cacheKey, fn)
      setCached(`${ctx.nodeId}:hash`, codeHash)
    }

    // Execute
    const result = fn(execContext)

    // Handle return value
    if (result !== undefined) {
      if (typeof result === 'object' && result !== null && !Array.isArray(result)) {
        // If result is an object, spread it to outputs
        Object.entries(result).forEach(([key, value]) => {
          outputs.set(key, value)
        })
      } else {
        outputs.set('result', result)
      }
    }
    outputs.set('error', null)
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error)
    outputs.set('result', null)
    outputs.set('error', errorMsg)
    console.error(`[Function Node ${ctx.nodeId}] Error:`, errorMsg)
  }

  return outputs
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

  // Get inputs
  const a = (ctx.inputs.get('a') as number) ?? 0
  const b = (ctx.inputs.get('b') as number) ?? 0
  const c = (ctx.inputs.get('c') as number) ?? 0
  const d = (ctx.inputs.get('d') as number) ?? 0

  try {
    // Create safe evaluation context
    const evalContext = {
      a, b, c, d,
      t: ctx.totalTime,
      dt: ctx.deltaTime,
      frame: ctx.frameCount,
      // Math functions
      sin: Math.sin,
      cos: Math.cos,
      tan: Math.tan,
      abs: Math.abs,
      floor: Math.floor,
      ceil: Math.ceil,
      round: Math.round,
      sqrt: Math.sqrt,
      pow: Math.pow,
      min: Math.min,
      max: Math.max,
      log: Math.log,
      exp: Math.exp,
      PI: Math.PI,
      E: Math.E,
      // Utility
      lerp: (x: number, y: number, amt: number) => x + (y - x) * amt,
      clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)),
      fract: (v: number) => v - Math.floor(v),
      mod: (a: number, b: number) => ((a % b) + b) % b,
      step: (edge: number, x: number) => x < edge ? 0 : 1,
      smoothstep: (e0: number, e1: number, x: number) => {
        const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
        return t * t * (3 - 2 * t)
      },
    }

    // Check cache
    const cacheKey = `${ctx.nodeId}:expr`
    const exprHash = `${ctx.nodeId}:${expression}`
    let fn = compiledFunctions.get(cacheKey)
    const lastHash = getCached<string>(`${ctx.nodeId}:exprHash`, '')

    if (!fn || lastHash !== exprHash) {
      fn = new Function('ctx', `${SANDBOX_PREAMBLE} with (ctx) { return (${expression}); }`)
      compiledFunctions.set(cacheKey, fn)
      setCached(`${ctx.nodeId}:exprHash`, exprHash)
    }

    const result = fn(evalContext)
    outputs.set('result', typeof result === 'number' ? result : 0)
    outputs.set('error', null)
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error)
    outputs.set('result', 0)
    outputs.set('error', errorMsg)
  }

  return outputs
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
