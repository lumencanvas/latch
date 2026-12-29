import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/scene-morph'
import { connectScenes } from '@/services/scenes'
import { clearAllOverrides, getOverrides } from '@/engine/overrides'
import type { Scene } from '@/utils/presets'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const scenes: Scene[] = [
  { id: 's1', name: 'Calm', values: { synth: { gain: 0, code: 'evil()' } } },
  { id: 's2', name: 'Loud', values: { synth: { gain: 1, code: 'evil()' } } },
]
let written: Scene['values'][] = []
// The store's filter: no code controls.
const safe = (v: Scene['values']) => Object.fromEntries(Object.entries(v).map(([n, row]) => [n, Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'code'))]))

beforeEach(() => {
  resetNodeState()
  clearAllOverrides()
  written = []
  connectScenes(() => scenes, (v) => written.push(v), safe)
})

describe('scene-morph (Scene Morph)', () => {
  it('morphs between two scenes through overrides, never touching code', async () => {
    const [out] = await runFrames(spec, [{ controls: { a: 'Calm', b: 'Loud', amount: 0.25 } }], 'm1')
    expect(getOverrides('synth')?.get('gain')).toBe(0.25)
    expect(getOverrides('synth')?.has('code')).toBe(false)
    expect(out.get('scene')).toBe('Calm')
    await runFrames(spec, [{ inputs: { amount: 0.9 }, controls: { a: '0', b: '1' } }], 'm1')
    expect(getOverrides('synth')?.get('gain')).toBe(0.9)
  })

  it('lets go of its overrides when the flow stops', async () => {
    await runFrames(spec, [{ controls: { amount: 0.5 } }], 'm2')
    expect(getOverrides('synth')).toBeDefined()
    resetNodeState()
    expect(getOverrides('synth')).toBeUndefined()
  })

  it('Recall A writes scene A into the flow', async () => {
    await runFrames(spec, [{ inputs: { recall: 1 }, controls: { amount: 0 } }], 'm3')
    expect(written).toHaveLength(1)
    expect(written[0].synth.gain).toBe(0)
  })

  it('explains itself when there are no scenes to morph', async () => {
    connectScenes(() => [], () => {}, safe)
    const [out] = await runFrames(spec, [{}], 'm4')
    expect(out.get('status')).toMatch(/Save scene/)
  })
})
