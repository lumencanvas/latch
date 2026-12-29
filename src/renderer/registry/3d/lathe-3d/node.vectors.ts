/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    // The profile as text: runs of ; and newlines, commas and any spaces; a third number kept in
    // the key; words, blanks and lone numbers skipped; under two points, a disc and the error.
    // The same profile again keeps its geometry.
    [
      '0, 0; 0.5, 0.5; 0.25, 1',
      '0, 0; 0.5, 0.5; 0.25, 1',
      '0 0\n\n0.5\t0.5;;0.25,,1\r\n',
      '-0.4, 0, 3; 0.5, 1, 9',
      ' x, 1; 0.3, y; 0x10, 2; 1e1, -0; 0.2, 0.4',
      '0.5, 1',
      '',
      '  ;  ',
      'Infinity, 1; 0.2, 0.3; 0.4, NaN',
    ].map((profile) => ({ inputs: {}, controls: { profile, segments: 16, angle: 360 } })),
    // Wired: numbers in a row (two to a point, a stray one dropped), [r, h] and {x, y} items, a
    // mix with junk, nothing usable, null (none), then unwired again.
    [
      [0, 0, 0.5, 0.5, 0.3, 1, 7],
      [[0, 0], [0.5, '0.5'], ['', 1], [0.2, 1.2, 4]],
      [{ x: 0, y: 0 }, { x: '0.3', y: 0.6, z: 2 }, null, 5, 'x', [0.1], { y: 1 }],
      [{ x: 0.4, y: 0.2 }],
      [],
      null,
      undefined,
    ].map((profile) => ({ inputs: { profile }, controls: { profile: '0, 0; 0.4, 1', segments: 8 } })),
    // Segments and angle: clamped, rounded, 0 and nonsense as their defaults, text parsed.
    [
      { segments: 2, angle: 0 },
      { segments: 0, angle: -90 },
      { segments: 200, angle: 400 },
      { segments: 7.5, angle: 180.5 },
      { segments: '12', angle: '90' },
      { segments: 'lots', angle: NaN },
      { segments: true, angle: false },
    ].map((controls) => ({ inputs: {}, controls })),
  ],
})
