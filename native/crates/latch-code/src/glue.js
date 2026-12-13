/* eslint-disable @typescript-eslint/no-unused-expressions -- QuickJS evaluates this file for its value */
// The code nodes' executors as they are in src/renderer/engine/executors/code.ts, run inside the
// node's own QuickJS runtime. Evaluated once per runtime; `host` is the frame's clock and random
// source (Rust), `math` the shared libm functions. Returns what the Rust side calls.
(function (host, math, PREAMBLE) {
  'use strict'

  // The browser's globals the node code can reach, on the frame's clock and random source.
  // Rust's functions take numbers; ToNumber first, as Math's own do.
  const binary = new Set(['atan2', 'pow'])
  for (const k of Object.keys(math)) {
    const f = math[k]
    Math[k] = binary.has(k) ? (y, x) => f(+y, +x) : (x) => f(+x)
  }
  Math.random = () => host.random()
  Date.now = () => host.dateNow()
  globalThis.performance = { now: () => host.performanceNow() }
  // Node code may log; nothing reads it here.
  const quiet = () => undefined
  globalThis.console = { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet, trace: quiet }

  // A host value that isn't data (a texture, a Map, …), as a JavaScript object of its class.
  const classes = new Map()
  const opaque = (name) => {
    let proto = classes.get(name)
    if (!proto) {
      proto = ({ [name]: function () {} })[name].prototype
      classes.set(name, proto)
    }
    return Object.create(proto)
  }
  // A value's object (own properties, `__proto__` too, as JSON.parse makes them).
  const fromEntries = (pairs) => Object.fromEntries(pairs)
  // The executor's `inputs` and `controls`, filled by assignment as `forEach` fills them.
  const assign = (pairs) => {
    const o = {}
    for (const [k, v] of pairs) o[k] = v
    return o
  }

  // How the recorder writes a value (tests/helpers/vectorRecorder.ts encodeValue).
  const kind = (v) => {
    if (Array.isArray(v)) {
      if (Object.getPrototypeOf(v) !== Array.prototype) return 'array subclass'
      const keys = Object.keys(v)
      if (keys.length !== v.length || keys.some((k, i) => k !== String(i))) return 'array with holes or properties'
      return 'array'
    }
    const proto = Object.getPrototypeOf(v)
    if (proto === Uint8Array.prototype) return 'bytes'
    if (proto === Float32Array.prototype) return 'f32'
    if (proto !== Object.prototype && proto !== null) return v.constructor?.name ?? 'object'
    return 'plain'
  }
  const entries = (v) => Object.keys(v).map((k) => [k, v[k]])
  // A Uint8Array (and a Float32Array) both ways.
  const bytes = (list) => Uint8Array.from(list)
  const f32s = (list) => Float32Array.from(list)
  const byteList = (v) => Array.from(v)

  // ── Function ──────────────────────────────────────────────────────────────────────────────
  const functionNode = () => {
    const state = new Map()
    const getCached = (key, defaultValue) => {
      const val = state.get(key)
      return val !== undefined ? val : defaultValue
    }
    let fn
    let lastHash = ''
    return (code, inputs, controls, totalTime, deltaTime, frameCount) => {
      const outputs = new Map()
      const execContext = {
        inputs,
        controls,
        time: totalTime,
        deltaTime: deltaTime,
        frame: frameCount,
        getState: (key, defaultValue = null) => getCached(`state:${key}`, defaultValue),
        setState: (key, value) => state.set(`state:${key}`, value),
        Math,
        lerp: (a, b, t) => a + (b - a) * t,
        clamp: (v, min, max) => Math.min(max, Math.max(min, v)),
        map: (v, inMin, inMax, outMin, outMax) => {
          const t = (v - inMin) / (inMax - inMin)
          return outMin + t * (outMax - outMin)
        },
      }
      try {
        if (!fn || lastHash !== code) {
          fn = new Function('ctx', `${PREAMBLE}
        with (ctx) {
          ${code}
        }
      `)
          lastHash = code
        }
        const result = fn(execContext)
        if (result !== undefined) {
          if (typeof result === 'object' && result !== null && !Array.isArray(result)) {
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
      }
      return [...outputs]
    }
  }

  // ── Expression ────────────────────────────────────────────────────────────────────────────
  const expressionNode = () => {
    let fn
    let lastHash = ''
    return (raw, [a, b, c, d], totalTime, deltaTime, frameCount) => {
      const expression = raw ?? 'a + b'
      const outputs = new Map()
      a = a ?? 0
      b = b ?? 0
      c = c ?? 0
      d = d ?? 0
      try {
        const evalContext = {
          a, b, c, d,
          t: totalTime,
          dt: deltaTime,
          frame: frameCount,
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
          lerp: (x, y, amt) => x + (y - x) * amt,
          clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
          fract: (v) => v - Math.floor(v),
          mod: (a, b) => ((a % b) + b) % b,
          step: (edge, x) => x < edge ? 0 : 1,
          smoothstep: (e0, e1, x) => {
            const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
            return t * t * (3 - 2 * t)
          },
        }
        const exprHash = `${expression}`
        if (!fn || lastHash !== exprHash) {
          fn = new Function('ctx', `${PREAMBLE} with (ctx) { return (${expression}); }`)
          lastHash = exprHash
        }
        const result = fn(evalContext)
        outputs.set('result', typeof result === 'number' ? result : 0)
        outputs.set('error', null)
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error)
        outputs.set('result', 0)
        outputs.set('error', errorMsg)
      }
      return [...outputs]
    }
  }

  return { opaque, fromEntries, assign, kind, entries, bytes, f32s, byteList, functionNode, expressionNode }
})
