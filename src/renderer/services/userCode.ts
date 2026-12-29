/**
 * The Function and Expression nodes' code, compiled and run: for their TypeScript executors
 * (code.ts), and for the Rust ones in the browser (hybrid/host/scripts.ts).
 *
 * NOTE: user code runs IN-PROCESS (it must operate on live textures/audio, so a
 * Worker isn't viable). SANDBOX_PREAMBLE shadows the dangerous host globals as
 * defense-in-depth — it is NOT an airtight sandbox (the Function-constructor
 * escape remains). The real boundary for UNTRUSTED flows is the import
 * trust-prompt: `flowsStore.importFlowsWithTrustPrompt` (file import) asks the
 * user before any file carrying Function/Expression code is opened, and by default
 * stamps those nodes `_codeDisabled` (services/security/flowTrust.ts) — the guard
 * in the executors then refuses to compile or run them. Do not advertise this as "sandboxed".
 */
import { defineNodeState } from '@/engine/nodeState'

/** When the code runs: an ExecutionContext's times. */
export interface FrameTime {
  totalTime: number
  deltaTime: number
  frameCount: number
}

/** What each node's code compiled to, and what it was compiled from. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
const compiled = defineNodeState<{ source: string; run: Function }>({ label: 'user-code' })
/** What each Function node's code keeps with setState. */
const states = defineNodeState<Map<string, unknown>>({ label: 'user-code-state' })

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

/** `node`'s code, compiled again only when it changes. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
function compile(node: string, source: string, body: string): Function {
  const last = compiled.get(node)
  if (last?.source === source) return last.run
  const run = new Function('ctx', `${SANDBOX_PREAMBLE}${body}`)
  compiled.set(node, { source, run })
  return run
}

/** A Function node's code run once: what it returned, as outputs. */
export function runFunction(
  nodeId: string,
  code: string,
  inputs: Record<string, unknown>,
  controls: Record<string, unknown>,
  at: FrameTime,
): Map<string, unknown> {
  const outputs = new Map<string, unknown>()

  // Create execution context for the function
  const execContext = {
    inputs,
    controls,
    time: at.totalTime,
    deltaTime: at.deltaTime,
    frame: at.frameCount,
    // State management
    getState: (key: string, defaultValue: unknown = null) => {
      const val = states.get(nodeId)?.get(key)
      return val !== undefined ? val : defaultValue
    },
    setState: (key: string, value: unknown) => {
      states.getOrCreate(nodeId, () => new Map()).set(key, value)
    },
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
    // It receives the context and should return an object with outputs.
    const run = compile(nodeId, code, `
        with (ctx) {
          ${code}
        }
      `)
    const result = run(execContext)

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
    console.error(`[Function Node ${nodeId}] Error:`, errorMsg)
  }

  return outputs
}

/** An Expression node's expression worked out once, on inputs `a` to `d`. */
export function runExpression(
  nodeId: string,
  expression: string,
  inputs: Record<string, unknown>,
  at: FrameTime,
): Map<string, unknown> {
  const outputs = new Map<string, unknown>()

  // Get inputs
  const a = (inputs.a as number) ?? 0
  const b = (inputs.b as number) ?? 0
  const c = (inputs.c as number) ?? 0
  const d = (inputs.d as number) ?? 0

  try {
    // Create safe evaluation context
    const evalContext = {
      a, b, c, d,
      t: at.totalTime,
      dt: at.deltaTime,
      frame: at.frameCount,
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

    const run = compile(nodeId, expression, ` with (ctx) { return (${expression}); }`)
    const result = run(evalContext)
    outputs.set('result', typeof result === 'number' ? result : 0)
    outputs.set('error', null)
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error)
    outputs.set('result', 0)
    outputs.set('error', errorMsg)
  }

  return outputs
}
