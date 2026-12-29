/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): its own
 * camera asked for, refused (and not asked again until the device or resolution changes), asked
 * again for another resolution, and stills taken on a trigger's rising edges, at most one per
 * 100 ms, held until the camera paints, mirrored or not, on the recorders' scripted camera
 * (tests/helpers/fakeCamera.ts). A still is the `<video>` drawn on the node's canvas
 * (`drawImage(video#n)`), read back and uploaded.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'

type F = Omit<Step, 'inputs' | 'controls'> & { controls?: Record<string, unknown>; trigger?: unknown }
/** Controls carry on from frame to frame; the trigger is each frame's own (none: undefined). */
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = {}
  return list.map(({ trigger, ...f }) => {
    controls = { ...controls, ...f.controls }
    return { ...f, inputs: trigger === undefined ? {} : { trigger }, controls }
  })
}

export default defineVectors({
  net: [
    // No camera: refused, and not asked again for the same request; another resolution asks
    // again. A camera plugged in and a device chosen: asked for exactly, the canvas at the
    // camera's size. Stills: a rising edge; another inside 100 ms held until the debounce passes
    // (the trigger held high meanwhile); a string trigger, mirrored. Another resolution: the
    // stream stopped and another asked for. Stop lets the camera go and frees the texture; Play
    // asks again.
    story([
      { t: 0.1, controls: { device: 'default', resolution: '720p', mirror: false } },
      { t: 0.2 },
      { t: 0.3, controls: { resolution: '480p' } },
      { t: 0.4, controls: { device: 'cam-1' }, net: [{ camera: [1280, 720] }] },
      { t: 0.5, trigger: 1 },
      { t: 0.55, trigger: 0 },
      { t: 0.56, trigger: true },
      { t: 0.6, trigger: true },
      { t: 0.7, trigger: true },
      { t: 0.75, trigger: 0 },
      { t: 0.8, trigger: 'go', controls: { mirror: true } },
      { t: 0.9, controls: { resolution: '1080p' } },
      { t: 1, trigger: 1 },
      { t: 1.1, stop: true },
      { t: 1.2, trigger: 1 },
    ]),
    // The default camera (no device asked for); a refused permission, not asked again until the
    // device changes; a device of null stays put; an absent one (undefined) asks anew every
    // frame, as `state.deviceId` (null) is never `undefined`. A resolution that names something
    // on Object's prototype asks for no size. A trigger edge while the camera is refused is held,
    // and the still taken once a camera opens.
    story([
      { t: 1, controls: { device: 'default' }, net: [{ camera: [640, 480] }] },
      { t: 1.1, trigger: 1 },
      { t: 1.2, controls: { device: 'cam-2' }, net: [{ cameraFail: ['NotAllowedError', 'Permission denied'] }] },
      { t: 1.3, trigger: 1 },
      { t: 1.4, controls: { device: 'cam-3' }, net: [{ cameraFail: null }] },
      { t: 1.5, controls: { device: null } },
      { t: 1.6 },
      { t: 1.7, controls: { device: undefined } },
      { t: 1.8, trigger: 1 },
      { t: 1.9, controls: { device: null, resolution: 'toString' } },
      { t: 2, controls: { resolution: 7 }, trigger: 2 },
      // A resolution of undefined or null is '720p': no new ask after '720p'.
      { t: 2.1, controls: { resolution: '720p' } },
      { t: 2.2, controls: { resolution: undefined } },
      { t: 2.3, controls: { resolution: null } },
      // A refusal latched for null holds for '' and undefined too (`deviceId ?? ''`).
      { t: 2.4, controls: { device: 'cam-9' }, net: [{ cameraFail: ['NotAllowedError', 'Permission denied'] }] },
      { t: 2.5, controls: { device: null } },
      { t: 2.6, controls: { device: '' } },
      { t: 2.7, controls: { device: undefined } },
    ]),
    // A phone turned on its side between two stills: the second is as the camera films now.
    story([
      { t: 1, controls: { device: 'default' }, net: [{ camera: [640, 480] }] },
      { t: 1.1, trigger: 1 },
      { t: 1.2, trigger: 0, net: [{ cameraTurned: [480, 640] }] },
      { t: 1.3, trigger: 1 },
    ]),
    // A camera too large to read back (past the 1 GiB read measured to work in Chrome; the bound
    // is ours): the capture throws Chrome's "Out of memory", which ends the story.
    story([
      { t: 1, controls: { device: 'default', resolution: '720p' }, net: [{ camera: [20000, 16000] }] },
      { t: 1.1, trigger: 1 },
    ]),
  ],
})
