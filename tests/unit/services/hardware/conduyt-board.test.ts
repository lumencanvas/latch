import { describe, it, expect, beforeEach, vi } from 'vitest'

// A scripted conduyt-js device shaped like firmware 1.0 on an Uno: pins 14–19 read analog, and an
// analog read of any other pin is refused (PIN_MODE_UNSUPPORTED), as `handlePinRead` does.
const h = vi.hoisted(() => ({ handlers: new Map<number, (pkt: { payload: Uint8Array }) => void>(), log: [] as string[] }))
vi.mock('conduyt-js', () => {
  class ConduytNAKError extends Error { constructor(public code: number) { super('nak') } }
  class ConduytTimeoutError extends Error {}
  class ConduytCapabilityError extends Error {}
  class ConduytDevice {
    capabilities = {
      firmwareName: 'Fake', firmwareVersion: [1, 0, 0],
      pins: Array.from({ length: 20 }, (_, pin) => ({ pin, capabilities: pin >= 14 ? 0x0b : 0x03 })),
      modules: [{ name: 'encoder', moduleId: 0 }, { name: 'stepper', moduleId: 2 }],
      datastreams: [{ name: 'temp', type: 7, unit: 'C', writable: false, index: 0 }],
    }
    async connect() {}
    on(type: number, fn: (pkt: { payload: Uint8Array }) => void) { h.handlers.set(type, fn) }
    pin(p: number | string) {
      const n = typeof p === 'string' ? Number(/^A(\d+)$/i.exec(p)?.[1] ?? p) : p
      return {
        mode: async () => {},
        analogRead: async () => { if (n < 14) throw new ConduytNAKError(5); return 512 },
        digitalRead: async () => 1,
      }
    }
    async disconnect() { h.log.push('disconnect') }
  }
  return { ConduytDevice, ConduytNAKError, ConduytTimeoutError, ConduytCapabilityError, ERR_NAMES: { 5: 'PIN_MODE_UNSUPPORTED' } }
})
vi.mock('conduyt-js/transports/web-serial', () => ({ WebSerialTransport: class { async disconnect() {} } }))

import { CLOSE_DRAIN_MS, chooseBoardPort, decodePushedDatastream, explainReadError, moduleReplyData, openBoard, pinRanges, stepperArrival } from '@/services/hardware/conduyt'
import { __setFlowsForTest } from '@/services/flowOfNode'

const flows = { activeFlowId: 'A', flows: [{ id: 'A', nodes: ['b1', 'b2', 'b3', 'b4'].map((id) => ({ id })) }] }

async function connect(nodeId: string) {
  await chooseBoardPort(nodeId)
  const board = openBoard(nodeId, 115200)
  await vi.waitFor(() => expect(board.status).toBe('connected'))
  return board
}

beforeEach(() => {
  h.handlers.clear()
  h.log.length = 0
  __setFlowsForTest(flows)
  Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => ({}) }, configurable: true })
})

