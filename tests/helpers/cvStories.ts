/**
 * The OpenCV nodes' shared stories (their `node.vectors.ts`): what `runCvNode` does around an op,
 * through the OpenCV service (tests/helpers/fakeCv.ts). The load, then a frame sent when due and
 * served until its answer lands; the interval as given (a string, 0, 1, 3) and the frame count
 * jumping; no source and one that isn't a picture; sources small, large (past 1280, scaled) and
 * resized; Stop and Play with an answer on its way; a load that fails. `controls` are the node's
 * own, a set per frame of the first story, cycled.
 */
import type { Step } from './vectorScenarios'

const cam = { $texture: 'cam' }

export function cvStories(controls: Array<Record<string, unknown>>): Step[][] {
  const c = (i: number) => controls[i % controls.length]
  const main: Step[] = [{ inputs: { source: cam }, controls: c(0), net: [{ texture: ['cam', 64, 48] }] }]
  for (let i = 1; i < Math.max(8, controls.length * 2 + 2); i++) main.push({ inputs: { source: cam }, controls: c(i >> 1) })
  return [
    main,
    // Interval and frame count: as given, a string, 0, 1, 3; the count jumping on and back.
    [
      { inputs: { source: cam }, controls: { ...c(0), interval: 1 }, net: [{ texture: ['cam', 33, 17] }] },
      { inputs: { source: cam }, controls: { ...c(0), interval: 1 } },
      { inputs: { source: cam }, controls: { ...c(0), interval: 1 } },
      { inputs: { source: cam }, controls: { ...c(0), interval: 1 } },
      { inputs: { source: cam }, controls: { ...c(0), interval: 3 } },
      { inputs: { source: cam }, controls: { ...c(0), interval: 3 } },
      { inputs: { source: cam }, controls: { ...c(0), interval: 3 } },
      { inputs: { source: cam }, controls: { ...c(0), interval: '2' } },
      { inputs: { source: cam }, controls: { ...c(0), interval: 0 }, frame: 40 },
      { inputs: { source: cam }, controls: { ...c(0), interval: 0 }, frame: 41 },
      { inputs: { source: cam }, controls: c(0), frame: 10 },
      { inputs: { source: cam }, controls: c(0), frame: 60 },
    ],
    // No source while it loads, then none, a number, a picture; one past 1280 a side (scaled to
    // fit), a tall one, a single pixel, back.
    [
      { inputs: {}, controls: c(0) },
      { inputs: {}, controls: c(0) },
      { inputs: { source: 3 }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0), net: [{ texture: ['cam', 2000, 100] }] },
      { inputs: { source: cam }, controls: c(0) },
      { inputs: { source: 0 }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0), net: [{ texture: ['cam', 30, 1500] }] },
      { inputs: { source: cam }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0), net: [{ texture: ['cam', 1, 1] }] },
      { inputs: { source: cam }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0), net: [{ texture: ['cam', 20, 12] }] },
      { inputs: { source: 'x' }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0) },
    ],
    // Stop and Play while an answer is on its way, and again once it landed.
    [
      { inputs: { source: cam }, controls: c(0), net: [{ texture: ['cam', 24, 16] }] },
      { inputs: { source: cam }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0), stop: true },
      { inputs: { source: cam }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0) },
      { inputs: { source: cam }, controls: c(0), stop: true },
      { inputs: { source: cam }, controls: c(0) },
    ],
    // opencv.js fails to load: the node says so, from then on.
    [
      { inputs: { source: cam }, controls: c(0), net: [{ texture: ['cam', 16, 16] }, { cvLoadFail: 'importScripts failed' }] },
      { inputs: { source: cam }, controls: c(0) },
      { inputs: {}, controls: c(0) },
    ],
  ]
}
