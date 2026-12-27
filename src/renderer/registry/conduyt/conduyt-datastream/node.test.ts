import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/conduyt/conduyt-datastream'
import { decodeDatastream } from '@/services/hardware/conduyt'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => resetNodeState())

const temp = { name: 'temp', type: 7, unit: 'C', writable: false, index: 0 }
const setpoint = { name: 'setpoint', type: 5, unit: 'rpm', writable: true, index: 1 }

describe('conduyt-datastream', () => {
  it('reads and decodes a value, and writes only writable streams when the value changes', async () => {
    const board = fakeBoard({ datastreams: [temp, setpoint] })
    const f = new Uint8Array(4)
    new DataView(f.buffer).setFloat32(0, 21.5, true)
    board.dsValues.set('temp', f)
    await runFrames(spec, [{ inputs: { board }, controls: { name: 'temp' } }], 'd1')
    await board.flush()
    const out = await runFrames(spec, [{ inputs: { board, value: 3 }, controls: { name: 'temp' } }], 'd1')
    expect(out.at(-1)?.get('value')).toBe(21.5)
    expect(out.at(-1)?.get('unit')).toBe('C')
    expect(board.log).toEqual([])
    await runFrames(spec, [{ inputs: { board, value: 900 }, controls: { name: 'setpoint' } }, { inputs: { board, value: 900 }, controls: { name: 'setpoint' } }], 'd2')
    await board.flush()
    expect(board.log).toEqual(['ds setpoint 900'])
  })

  it('takes the values the firmware pushes, and stops asking (no error) when it refuses reads', async () => {
    const board = fakeBoard({ datastreams: [temp] })
    board.fail.set('ds-read:temp', 'the firmware has no datastream by that name') // firmware 1.0
    await runFrames(spec, [{ inputs: { board }, controls: { name: 'temp' } }], 'd3')
    await board.flush()
    board.pushed.set('temp', { value: 19.25, seq: 1 })
    const out = await runFrames(spec, [{ inputs: { board }, controls: { name: 'temp' } }], 'd3')
    expect(out.at(-1)?.get('value')).toBe(19.25)
    expect(out.at(-1)?.get('error')).toBe('')
    board.fail.delete('ds-read:temp')
    board.dsValues.set('temp', new Uint8Array(4))
    await new Promise((r) => setTimeout(r, 120))
    await runFrames(spec, [{ inputs: { board }, controls: { name: 'temp' } }], 'd3')
    await board.flush()
    const [last] = await runFrames(spec, [{ inputs: { board }, controls: { name: 'temp' } }], 'd3')
    expect(last.get('value')).toBe(19.25) // no longer asking
  })

  it('names the streams the firmware has when the name is wrong', async () => {
    const board = fakeBoard({ datastreams: [temp] })
    const out = await runFrames(spec, [{ inputs: { board }, controls: { name: 'tmp' } }], 'd1')
    expect(out.at(-1)?.get('error')).toBe('the firmware has no datastream "tmp" (it has: temp)')
  })

  it('decodes replies with or without the leading index', () => {
    expect(decodeDatastream({ type: 5, index: 1 }, new Uint8Array([0x84, 0x03]))).toBe(900)
    expect(decodeDatastream({ type: 5, index: 1 }, new Uint8Array([1, 0x84, 0x03]))).toBe(900)
    expect(decodeDatastream({ type: 8, index: 2 }, new Uint8Array([2, 104, 105]))).toBe('hi')
    expect(decodeDatastream({ type: 1, index: 0 }, new Uint8Array([1]))).toBe(true)
  })
})