describe('CONDUYT replies and events (firmware 1.0)', () => {
  it('reads module replies with or without the leading module id', () => {
    const withId = new Uint8Array([0, 3, 0, 0, 0])
    const withoutId = new Uint8Array([3, 0, 0, 0])
    expect(moduleReplyData(withId, 4)?.getInt32(0, true)).toBe(3) // the SDK's read() gave 768
    expect(moduleReplyData(withoutId, 4)?.getInt32(0, true)).toBe(3)
    expect(moduleReplyData(new Uint8Array(3), 4)).toBeNull()
  })

  it('knows the stepper arrived whatever module id the firmware put on it, and ignores encoder ticks', () => {
    const done = new Uint8Array([0, 0x01, 0x90, 0x01, 0, 0])
    expect(stepperArrival(done, 2)).toBe(400)
    expect(stepperArrival(new Uint8Array([2, 0x01, 0x90, 0x01, 0, 0]), 2)).toBe(400)
    expect(stepperArrival(new Uint8Array([0, 0x01, 1, 0, 0, 0, 1, 0]), 2)).toBeNull() // encoder tick
    expect(stepperArrival(new Uint8Array([5, 0x01, 1, 0, 0, 0]), 2)).toBeNull() // another module
  })

  it('decodes pushed values as the firmware writes them (integers always as int32)', () => {
    const int32 = (idx: number, v: number) => { const b = new Uint8Array(5); b[0] = idx; new DataView(b.buffer).setInt32(1, v, true); return b }
    expect(decodePushedDatastream({ type: 3, index: 2 }, int32(2, 200))).toBe(200) // UINT8 stream
    expect(decodePushedDatastream({ type: 4, index: 0 }, int32(0, -300))).toBe(-300) // INT16 stream
    expect(decodePushedDatastream({ type: 1, index: 1 }, new Uint8Array([1, 1]))).toBe(true)
  })

  it("explains an analog read the board refused, naming the pins that can", () => {
    expect(pinRanges([14, 15, 16, 17, 18, 19, 26, 27])).toBe('14–19, 26, 27')
    const refused = 'that pin cannot do this (check digital, PWM or analog)'
    expect(explainReadError(refused, 'A0', 'analog', [14, 15, 16, 17, 18, 19])).toBe(
      "A0 is read as pin 0, which can't read analog on this board: type the pin's number instead (analog pins: 14–19)")
    expect(explainReadError(refused, '3', 'analog', [14, 15])).toBe("pin 3 can't read analog on this board (analog pins: 14, 15)")
    expect(explainReadError(refused, '3', 'digital', [14])).toBe(refused)
  })
})

describe('a connected CONDUYT board', () => {
  it('shows why a pin read fails instead of reading 0 forever, and reads once given the right pin', async () => {
    const board = await connect('b1')
    expect(board.analogPins).toEqual([14, 15, 16, 17, 18, 19])
    board.watch('n1', 'A0', 'analog')
    await vi.waitFor(() => expect(board.readError('n1')).toMatch(/^A0 is read as pin 0.*analog pins: 14–19/))
    expect(board.value('n1')).toBeNull()
    board.watch('n1', '14', 'analog')
    await vi.waitFor(() => expect(board.value('n1')).toBe(512))
    expect(board.readError('n1')).toBe('')
    // Built-in pins (the Board node's own read): the error shows on the Board, and clears.
    board.setInput('A0', 'analog')
    await vi.waitFor(() => expect(board.error).toMatch(/^A0 is read as pin 0/))
    board.setInput('', 'analog')
    expect(board.error).toBeNull()
    await board.close()
  })

  it("counts the stepper's arrivals and keeps the datastream values the firmware pushes", async () => {
    const board = await connect('b2')
    h.handlers.get(0xc0)!({ payload: new Uint8Array([0, 0x01, 0x90, 0x01, 0, 0]) })
    h.handlers.get(0xc0)!({ payload: new Uint8Array([0, 0x01, 5, 0, 0, 0, 1, 0]) }) // encoder tick: not an arrival
    expect(board.stepperDone).toEqual({ count: 1, position: 400 })
    const temp = new Uint8Array(5)
    new DataView(temp.buffer).setFloat32(1, 21.5, true)
    h.handlers.get(0xd1)!({ payload: temp })
    expect(board.datastreamValue('temp')?.value).toBe(21.5)
    await board.close()
  })

  it('runs the cleanup nodes queue on Stop before closing the port', async () => {
    const board = await connect('b3')
    const slow = board.run(async () => { await new Promise((r) => setTimeout(r, 120)); h.log.push('stepper stop') })
    const closing = board.close()
    const after = board.run(async () => { h.log.push('strip off') }) // queued in the same Stop
    await closing
    await Promise.all([slow, after])
    expect(h.log).toEqual(['stepper stop', 'strip off', 'disconnect'])
  })

  it("doesn't wait forever on a board that stopped answering", async () => {
    const board = await connect('b4')
    void board.run(() => new Promise(() => {})).catch(() => {})
    const t0 = Date.now()
    await board.close()
    expect(Date.now() - t0).toBeLessThan(CLOSE_DRAIN_MS + 500)
    expect(h.log).toEqual(['disconnect'])
  })
})
