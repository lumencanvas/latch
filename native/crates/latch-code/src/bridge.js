// How values cross into and out of a QuickJS runtime of this crate (the code nodes' and the data
// formats'), as the vector recorder writes them (tests/helpers/vectorRecorder.ts encodeValue).
// Evaluated first in every runtime; its value is what js.rs calls. It also gives the runtime a
// silent `console`: node code and the libraries may log, and nothing reads it here.
(function () {
  'use strict'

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
  // The code nodes' `inputs` and `controls`, filled by assignment as `forEach` fills them.
  const assign = (pairs) => {
    const o = {}
    for (const [k, v] of pairs) o[k] = v
    return o
  }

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

  return { opaque, fromEntries, assign, kind, entries, bytes, f32s, byteList }
})()
