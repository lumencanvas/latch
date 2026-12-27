import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'

export class CompilationError extends Error {
  constructor(
    message: string,
    public originalError?: Error
  ) {
    super(message)
    this.name = 'CompilationError'
  }
}

/** The code's own function, as it was written. */
type Written = (ctx: ExecutionContext) => unknown

/** Each node's own evaluation of its code, with the code it's of (a reloaded package has new code). */
const running = defineNodeState<{ load: () => Written; executor: Written }>({ label: 'customNode' })

/** What an executor returned, as outputs. */
function toOutputs(result: unknown): Map<string, unknown> {
  if (result instanceof Map) return result
  if (result === undefined || result === null) return new Map()
  if (typeof result === 'object' && !Array.isArray(result)) return new Map(Object.entries(result))
  throw new Error(`it returned ${Array.isArray(result) ? 'an array' : `a ${typeof result}`}: return an object of outputs, by port id`)
}

/**
 * Compiles custom node executor code into a NodeExecutorFn.
 *
 * The executor code should be in ES module format with a default export:
 * ```javascript
 * export default function(ctx) {
 *   const input = ctx.inputs.get('input1') ?? 0;
 *   return new Map([['output1', input * 2]]);
 * }
 * ```
 *
 * Or as an arrow function:
 * ```javascript
 * export default (ctx) => {
 *   return new Map([['result', ctx.controls.get('value')]]);
 * }
 * ```
 *
 * The context object provides:
 * - ctx.nodeId: string - Unique node instance ID
 * - ctx.inputs: Map<string, unknown> - Input values keyed by port ID
 * - ctx.controls: Map<string, unknown> - Control values keyed by control ID
 * - ctx.definition: NodeDefinition - The node's definition
 * - ctx.deltaTime: number - Seconds since last frame
 * - ctx.totalTime: number - Seconds since execution started
 * - ctx.frameCount: number - Current frame number
 *
 * It returns its outputs by port id, as a Map or a plain object; nothing is no outputs. What it
 * throws, or anything else it returns, is the node's error, shown on the node. Helpers may come
 * before or after the `export default`, and the executor may be async.
 *
 * The code is evaluated once for each node, so a variable outside the function is that node's own,
 * from Play until Stop.
 */
export function compileExecutor(code: string, nodeId: string): NodeExecutorFn {
  // ES module syntax for the Function constructor: the `export default` that starts a line becomes
  // an assignment, returned once the rest has run, so helpers may come before or after it and the
  // executor may be async. Code that is just a function or an arrow is returned as it is. The native
  // host (native/crates/latch-code/src/custom.js) compiles the same way.
  const EXPORT = /^([ \t]*)export\s+default\s+/m
  const trimmed = code.trim()
  let transformedCode: string
  if (EXPORT.test(trimmed)) {
    transformedCode = `let __latchExecutor;\n${trimmed.replace(EXPORT, '$1__latchExecutor = ')}\n;return __latchExecutor`
  } else if (
    /^(async\s+)?function\s*\w*\s*\(/.test(trimmed) ||
    /^(async\s+)?(\([^)]*\)|[a-zA-Z_$][a-zA-Z0-9_$]*)\s*=>/.test(trimmed)
  ) {
    transformedCode = 'return ' + trimmed
  } else {
    throw new CompilationError(
      `Invalid executor format for node "${nodeId}". Expected "export default function(ctx) { ... }" or "export default (ctx) => { ... }"`
    )
  }

  try {
    // Create a factory function that returns the executor.
    // NOTE: `new Function` is NOT a sandbox — the executor runs on the main thread with
    // full ambient authority (fetch, WebSocket, navigator, dynamic import). It only isolates
    // the LEXICAL scope, not capabilities. True confinement of community executors (a Worker
    // with a message-port-only surface) is the SECURITY_MODEL step-5 follow-on; the capability
    // gate protects broker CREDENTIALS, not arbitrary egress by community code.
    const factory = new Function(transformedCode)
    const load = (): Written => {
      const executor: unknown = factory()
      if (typeof executor === 'function') return executor as Written
      throw new CompilationError(`Executor for node "${nodeId}" must export a function`)
    }
    load() // now, to refuse what doesn't load

    // One that isn't async answers in the same frame, so it isn't made to wait.
    return (ctx) => {
      let own = running.get(ctx.nodeId)
      if (own?.load !== load) {
        own = { load, executor: load() }
        running.set(ctx.nodeId, own)
      }
      const result = own.executor(ctx)
      return result instanceof Promise ? result.then(toOutputs) : toOutputs(result)
    }
  } catch (error) {
    if (error instanceof CompilationError) {
      throw error
    }
    throw new CompilationError(
      error instanceof Error ? error.message : String(error),
      error instanceof Error ? error : undefined
    )
  }
}
