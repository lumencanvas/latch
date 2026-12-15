/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const sparse = [255, 300, -4, 12.5, '40', null, NaN, Infinity, -0.4, true]

export default defineVectors({
  extra: [
    // Layouts as manuals write them: commas, extra space, capitals, fixed values (one too big,
    // one longer than a number holds), unknown words dropped; 16-bit pan and tilt.
    { inputs: {}, controls: { layout: ' d,R  g B w s ', address: 1, count: 1 } },
    { inputs: { pan: 0.25, tilt: 0.999, dimmer: 0.5 }, controls: { layout: 'P T d r g b', address: 10 } },
    { inputs: {}, controls: { layout: `7 255 300 ${'9'.repeat(400)} - x rr 0`, address: 3 } },
    { inputs: {}, controls: { layout: ' r　g﻿b\n', address: '5' } },
    { inputs: {}, controls: { layout: null } },
    { inputs: {}, controls: { layout: 42 } },
    { inputs: {}, controls: { layout: '' } },
    // No dimmer channel: the dimmer scales the colour (and white); levels out of 0–1, not finite,
    // or not numbers at all.
    { inputs: { color: '#ff8000', dimmer: 0.5, white: 2 }, controls: { layout: 'r g b w' } },
    { inputs: { color: [2, -1, NaN], dimmer: Infinity, strobe: 0.3 }, controls: { layout: 'd r g b s' } },
    { inputs: { color: [0.2, '0.4', null], dimmer: '0.5', pan: 'x', tilt: null }, controls: { layout: 'r g b p t' } },
    // Colour: wired over the control, a bad wired one is white (not the control's), the control's
    // own, nothing parseable.
    { inputs: { color: 'nope' }, controls: { color: '#00ff00' } },
    { inputs: { color: null }, controls: { color: '#0f0' } },
    { inputs: {}, controls: { color: 7 } },
    // Rows of fixtures: one colour each (repeating, bad ones skipped), a row running past 512,
    // addresses and counts clamped and rounded, a count that isn't a number.
    { inputs: { colors: ['#f00', 'bad', [0, 0, 1], '#0f0'] }, controls: { layout: 'r g b', address: 1, count: 5 } },
    { inputs: { colors: [] }, controls: { layout: 'r g b', address: 505, count: 4 } },
    { inputs: {}, controls: { layout: 'P T', address: 511, count: 2 } },
    { inputs: {}, controls: { layout: 'r g b', address: 0, count: 2.5 } },
    { inputs: {}, controls: { layout: 'r g b', address: 9999, count: '3' } },
    { inputs: {}, controls: { layout: 'r g b', address: 'x', count: -2 } },
    { inputs: { colors: 'not a list' }, controls: { layout: 'r', count: 600 } },
    // A universe from the fixture before: kept under these channels, levels cleaned up.
    { inputs: { universe: sparse, color: '#fff' }, controls: { layout: 'r g b', address: 4 } },
    { inputs: { universe: new Array(600).fill(9), color: [0, 0, 0] }, controls: { layout: 'r', address: 512 } },
    { inputs: { universe: 'nope' }, controls: {} },
  ],
})
