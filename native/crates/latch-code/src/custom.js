/* eslint-disable @typescript-eslint/no-unused-expressions -- QuickJS evaluates this file for its value */
// A custom node's executor (custom-nodes/<package>/executor.js, or executor.ts with its types
// stripped), compiled and called as src/renderer/services/customNodes/compiler.ts does it, inside
// the node's own QuickJS runtime. Evaluated once per runtime, after bridge.js and clock.js; `math`
// is the shared libm functions. Returns `customNode`, which custom.rs calls with the executor's
// code, its definition and the engine's readers; that gives the function run each frame.
(function (math) {
  'use strict'

  const binary = new Set(['atan2', 'pow'])
  for (const k of Object.keys(math)) {
    const f = math[k]
    Math[k] = k === 'hypot' ? (...xs) => f(...xs.map((x) => +x)) : binary.has(k) ? (y, x) => f(+y, +x) : (x) => f(+x)
  }

  // compileExecutor's rewrite: the `export default` that starts a line becomes an assignment,
  // returned once the rest has run, so helpers may come before or after it and the executor may
  // be async; code that is just a function or an arrow is returned as it is; anything else is
  // refused.
  const EXPORT = /^([ \t]*)export\s+default\s+/m
  const compile = (code, nodeId) => {
    const t = code.trim()
    let body
    if (EXPORT.test(t)) {
      body = `let __latchExecutor;\n${t.replace(EXPORT, '$1__latchExecutor = ')}\n;return __latchExecutor`
    } else if (/^(async\s+)?function\s*\w*\s*\(/.test(t) || /^(async\s+)?(\([^)]*\)|[a-zA-Z_$][a-zA-Z0-9_$]*)\s*=>/.test(t)) {
      body = 'return ' + t
    } else {
      throw new Error(
        `Invalid executor format for node "${nodeId}". Expected "export default function(ctx) { ... }" or "export default (ctx) => { ... }"`,
      )
    }
    const executor = new Function(body)()
    if (typeof executor !== 'function') throw new Error(`Executor for node "${nodeId}" must export a function`)
    return executor
  }

  // The wrapped executor's return: a Map as it is, a plain object's entries, anything else no
  // outputs.
  const toPairs = (result) => {
    if (result instanceof Map) return Array.from(result.entries())
    if (typeof result === 'object' && result !== null && !Array.isArray(result)) return Object.entries(result)
    return []
  }

  // ctx's readers (`num`, `bool`, `str`, `trig`, `level`) are the engine's own, on the frame's
  // context, so they read overrides and edges as every other node does.
  const customNode = (code, definition, host) => {
    const executor = compile(code, definition.id)
    return (nodeId, inputs, controls, overrides, wired, totalTime, deltaTime, frameCount) => {
      const ctx = {
        nodeId,
        inputs: new Map(inputs),
        controls: new Map(controls),
        definition,
        deltaTime,
        totalTime,
        frameCount,
        connectedOutputs: new Set(wired),
        overrides: overrides === null ? undefined : new Map(overrides),
        num: (id, fallback = 0) => host.num(String(id), +fallback),
        bool: (id, fallback = false) => host.bool(String(id), !!fallback),
        str: (id, fallback = '') => host.str(String(id), String(fallback)),
        trig: (id) => host.trig(String(id)),
        level: (id) => host.level(String(id)),
        // No connection handles in a native host yet.
        connection: () => null,
      }
      // compileExecutor's wrapper: an error, thrown or rejected, is no outputs.
      let result
      try {
        result = executor(ctx)
      } catch {
        return []
      }
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        return Promise.resolve(result).then(toPairs, () => [])
      }
      return toPairs(result)
    }
  }

  return { customNode }
})
