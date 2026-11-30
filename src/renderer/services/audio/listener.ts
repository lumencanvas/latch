/**
 * Where the listener stands for 3D-panned sound (node parity plan, 3.1). The audio context has a
 * single listener, so it comes from one place: a 3D Camera with "Audio listener" on. By default
 * it sits at the origin facing −Z, which matches a camera at rest.
 */
import * as Tone from 'tone'

type Vec = [number, number, number]

function set(param: { value: number } | undefined, v: number): void {
  if (param && Number.isFinite(v) && param.value !== v) param.value = v
}

/** Put the listener at `position`, looking at `target`, with +Y up. */
export function setListenerPose(position: Vec, target: Vec): void {
  const l = Tone.getListener() as unknown as Record<string, { value: number } | undefined>
  let [fx, fy, fz] = [target[0] - position[0], target[1] - position[1], target[2] - position[2]]
  const len = Math.hypot(fx, fy, fz) || 1
  fx /= len
  fy /= len
  fz /= len
  set(l.positionX, position[0])
  set(l.positionY, position[1])
  set(l.positionZ, position[2])
  set(l.forwardX, fx)
  set(l.forwardY, fy)
  set(l.forwardZ, fz)
  set(l.upX, 0)
  set(l.upY, 1)
  set(l.upZ, 0)
}
