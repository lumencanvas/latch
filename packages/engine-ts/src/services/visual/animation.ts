/**
 * Animation clips of loaded models (parity plan 5.4): finding a model's clips and picking one, for
 * the Clip Player node. The model loaders keep a model's clips on its root (`object.animations`).
 */
import * as THREE from 'three'

/** Every clip in an object and the objects inside it, each once. */
export function clipsOf(root: THREE.Object3D): THREE.AnimationClip[] {
  const out: THREE.AnimationClip[] = []
  root.traverse((o) => {
    for (const c of o.animations ?? []) if (!out.includes(c)) out.push(c)
  })
  return out
}

/** A clip by its name (any case), or its number from 0; anything else (or nothing) is the first. */
export function pickClip(clips: readonly THREE.AnimationClip[], want: unknown): THREE.AnimationClip | undefined {
  if (!clips.length) return undefined
  if (typeof want === 'number' && Number.isFinite(want)) return clips[Math.max(0, Math.min(clips.length - 1, Math.floor(want)))]
  const name = typeof want === 'string' ? want.trim() : ''
  if (!name) return clips[0]
  if (/^\d+$/.test(name)) return pickClip(clips, Number(name))
  return clips.find((c) => c.name === name) ?? clips.find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? clips[0]
}
