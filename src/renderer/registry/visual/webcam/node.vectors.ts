/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the shared
 * camera asked for, refused, held off, let go and asked for again, on the recorders' scripted
 * camera (tests/helpers/fakeCamera.ts). Each frame's texture is an upload of the camera's frame
 * (`gfxVideo`).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'

type F = Omit<Step, 'inputs' | 'controls'> & { controls?: Record<string, unknown> }
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = {}
  return list.map((f) => {
    controls = { ...controls, ...f.controls }
    return { ...f, inputs: {}, controls }
  })
}

export default defineVectors({
  net: [
    // No camera: refused, then held off for three seconds (no ask), asked again after; a camera
    // plugged in; frames uploaded; switched off (the camera let go) and on (a new stream, the same
    // texture); Stop (let go, the texture freed) and Play (a new stream and texture).
    story([
      { t: 1 },
      { t: 1.1 },
      { t: 3.9 },
      { t: 4.1 },
      { t: 5, net: [{ camera: [640, 480] }] },
      { t: 7.5 },
      { t: 7.6 },
      { t: 7.7, controls: { enabled: false } },
      { t: 7.8 },
      { t: 7.9, controls: { enabled: true } },
      { t: 8 },
      { t: 8.1, stop: true },
      { t: 8.2 },
    ]),
    // A refused permission for a chosen camera, then another one asked for at once (another
    // device isn't held off), the default (no device asked for), '' and null (both '' to the
    // back-off), Stop, granted; a device chosen while the camera runs isn't asked for.
    story([
      { t: 1, controls: { device: 'cam-1' }, net: [{ camera: [1280, 720] }, { cameraFail: ['NotAllowedError', 'Permission denied'] }] },
      { t: 1.1, controls: { device: 'cam-2' } },
      { t: 1.2, controls: { device: 'cam-2' } },
      { t: 1.3, controls: { device: 'default' } },
      { t: 1.4, controls: { device: '' } },
      { t: 1.5, controls: { device: null } },
      // Stop clears the back-off: Play asks again at once.
      { t: 1.6, controls: { device: null }, stop: true },
      { t: 4.6, controls: { device: 'cam-1' }, net: [{ cameraFail: null }] },
      { t: 4.7, controls: { device: 'cam-2' } },
      { t: 4.8, controls: { device: 7 } },
    ]),
    // What switches it off: false, 0, '' and NaN do; 'false', 1 and null don't. A camera of
    // another size after Stop.
    story([
      { controls: { enabled: 'false' }, net: [{ camera: [320, 240] }] },
      { controls: { enabled: 0 } },
      { controls: { enabled: 1 } },
      { controls: { enabled: '' } },
      { controls: { enabled: null } },
      { controls: { enabled: NaN } },
      { controls: { enabled: true }, net: [{ camera: [1920, 1080] }], stop: true },
      { controls: { enabled: true } },
    ]),
    // A phone turned on its side while it films: the size follows.
    story([
      { t: 1, net: [{ camera: [640, 480] }] },
      { t: 1.1 },
      { t: 1.2, net: [{ cameraTurned: [480, 640] }] },
      { t: 1.3 },
      { t: 1.4, controls: { enabled: false } },
      { t: 1.5, controls: { enabled: true } },
    ]),
  ],
})
