/**
 * Loading LATCH's own AudioWorklet modules (pcm capture, looper, tap, audio code), each from a
 * blob URL. Not through Tone's `addAudioWorkletModule`: Tone keeps ONE module promise per context
 * and ignores every later URL, so only the first of our worklets would ever register (the rest
 * then fail with NotSupportedError). Loaded once per audio context and processor name.
 */
import type * as Tone from 'tone'

const loaded = new WeakMap<object, Map<string, Promise<void>>>()

/**
 * Something that plays audio, a Tone node or a native one: what may be wired into a worklet.
 * Anything else on an audio input is nothing (Tone.disconnect walks a non-node's `.output` for
 * ever, so a number or string left on the input hung the tab when it changed, or on Stop).
 */
export function isAudioSource(v: unknown): v is Tone.ToneAudioNode {
  return typeof v === 'object' && v !== null && typeof (v as { connect?: unknown }).connect === 'function'
}

export function loadWorkletModule(ctx: Tone.BaseContext, name: string, source: string): Promise<void> {
  const raw = ctx.rawContext as unknown as { audioWorklet?: { addModule(url: string): Promise<void> } }
  if (!raw.audioWorklet) return Promise.reject(new Error('AudioWorklet is not available here'))
  let byName = loaded.get(raw)
  if (!byName) loaded.set(raw, (byName = new Map()))
  const existing = byName.get(name)
  if (existing) return existing
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  const p = raw.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
  byName.set(name, p)
  p.catch(() => byName!.delete(name)) // let a later call try again
  return p
}
