import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ cmds: [] as string[], push: null as null | ((v: number) => void), disconnects: 0, nak: false }))
vi.mock('conduyt-js', () => {
  class ConduytNAKError extends Error { code = 2 }
  class ConduytTimeoutError extends Error {}
  const device = {
    capabilities: { firmwareName: 'TestFW', firmwareVersion: [1, 2, 0], pins: new Array(20).fill({}), modules: [{ name: 'servo' }, { name: 'neopixel' }] },
    pin: (id: number | string) => ({
      mode: async (m: string) => { h.cmds.push(`mode ${id} ${m}`) },
      write: async (v: number) => { if (h.nak) throw new ConduytNAKError('nak'); h.cmds.push(`write ${id} ${v}`) },
      subscribe: () => ({ async *[Symbol.asyncIterator]() { while (true) yield await new Promise<number>((r) => { h.push = r }) } }),
    }),
    disconnect: async () => { h.disconnects++ },
  }
  return { ConduytDevice: { connect: async () => device }, ConduytNAKError, ConduytTimeoutError, ERR_NAMES: { 2: 'INVALID_PIN' } }
})
vi.mock('conduyt-js/transports/web-serial', () => ({ WebSerialTransport: class { constructor(public o: unknown) {} } }))
vi.mock('conduyt-js/modules/servo', () => ({ ConduytServo: class { async attach(p: number) { h.cmds.push(`servo attach ${p}`) } async write(a: number) { h.cmds.push(`servo ${a}`) } async detach() { h.cmds.push('servo detach') } } }))
vi.mock('conduyt-js/modules/neopixel', () => ({ ConduytNeoPixel: class { async begin(p: number, n: number) { h.cmds.push(`pixels ${p}x${n}`) } async setPixel(i: number, r: number, g: number, b: number) { h.cmds.push(`px${i} ${r},${g},${b}`) } async show() { h.cmds.push('show') } } }))

import spec from './node'
import { toColors } from '@/services/hardware/conduyt'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)) }

beforeEach(async () => {
  resetNodeState()
  await new Promise((r) => setTimeout(r, 80)) // the last test's boards finish closing (50 ms settle)
  Object.assign(h, { cmds: [], push: null, disconnects: 0, nak: false })
  vi.stubGlobal('navigator', { serial: { requestPort: async () => ({}) } })
})

async function connected(id: string) {
  expect(await spec.actions!.choose(id, {})).toMatch(/Board chosen/)
  await runFrames(spec, [{}], id)
  await flush()
}

describe('conduyt-board (CONDUYT Board)', () => {
  it('connects to the chosen board and reports what it is', async () => {
    const [before] = await runFrames(spec, [{}], 'b0')
    expect(before.get('board')).toBe('choose a board')
    await connected('b1')
    const [o] = await runFrames(spec, [{ controls: { inPin: '' } }], 'b1')
    expect([o.get('connected'), o.get('board'), o.get('modules')]).toEqual([true, 'TestFW 1.2.0', ['servo', 'neopixel']])
  })

  it('writes the output pin only when it changes, and reads the input pin', async () => {
    await connected('b2')
    for (const out of [1, 1, 1, 0]) await runFrames(spec, [{ inputs: { out }, controls: { outPin: 13 } }], 'b2')
    await flush()
    expect(h.cmds.filter((c) => c.startsWith('write'))).toEqual(['write 13 1', 'write 13 0'])
    expect(h.cmds).toContain('mode A0 analog')
    h.push?.(512)
    await flush()
    const [o] = await runFrames(spec, [{}], 'b2')
    expect([o.get('in'), o.get('inNorm')]).toEqual([512, 512 / 1023])
  })

  it('drives a servo and NeoPixels, and says why the board refused', async () => {
    await connected('b3')
    await runFrames(spec, [{ inputs: { angle: 45, colors: '#ff0000' }, controls: { servoPin: 9, pixelPin: 6, pixelCount: 2, inPin: '' } }], 'b3')
    await flush()
    expect(h.cmds).toEqual(expect.arrayContaining(['servo attach 9', 'servo 45', 'pixels 6x2', 'px0 255,0,0', 'px1 255,0,0', 'show']))
    h.nak = true
    await runFrames(spec, [{ inputs: { out: 1 }, controls: { outPin: 99, inPin: '' } }], 'b3')
    await flush()
    const [o] = await runFrames(spec, [{ controls: { inPin: '' } }], 'b3')
    expect(o.get('error')).toBe('that pin does not exist on this board')
  })

  it('disconnects on Stop and reconnects to the same board on Play', async () => {
    await connected('b4')
    resetNodeState()
    await flush()
    await new Promise((r) => setTimeout(r, 80))
    expect(h.disconnects).toBe(1)
    await runFrames(spec, [{}], 'b4')
    await flush()
    const [o] = await runFrames(spec, [{}], 'b4')
    expect(o.get('connected')).toBe(true)
  })

  it('reads colours in every common form', () => {
    expect(toColors('#ff8000')).toEqual([[255, 128, 0]])
    expect(toColors([1, 0.5, 0])).toEqual([[255, 128, 0]])
    expect(toColors([[255, 0, 0], '#00ff00', { r: 0, g: 0, b: 255 }])).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255]])
  })
})
