/** Animation clips between the core and three.js: a clip is made once each way. */
import * as THREE from 'three'

export interface PlainTrack {
  name: string
  type: string
  /** three's constant; null for a glTF's cubic spline, which three has none for. */
  interpolation: number | null
  times: Float32Array
  values: Float32Array | unknown[]
}
export interface PlainClip {
  name: string
  duration: number
  blendMode: number
  tracks: PlainTrack[]
}

const TRACKS: Record<string, new (name: string, times: Float32Array, values: never) => THREE.KeyframeTrack> = {
  number: THREE.NumberKeyframeTrack,
  vector: THREE.VectorKeyframeTrack,
  quaternion: THREE.QuaternionKeyframeTrack,
  color: THREE.ColorKeyframeTrack,
  bool: THREE.BooleanKeyframeTrack,
  string: THREE.StringKeyframeTrack,
}

type Sampled = THREE.KeyframeTrack & { createInterpolant: (result: Float32Array) => THREE.Interpolant }

function trackOf(t: PlainTrack): THREE.KeyframeTrack {
  const track = new TRACKS[t.type](t.name, t.times, t.values as never) as Sampled
  if (t.interpolation !== null) track.setInterpolation(t.interpolation as THREE.InterpolationModes)
  else {
    // A key is in-tangent, value, out-tangent. Played straight from value to value: the core's own
    // Clip Player follows the curve, and only a page node playing the core's model comes here.
    const size = t.values.length / t.times.length / 3
    const values = Float32Array.from({ length: t.times.length * size }, (_, i) => t.values[Math.floor(i / size) * size * 3 + size + (i % size)] as number)
    const Between = t.type === 'quaternion' ? THREE.QuaternionLinearInterpolant : THREE.LinearInterpolant
    track.createInterpolant = (result) => new Between(t.times, values, size, result)
  }
  return track
}

export const clipOf = (c: PlainClip): THREE.AnimationClip =>
  new THREE.AnimationClip(c.name, c.duration, c.tracks.map(trackOf), c.blendMode as THREE.AnimationBlendMode)

export const plainClip = (c: THREE.AnimationClip): PlainClip => ({
  name: c.name,
  duration: c.duration,
  blendMode: c.blendMode,
  tracks: c.tracks.map((t) => ({
    name: t.name,
    type: (t as unknown as { ValueTypeName: string }).ValueTypeName,
    interpolation: t.getInterpolation() ?? null,
    times: t.times,
    values: ArrayBuffer.isView(t.values) ? t.values : [...(t.values as ArrayLike<unknown> as unknown[])],
  })),
})
