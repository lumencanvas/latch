/**
 * Loading LATCH's own AudioWorklet modules (pcm capture, looper, tap, audio code), each from a
 * blob URL. Not through Tone's `addAudioWorkletModule`: Tone keeps ONE module promise per context
 * and ignores every later URL, so only the first of our worklets would ever register (the rest
 * then fail with NotSupportedError). Loaded once per audio context and processor name.
 */
import type * as Tone from 'tone'

const loaded = new WeakMap<object, Map<string, Promise<void>>>()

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
