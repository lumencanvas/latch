/** Writing a Tone node's params from a node that runs every frame. */

// Last value written through setParam/setProp, keyed by the target object. Executors run every
// frame; assigning a Tone Param's `.value` is NOT free — the setter does cancelScheduledValues +
// setValueAtTime (timeline churn + an AudioParam automation event per frame, and it stomps any
// ramp in flight), and some plain setters (Distortion.distortion → rebuilds a 4096-pt WaveShaper
// curve) are expensive. Only write on an actual change. WeakMap: entries vanish with the Tone node,
// and a recreated node (after dispose / Stop→Play) is a new key, so its first write always lands.
const lastWritten = new WeakMap<object, Map<string, unknown>>()

/** Write `target[key] = value` only when it differs from what this helper last wrote. */
export function setProp<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): void {
  let m = lastWritten.get(target)
  if (!m) {
    m = new Map()
    lastWritten.set(target, m)
  }
  const k = key as string
  if (m.has(k) && Object.is(m.get(k), value)) return
  m.set(k, value)
  target[key] = value
}

/** Write a Tone Param/Signal's `.value` only when it changed (see `lastWritten`). */
export function setParam<P extends { value: unknown }>(param: P, value: P['value']): void {
  setProp(param, 'value', value)
}
