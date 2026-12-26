/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the
 * emulator its component would run stands in as tests/helpers/fakeEmulator.ts's, which a story
 * registers for the node and says when a game runs, what it draws on and whether it has sound.
 * Its canvas is copied into the node's 2D canvas and uploaded (tests/helpers/fakeCanvas.ts,
 * tests/helpers/fakeGfx.ts); its sound becomes a Gain (tests/helpers/fakeAudio.ts).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over, inputs as given. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, stop: f.stop, t, net: f.net }
  })
}

const pad = (buttons: Record<string, unknown>, axes: Record<string, unknown> = {}) => ({ connected: true, buttons, axes })

export default defineVectors({
  net: [
    // No emulator yet: nothing. A SNES one: Start, Reset and Stop on their rises (held, nothing
    // more); a game running: its canvas copied and uploaded, a new texture when its size changes;
    // pads on both seats, only changes injected (a stick as the d-pad, a button let go of as 0);
    // a third seat the core doesn't have, ignored; its sound once; Stop tears it down, keeping
    // what the pads last held; booted again.
    story({}, [
      {},
      { net: [{ emulator: 'snes' }] },
      { inputs: { start: true } },
      { inputs: { start: true }, net: [{ emuReady: true }] },
      { inputs: { start: false, reset: 1, controller0: pad({ a: 1, start: 0.4 }) }, net: [{ emuCanvas: [256, 224] }] },
      { inputs: { reset: 0, controller0: pad({ a: 1, start: 0.6 }, { lx: 0.8, ly: -0.7 }), controller1: pad({ b: 1, l1: '1' }) } },
      { inputs: { controller0: pad({ a: 0 }, { lx: -0.9, ly: 0.2 }), controller1: pad({ b: 1 }), controller2: pad({ a: 1 }) }, net: [{ emuAudio: true }] },
      { inputs: { controller0: pad({}, {}), controller1: { buttons: null } }, net: [{ emuCanvas: [512, 448] }] },
      { inputs: { controller0: pad({ x: 1, y: 1, r1: 1, l2: 1, r2: 1, select: 1, up: 1, right: 1 }) } },
      { inputs: { stop: 1 } },
      { inputs: { stop: 1 }, stop: true },
      { inputs: { start: true, controller0: pad({ x: 1 }) } },
      { inputs: { controller0: pad({ x: 1 }) }, net: [{ emuReady: true }] },
    ]),
    // An N64: both sticks (the right one as the C buttons, at full scale), Z, a fourth seat; a
    // PlayStation's right stick as a stick; then the system unknown (NES's mapping and label); a
    // pad with no axes (the executor throws reading them); the canvas gone while it runs.
    story({}, [
      { net: [{ emulator: 'n64' }, { emuReady: true }, { emuCanvas: [320, 240] }] },
      { inputs: { controller0: pad({ a: 1, l2: 1 }, { lx: 0.5, ly: -1, rx: -0.8, ry: 0.9 }), controller3: pad({ start: 1 }, { rx: 0.6 }) } },
      { inputs: { controller0: pad({}, { lx: '-0.25', ly: 0.3, rx: 0, ry: -0.6 }) } },
      { inputs: { controller1: pad({ b: 1 }) } },
      { inputs: { controller0: pad({ a: 1 }) }, net: [{ emuCanvas: null }] },
      { inputs: { controller0: { connected: true, buttons: { a: 1 } } } },
    ]),
    story({}, [
      { net: [{ emulator: 'psx' }, { emuReady: true }, { emuCanvas: [640, 480] }, { emuAudio: true }] },
      { inputs: { controller0: pad({ a: 1, b: 1, x: 1, y: 1 }, { lx: 0.2, ly: 0.9, rx: 1, ry: -1 }), controller1: pad({ r2: 1 }, { rx: -0.4 }) } },
      { inputs: { controller0: pad({}, { rx: 0.3 }) }, stop: true },
      { net: [{ emuReady: true }] },
    ]),
    story({}, [
      { net: [{ emulator: 'mystery' }, { emuReady: true }, { emuCanvas: [0, 224] }] },
      { inputs: { controller0: pad({ a: 1, x: 1 }, { lx: 0.6 }), controller1: pad({ start: 1 }) } },
      { net: [{ emuCanvas: [256, 240] }] },
    ]),
  ],
})
