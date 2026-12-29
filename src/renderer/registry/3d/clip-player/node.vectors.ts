/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const rig = { $grid3d: 'rig3d' }
const rig2 = { $grid3d: 'rig3d:2' }
const mesh = { $grid3d: 'object3d' }
const material = { $grid3d: 'material3d' }

export default defineVectors({
  sequences: [
    // Playing on start, looping past a clip's end, then picking clips: by name (crossfading from
    // the last), in any case with no fade, by number, by a number in a string, a name it hasn't
    // (the first), past the last, below 0, and NaN (the first).
    [
      ...[0.3, 0.3, 0.3, 0.3].map((dt) => ({ dt, inputs: { object: rig }, controls: {} })),
      { dt: 0.1, inputs: { object: rig, clip: 'Blink' }, controls: {} },
      ...[0.1, 0.1, 0.15, 0.2].map((dt) => ({ dt, inputs: { object: rig, clip: 'Blink' }, controls: {} })),
      { dt: 0.2, inputs: { object: rig, clip: 'GROW' }, controls: { fade: 0 } },
      { dt: 0.4, inputs: { object: rig, clip: 'GROW' }, controls: { fade: 0 } },
      { dt: 0.25, inputs: { object: rig, clip: 2 }, controls: { fade: 0.5 } },
      { dt: 0.25, inputs: { object: rig, clip: '1' }, controls: { fade: 0.5 } },
      { dt: 0.25, inputs: { object: rig, clip: 'nope' }, controls: { fade: -1 } },
      { dt: 0.25, inputs: { object: rig, clip: 7.9 }, controls: {} },
      { dt: 0.25, inputs: { object: rig, clip: -3 }, controls: {} },
      { dt: 0.25, inputs: { object: rig, clip: NaN }, controls: { clip: 'Twist' } },
      { dt: 0.25, inputs: { object: rig, clip: undefined }, controls: { clip: ' Twist ' } },
      { dt: 0.3, inputs: { object: rig, clip: undefined }, controls: { clip: ' Twist ' } },
    ],
    // Once, not looping: Done fires at the end and the clip holds there; Play starts it again;
    // Stop while it isn't playing does nothing; a looping clip picked while stopped.
    [
      ...[0.25, 0.25, 0.25, 0.25].map((dt) => ({ dt, inputs: { object: rig, clip: 'Blink' }, controls: { loop: false } })),
      { inputs: { object: rig, clip: 'Blink', play: 1 }, controls: { loop: false } },
      ...[0.2, 0.3, 0.3].map((dt) => ({ dt, inputs: { object: rig, clip: 'Blink', play: 0 }, controls: { loop: false } })),
      { inputs: { object: rig, clip: 'Blink', stop: 1 }, controls: { loop: false } },
      { inputs: { object: rig, clip: 'Wave', stop: 0 }, controls: { loop: false } },
      { dt: 0.4, inputs: { object: rig, clip: 'Wave', play: 1 }, controls: { loop: true } },
      { dt: 0.4, inputs: { object: rig, clip: 'Wave', play: 0 }, controls: { loop: true } },
    ],
    // Speed: faster, backwards across the start (a loop the other way), Stop (what it moved put
    // back), Play again, still (0), and the Speed control as a string under an unwired input.
    [
      { dt: 0.2, inputs: { object: rig, speed: 2 }, controls: {} },
      ...[0.2, 0.3, 0.3, 0.3].map((dt) => ({ dt, inputs: { object: rig, speed: -1 }, controls: {} })),
      { inputs: { object: rig, speed: -1, stop: 1 }, controls: {} },
      { inputs: { object: rig, speed: -1, stop: 0 }, controls: {} },
      { dt: 0.3, inputs: { object: rig, speed: 1, play: 1 }, controls: {} },
      { dt: 0.3, inputs: { object: rig, speed: 0, play: 0 }, controls: {} },
      { dt: 0.3, inputs: { object: rig, speed: undefined }, controls: { speed: '3' } },
      { dt: 0.3, inputs: { object: rig, speed: undefined, clip: 'Grow' }, controls: { speed: -0.5 } },
      { dt: 0.3, inputs: { object: rig, speed: undefined, clip: 'Grow' }, controls: { speed: -0.5 } },
    ],
    // What it's given: another rig (the first put back as it was), a model without clips, a
    // material, nothing, the first rig again (on start again) and without playing on start.
    [
      { dt: 0.3, inputs: { object: rig }, controls: {} },
      { dt: 0.3, inputs: { object: rig2 }, controls: {} },
      { dt: 0.3, inputs: { object: mesh }, controls: {} },
      { dt: 0.3, inputs: { object: material }, controls: {} },
      { dt: 0.3, inputs: { object: null }, controls: {} },
      { dt: 0.3, inputs: { object: rig }, controls: {} },
      { dt: 0.3, inputs: { object: rig2 }, controls: { autoPlay: false } },
      { dt: 0.3, inputs: { object: rig2 }, controls: { autoPlay: false } },
    ],
    // Not playing on start; Play an additive clip; a crossfade to the hat's own clip while it
    // plays (mixing an additive with a normal one), to Grow while that fades in, then Stop.
    [
      { inputs: { object: rig, clip: 'Twist' }, controls: { autoPlay: false } },
      { dt: 0.2, inputs: { object: rig, clip: 'Twist', play: 1 }, controls: { autoPlay: false } },
      { dt: 0.2, inputs: { object: rig, clip: 'Twist', play: 0 }, controls: { autoPlay: false } },
      { dt: 0.1, inputs: { object: rig, clip: 'Nod' }, controls: { autoPlay: false, fade: 0.4 } },
      { dt: 0.1, inputs: { object: rig, clip: 'Nod' }, controls: { autoPlay: false, fade: 0.4 } },
      { dt: 0.1, inputs: { object: rig, clip: 'Grow' }, controls: { autoPlay: false, fade: 0.4 } },
      ...[0.15, 0.2, 0.3, 0.3].map((dt) => ({ dt, inputs: { object: rig, clip: 'Grow' }, controls: { autoPlay: false, fade: 0.4 } })),
      { inputs: { object: rig, clip: 'Grow', stop: 1 }, controls: { autoPlay: false } },
      { inputs: { object: rig, clip: 'Grow', stop: 0 }, controls: { autoPlay: false } },
    ],
  ],
})
