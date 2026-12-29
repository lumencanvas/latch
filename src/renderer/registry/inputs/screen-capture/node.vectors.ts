/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): screens
 * shared through the fake cameras' `getDisplayMedia` (tests/helpers/fakeCamera.ts), each a stream
 * whose `<video>` the node draws on its canvas every frame, with its sound as a node of the graph
 * when that's shared too.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

/** A frame `f` of a story: 0.05 s apart from 1 s. */
const at = (f: number, extra: Partial<Step> = {}): Step => ({ inputs: {}, controls: {}, dt: 0.05, t: 1 + f * 0.05, frame: f, ...extra })
const story = (frames: Array<Partial<Step>>): Step[] => frames.map((extra, f) => at(f, extra))
const display = (d: [number, number, string, boolean] | null): NetEvent => ({ display: d })

export default defineVectors({
  net: [
    // Nothing until a screen is picked; a picker cancelled; a window shared, then a screen with
    // its sound in its place; the share's own Stop sharing; Stop sharing (twice), and the
    // transport's Stop; then a picker that fails.
    story([
      {},
      { action: 'pick' },
      { action: 'pick', net: [display([1280, 720, 'window', false])] },
      {},
      { action: 'pick', net: [display([640, 480, 'monitor', true])] },
      {},
      { net: [{ displayEnded: true }] },
      {},
      { action: 'pick' },
      { action: 'stop' },
      { action: 'stop' },
      { action: 'pick' },
      { stop: true },
      { action: 'pick', net: [{ displayFail: ['NotReadableError', 'Could not start video source'] }] },
      {},
    ]),
    // A tab whose video has no picture yet (0 × 0), with its sound: shared, but no frame.
    story([
      { action: 'pick', net: [display([0, 0, 'browser', true])] },
      {},
      { action: 'pick', net: [display([320, 200, 'browser', false])] },
      {},
    ]),
  ],
})
