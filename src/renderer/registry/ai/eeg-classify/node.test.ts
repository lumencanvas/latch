/** EEG Classify against the real biosignal wasm core, fed synthetic EEG frame by frame. */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { readFileSync } from 'fs'
import type { EegBlock } from '@/services/eeg/eegBlock'

// The node loads the core from a URL; under Node read the bytes instead.
vi.mock('@hackbuild/biosignal', async (orig) => {
  const m = await orig<typeof import('@hackbuild/biosignal')>()
  return { ...m, loadBiosignal: () => m.loadBiosignal({ bytes: readFileSync('node_modules/@hackbuild/biosignal/wasm/biosignal.wasm') }) }
})
const updateNodeData = vi.fn()
vi.mock('@/stores/flows', () => ({ useFlowsStore: () => ({ updateNodeData }) }))

const { default: spec, biosignal } = await import('./node')
const { runNode, resetNodeState } = await import('../../../../../tests/helpers/testNode')

const FS = 256
const CH = ['TP9', 'AF7', 'AF8', 'TP10']

beforeAll(async () => { await biosignal.load() })
beforeEach(() => { resetNodeState(); updateNodeData.mockClear() })

/** State 0: strong 10 Hz alpha; state 1: strong 20 Hz beta; both over seeded noise. */
function signal(seed: number) {
  let s = seed >>> 0
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1
  let t = 0
  return (state: number, n: number): Float32Array[] => {
    const out = CH.map(() => new Float32Array(n))
    for (let i = 0; i < n; i++, t++) {
      const time = t / FS
      const a = (state === 0 ? 20 : 3) * Math.sin(2 * Math.PI * 10 * time)
      const b = (state === 1 ? 12 : 2) * Math.sin(2 * Math.PI * 20 * time)
      out.forEach((ch, c) => { ch[i] = (c % 3 === 0 ? a : a * 0.4) + (c % 3 ? b : b * 0.5) + 8 * rand() })
    }
    return out
  }
}

/** Drives the node frame by frame; `controls` stand for the node's data, `model` included. */
function rig(seed = 1) {
  const gen = signal(seed)
  let frame = 0
  const controls: Record<string, unknown> = { nameA: 'Eyes closed', nameB: 'Eyes open', takeSec: 3 }
  const step = async (state: number, inputs: Record<string, unknown> = {}, eeg = true) => {
    const n = frame % 3 === 0 ? 5 : 4 // ~256 a second at 60 fps
    const block: EegBlock = { kind: 'eeg', fs: FS, channels: CH, data: gen(state, n) }
    frame++
    return runNode(spec, { nodeId: 'eeg1', controls, inputs: { ...(eeg ? { eeg: block } : {}), ...inputs }, totalTime: frame / 60, frameCount: frame })
  }
  const run = async (state: number, seconds: number) => {
    let out = new Map<string, unknown>()
    for (let i = 0; i < Math.round(seconds * 60); i++) out = await step(state)
    return out
  }
  return { controls, step, run }
}

