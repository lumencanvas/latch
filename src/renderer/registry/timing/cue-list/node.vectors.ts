/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(60, 0.25, { autoplay: true }),
    timed(70, 0.25, { autoplay: false, loop: true }, (f) => ({ inputs: { play: on([2, 40])(f), stop: on([30])(f) } })),
    timed(40, 0.5, { autoplay: true, cues: '2 b 2\n# note\n\n0:01 a hello world\n0:00.5 z\nnope x 1\r\n1:00:3 bad\n3.5\u00a0c\u3000Infinity\n0x10 hex' }),
    timed(30, 0.5, { autoplay: false, cues: '0 a 1\n2 b 2\n4 c 3' }, (f) => ({ inputs: { goto: [undefined, 1, 1, 'c', 'c', 'nope', 0.6, NaN, -1, 9, null, 'a', 'a', 2][f % 14] } })),
    timed(40, 0.25, { autoplay: true, cues: '0 a 1\n1 b 2', loop: true, length: 1.6 }, (f) => ({ controls: { cues: f < 20 ? '0 a 1\n1 b 2' : '0 a 1\n0.5 q 9' } })),
    timed(30, 0.25, { autoplay: true, cues: '0 a 1\n1 b 2' }, (f) => ({ inputs: { play: on([16])(f), stop: on([12])(f) } })),
    // Stopped past the last cue with Loop on: Play resumes there rather than from the start.
    timed(66, 0.25, { autoplay: true, loop: true, length: 16 }, (f) => ({ inputs: { stop: on([54])(f), play: on([60])(f) } })),
    timed(66, 0.25, { autoplay: true, loop: false }, (f) => ({ inputs: { stop: on([54])(f), play: on([60])(f) } })),
    timed(10, 0.5, { autoplay: true, cues: 42 }),
    timed(10, 0.5, { autoplay: true, cues: '' }),
  ],
})
