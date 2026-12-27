import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  cmds: [] as string[], input: 0, disconnects: 0, transportCloses: 0, nak: false, failHello: false,
  writeDelay: 0, open: 0, maxOpen: 0, reads: 0,
}))
vi.mock('conduyt-js', () => {
  class ConduytNAKError extends Error { code = 2 }
  class ConduytTimeoutError extends Error {}
  class ConduytDevice {
    capabilities = { firmwareName: 'TestFW', firmwareVersion: [1, 2, 0], pins: new Array(20).fill({}), modules: [{ name: 'servo' }, { name: 'neopixel' }] }
    constructor(public t: { connect(): Promise<void> }) {}
    async connect() {
      await this.t.connect()
      if (h.failHello) throw new ConduytTimeoutError('no HELLO')
    }
    pin(id: number | string) {
      return {
        mode: async (m: string) => { h.cmds.push(`mode ${id} ${m}`) },
        write: async (v: number) => {
          if (h.nak) throw new ConduytNAKError('nak')
          if (h.writeDelay) await new Promise((r) => setTimeout(r, h.writeDelay))
          h.cmds.push(`write ${id} ${v}`)
        },
        analogRead: async () => { h.reads++; return h.input },
        digitalRead: async () => { h.reads++; return h.input ? 1 : 0 },
      }
    }
    on() {}
    async disconnect() { h.disconnects++; h.open-- }
  }
  return { ConduytDevice, ConduytNAKError, ConduytTimeoutError, ERR_NAMES: { 2: 'INVALID_PIN' } }
})
vi.mock('conduyt-js/transports/web-serial', () => ({
  WebSerialTransport: class {
    async connect() { h.open++; h.maxOpen = Math.max(h.maxOpen, h.open) }
    async disconnect() { h.transportCloses++; h.open-- }
  },
}))
vi.mock('conduyt-js/modules/servo', () => ({ ConduytServo: class { async attach(p: number) { h.cmds.push(`servo attach ${p}`) } async write(a: number) { h.cmds.push(`servo ${a}`) } async detach() { h.cmds.push('servo detach') } } }))
vi.mock('conduyt-js/modules/neopixel', () => ({ ConduytNeoPixel: class { async begin(p: number, n: number) { h.cmds.push(`pixels ${p}x${n}`) } async setPixel(i: number, r: number, g: number, b: number) { h.cmds.push(`px${i} ${r},${g},${b}`) } async show() { h.cmds.push('show') } } }))

