/**
 * Tone's nodes and the browser's own, together. Tone's context wraps a native one
 * (standardized-audio-context), and a node made on the native one (a worklet of bellows', an
 * analyser) isn't one of Tone's: these find the native side and join the two.
 */
import * as Tone from 'tone'

/** Recover the native BaseAudioContext that Tone's standardized-audio-context wraps. */
export function nativeContextOf(rawContext: unknown): AudioContext | null {
  if (rawContext instanceof BaseAudioContext) return rawContext as AudioContext
  const w = rawContext as { _nativeContext?: unknown; _nativeAudioContext?: unknown }
  const cand = w?._nativeContext ?? w?._nativeAudioContext
  return cand instanceof BaseAudioContext ? (cand as AudioContext) : null
}

/** The native node a sound goes into (`input`) or comes out of (`output`), behind a Tone node or a wrapped one. */
export function nativeNodeOf(node: unknown, side: 'input' | 'output' = 'input'): AudioNode | null {
  let at = node as { _nativeAudioNode?: unknown; input?: unknown; output?: unknown } | null | undefined
  // A Tone effect's input is a Tone.Gain, whose own is the wrapped node (or, some of Tone's, the native one).
  for (let depth = 0; at && depth < 8; depth++) {
    if (at instanceof AudioNode) return at
    if (at._nativeAudioNode instanceof AudioNode) return at._nativeAudioNode
    at = at[side] as typeof at
  }
  return null
}

/** `from` into `to`, either of them Tone's or native: through Tone, or on their native nodes where Tone won't. */
export function connectAudio(from: unknown, to: unknown, output = 0, input = 0): void {
  try {
    Tone.connect(from as AudioNode, to as AudioNode, output, input)
  } catch {
    const f = nativeNodeOf(from, 'output')
    const t = nativeNodeOf(to)
    if (!f || !t) throw new Error('bellows: could not bridge audio between LATCH and the kernel')
    f.connect(t, output, input)
  }
}

/** `from` out of `to`, as `connectAudio` joined them. Throws when they weren't. */
export function disconnectAudio(from: unknown, to: unknown): void {
  try {
    Tone.disconnect(from as AudioNode, to as AudioNode)
  } catch (e) {
    const f = nativeNodeOf(from, 'output')
    const t = nativeNodeOf(to)
    if (!f || !t) throw e
    f.disconnect(t)
  }
}
