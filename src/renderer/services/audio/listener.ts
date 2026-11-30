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

/**
 * Put the listener at `position`, looking at `target`. Up is +Y made square to the view; looking
 * straight up or down (where +Y is the view itself), up is the world's −Z or +Z instead, as a
 * camera tilted that far would see it.
 */
export function setListenerPose(position: Vec, target: Vec): void {
  const l = Tone.getListener() as unknown as Record<string, { value: number } | undefined>
  let [fx, fy, fz] = [target[0] - position[0], target[1] - position[1], target[2] - position[2]]
  const len = Math.hypot(fx, fy, fz)
  if (!(len > 1e-9)) [fx, fy, fz] = [0, 0, -1] // target on the camera: keep the resting direction
  else [fx, fy, fz] = [fx / len, fy / len, fz / len]
  let up: Vec = Math.abs(fy) > 0.999 ? [0, 0, fy > 0 ? 1 : -1] : [0, 1, 0]
  const d = up[0] * fx + up[1] * fy + up[2] * fz
  up = [up[0] - d * fx, up[1] - d * fy, up[2] - d * fz]
  const ul = Math.hypot(...up) || 1
  set(l.positionX, position[0])
  set(l.positionY, position[1])
  set(l.positionZ, position[2])
  set(l.forwardX, fx)
  set(l.forwardY, fy)
  set(l.forwardZ, fz)
  set(l.upX, up[0] / ul)
  set(l.upY, up[1] / ul)
  set(l.upZ, up[2] / ul)
}

/** Back to rest: the origin, facing −Z, +Y up (when the camera that set it lets go). */
export function resetListener(): void {
  setListenerPose([0, 0, 0], [0, 0, -1])
}
