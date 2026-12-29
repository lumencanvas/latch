/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a phone's
 * `deviceorientation` and `devicemotion` events on the window (tests/helpers/fakeNet.ts), heard
 * while a Phone Motion node holds the sensors, and the page's readings kept across Stop. Each
 * frame's `performance.now()` is scripted, for the 400 ms between shakes.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Net = NonNullable<Step['net']>
const tilt = (alpha: number | null, beta: number | null, gamma: number | null, compass?: number): Net[number] => ({
  deviceOrientation: { alpha, beta, gamma, ...(compass === undefined ? {} : { webkitCompassHeading: compass }) },
})
const xyz = (x: number | null, y: number | null, z: number | null) => ({ x, y, z })
const move = (
  acceleration: ReturnType<typeof xyz> | null,
  gravity: ReturnType<typeof xyz> | null = null,
  rate: [number | null, number | null, number | null] | null = [0, 0, 0],
): Net[number] => ({
  deviceMotion: {
    acceleration,
    accelerationIncludingGravity: gravity,
    rotationRate: rate && { alpha: rate[0], beta: rate[1], gamma: rate[2] },
  },
})

/** Frames 0.1 s apart from 1 s, `performance.now()` the frame's time unless the step says. */
function story(steps: Array<{ net?: Net; at?: number; threshold?: unknown; stop?: boolean }>): Step[] {
  return steps.map((s, f) => ({
    inputs: {},
    controls: s.threshold === undefined ? {} : { shakeThreshold: s.threshold },
    perfNow: s.at ?? (1 + f * 0.1) * 1000,
    ...(s.net ? { net: s.net } : {}),
    ...(s.stop ? { stop: true } : {}),
  }))
}

export default defineVectors({
  net: [
    // Events in the first frame land before the node listens; then tilts (alpha turned into a
    // heading, Safari's compass heading, an unknown alpha keeping the heading, past 360), motion
    // (gravity's when acceleration's x is unknown), shakes (one per 400 ms, only on a new
    // reading, the threshold moved), and Stop: what lands in its frame is missed, the readings
    // stay, and an old reading is no new shake.
    story([
      { net: [tilt(90, 10, -20), move(xyz(30, 0, 0))] },
      {},
      { net: [tilt(90, 10, -20)] },
      { net: [tilt(null, 45.5, 12.25, 271.5)] },
      { net: [tilt(null, null, null)] },
      { net: [tilt(400, -170, 89)] },
      { net: [move(xyz(1, 2, 2), xyz(9, 9, 9), [10, -20.5, null])] },
      { net: [move(xyz(null, 4, 4), xyz(3, 4, 12), null)] },
      { net: [move(null, xyz(12, 9, 0))], at: 1700 },
      { net: [move(xyz(20, 0, 0))], at: 1800 },
      { net: [move(xyz(20, 0, 0))], at: 2100 },
      { net: [move(xyz(20, 0, 0))], at: 2201 },
      { at: 2700 },
      { net: [move(xyz(0, 12, 9))], at: 2701, threshold: 14.5 },
      { net: [move(xyz(0, 12, 9))], at: 3200, threshold: 15 },
      { net: [move(xyz(0, 12, 9.01))], at: 3700 },
      { net: [move(xyz(16, 0, 0)), tilt(10, 20, 30)], at: 3800, stop: true },
      { at: 3801 },
      { net: [move(xyz(16, 0, 0))], at: 3802 },
      { net: [move(xyz(1, 1, 1)), move(xyz(16, 0, 0)), move(xyz(1, 1, 1))], at: 4300 },
      { net: [move(xyz(1, 1, 1)), move(xyz(16, 0, 0))], at: 4800, threshold: 'x' },
    ]),
  ],
})