describe('EEG Classify', () => {
  it('asks for a reader until EEG comes in, and has no state yet', async () => {
    const r = rig()
    const out = await r.step(0, {}, false)
    expect(out.get('status')).toMatch(/Wire Muse EEG/)
    expect(out.get('index')).toBe(-1)
    expect(out.get('state')).toBe('')
    expect(out.get('accuracy')).toBe(-1)
    // Wired to a Muse that isn't connected (it sends null): ask for the headset, not the wire.
    const waiting = await r.step(1, { eeg: null }, false)
    expect(waiting.get('status')).toBe('Waiting for EEG: connect the headset')
  })

  it('records takes, trains, saves the model in the node and names the live state', async () => {
    const r = rig()
    await r.run(0, 0.2)
    for (let k = 0; k < 2; k++) {
      let out = await r.step(0, { recordA: true })
      expect(out.get('status')).toMatch(/^Recording Eyes closed/)
      await r.run(0, 3.1)
      await r.step(1, { recordB: true })
      out = await r.run(1, 1)
      expect(out.get('recording')).toBeCloseTo(1 / 3, 1)
      await r.run(1, 2.1)
    }
    expect((await r.step(1)).get('status')).toMatch(/Recorded a take of Eyes open/)
    await r.step(1, { train: true })
    const trained = await r.step(1)
    expect(trained.get('status')).toMatch(/^Trained: \d+% right/)

    await vi.waitFor(() => expect(updateNodeData).toHaveBeenCalledTimes(1)) // saved after the frame
    const [nodeId, data] = updateNodeData.mock.calls[0]
    expect(nodeId).toBe('eeg1')
    expect(data.model.model.kind).toBe('hackbuild-biosignal-riemann')
    expect(data.model.accuracy).toBeGreaterThan(0.85)
    expect(data.model.windowSec).toBe(1)

    // The saved model comes back as the node's data, as it would from the store.
    r.controls.model = JSON.parse(JSON.stringify(data.model))
    let out = await r.run(1, 1.5)
    expect(out.get('state')).toBe('Eyes open')
    expect(out.get('index')).toBe(1)
    expect(out.get('probB') as number).toBeGreaterThan(0.8)
    expect(out.get('accuracy')).toBe(data.model.accuracy)
    out = await r.run(0, 1.5)
    expect(out.get('state')).toBe('Eyes closed')
    expect(out.get('confidence') as number).toBeGreaterThan(0.8)
  })

  it('a model in the flow predicts with no takes recorded (a reopened flow)', async () => {
    const first = rig(2)
    await first.run(0, 0.2)
    await first.step(0, { recordA: true }); await first.run(0, 3.1)
    await first.step(1, { recordB: true }); await first.run(1, 3.1)
    await first.step(1, { train: true }); await first.step(1)
    await vi.waitFor(() => expect(updateNodeData).toHaveBeenCalled())
    const saved = JSON.parse(JSON.stringify(updateNodeData.mock.calls[0][1].model))
    expect(saved.accuracy).toBeNull() // one take each: nothing to hold out
    resetNodeState() // Stop, then open the flow again

    const again = rig(3)
    again.controls.model = saved
    const out = await again.run(1, 1.5)
    expect(out.get('state')).toBe('Eyes open')
    expect(out.get('accuracy')).toBe(-1)
  })

  it('says what is missing instead of training', async () => {
    const r = rig()
    await r.run(0, 0.2)
    await r.step(0, { recordA: true }); await r.run(0, 3.1)
    await r.step(0, { train: true })
    expect((await r.step(0)).get('status')).toBe('Record each state at least once first')
    expect(updateNodeData).not.toHaveBeenCalled()

    await r.step(1, { recordB: true })
    expect((await r.step(1, { train: true })).get('status')).toBe('Wait for the take to finish, then Train')
  })

  it('Record without a reader explains, and Clear forgets the takes', async () => {
    const r = rig()
    expect((await r.step(0, { recordA: true }, false)).get('status')).toMatch(/Wire an EEG reader/)
    await r.run(0, 0.2)
    await r.step(0, { recordA: true }); await r.run(0, 3.1)
    expect((await r.step(0, { clear: true })).get('status')).toBe('Takes cleared')
    await r.step(0, { train: true })
    expect((await r.step(0)).get('status')).toBe('Record each state at least once first')
  })

  it('the buttons on its face do what the trigger inputs do', async () => {
    const r = rig()
    await r.run(0, 0.2)
    await spec.actions!.recordA('eeg1')
    expect((await r.step(0)).get('status')).toMatch(/^Recording Eyes closed/)
  })

  it("a broken saved model doesn't throw: it says so", async () => {
    const r = rig()
    r.controls.model = { model: { kind: 'hackbuild-biosignal-riemann', version: 1, bands: [], fs: 256, shrink: 0.08, notch: 0, values: [1, 2] }, windowSec: 1, bandSet: 'alpha-beta', accuracy: null, trainedAt: 5 }
    const out = await r.step(0)
    expect(out.get('status')).toMatch(/saved model didn't load/)
    expect(out.get('index')).toBe(-1)
  })
})
