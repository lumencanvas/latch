/**
 * Nodes that threw when an input arrived as another type: found by running every executor over a
 * generated input grid (the Rust-port parity spike, 2026-12-09). Each case threw before its fix.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { runNode, resetNodeState } from '../../helpers/testNode'
import objectSet from '@latch/engine-ts/nodes/data/object-set'
import objectGet from '@latch/engine-ts/nodes/data/object-get'
import colorRamp from '@latch/engine-ts/nodes/visual/color-ramp'
import gamepadVisual from '@latch/engine-ts/nodes/inputs/gamepad-visual'
import featureExtraction from '@latch/engine-ts/nodes/ai/feature-extraction'
import sentimentAnalysis from '@latch/engine-ts/nodes/ai/sentiment-analysis'
import textTransformation from '@latch/engine-ts/nodes/ai/text-transformation'

beforeEach(resetNodeState)

describe('a number path picks an index; anything else is no path', () => {
  it('Object Set and Object Get', async () => {
    expect((await runNode(objectSet, { inputs: { object: [10, 20, 30], path: 2, value: 99 } })).get('result')).toEqual([10, 20, 99])
    expect((await runNode(objectGet, { inputs: { object: [5, 6], path: 1 } })).get('value')).toBe(6)
    expect((await runNode(objectSet, { inputs: { object: { a: 1 }, path: { x: 1 }, value: 2 } })).get('result')).toEqual({ a: 1 })
  })
})

describe('Color Ramp reads t as a number', () => {
  it('NaN is the start of the ramp; "3abc" reads as 3, the end', async () => {
    const at = async (t: unknown) => (await runNode(colorRamp, { inputs: { t }, controls: { preset: 'grayscale' } })).get('color')
    expect(await at(NaN)).toEqual([0, 0, 0, 1])
    expect(await at('3abc')).toEqual([1, 1, 1, 1])
  })
})

describe('Gamepad Visual', () => {
  it('ignores what isn’t a controller state', async () => {
    expect((await runNode(gamepadVisual, { inputs: { state: 1 } })).get('connected')).toBe(false)
  })
  it('shows a state as connected without changing the Gamepad node’s own object', async () => {
    const state = { connected: false, id: 'pad', buttons: {}, axes: { lx: 0, ly: 0, rx: 0, ry: 0 } }
    expect((await runNode(gamepadVisual, { inputs: { state } })).get('connected')).toBe(true)
    expect(state.connected).toBe(false)
  })
})

describe('AI text nodes take a wire that isn’t text', () => {
  it('Feature Extraction, Sentiment Analysis and Text Transformation', async () => {
    await expect(runNode(featureExtraction, { inputs: { text: { a: 1 } } })).resolves.toBeInstanceOf(Map)
    await expect(runNode(sentimentAnalysis, { inputs: { text: [1, 2] } })).resolves.toBeInstanceOf(Map)
    // Not triggered, so no model runs; a number is text.
    expect((await runNode(textTransformation, { inputs: { text: 42 } })).get('result')).toBe('')
  })
})