import spec from '@latch/engine-ts/nodes/conduyt/conduyt-board'
import { toColors } from '@/services/hardware/conduyt'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// conduyt-js is a mock here, not the scripted board: the stories in node.vectors.ts are what the
// native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)) }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(async () => {
  resetNodeState()
  await wait(80) // the last test's boards finish closing (50 ms settle)
  Object.assign(h, { cmds: [], input: 0, disconnects: 0, transportCloses: 0, nak: false, failHello: false, writeDelay: 0, open: 0, maxOpen: 0 })
  vi.stubGlobal('navigator', { serial: { requestPort: async () => ({}) } })
  __setFlowsForTest({ activeFlowId: 'A', flows: [{ id: 'A', nodes: ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'].map((id) => ({ id })) }] })
})

async function connected(id: string, controls: Record<string, unknown> = { inPin: '' }) {
  expect(await spec.actions!.choose(id, {})).toMatch(/Board chosen/)
  await runFrames(spec, [{ controls }], id)
  await flush()
}

describe('conduyt-board (CONDUYT Board)', () => {
  it('connects to the chosen board and reports what it is', async () => {
    const [before] = await runFrames(spec, [{}], 'b0')
    expect(before.get('board')).toBe('choose a board')
    await connected('b1')
    const [o] = await runFrames(spec, [{ controls: { legacyPins: true, inPin: '' } }], 'b1')
    expect([o.get('connected'), o.get('board'), o.get('modules')]).toEqual([true, 'TestFW 1.2.0', ['servo', 'neopixel']])
  })

  it('writes the output pin only when it changes, and reads the input pin', async () => {
    await connected('b2', {})
    for (const out of [1, 1, 1, 0]) await runFrames(spec, [{ inputs: { out }, controls: { legacyPins: true, outPin: 13 } }], 'b2')
    await flush()
    expect(h.cmds.filter((c) => c.startsWith('write'))).toEqual(['write 13 1', 'write 13 0'])
    expect(h.cmds).toContain('mode A0 analog')
    h.input = 512
    await wait(60)
    const [o] = await runFrames(spec, [{ controls: { legacyPins: true } }], 'b2')
    expect([o.get('in'), o.get('inNorm')]).toEqual([512, 512 / 1023])
    // Built-in pins off: the pin is no longer read.
    const [off] = await runFrames(spec, [{ controls: { legacyPins: false } }], 'b2')
    expect(off.get('in')).toBe(0)
    const reads = h.reads
    await wait(60)
    expect(h.reads).toBe(reads)
  })

  it('keeps reading after the input mode changes on the same pin', async () => {
    await connected('b5', { inPin: 'A0', inMode: 'digital' })
    await runFrames(spec, [{ controls: { legacyPins: true, inPin: 'A0', inMode: 'analog' } }], 'b5')
    h.input = 300
    await wait(80)
    const [o] = await runFrames(spec, [{ controls: { legacyPins: true, inPin: 'A0', inMode: 'analog' } }], 'b5')
    expect(o.get('in')).toBe(300)
  })

  it('on a slow link sends the newest value instead of a backlog', async () => {
    await connected('b6')
    h.writeDelay = 30
    for (let v = 0; v <= 200; v += 10) await runFrames(spec, [{ inputs: { out: v }, controls: { legacyPins: true, outPin: 9, outMode: 'pwm', inPin: '' } }], 'b6')
    await wait(200)
    const writes = h.cmds.filter((c) => c.startsWith('write 9'))
    expect(writes.length).toBeLessThan(6) // not 21 queued writes
    expect(writes.at(-1)).toBe('write 9 200')
  })

  it('closes the port when the board never answers, and tries again', async () => {
    h.failHello = true
    await connected('b7')
    const [o] = await runFrames(spec, [{ controls: { legacyPins: true, inPin: '' } }], 'b7')
    expect(o.get('error')).toMatch(/stopped answering/)
    expect(h.transportCloses).toBe(1)
    expect(h.open).toBe(0)
  })

  it('reopens on a baud change only after the old connection has closed', async () => {
    await connected('b8')
    await runFrames(spec, [{ controls: { legacyPins: true, inPin: '', baudRate: 9600 } }], 'b8')
    await wait(120)
    const [o] = await runFrames(spec, [{ controls: { legacyPins: true, inPin: '', baudRate: 9600 } }], 'b8')
    expect(o.get('connected')).toBe(true)
    expect(h.maxOpen).toBe(1) // never two connections to the port at once
  })

  it('drives a servo and NeoPixels, and says why the board refused', async () => {
    await connected('b3')
    await runFrames(spec, [{ inputs: { angle: 45, colors: '#ff0000' }, controls: { legacyPins: true, servoPin: 9, pixelPin: 6, pixelCount: 2, inPin: '' } }], 'b3')
    await flush()
    expect(h.cmds).toEqual(expect.arrayContaining(['servo attach 9', 'servo 45', 'pixels 6x2', 'px0 255,0,0', 'px1 255,0,0', 'show']))
    h.nak = true
    await runFrames(spec, [{ inputs: { out: 1 }, controls: { legacyPins: true, outPin: 99, inPin: '' } }], 'b3')
    await flush()
    const [o] = await runFrames(spec, [{ controls: { legacyPins: true, inPin: '' } }], 'b3')
    expect(o.get('error')).toBe('that pin does not exist on this board')
  })

  it('disconnects on Stop and reconnects to the same board on Play', async () => {
    await connected('b4')
    resetNodeState()
    await wait(80)
    expect(h.disconnects).toBe(1)
    await runFrames(spec, [{ controls: { legacyPins: true, inPin: '' } }], 'b4')
    await flush()
    const [o] = await runFrames(spec, [{ controls: { legacyPins: true, inPin: '' } }], 'b4')
    expect(o.get('connected')).toBe(true)
  })

  it('reads colours in every common form', () => {
    expect(toColors('#ff8000')).toEqual([[255, 128, 0]])
    expect(toColors([1, 0.5, 0])).toEqual([[255, 128, 0]])
    expect(toColors([[255, 0, 0], '#00ff00', { r: 0, g: 0, b: 255 }])).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255]])
  })
})

describe('conduyt-board built-in pins', () => {
  it('are off by default, and their settings only show while on', () => {
    const c = (id: string) => spec.definition.controls.find((x) => x.id === id)
    expect(c('legacyPins')?.default).toBe(false)
    for (const id of ['outPin', 'outMode', 'inPin', 'inMode', 'servoPin', 'pixelPin', 'pixelCount']) {
      expect(c(id)?.when, id).toEqual({ legacyPins: true })
    }
  })
})
